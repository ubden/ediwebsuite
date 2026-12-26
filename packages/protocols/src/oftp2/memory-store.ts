/** Store without a disk, for tests and as a model for a real one: it does everything `OftpStore` asks for. */
import { restartPosition, type FilePosition } from './data.ts';
import { fileKey } from './file.ts';
import { trimTrailingSpaces } from './odette-id.ts';
import { createReceipt } from './security.ts';
import type {
  CommitResult, IncomingSink, NextContext, OftpPartnerConfig, OftpReceipt, OftpStore, OpenResult, OutgoingItem, OutgoingResult, VirtualFileInfo,
} from './types.ts';

export interface ReceivedFile {
  partnerId: string;
  file: VirtualFileInfo;
  /** As transmitted. A secured file is opened with `openFile`. */
  content: Uint8Array;
}

export interface MemoryStoreOptions {
  partners?: OftpPartnerConfig[];
  /**
   * Makes the receipt for a stored file. It is queued at once and the turn is requested for it. null = no receipt
   * now, `sendReceipt` can follow at any time. Default: an unsigned EERP.
   */
  receiptFor?: (received: ReceivedFile) => Promise<OftpReceipt | null> | OftpReceipt | null;
}

interface Queued {
  partnerId: string;
  item: OutgoingItem;
  /** A session is working on it. */
  busy: boolean;
  /** Everything was sent once, only the answer was missing. */
  uncertain: boolean;
}

export class MemoryOftpStore implements OftpStore {
  readonly partners: OftpPartnerConfig[];
  readonly received: ReceivedFile[] = [];
  readonly receipts: { partnerId: string; receipt: OftpReceipt }[] = [];
  readonly results: { id: string; result: OutgoingResult }[] = [];
  /** Parts of files whose transfer broke off, by `fileKey`. */
  readonly partial = new Map<string, Uint8Array>();
  readonly #receiptFor: NonNullable<MemoryStoreOptions['receiptFor']>;
  readonly #open = new Set<string>();
  #queue: Queued[] = [];
  #nextId = 1;

  constructor(options: MemoryStoreOptions = {}) {
    this.partners = options.partners ?? [];
    this.#receiptFor = options.receiptFor ?? (({ file }) => createReceipt({ file }));
  }

  /** Queues a file and returns its ID. `content` is what goes over the line, for a secured file the CMS object. */
  sendFile(partnerId: string, file: VirtualFileInfo, content: Uint8Array): string {
    const id = `file-${this.#nextId++}`;
    this.#queue.push({ partnerId, busy: false, uncertain: false, item: { type: 'file', id, file, open: (offset) => [content.subarray(offset)] } });
    return id;
  }

  sendReceipt(partnerId: string, receipt: OftpReceipt): string {
    const id = `receipt-${this.#nextId++}`;
    this.#queue.push({ partnerId, busy: false, uncertain: false, item: { type: 'receipt', id, receipt } });
    return id;
  }

  /** What still waits to be sent. */
  get waiting(): OutgoingItem[] {
    return this.#queue.map((q) => q.item);
  }

  findPartner(ssid: string): OftpPartnerConfig | null {
    return this.partners.find((p) => trimTrailingSpaces(p.remoteSsid) === ssid) ?? null;
  }

  nextOutgoing(partner: OftpPartnerConfig, context: NextContext): OutgoingItem | null {
    const ready = this.#queue.filter((q) => q.partnerId === partner.id && !q.busy && !context.attempted.has(q.item.id));
    const next = ready.find((q) => q.item.type === 'receipt') ?? (context.files ? ready[0] : undefined);
    if (!next) return null;
    next.busy = true;
    return next.item;
  }

  outgoingResult(_partner: OftpPartnerConfig, item: OutgoingItem, result: OutgoingResult): void {
    this.results.push({ id: item.id, result });
    const entry = this.#queue.find((q) => q.item.id === item.id);
    if (!entry) return;
    entry.busy = false;
    if (result.status === 'interrupted') {
      entry.uncertain ||= result.uncertain;
      if (entry.item.type === 'file') entry.item = { ...entry.item, restartAt: result.restartAt };
      return;
    }
    if (result.status === 'rejected' && result.retry) return;
    // A duplicate after an uncertain end means that the first attempt had arrived.
    if (result.status === 'rejected' && result.reason === 13 && entry.uncertain) this.results.push({ id: item.id, result: { status: 'sent' } });
    this.#queue = this.#queue.filter((q) => q !== entry);
  }

  openIncoming(partner: OftpPartnerConfig, file: VirtualFileInfo, offeredRestart: number): OpenResult {
    const key = fileKey(file);
    if (this.received.some((r) => r.partnerId === partner.id && fileKey(r.file) === key)) {
      return { accept: false, reason: 13, text: 'Duplicate file', retry: false };
    }
    if (this.#open.has(key)) return { accept: false, reason: 99, text: 'The same file is being received in another session', retry: true };
    this.#open.add(key);

    const chunks: Uint8Array[] = [];
    let restart: FilePosition | undefined;
    const old = this.partial.get(key);
    if (old && offeredRestart > 0) {
      // The peer may offer less than what is here.
      restart = restartPosition(file, old, offeredRestart);
      chunks.push(old.slice(0, restart.bytes));
    }
    const sink: IncomingSink = {
      write: (chunk) => {
        chunks.push(chunk.slice());
      },
      commit: async (): Promise<CommitResult> => {
        const received = { partnerId: partner.id, file, content: new Uint8Array(Buffer.concat(chunks)) };
        this.received.push(received);
        this.partial.delete(key);
        this.#open.delete(key);
        const receipt = await this.#receiptFor(received);
        if (receipt) this.sendReceipt(partner.id, receipt);
        return { ok: true, requestTurn: receipt !== null };
      },
      abort: (keep) => {
        this.#open.delete(key);
        if (keep) this.partial.set(key, new Uint8Array(Buffer.concat(chunks)).slice(0, keep.bytes));
        else this.partial.delete(key);
      },
    };
    return { accept: true, sink, ...(restart && { restart }) };
  }

  receipt(partner: OftpPartnerConfig, receipt: OftpReceipt): void {
    this.receipts.push({ partnerId: partner.id, receipt });
  }
}
