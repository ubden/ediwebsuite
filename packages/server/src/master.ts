/** Master data: partners, plants, packagings and parts share the same few operations. */
import { formDefaults, keptSecret } from '@webedi/core';
import type { Form, FormValues, L10n } from '@webedi/core';
import { acceptValues, audit, hideSecrets, stamp } from './context.ts';
import type { Actor, Ctx } from './context.ts';
import { connectionForms, packagingForm, partForm, partnerForm, plantForm } from './forms/index.ts';
import type { ConnectionKind } from './forms/index.ts';
import { UserError } from './texts.ts';

export type MasterTable = 'partners' | 'plants' | 'packagings' | 'parts' | 'connections';
export interface Stored<T> { id: number; created_at: string; updated_at: string; data: T }

export interface Partner {
  name: string; role: 'customer' | 'carrier' | 'supplier'; active?: boolean; street?: string; zip?: string; city?: string; country?: string; vatId?: string; contact?: string; notes?: string;
  customerId?: string; supplierNo?: string; duns?: string; ediIds?: string[];
  asnFormat?: 'none' | '4913' | 'desadv-96A' | 'desadv-07A' | 'desadv-20B' | 'x12-856'; invoiceFormat?: 'none' | 'invoic-96A' | 'invoic-07A' | 'x12-810'; connectionId?: number; test?: boolean; sendContrl?: boolean;
  charset?: string; fileName?: string; lineBreaks?: boolean; ownEdiId?: string; ownEdiQualifier?: string; partnerEdiId?: string; partnerEdiQualifier?: string; desadvSubset?: string; invoicSubset?: string;
  unloadingLoc?: string; pointOfUseLoc?: string; application?: string; ackRequested?: boolean; una?: boolean; weekRule?: 'iso' | 'first-jan';
  x12Version?: string; x12Hierarchy?: 'load' | 'pack'; x12Piece?: 'PC' | 'EA'; x12Cumulative?: boolean; x12Separators?: string; x12OwnGroupId?: string; x12PartnerGroupId?: string;
  needsUnloadingPoint?: boolean; needsOrderNo?: boolean; needsTruckPlate?: boolean; needsTrailerPlate?: boolean; needsCarrierId?: boolean; needsLicencePlate?: boolean; knownPackagingOnly?: boolean;
  supplierNoLength?: number; shipmentNoLength?: number; deliveryNoteNoLength?: number; boxTemplate?: string; palletTemplate?: string; firmDays?: number; materialDays?: number;
  /** Id of the preset it was made from. */
  preset?: string;
}
export interface Plant { partnerId: number; code: string; name: string; street?: string; zip?: string; city?: string; country?: string; unloadingPoints?: string[]; supplierNo?: string; shipToId?: string; transitHours?: number; incoterm?: string; freightTerms?: string; carrierId?: number }
export interface Packaging { name: string; type: 'box' | 'pallet' | 'rack' | 'lid' | 'insert'; customerCode: string; supplierCode?: string; partnerId?: number; owner?: 'customer' | 'supplier' | 'third' | 'one-way'; tareKg?: number; lengthMm?: number; widthMm?: number; heightMm?: number }
export interface Part {
  partnerId: number; plant?: string; customerPart: string; supplierPart?: string; description?: string; unit?: string; netWeightG?: number; orderNo?: string; changeLevel?: string;
  boxId?: number; perBox?: number; palletId?: number; boxesPerPallet?: number; lidId?: number;
  price?: number; priceBasis?: number; currency?: string; taxRate?: number; taxCategory?: string; originCountry?: string; hsCode?: string;
}
export type Connection = FormValues & { name: string; kind: ConnectionKind; partnerId?: number; active?: boolean };
export interface MasterTypes { partners: Partner; plants: Plant; packagings: Packaging; parts: Part; connections: Connection }

const tableForms: Record<Exclude<MasterTable, 'connections'>, Form> = { partners: partnerForm, plants: plantForm, packagings: packagingForm, parts: partForm };
export function formFor(table: MasterTable, data: FormValues): Form {
  if (table !== 'connections') return tableForms[table];
  const f = connectionForms[data.kind as ConnectionKind];
  if (!f) throw new UserError('bad-request', { detail: 'kind' });
  return f;
}

const order: Record<MasterTable, string> = { partners: 'lower(name)', plants: 'partner_id, code', packagings: 'code NULLS FIRST', parts: 'partner_id, customer_part', connections: 'lower(name)' };
type RawRow = { id: number; data: string; created_at: string; updated_at: string };
const parse = <T>(r: RawRow): Stored<T> => ({ ...r, data: JSON.parse(r.data) as T });

/** Rows as stored: secrets are still encrypted. */
export const rowsOf = <T extends MasterTable>(ctx: Ctx, table: T, where = '1 = 1', ...params: (string | number)[]): Stored<MasterTypes[T]>[] =>
  ctx.db.all<RawRow>(`SELECT id, data, created_at, updated_at FROM ${table} WHERE ${where} ORDER BY ${order[table]}`, ...params).map((r) => parse<MasterTypes[T]>(r));
