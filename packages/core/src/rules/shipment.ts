/** Checks before a shipment is sent. Most rejections and charges come from these few mistakes, see docs/research. */
import type { Issue, Severity } from '../common.ts';
import { allUnits, packedQuantities, singlesOf } from '../model/shipment.ts';
import type { Shipment } from '../model/types.ts';

export interface ShipmentProfile {
  /** 'vda4913' limits numbers to 8 digits, 'x12' to 30 characters. */
  format?: 'vda4913' | 'desadv' | 'x12';
  supplierNoLength?: number;
  shipmentNoLength?: number;
  deliveryNoteNoLength?: number;
  needsTruckPlate?: boolean;
  needsTrailerPlate?: boolean;
  needsCarrierId?: boolean;
  needsUnloadingPoint?: boolean;
  needsOrderNo?: boolean;
  /** Licence plates on every package, as on GTL labels. */
  needsLicencePlate?: boolean;
  needsWeights?: boolean;
  /** Packaging codes of the customer. Empty = not checked. */
  packagingCodes?: readonly string[];
}

export interface ShipmentContext {
  /** Now, as YYYY-MM-DDTHH:MM in local time. */
  now?: string;
  usedShipmentNos?: ReadonlySet<string>;
  /** Exact part numbers of the current call-offs -> order numbers and open quantity. */
  callOffs?: ReadonlyMap<string, { orderNos: readonly string[]; open?: number }>;
}

