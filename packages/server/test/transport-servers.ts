/** Small servers on this computer for the tests of the connections. */
import { createServer } from 'node:net';
import type { AddressInfo, Server, Socket } from 'node:net';
import { TLSSocket, createSecureContext } from 'node:tls';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { generateIdentity, toPem } from '@webedi/protocols';
import ssh2 from 'ssh2';
import type { AuthContext, Connection as SshConnection } from 'ssh2';
import { system } from '../src/context.ts';
import { createOutgoing } from '../src/messages.ts';
import type { MessageRow } from '../src/messages.ts';
import { wakeQueue } from '../src/queue.ts';
import type { World } from './helpers.ts';

export const sample = (name: string): Buffer => readFileSync(join(import.meta.dirname, '../../../samples', name));
export const listen = (s: Server): Promise<number> => new Promise((r) => { s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)); });
export const until = async (what: () => unknown): Promise<void> => { for (let i = 0; i < 400; i++) { if (await what()) return; await new Promise((r) => { setTimeout(r, 10); }); } throw new Error(`waited in vain: ${what.toString()}`); };

/** Everything a connection needs, without repeating the API in every test. */
export function hands(w: World) {
  const { ctx } = w.app;
  const h = {
    /** Only the test decides when something is fetched. Otherwise the timer of the queue does it as well now and then, just before or during `poll`. */
    async connection(values: Record<string, unknown>): Promise<number> {
      const id = (await w.admin.send('POST', '/api/master/connections', { active: true, ...values })).id as number;
      if (ctx.db.run('UPDATE connections SET next_poll_at = ? WHERE id = ? AND next_poll_at IS NULL', '2999-01-01T00:00:00.000Z', id) === 0) await w.app.idle(); // The timer was faster.
      return id;
    },
    async change(id: number, values: Record<string, unknown>): Promise<void> { const old = await w.admin.get(`/api/master/connections/${id}`); await w.admin.send('PUT', `/api/master/connections/${id}`, { ...old.data, ...values }); },
    async certificate(der: Uint8Array): Promise<number> {
      const known = ((await w.admin.get('/api/certificates')) as { id: number; sha256: string }[]).find((c) => c.sha256.replace(/\W/g, '').toLowerCase() === createHash('sha256').update(der).digest('hex')); if (known) return known.id;
      return (await w.admin.send('POST', '/api/certificates/import', { name: `cert ${Math.random()}`, kind: 'partner', file: Buffer.from(der).toString('base64') })).id as number;
    },
    async test(id: number): Promise<{ step: string; state: string; code: string; detail?: string; offer?: { field: string; value: string } }[]> { return await w.admin.send('POST', `/api/connections/${id}/test`, {}); },
    async poll(id: number): Promise<void> { await w.admin.send('POST', `/api/connections/${id}/poll`, {}); await w.app.idle(); },
    queue: (connectionId: number, bytes: Uint8Array, fileName: string, more: { type?: string; ref?: string } = {}): MessageRow => createOutgoing(ctx, system, { partner: undefined, format: 'edifact', connectionId, bytes, fileName, type: more.type ?? 'DESADV', title: 'test', ref: more.ref ?? '4711' }),
    async send(connectionId: number, bytes: Uint8Array, fileName: string, more: { type?: string; ref?: string } = {}): Promise<MessageRow> { const m = h.queue(connectionId, bytes, fileName, more); await w.app.idle(); return m; },
    /** As if the waiting time was over. */
    async again(): Promise<void> { ctx.db.run("UPDATE jobs SET run_at = ? WHERE status = 'waiting'", new Date(0).toISOString()); wakeQueue(ctx); await w.app.idle(); },
    job: (messageId: number) => { const j = ctx.db.get<{ id: number; status: string; attempts: number; last_error: string | null; data: string }>('SELECT * FROM jobs WHERE message_id = ? ORDER BY id DESC LIMIT 1', messageId)!; return { ...j, error: j.last_error ? (JSON.parse(j.last_error) as { code: string; detail: string }) : undefined, data: JSON.parse(j.data) as Record<string, unknown> }; },
    log: (id: number) => ctx.db.all<{ level: string; step: string; code: string; detail: string | null }>('SELECT level, step, code, detail FROM connection_log WHERE connection_id = ? ORDER BY id', id),
    codes: (id: number): string[] => h.log(id).map((x) => x.code),
    inbox: (id: number) => ctx.db.all<{ id: number; file_name: string; status: string; types: string; source: string; size: number }>("SELECT * FROM messages WHERE direction = 'in' AND connection_id = ? ORDER BY id", id),
    status: (messageId: number): string => ctx.db.get<{ status: string }>('SELECT status FROM messages WHERE id = ?', messageId)!.status,
    state: (id: number) => ctx.db.get<{ state: string; last_error: string | null }>('SELECT state, last_error FROM connections WHERE id = ?', id)!,
    /** Everywhere a secret could have been written in clear. */
    leaks: (secrets: string[]): string[] => {
      const all = JSON.stringify([ctx.db.all('SELECT * FROM connection_log'), ctx.db.all('SELECT * FROM jobs'), ctx.db.all('SELECT * FROM audit'), ctx.db.all('SELECT last_error, data FROM connections')]);
      return secrets.flatMap((s) => [s, Buffer.from(s).toString('base64')]).filter((s) => all.includes(s));
    },
  };
  return h;
}

