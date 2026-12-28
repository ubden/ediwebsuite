/** What every part of the server works with. One object per running installation, so tests can run several. */
import { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkForm, formDefaults, keptSecret } from '@webedi/core';
import type { Field, Form, FormValues } from '@webedi/core';
import { SqliteDb } from './db.ts';
import type { Db } from './db.ts';
import { forms } from './forms/index.ts';
import { Secrets } from './secrets.ts';
import { UserError, errorText } from './texts.ts';
import type { ListenerState } from './transport/listeners.ts';
import type { UpdateOptions } from './updates.ts';

export interface Log { info(o: unknown, msg?: string): void; warn(o: unknown, msg?: string): void; error(o: unknown, msg?: string): void }
export const silentLog: Log = { info: () => undefined, warn: () => undefined, error: () => undefined };

export interface Company {
  name?: string; street?: string; zip?: string; city?: string; country?: string; vatId?: string; duns?: string; odetteId?: string;
  ediId?: string; ediQualifier?: string; labelAgency?: string; labelCompanyId?: string;
}

export type LiveEvent =
  | { type: 'message'; id: number } | { type: 'job' } | { type: 'connection'; id: number } | { type: 'call-off'; partnerId: number }
  | { type: 'update' } | { type: 'shipment'; id: number } | { type: 'invoice'; id: number } | { type: 'master' };

/** On a server, such as a container: other computers open the program, and whoever runs the server decides about ports and addresses. */
export interface ServerMode { host: string; /** The addresses people use. With https, something in front of the program takes care of it. */ addresses: URL[]; /** Asked for when the first account is made, so that a stranger is not faster. */ setupCode: string }

export interface Ctx {
  dataDir: string;
  db: Db;
  secrets: Secrets;
  log: Log;
  /** 'live' tells open browsers that something changed. */
  bus: EventEmitter<{ live: [LiveEvent] }>;
  now(): Date;
  /** Set while the ports for partners are open. */
  listeners?: () => ListenerState[];
  server?: ServerMode;
  /** Where phones and other computers open the program, and the certificate they have to trust first when it is our own. */
  devices?: { urls: string[]; root?: string };
  /** Starts the program again, when something runs it that can do so. */
  restart?: () => void;
  /** Where updates come from and how they get in place. Missing in tests, which then ask nobody. */
  updates?: UpdateOptions;
}

export function createContext(options: { dataDir: string; log?: Log; now?: () => Date; dpapi?: boolean; /** Instead of the file in the data folder. */ db?: Db }): Ctx {
  mkdirSync(join(options.dataDir, 'files'), { recursive: true });
  const bus = new EventEmitter<{ live: [LiveEvent] }>();
  bus.setMaxListeners(200);
  return {
    dataDir: options.dataDir, db: options.db ?? new SqliteDb(join(options.dataDir, 'webedi.db')), log: options.log ?? silentLog, bus,
    secrets: new Secrets(options.dataDir, options.dpapi === undefined ? {} : { dpapi: options.dpapi }), now: options.now ?? (() => new Date()),
  };
}

export const stamp = (ctx: Ctx): string => ctx.now().toISOString();
const two = (n: number): string => String(n).padStart(2, '0');
/** Date and time on the clock of this computer: business documents use local time. */
export function localNow(ctx: Ctx): { date: string; time: string } {
  const d = ctx.now();
  return { date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, time: `${two(d.getHours())}:${two(d.getMinutes())}` };
}

// ------------------------------------------------------------ settings

export function getSetting<T = FormValues>(ctx: Ctx, name: string): T {
  const row = ctx.db.get<{ data: string }>('SELECT data FROM settings WHERE name = ?', name);
  const form = forms[name];
  return { ...(form ? formDefaults(form) : {}), ...(row ? (JSON.parse(row.data) as object) : {}) } as T;
}
export function setSetting(ctx: Ctx, name: string, value: unknown): void {
  ctx.db.run('INSERT INTO settings (name, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at', name, JSON.stringify(value), stamp(ctx));
}
export const company = (ctx: Ctx): Company => getSetting<Company>(ctx, 'company');
/** Where partners reach our AS2 port, as far as the settings tell. */
export function ownAs2Url(ctx: Ctx): string | undefined {
  const n = getSetting<{ publicHost?: string; as2Listen?: boolean; as2Port: number; as2Tls?: boolean }>(ctx, 'network');
  return n.as2Listen && n.publicHost ? `${n.as2Tls ? 'https' : 'http'}://${n.publicHost}:${n.as2Port}/as2` : undefined;
}

