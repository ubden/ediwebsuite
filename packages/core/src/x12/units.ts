/** X12 units (element 355) and the EDIFACT units of the common model. */
const pairs: [string, string][] = [
  ['PC', 'PCE'], ['KG', 'KGM'], ['GR', 'GRM'], ['LB', 'LBR'], ['MP', 'TNE'], ['TN', 'STN'], ['MR', 'MTR'], ['CM', 'CMT'], ['MM', 'MMT'], ['FT', 'FOT'], ['SM', 'MTK'], ['SF', 'FTK'], ['CR', 'MTQ'], ['LT', 'LTR'], ['GA', 'GLL'],
  ['ST', 'SET'], ['PR', 'PR'], ['HR', 'HUR'], ['DA', 'DAY'],
];
const toEdi: Record<string, string> = { ...Object.fromEntries(pairs), EA: 'PCE' };
const toX12: Record<string, string> = { ...Object.fromEntries(pairs.map(([a, b]) => [b, a])), C62: 'PC', H87: 'PC', NPR: 'PR' };

export const unitFromX12 = (unit: string | undefined): string => toEdi[(unit ?? '').trim()] ?? ((unit ?? '').trim() || 'PCE');
/** Customers differ on pieces: some want PC, some EA. */
export const unitToX12 = (unit: string, piece: 'PC' | 'EA' = 'PC'): string => { const u = toX12[unit] ?? unit; return u === 'PC' ? piece : u; };