export interface Tls { cert: string; key: string; der: Uint8Array }
export async function identity(options: { dnsNames?: string[]; ipAddresses?: string[]; validFrom?: Date; validTo?: Date } = {}): Promise<Tls> {
  const id = await generateIdentity({ subject: { cn: 'edi.example' }, validDays: 30, keyBits: 2048, ...options });
  return { der: id.cert, cert: toPem(id.cert), key: id.key.export({ type: 'pkcs8', format: 'pem' }).toString() };
}

// ------------------------------------------------------------ SFTP

export interface RemoteEntry { bytes: Buffer; mtime: number }
export interface SftpTest {
  port: number; files: Map<string, RemoteEntry>; dirs: Set<string>; put(path: string, bytes: Uint8Array): void;
  /** What clients tried: method and, for passwords, what they sent. */
  tries: { method: string; secret?: string }[]; connections: number; reads: string[]; fingerprints: Record<string, string>;
  rules: { password?: string | undefined; publicKey?: string | undefined; methods?: AuthContext['method'][] | undefined; bothNeeded?: boolean | undefined; onList?: ((dir: string) => void) | undefined; onWrite?: ((path: string, end: number, cut: () => void) => void) | undefined; onRename?: ((from: string, to: string, cut: () => void) => boolean) | undefined; forbidden?: string | undefined };
  close(): Promise<void>;
}
const code = ssh2.utils.sftp.STATUS_CODE;
const makeKey = (type: 'ed25519' | 'rsa' | 'ecdsa'): { private: string; public: string } => (type === 'rsa' ? ssh2.utils.generateKeyPairSync('rsa', { bits: 2048 }) : type === 'ecdsa' ? ssh2.utils.generateKeyPairSync('ecdsa', { bits: 256 }) : ssh2.utils.generateKeyPairSync('ed25519'));
/** ssh2 drops leading zero bytes of an Ed25519 key, so about 1 in 256 of the keys it makes cannot be read. Only the tests make keys with it. */
export function newKey(type: 'ed25519' | 'rsa' | 'ecdsa'): { private: string; public: string } {
  for (;;) { const k = makeKey(type); if (!(ssh2.utils.parseKey(k.public) instanceof Error) && !(ssh2.utils.parseKey(k.private) instanceof Error)) return k; }
}
const blob = (key: string): Buffer => { const k = ssh2.utils.parseKey(key); if (k instanceof Error) throw k; return (Array.isArray(k) ? k[0]! : k).getPublicSSH(); };