// ------------------------------------------------------------ values with secrets

const isSecret = (f: Field): boolean => f.kind === 'secret' || f.kind === 'secret-area';

/** Checks values from the browser and encrypts the secrets. A secret that comes back unchanged keeps its old value. */
export function acceptValues(ctx: Ctx, form: Form, input: FormValues, old: FormValues = {}): FormValues {
  const { values, errors } = checkForm(form, input);
  if (Object.keys(errors).length > 0) throw new UserError('invalid', {}, 422, Object.fromEntries(Object.entries(errors).map(([k, e]) => [k, errorText(e.code, e.params)])));
  for (const f of form.fields) {
    if (!isSecret(f)) continue;
    const v = values[f.name];
    if (v === keptSecret) { if (old[f.name] === undefined) delete values[f.name]; else values[f.name] = old[f.name]; }
    else if (typeof v === 'string') values[f.name] = ctx.secrets.encrypt(v);
  }
  return values;
}
/** For the browser: secrets become dots. */
export const hideSecrets = (form: Form, values: FormValues): FormValues =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, form.fields.some((f) => f.name === k && isSecret(f)) ? keptSecret : v]));
export const openSecrets = (ctx: Ctx, form: Form, values: FormValues): FormValues =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, form.fields.some((f) => f.name === k && isSecret(f)) && typeof v === 'string' ? ctx.secrets.decrypt(v) : v]));

// ------------------------------------------------------------ audit

export interface Actor { name: string; userId?: number; role: 'admin' | 'operator' | 'viewer' }
export const system: Actor = { name: 'system', role: 'admin' };
export function audit(ctx: Ctx, actor: Actor, action: string, object?: string, id?: string | number, detail?: string): void {
  ctx.db.insert('audit', { at: stamp(ctx), user_name: actor.name, action, object, object_id: id === undefined ? undefined : String(id), detail });
}

// ------------------------------------------------------------ number ranges

/** Names of the built-in ranges. Partners can have own ones: `shipment:3`. */
export const defaultRanges: Record<string, { first: number; last: number; width: number; reset: 'never' | 'yearly' }> = {
  shipment: { first: 1, last: 99_999_999, width: 8, reset: 'never' },
  deliveryNote: { first: 80_000_001, last: 99_999_999, width: 8, reset: 'never' },
  invoice: { first: 90_000_001, last: 99_999_999, width: 8, reset: 'never' },
  serial: { first: 1, last: 999_999_999, width: 9, reset: 'never' },
  /** VDA transmission number per partner and message. */
  transmission: { first: 1, last: 99_999, width: 0, reset: 'never' },
  interchange: { first: 1, last: 99_999_999, width: 0, reset: 'never' },
};
interface RangeRow { name: string; prefix: string; next: number; first: number; last: number; width: number; reset: string; used_year: number | null }

/** Takes `count` numbers. Call it inside of a transaction together with what uses them. */
export function takeNumbers(ctx: Ctx, name: string, count = 1): string[] {
  const base = name.split(':')[0]!;
  let r = ctx.db.get<RangeRow>('SELECT * FROM ranges WHERE name = ?', name);
  if (!r) {
    const d = defaultRanges[base] ?? defaultRanges.interchange!;
    ctx.db.insert('ranges', { name, next: d.first, first: d.first, last: d.last, width: d.width, reset: d.reset });
    r = ctx.db.get<RangeRow>('SELECT * FROM ranges WHERE name = ?', name)!;
  }
  const year = ctx.now().getFullYear();
  let next = r.reset === 'yearly' && r.used_year !== null && r.used_year !== year ? r.first : r.next;
  // Transmission numbers wrap around, everything else must never repeat.
  if (base === 'transmission' && next + count - 1 > r.last) next = r.first;
  if (next + count - 1 > r.last) throw new UserError('range-empty', { name });
  ctx.db.run('UPDATE ranges SET next = ?, used_year = ? WHERE name = ?', next + count, year, name);
  return Array.from({ length: count }, (_, i) => r.prefix + String(next + i).padStart(r.width, '0'));
}
