/** VDA unit <-> EDIFACT 6411. */
const pairs: [string, string][] = [
  ['ST', 'PCE'], ['M', 'MTR'], ['M2', 'MTK'], ['M3', 'MTQ'], ['L', 'LTR'], ['T', 'TNE'], ['KG', 'KGM'], ['KM', 'KMT'], ['G', 'GRM'], ['MM', 'MMT'],
  ['SA', 'SET'], ['PA', 'PR'], ['TG', 'DAY'], ['SD', 'HUR'],
];
const toEdi: Record<string, string> = Object.fromEntries(pairs);
const toVda: Record<string, string> = { ...Object.fromEntries(pairs.map(([a, b]) => [b, a])), C62: 'ST', H87: 'ST', NPR: 'PA' };

export const unitFromVda = (unit: string | undefined): string => toEdi[(unit ?? '').trim()] ?? ((unit ?? '').trim() || 'PCE');
export const unitToVda = (unit: string): string => toVda[unit] ?? unit;
export const commonUnits = ['PCE', 'KGM', 'GRM', 'TNE', 'MTR', 'MMT', 'MTK', 'MTQ', 'LTR', 'SET', 'PR'] as const;