export async function sftpServer(hostKeys: ('ed25519' | 'rsa' | 'ecdsa')[] = ['ed25519'], port = 0): Promise<SftpTest> {
  const keys = hostKeys.map((t) => [t, newKey(t)] as const); const clients = new Set<SshConnection>();
  const t: SftpTest = {
    port: 0, files: new Map(), dirs: new Set(['/', '/in', '/out']), tries: [], connections: 0, reads: [], rules: {},
    fingerprints: Object.fromEntries(keys.map(([type, k]) => [type, `SHA256:${createHash('sha256').update(blob(k.public)).digest('base64').replace(/=+$/, '')}`])),
    put(path, bytes) { t.files.set(path, { bytes: Buffer.from(bytes), mtime: Math.floor(Date.now() / 1000) }); },
    close: async () => { for (const c of clients) c.end(); await new Promise<void>((r) => { server.close(() => r()); }); },
  };
  const server = new ssh2.Server({ hostKeys: keys.map(([, k]) => k.private) }, (client) => {
    t.connections++; clients.add(client);
    client.on('error', () => undefined).on('close', () => { clients.delete(client); });
    let done = 0;
    client.on('authentication', (a) => {
      const methods = t.rules.methods ?? ['password', 'publickey']; const no = (): void => a.reject(methods);
      const ok = (): void => { if (t.rules.bothNeeded && ++done < 2) a.reject(methods, true); else a.accept(); };
      if (a.method === 'publickey' && !a.signature) { if (t.rules.publicKey && a.key.data.equals(blob(t.rules.publicKey))) a.accept(); else { t.tries.push({ method: a.method }); no(); } return; }
      t.tries.push({ method: a.method, ...(a.method === 'password' ? { secret: a.password } : {}) });
      if (!methods.includes(a.method)) no();
      else if (a.method === 'password') { if (a.password === t.rules.password) ok(); else no(); }
      else if (a.method === 'publickey') { if (t.rules.publicKey && a.key.data.equals(blob(t.rules.publicKey))) ok(); else no(); }
      else if (a.method === 'keyboard-interactive') a.prompt([{ prompt: 'Password: ', echo: false }], (answers) => { t.tries.push({ method: 'answer', secret: answers[0]! }); if (answers[0] === t.rules.password) ok(); else no(); });
      else no();
    });
    client.on('ready', () => client.on('session', (accept) => accept().on('sftp', (acceptSftp) => {
      const s = acceptSftp(); const handles = new Map<number, { path: string; listed?: boolean; write?: Buffer[] }>(); let next = 0;
      const cut = (): void => { (client as unknown as { _sock: Socket })._sock.destroy(); };
      const clean = (p: string): string => (p === '.' || p === '' ? '/' : p.length > 1 ? p.replace(/\/+$/, '') : p);
      const attrs = (p: string) => { const f = t.files.get(p); return f ? { mode: 0o100644, uid: 0, gid: 0, size: f.bytes.length, atime: f.mtime, mtime: f.mtime } : { mode: 0o040755, uid: 0, gid: 0, size: 0, atime: 1, mtime: 1 }; };
      const stat = (id: number, path: string): void => { const p = clean(path); if (t.files.has(p) || t.dirs.has(p)) s.attrs(id, attrs(p)); else s.status(id, code.NO_SUCH_FILE); };
      const give = (id: number, h: { path: string; listed?: boolean; write?: Buffer[] }): void => { handles.set(next, h); const b = Buffer.alloc(4); b.writeUInt32BE(next++); s.handle(id, b); };
      const of = (h: Buffer) => handles.get(h.readUInt32BE(0))!; const parent = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/';
      s.on('REALPATH', (id, path) => { s.name(id, [{ filename: clean(path), longname: clean(path), attrs: attrs('/') }]); });
      s.on('STAT', stat).on('LSTAT', stat).on('SETSTAT', (id) => { s.status(id, code.OK); }).on('FSETSTAT', (id) => { s.status(id, code.OK); }).on('FSTAT', (id, h) => { s.attrs(id, attrs(of(h).path)); });
      s.on('OPENDIR', (id, path) => { const p = clean(path); if (p === t.rules.forbidden) s.status(id, code.PERMISSION_DENIED); else if (!t.dirs.has(p)) s.status(id, code.NO_SUCH_FILE); else give(id, { path: p }); });
      s.on('READDIR', (id, h) => {
        const d = of(h);
        if (d.listed) { s.status(id, code.EOF); return; }
        d.listed = true; t.rules.onList?.(d.path);
        const names = [...[...t.dirs].filter((x) => x !== '/' && parent(x) === d.path).map((x) => ['d', x] as const), ...[...t.files.keys()].filter((x) => parent(x) === d.path).map((x) => [x.endsWith('.lnk') ? 'l' : '-', x] as const)];
        s.name(id, names.map(([type, x]) => { const n = x.slice(x.lastIndexOf('/') + 1); return { filename: n, longname: `${type}rw-r--r-- 1 u g 1 Jan 1 00:00 ${n}`, attrs: attrs(x) }; }));
      });
      s.on('OPEN', (id, path, flags) => {
        if (flags & 2) { if (!t.dirs.has(parent(path))) s.status(id, code.NO_SUCH_FILE); else if (parent(path) === t.rules.forbidden) s.status(id, code.PERMISSION_DENIED); else { t.put(path, Buffer.alloc(0)); give(id, { path, write: [] }); } }
        else if (t.files.has(path)) { t.reads.push(path); give(id, { path }); } else s.status(id, code.NO_SUCH_FILE);
      });
      s.on('READ', (id, h, at, length) => { const b = t.files.get(of(h).path)!.bytes; if (at >= b.length) s.status(id, code.EOF); else s.data(id, b.subarray(at, at + length)); });
      s.on('WRITE', (id, h, at, data) => {
        const { path } = of(h); const f = t.files.get(path)!; const end = at + data.length;
        const all = Buffer.alloc(Math.max(f.bytes.length, end)); f.bytes.copy(all); data.copy(all, at); f.bytes = all;
        let gone = false; t.rules.onWrite?.(path, end, () => { gone = true; cut(); }); if (!gone) s.status(id, code.OK);
      });
      s.on('CLOSE', (id, h) => { handles.delete(h.readUInt32BE(0)); s.status(id, code.OK); });
      s.on('REMOVE', (id, path) => { s.status(id, parent(path) === t.rules.forbidden ? code.PERMISSION_DENIED : t.files.delete(path) ? code.OK : code.NO_SUCH_FILE); });
      s.on('RENAME', (id, from, to) => {
        // Like OpenSSH: never over an existing file.
        if (t.rules.onRename?.(from, to, cut) === false) return;
        if (!t.files.has(from)) { s.status(id, code.NO_SUCH_FILE); return; }
        if (t.files.has(to)) { s.status(id, code.FAILURE); return; }
        t.files.set(to, t.files.get(from)!); t.files.delete(from); s.status(id, code.OK);
      });
      s.on('MKDIR', (id, path) => { t.dirs.add(clean(path)); s.status(id, code.OK); });
    })));
  });
  t.port = await new Promise((r) => { server.listen(port, '127.0.0.1', () => r((server.address() as AddressInfo).port)); });
  return t;
}

