import { l } from '@webedi/core';
import type { Field, FieldKind, FieldOption, Form, FormSection } from '@webedi/core';

type Extra = Partial<Omit<Field, 'name' | 'kind' | 'label' | 'section' | 'help' | 'options' | 'patternHelp'>> & { help?: string; patternHelp?: string; options?: FieldOption[] };

/** 'value=Türkçe|English|Deutsch' lines, or plain values that need no translation. */
export const options = (text: string): FieldOption[] => text.trim().split('\n').map((row) => {
  const at = row.indexOf('=');
  return at < 0 ? { value: row.trim(), label: l(row.trim()) } : { value: row.slice(0, at).trim(), label: l(row.slice(at + 1).trim()) };
});

export const field = (section: string, name: string, kind: FieldKind, label: string, extra: Extra = {}): Field => {
  const { help, patternHelp, ...rest } = extra;
  return { name, kind, label: l(label), section, ...(help ? { help: l(help) } : {}), ...(patternHelp ? { patternHelp: l(patternHelp) } : {}), ...rest };
};
/** Same section for several fields. */
export const inSection = (section: string) => (name: string, kind: FieldKind, label: string, extra: Extra = {}): Field => field(section, name, kind, label, extra);
export const section = (id: string, title: string, help?: string): FormSection => ({ id, title: l(title), ...(help ? { help: l(help) } : {}) });
export const form = (id: string, title: string, sections: FormSection[], fields: Field[]): Form => ({ id, title: l(title), sections, fields });

export const addressFields = (sec: string): Field[] => {
  const f = inSection(sec);
  return [
    f('street', 'text', 'Sokak|Street|Straße', { max: 70 }),
    f('zip', 'text', 'Posta kodu|Postcode|PLZ', { max: 17, half: true }),
    f('city', 'text', 'Şehir|City|Ort', { max: 35, half: true }),
    f('country', 'text', 'Ülke kodu|Country code|Länderkennzeichen', { pattern: '[A-Z]{2}', upper: true, max: 2, half: true, placeholder: 'TR', patternHelp: 'İki harfli ISO kodu, örneğin TR ya da DE|Two letter ISO code such as TR or DE|Zweistelliger ISO-Code wie TR oder DE' }),
  ];
};