export function checkShipment(s: Shipment, profile: ShipmentProfile = {}, context: ShipmentContext = {}): Issue[] {
  const out: Issue[] = [];
  const add = (severity: Severity, code: string, params: Issue['params'] = {}, field?: string): void => {
    out.push({ severity, code, ...(Object.keys(params).length > 0 ? { params } : {}), ...(field ? { field } : {}) });
  };
  const vda = profile.format === 'vda4913'; const longest = vda ? 8 : profile.format === 'x12' ? 30 : 35;
  if (s.items.length === 0) add('error', 'ship.no-items');
  if (!s.customer.id) add('error', 'ship.no-customer-id');
  if (!s.supplier.id) add('error', 'ship.no-supplier-id');
  else if (profile.supplierNoLength && s.supplier.id.length !== profile.supplierNoLength) add('error', 'ship.supplier-length', { value: s.supplier.id, length: profile.supplierNoLength });
  const maxShipment = profile.shipmentNoLength ?? longest;
  if (!s.shipmentNo) add('error', 'ship.no-number', {}, 'shipmentNo');
  else {
    if (s.shipmentNo.length > maxShipment) add('error', 'ship.number-length', { value: s.shipmentNo, max: maxShipment }, 'shipmentNo');
    if (vda && !/^\d+$/.test(s.shipmentNo)) add('error', 'ship.number-digits', { value: s.shipmentNo }, 'shipmentNo');
    if (context.usedShipmentNos?.has(s.shipmentNo)) add('error', 'ship.number-used', { value: s.shipmentNo }, 'shipmentNo');
  }
  const maxNote = profile.deliveryNoteNoLength ?? longest;
  for (const n of new Set(s.items.map((i) => i.deliveryNoteNo))) {
    if (!n) add('error', 'ship.no-note', {}, 'deliveryNoteNo');
    else if (n.length > maxNote) add('error', 'ship.note-length', { value: n, max: maxNote }, 'deliveryNoteNo');
    else if (vda && !/^\d+$/.test(n)) add('error', 'ship.note-digits', { value: n }, 'deliveryNoteNo');
  }
  if (!s.plant && !s.shipTo.id) add('error', 'ship.no-plant', {}, 'plant');
  if (!s.unloadingPoint && profile.needsUnloadingPoint !== false) add(profile.needsUnloadingPoint ? 'error' : 'warning', 'ship.no-unloading-point', {}, 'unloadingPoint');
  if (!s.carrier.id && !s.carrier.name) add('warning', 'ship.no-carrier', {}, 'carrier');
  else if (profile.needsCarrierId && !s.carrier.id && !s.carrier.duns) add('error', 'ship.no-carrier-id', {}, 'carrier');
  if (!s.truckPlate) add(profile.needsTruckPlate ? 'error' : 'warning', 'ship.no-truck', {}, 'truckPlate');
  if (!s.trailerPlate && profile.needsTrailerPlate) add('error', 'ship.no-trailer', {}, 'trailerPlate');
  const gross = s.grossKg ?? 0; const net = s.netKg ?? 0;
  if (gross <= 0) add(profile.needsWeights === false ? 'warning' : 'error', 'ship.no-gross', {}, 'grossKg');
  if (net <= 0) add('warning', 'ship.no-net', {}, 'netKg');
  if (gross > 0 && net > gross) add('error', 'ship.net-over-gross', { net, gross }, 'netKg');
  const despatch = `${s.despatchDate}T${s.despatchTime || '00:00'}`;
  if (!s.despatchDate) add('error', 'ship.no-despatch-date', {}, 'despatchDate');
  if (s.arrivalDate && `${s.arrivalDate}T${s.arrivalTime || '23:59'}` < despatch) add('error', 'ship.arrival-before-despatch', {}, 'arrivalDate');
  if (context.now && s.despatchDate && despatch > context.now) add('warning', 'ship.future-despatch', { date: despatch.replace('T', ' ') }, 'despatchDate');

  const packed = packedQuantities(s);
  s.items.forEach((i, k) => {
    const line = k + 1; const part = i.customerPart;
    if (part.trim() === '') { add('error', 'ship.no-part', { line }, `items.${k}.customerPart`); return; }
    if (!(i.quantity > 0)) add('error', 'ship.bad-quantity', { line, part }, `items.${k}.quantity`);
    if (vda && part.length > 22) add('error', 'ship.part-length', { part, max: 22 }, `items.${k}.customerPart`);
    if (!i.orderNo) add(profile.needsOrderNo ? 'error' : 'warning', 'ship.no-order', { part }, `items.${k}.orderNo`);
    if (!i.originCountry) add('warning', 'ship.no-origin', { part }, `items.${k}.originCountry`);
    if (context.callOffs) {
      const c = context.callOffs.get(part);
      if (!c) {
        const near = [...context.callOffs.keys()].find((x) => x.trim() === part.trim());
        add(near ? 'error' : 'warning', near ? 'ship.part-blank' : 'ship.part-unknown', { part }, `items.${k}.customerPart`);
      } else {
        if (i.orderNo && c.orderNos.length > 0 && !c.orderNos.includes(i.orderNo)) add('warning', 'ship.order-differs', { part, order: i.orderNo, expected: c.orderNos.join(', ') }, `items.${k}.orderNo`);
        if (c.open !== undefined && i.quantity > c.open) add('warning', 'ship.over-delivery', { part, quantity: i.quantity, open: c.open }, `items.${k}.quantity`);
      }
    }
    if (packed[k] !== i.quantity) add('error', 'ship.packed-quantity', { part, packed: packed[k] ?? 0, quantity: i.quantity }, 'packages');
  });

  const units = allUnits(s.packages);
  const codes = new Set(profile.packagingCodes ?? []);
  const serials = new Set<string>(); const twice = new Set<string>(); const noCode = new Set<string>(); const unknownCode = new Set<string>();
  let noSerial = 0; let noPlate = 0;
  for (const u of units) {
    if (!u.serial) noSerial++;
    else if (serials.has(u.serial)) twice.add(u.serial); else serials.add(u.serial);
    if (vda && u.serial.length > 9) add('error', 'ship.serial-length', { serial: u.serial, max: 9 }, 'packages');
    if (profile.needsLicencePlate && !u.licencePlate) noPlate++;
    if (u.licencePlate && !/^\d?J[A-Z0-9]{3,20}$/.test(u.licencePlate)) add('error', 'ship.plate-bad', { plate: u.licencePlate }, 'packages');
    if (!u.packagingCustomer) noCode.add(u.kind);
    else if (codes.size > 0 && !codes.has(u.packagingCustomer)) unknownCode.add(u.packagingCustomer);
    if (u.kind === 'master' && new Set(singlesOf(u.children).map((x) => s.items[x.item ?? -1]?.customerPart)).size > 1) add('error', 'ship.master-mixed', { serial: u.serial }, 'packages');
    if (u.kind !== 'single' && u.children.length === 0) add('error', 'ship.empty-unit', { serial: u.serial }, 'packages');
  }
  if (noSerial > 0) add('error', 'ship.no-serial', { count: noSerial }, 'packages');
  if (noPlate > 0) add('error', 'ship.no-plate', { count: noPlate }, 'packages');
  for (const x of twice) add('error', 'ship.serial-twice', { serial: x }, 'packages');
  if (noCode.size > 0) add('warning', 'ship.no-packaging-code', {}, 'packages');
  for (const x of unknownCode) add('error', 'ship.packaging-unknown', { code: x }, 'packages');
  const rank: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