// ------------------------------------------------------------ FTP

export interface FtpTest {
  port: number; files: Map<string, RemoteEntry>; commands: string[]; reads: string[]; /** The passwords as they came. */ tries: string[];
  rules: { onStore?: (path: string, size: number, cut: () => void) => void; onList?: () => void; noSize?: boolean }; put(path: string, bytes: Uint8Array): void; close(): Promise<void>;
}
/** With `dir` the files are in that folder on disk, and the listing is the old one of `ls`: only minutes, no exact dates. Without `password` every password is right. */
export interface FtpOptions { dir?: string | undefined; password?: string | undefined; tls?: Tls | undefined; implicit?: boolean | undefined }

interface Files { stat(path: string): { dir: boolean; size: number; mtime: number } | undefined; names(dir: string): string[]; read(path: string): Buffer; write(path: string, bytes: Buffer): void; append(path: string, bytes: Buffer): void; rename(from: string, to: string): void; remove(path: string): void; makeDir(path: string): void }
const parent = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/';
function inMemory(files: FtpTest['files'], put: FtpTest['put']): Files {
  const dirs = new Set(['/', '/in', '/out', '/home']);
  return {
    stat(path) { const f = files.get(path); return f ? { dir: false, size: f.bytes.length, mtime: f.mtime } : dirs.has(path) ? { dir: true, size: 0, mtime: 0 } : undefined; },
    names: (dir) => [...files.keys()].filter((p) => parent(p) === dir).map((p) => posix.basename(p)), read: (path) => files.get(path)!.bytes, write: put,
    append(path, bytes) { const f = files.get(path)!; f.bytes = Buffer.concat([f.bytes, bytes]); }, rename(from, to) { files.set(to, files.get(from)!); files.delete(from); }, remove: (path) => { files.delete(path); }, makeDir: (path) => { dirs.add(path); },
  };
}
function onDisk(root: string): Files {
  const at = (path: string): string => join(root, path);
  return {
    stat(path) { const s = statSync(at(path), { throwIfNoEntry: false }); return s && { dir: s.isDirectory(), size: s.size, mtime: Math.floor(s.mtimeMs / 1000) }; },
    names: (dir) => readdirSync(at(dir)), read: (path) => readFileSync(at(path)), write: (path, bytes) => { writeFileSync(at(path), bytes); }, append: (path, bytes) => { appendFileSync(at(path), bytes); },
    rename: (from, to) => { renameSync(at(from), at(to)); }, remove: (path) => { rmSync(at(path)); }, makeDir: (path) => { mkdirSync(at(path)); },
  };
}

