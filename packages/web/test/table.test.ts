import { expect, test } from 'vitest';
import { forms } from '../../server/src/forms/index.ts';
import { decodeTable, guessColumns, mapRows, parseCsv } from '../src/master/table.ts';

test('CSV with every separator, quotes and line breaks', () => {
  expect(parseCsv('a;b\r\n"1;2";"say ""hi"""\r\n\r\n;x\n')).toEqual([['a', 'b'], ['1;2', 'say "hi"'], ['', 'x']]);
  expect(parseCsv('sep=,\na,b\n1.5,"two\nlines"')).toEqual([['a', 'b'], ['1.5', 'two\nlines']]);
  expect(parseCsv('\uFEFFa\tb\n1,5\t2')).toEqual([['a', 'b'], ['1,5', '2']]);
  expect(parseCsv('5" pipe;x\n1;2')).toEqual([['5" pipe', 'x'], ['1', '2']]);
  expect(parseCsv('')).toEqual([]);
});
test('a file saved by a Turkish Excel is readable', () => {
  expect(decodeTable(new Uint8Array([0x50, 0x61, 0x72, 0xe7, 0x61, 0x20, 0xfe, 0xdd]))).toBe('Parça şİ');
  expect(decodeTable(new TextEncoder().encode('Parça'))).toBe('Parça');
});
test('columns are recognised in three languages and never used twice', () => {
  expect(guessColumns(forms.part!, ['Müşteri', 'Parça No', 'Açıklama', 'Kutu içi miktar', 'Birim Fiyat', 'Notiz'])).toEqual({ partnerId: 'Müşteri', customerPart: 'Parça No', description: 'Açıklama', perBox: 'Kutu içi miktar', price: 'Birim Fiyat' });
  expect(guessColumns(forms.part!, ['Kundennummer', 'Sachnummer des Kunden', 'Nettogewicht je Einheit', 'Währung'])).toEqual({ partnerId: 'Kundennummer', customerPart: 'Sachnummer des Kunden', netWeightG: 'Nettogewicht je Einheit', currency: 'Währung' });
  const g = guessColumns(forms.packaging!, ['Code', 'Name', 'Tare']); expect(g).toEqual({ customerCode: 'Code', name: 'Name', tareKg: 'Tare' });
  expect(mapRows({ header: ['Code', 'Name'], rows: [['1', 'KLT'], ['2']] }, { customerCode: 'Code', name: 'Name', type: 'gone' })).toEqual([{ customerCode: '1', name: 'KLT' }, { customerCode: '2', name: '' }]);
});
