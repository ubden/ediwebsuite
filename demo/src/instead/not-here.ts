import { l } from '@webedi/core';
import { textError } from '../../../packages/server/src/texts.ts';
import type { UserError } from '../../../packages/server/src/texts.ts';

export const notHere = (): UserError => textError('demo', l('Bu işlem demoda yok. Programı kendi bilgisayarınıza kurunca çalışır.|This is not part of the demo. It works once the program is installed on your computer.|Das gibt es in der Demo nicht. Es funktioniert, sobald das Programm auf Ihrem Computer installiert ist.'), 409);