/** FTP, on request with TLS from the start (`implicit`) or after AUTH TLS. It wants a sign-in first, and with TLS also encrypted data connections. */
export async function ftpServer(options: FtpOptions = {}): Promise<FtpTest> {
  const { dir, password, tls, implicit = false } = options; const sockets = new Set<Socket>();
  const t: FtpTest = {
    port: 0, files: new Map(), commands: [], reads: [], tries: [], rules: {}, put(path, bytes) { t.files.set(path, { bytes: Buffer.from(bytes), mtime: Math.floor(Date.now() / 1000) }); },
    close: async () => { for (const s of sockets) s.destroy(); await new Promise<void>((r) => { server.close(() => r()); }); },
  };
  const store = dir === undefined ? inMemory(t.files, t.put) : onDisk(dir);
  const keep = <S extends Socket>(s: S): S => { sockets.add(s); s.on('close', () => sockets.delete(s)).on('error', () => undefined); return s; };
  const context = tls && createSecureContext(tls); const secure = (raw: Socket): Socket => keep(new TLSSocket(raw, { isServer: true, secureContext: context! }));
  const stamp = (mtime: number): string => new Date(mtime * 1000).toISOString().replace(/\D/g, '').slice(0, 14);
  /** As `ls -l`: the time for the last months, the year for everything older. */
  const line = (name: string, f: { dir: boolean; size: number; mtime: number }): string => {
    const [, day, month, year, time] = new Date(f.mtime * 1000).toUTCString().split(' '); const recent = Date.now() - f.mtime * 1000 < 180 * 86_400_000;
    return `${f.dir ? 'd' : '-'}rw-r--r-- 1 edi edi ${String(f.size).padStart(12)} ${month} ${day} ${recent ? time!.slice(0, 5) : ` ${year}`} ${name}\r\n`;
  };
  const server = createServer((raw) => {
    keep(raw); let c = implicit ? secure(raw) : raw; let encrypted = implicit; let hidden = false; let signedIn = false;
    let cwd = dir === undefined ? '/home' : '/'; let from = ''; let data: Promise<Socket> | undefined; let rest = '';
    const say = (x: string): void => { if (!c.destroyed) c.write(`${x}\r\n`); };
    const transfer = (use: (d: Socket) => void): void => { say('150 go'); void data?.then(use); };
    const hear = (b: Buffer): void => { rest += b.toString('utf8'); const lines = rest.split('\r\n'); rest = lines.pop()!; lines.forEach(command); };
    c.on('data', hear); say('220 hello');
    function command(text: string): void {
      const at = text.indexOf(' '); const [name, arg] = at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)]; const path = posix.resolve(cwd, arg); const f = store.stat(path); const file = f?.dir === false ? f : undefined;
      t.commands.push(name === 'PASS' ? name : text);
      if (!signedIn && !['AUTH', 'USER', 'PASS', 'FEAT', 'OPTS', 'PBSZ', 'PROT'].includes(name)) { say('530 sign in first'); return; }
      switch (name) {
        case 'AUTH': if (!tls || encrypted) say('502 no'); else { say('234 go'); c.off('data', hear); rest = ''; encrypted = true; c = secure(c); c.on('data', hear); } break;
        case 'PROT': if (encrypted && arg === 'P') { hidden = true; say('200 ok'); } else say('536 no'); break;
        case 'USER': say('331 password'); break;
        case 'PASS': t.tries.push(arg); signedIn = password === undefined || arg === password; say(signedIn ? '230 in' : `530 Login incorrect for ${arg}`); break;
        case 'PWD': say(`257 "${cwd}" is here`); break;
        case 'FEAT': say(`211-Features\r\n${dir === undefined ? ' MLST size*;modify*;type*;\r\n' : ''} SIZE\r\n MDTM\r\n211 End`); break;
        case 'CWD': if (f?.dir) { cwd = path; say('250 ok'); } else say('550 Failed to change directory.'); break;
        case 'MKD': if (f) say('550 there already'); else { store.makeDir(path); say(`257 "${path}"`); } break;
        case 'EPSV': if (encrypted && !hidden) say('522 PROT P first'); else data = new Promise((r) => { const d = createServer((s) => { d.close(); r(hidden ? secure(keep(s)) : keep(s)); }); void listen(d).then((port) => say(`229 Entering (|||${port}|)`)); }); break;
        case 'MLSD': if (dir !== undefined) { say('500 unknown'); break; }
          t.rules.onList?.(); transfer((d) => { d.end(store.names(cwd).map((x) => { const s = store.stat(posix.join(cwd, x))!; return `type=file;size=${s.size};modify=${stamp(s.mtime)}; ${x}\r\n`; }).concat('type=dir;modify=20200101000000; sub\r\n').join('')); say('226 done'); }); break;
        case 'LIST': transfer((d) => { d.end(store.names(cwd).map((x) => line(x, store.stat(posix.join(cwd, x))!)).join('')); say('226 done'); }); break;
        case 'SIZE': if (t.rules.noSize) say('502 unknown'); else say(file ? `213 ${file.size}` : '550 Could not get file size.'); break;
        case 'MDTM': say(file ? `213 ${stamp(file.mtime)}` : '550 no such file'); break;
        case 'RETR': if (!file) say('550 no such file'); else { t.reads.push(path); transfer((d) => { d.end(store.read(path)); say('226 done'); }); } break;
        case 'STOR': if (!store.stat(parent(path))?.dir) say('553 Could not create file.'); else transfer((d) => {
          let size = 0; let gone = false; store.write(path, Buffer.alloc(0));
          d.on('data', (x: Buffer) => { store.append(path, x); size += x.length; t.rules.onStore?.(path, size, () => { gone = true; c.destroy(); d.destroy(); }); }).on('end', () => { d.end(); if (!gone) say('226 stored'); });
        }); break;
        case 'RNFR': from = path; say(f ? '350 and?' : '550 no such file'); break;
        case 'RNTO': store.rename(from, path); say('250 ok'); break;
        case 'DELE': if (file) store.remove(path); say(file ? '250 ok' : '550 no such file'); break;
        default: say(['TYPE', 'STRU', 'OPTS', 'PBSZ'].includes(name!) ? '200 ok' : '500 unknown');
      }
    }
  });
  t.port = await listen(server);
  return t;
}