export const rowOf = <T extends MasterTable>(ctx: Ctx, table: T, id: number | undefined): Stored<MasterTypes[T]> | undefined => {
  const r = id === undefined ? undefined : ctx.db.get<RawRow>(`SELECT id, data, created_at, updated_at FROM ${table} WHERE id = ?`, id);
  return r && parse<MasterTypes[T]>(r);
};
export function needRow<T extends MasterTable>(ctx: Ctx, table: T, id: number | undefined): Stored<MasterTypes[T]> {
  const r = rowOf(ctx, table, id);
  if (!r) throw new UserError('not-found', {}, 404);
  return r;
}
/** Same row for the browser. */
export const shown = <T extends MasterTable>(table: T, r: Stored<MasterTypes[T]>): Stored<FormValues> => {
  const data = r.data as unknown as FormValues;
  const extra = table === 'connections' ? { kind: data.kind } : 'preset' in data ? { preset: data.preset } : {};
  return { ...r, data: { ...hideSecrets(formFor(table, data), data), ...extra } };
};

const field = (name: string, t: L10n): Record<string, L10n> => ({ [name]: t });
const taken: L10n = { tr: 'Bu değer zaten kullanılıyor.', en: 'This value is already in use.', de: 'Dieser Wert ist bereits vergeben.' };
const keyField: Record<MasterTable, string> = { partners: 'name', plants: 'code', packagings: 'customerCode', parts: 'customerPart', connections: 'name' };

export function saveRow<T extends MasterTable>(ctx: Ctx, actor: Actor, table: T, id: number | undefined, input: FormValues): Stored<MasterTypes[T]> {
  const old = id === undefined ? undefined : (needRow(ctx, table, id).data as unknown as FormValues);
  const kind = old?.kind ?? input.kind;
  const form = formFor(table, { kind });
  // What a new record leaves out gets its default, so that a caller of the API ends up with the same record as the form.
  const values = acceptValues(ctx, form, old ? input : { ...formDefaults(form), ...input }, old);
  if (table === 'connections') values.kind = kind;
  const preset = input.preset ?? old?.preset;
  if (table === 'partners' && typeof preset === 'string') values.preset = preset;
  const row = { data: JSON.stringify(values), updated_at: stamp(ctx) };
  try {
    // As a step of its own: a refused row must not end the transaction around it.
    id = ctx.db.tx(() => { if (id === undefined) return ctx.db.insert(table, { ...row, created_at: row.updated_at }); ctx.db.update(table, id, row); return id; });
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new UserError('exists', {}, 409, field(keyField[table], taken));
    throw e;
  }
  audit(ctx, actor, old ? 'change' : 'create', table, id, changes(form, old ?? {}, values));
  ctx.bus.emit('live', table === 'connections' ? { type: 'connection', id } : { type: 'master' });
  return needRow(ctx, table, id);
}
/** Names of the changed fields with old and new value, secrets without. */
function changes(form: Form, old: FormValues, next: FormValues): string {
  const list = form.fields.filter((f) => JSON.stringify(old[f.name]) !== JSON.stringify(next[f.name])).map((f) =>
    f.kind.startsWith('secret') ? `${f.name}: ${keptSecret}` : `${f.name}: ${JSON.stringify(old[f.name] ?? null)} -> ${JSON.stringify(next[f.name] ?? null)}`);
  return list.join('; ').slice(0, 4000);
}
export function deleteRow(ctx: Ctx, actor: Actor, table: MasterTable, id: number): void {
  const r = needRow(ctx, table, id);
  if (table === 'partners' && ctx.db.get('SELECT 1 FROM shipments WHERE partner_id = ? UNION SELECT 1 FROM invoices WHERE partner_id = ? UNION SELECT 1 FROM call_offs WHERE partner_id = ? LIMIT 1', id, id, id)) throw new UserError('in-use', {}, 409);
  ctx.db.run(`DELETE FROM ${table} WHERE id = ?`, id);
  audit(ctx, actor, 'delete', table, id, String((r.data as unknown as FormValues)[keyField[table]] ?? ''));
  ctx.bus.emit('live', table === 'connections' ? { type: 'connection', id } : { type: 'master' });
}

const plain = (s: string | undefined): string => (s ?? '').trim();
/** Finds the partner by any name it uses for itself in a file. */
export function findPartner(ctx: Ctx, ids: readonly (string | undefined)[]): Stored<Partner> | undefined {
  const partners = rowsOf(ctx, 'partners').filter((p) => p.data.active !== false);
  const names = (p: Partner): string[] => [p.customerId, p.partnerEdiId, p.duns, ...(p.ediIds ?? [])].map(plain).filter((x) => x !== '');
  const wanted = ids.map(plain).filter((x) => x !== '');
  for (const id of wanted) { const hit = partners.find((p) => names(p.data).includes(id)); if (hit) return hit; }
  // VDA numbers are often padded with zeros in one place and not in the other.
  const bare = (s: string): string => s.replace(/^0+/, '');
  for (const id of wanted.map(bare).filter((x) => x.length > 2)) { const hit = partners.find((p) => names(p.data).some((n) => bare(n) === id)); if (hit) return hit; }
  return undefined;
}
/** The entry for the plant wins over the one for all plants. */
export function findPart(ctx: Ctx, partnerId: number, customerPart: string, plant?: string): Stored<Part> | undefined {
  return rowsOf(ctx, 'parts', "partner_id = ? AND customer_part = ? AND plant IN (?, '')", partnerId, customerPart, plant ?? '').sort((a, b) => (b.data.plant ? 1 : 0) - (a.data.plant ? 1 : 0))[0];
}
export const findPlant = (ctx: Ctx, partnerId: number, code: string | undefined): Stored<Plant> | undefined => (code === undefined ? undefined : rowsOf(ctx, 'plants', 'partner_id = ? AND code = ?', partnerId, code)[0]);
