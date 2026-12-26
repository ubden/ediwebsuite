import type { Form } from '@webedi/core';
import { companyForm, generalForm, networkForm, printForm, userForm } from './general.ts';
import { packagingForm, partForm, partnerForm, plantForm } from './partner.ts';
import { connectionForms } from './connection.ts';

/** Every form by its id. The browser gets them from here. */
export const forms: Record<string, Form> = Object.fromEntries(
  [companyForm, generalForm, networkForm, printForm, userForm, partnerForm, plantForm, packagingForm, partForm, ...Object.values(connectionForms)].map((f) => [f.id, f]));
export { companyForm, connectionForms, generalForm, networkForm, packagingForm, partForm, partnerForm, plantForm, printForm, userForm };
export type { ConnectionKind } from './connection.ts';