// ------------------------------------------------------------ IMAP

export interface ImapMail { uid: number; seen: boolean; source: Buffer }
export interface ImapTest { port: number; mails: ImapMail[]; password: string; tries: string[]; /** Every FETCH as it came. */ fetches: string[]; commands: string[]; mailboxes: string[]; rules: { starttls?: boolean; cutOnStore?: boolean; structure?: (m: ImapMail) => string }; add(source: string | Buffer): ImapMail; close(): Promise<void> }

const q = (s: string | undefined): string => (s === undefined ? 'NIL' : `"${s.replace(/[\\"]/g, '\\$&')}"`);
const headersOf = (b: Buffer): { head: Buffer; body: Buffer; get(name: string): string | undefined } => {
  const at = b.indexOf('\r\n\r\n'); const head = b.subarray(0, at + 4); const text = head.toString('utf8').replace(/\r\n[ \t]+/g, ' ');
  return { head, body: b.subarray(at + 4), get: (name) => new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(text)?.[1]?.trim() };
};
interface Node { type: string; params: [string, string][]; disposition?: string; encoding: string; head: Buffer; body: Buffer; children: Node[] }
const parameters = (v: string): [string, string][] => [...v.matchAll(/;\s*([\w-]+)=(?:"([^"]*)"|([^;\s]+))/g)].map((m) => [m[1]!.toLowerCase(), m[2] ?? m[3]!]);
/** Enough of MIME to describe the mails of these tests. */
function mime(b: Buffer): Node {
  const h = headersOf(b); const type = h.get('Content-Type') ?? 'text/plain'; const params = parameters(type); const boundary = params.find(([k]) => k === 'boundary')?.[1]; const children: Node[] = [];
  if (boundary) for (const part of h.body.toString('latin1').split(new RegExp(`(?:^|\r\n)--${boundary.replace(/[^\w]/g, '\\$&')}(?:--)?[ \t]*(?:\r\n|$)`)).slice(1, -1)) children.push(mime(Buffer.from(part, 'latin1')));
  const disposition = h.get('Content-Disposition');
  return { type: type.split(';')[0]!.trim().toLowerCase(), params, ...(disposition ? { disposition } : {}), encoding: h.get('Content-Transfer-Encoding') ?? '7bit', head: h.head, body: h.body, children };
}
function structure(n: Node): string {
  const [type, sub] = n.type.split('/') as [string, string]; const list = (p: [string, string][]): string => (p.length === 0 ? 'NIL' : `(${p.map(([k, v]) => `${q(k)} ${q(v)}`).join(' ')})`);
  const disposition = n.disposition ? `(${q(n.disposition.split(';')[0]!.trim())} ${list(parameters(n.disposition))})` : 'NIL';
  if (n.children.length > 0) return `(${n.children.map(structure).join('')} ${q(sub)} ${list(n.params)} ${disposition} NIL NIL)`;
  return `(${q(type)} ${q(sub)} ${list(n.params)} NIL NIL ${q(n.encoding)} ${n.body.length}${type === 'text' ? ' 1' : ''} NIL ${disposition} NIL NIL)`;
}

export async function imapServer(tls?: Tls, implicit = false): Promise<ImapTest> {
  const sockets = new Set<Socket>();
  const t: ImapTest = {
    port: 0, mails: [], password: 'x', tries: [], fetches: [], commands: [], mailboxes: ['INBOX'], rules: {},
    add(source) { const m = { uid: 100 + t.mails.length, seen: false, source: Buffer.from(source) }; t.mails.push(m); return m; },
    close: async () => { for (const s of sockets) s.destroy(); await new Promise<void>((r) => { server.close(() => r()); }); },
  };
  const secure = (raw: Socket): TLSSocket => new TLSSocket(raw, { isServer: true, secureContext: createSecureContext(tls!) });
  function serve(first: Socket, greet: boolean): void {
    const socket = first; let buffer = Buffer.alloc(0); let encrypted = !greet || implicit;
    const say = (...parts: (string | Buffer)[]): void => { if (!socket.destroyed) socket.write(Buffer.concat(parts.map((p) => Buffer.from(p)))); };
    const capabilities = (): string => `IMAP4rev1${tls && !encrypted ? ' STARTTLS' : ''}`;
    socket.on('error', () => undefined);
    if (greet) say(`* OK [CAPABILITY ${capabilities()}] ready\r\n`);
    const data = (b: Buffer): void => {
      buffer = Buffer.concat([buffer, b]);
      for (let at = buffer.indexOf('\r\n'); at >= 0; at = buffer.indexOf('\r\n')) { const line = buffer.subarray(0, at).toString('utf8'); buffer = buffer.subarray(at + 2); if (command(line)) return; }
    };
    const unquote = (s: string): string => (s.startsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s);
    /** True when the socket belongs to somebody else from now on. */
    function command(line: string): boolean {
      const [, tag = '*', name = '', rest = ''] = /^(\S+) (?:UID )?(\S+) ?(.*)$/.exec(line) ?? []; const ok = (): void => say(`${tag} OK done\r\n`);
      t.commands.push(name === 'LOGIN' ? 'LOGIN' : line.slice(tag.length + 1));
      switch (name.toUpperCase()) {
        case 'CAPABILITY': say(`* CAPABILITY ${capabilities()}\r\n`); ok(); return false;
        case 'STARTTLS': {
          if (!tls || encrypted) { say(`${tag} BAD no\r\n`); return false; }
          ok(); encrypted = true; socket.off('data', data); serve(secure(socket), false); return true;
        }
        case 'LOGIN': {
          const [, , secret = ''] = (/^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/.exec(rest) ?? []).map(unquote); t.tries.push(secret);
          say(secret === t.password ? `${tag} OK [CAPABILITY ${capabilities()}] in\r\n` : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials for ${secret}\r\n`); return false;
        }
        case 'LIST': { const n = unquote(rest.split(' ').at(-1)!); for (const m of t.mailboxes) if (n === m || n === '*') say(`* LIST (\\HasNoChildren) "/" ${q(m)}\r\n`); ok(); return false; }
        case 'SELECT': case 'EXAMINE':
          if (!t.mailboxes.includes(unquote(rest))) { say(`${tag} NO no such mailbox\r\n`); return false; }
          say(`* FLAGS (\\Seen)\r\n* ${t.mails.length} EXISTS\r\n* 0 RECENT\r\n* OK [PERMANENTFLAGS (\\Seen)] x\r\n* OK [UIDVALIDITY 7] x\r\n* OK [UIDNEXT ${100 + t.mails.length}] x\r\n${tag} OK [READ-WRITE] done\r\n`); return false;
        case 'SEARCH': say(`* SEARCH${t.mails.filter((m) => !m.seen).map((m) => ` ${m.uid}`).join('')}\r\n`); ok(); return false;
        case 'STORE': {
          if (t.rules.cutOnStore) { socket.destroy(); return true; }
          for (const m of chosen(rest)) if (/\+FLAGS.*\\Seen/i.test(rest)) m.seen = true;
          ok(); return false;
        }
        case 'FETCH': t.fetches.push(rest); for (const m of chosen(rest)) answer(m, rest); ok(); return false;
        case 'LOGOUT': say('* BYE\r\n'); ok(); socket.end(); return true;
        default: if (['NOOP', 'CLOSE', 'UNSELECT', 'ID', 'ENABLE'].includes(name.toUpperCase())) ok(); else say(`${tag} BAD unknown\r\n`); return false;
      }
    }
    const chosen = (rest: string): ImapMail[] => { const wanted = rest.split(' ')[0]!.split(',').flatMap((x) => { const [a, b = a] = x.split(':'); return [[Number(a), Number(b)] as const]; }); return t.mails.filter((m) => wanted.some(([a, b]) => m.uid >= a && m.uid <= b)); };
    function answer(m: ImapMail, rest: string): void {
      const root = mime(m.source); const h = headersOf(m.source); const out: Buffer[] = []; const literal = (label: string, b: Buffer): void => { out.push(Buffer.from(` ${label} {${b.length}}\r\n`), b); };
      out.push(Buffer.from(`* ${t.mails.indexOf(m) + 1} FETCH (UID ${m.uid}`));
      if (/RFC822\.SIZE/.test(rest)) out.push(Buffer.from(` RFC822.SIZE ${m.source.length}`));
      if (/ENVELOPE/.test(rest)) { const a = /<?([^\s<>@]+)@([^\s<>]+?)>?$/.exec(h.get('From') ?? ''); const from = a ? `((NIL NIL ${q(a[1])} ${q(a[2])}))` : 'NIL'; out.push(Buffer.from(` ENVELOPE (NIL ${q(h.get('Subject'))} ${from} ${from} ${from} NIL NIL NIL NIL ${q(h.get('Message-ID'))})`)); }
      if (/BODYSTRUCTURE/.test(rest)) out.push(Buffer.from(` BODYSTRUCTURE ${t.rules.structure?.(m) ?? structure(root)}`));
      for (const [, part = ''] of rest.matchAll(/BODY\.PEEK\[([^\]]*)\]/g)) {
        if (part === '') { literal('BODY[]', m.source); continue; }
        const [, numbers = '', kind] = /^([\d.]+?)(?:\.(MIME))?$/i.exec(part)!; const n = numbers.split('.').reduce<Node | undefined>((x, i) => x?.children[Number(i) - 1], root);
        if (n) literal(`BODY[${part}]`, kind ? n.head : n.body);
      }
      say(...out, ')\r\n');
    }
    socket.on('data', data);
  }
  const server = createServer((raw) => { sockets.add(raw); raw.on('close', () => sockets.delete(raw)); raw.on('error', () => undefined); if (implicit) serve(secure(raw), true); else serve(raw, true); });
  t.port = await listen(server);
  return t;
}
