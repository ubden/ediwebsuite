/** A browser cannot open a connection to a printer or a server, so every try fails with this reason. */
import { EventEmitter } from './events.ts';

export function connect(): object {
  const socket = Object.assign(new EventEmitter(), { destroy: () => undefined, end: () => undefined, resume: () => undefined });
  setTimeout(() => socket.emit('error', new Error('Demo')), 300);
  return socket;
}
export const isIP = (text: string): number => {
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(text)) return text.split('.').every((x) => Number(x) < 256) ? 4 : 0;
  return text.includes(':') && URL.canParse(`http://[${text}]/`) ? 6 : 0;
};
export class BlockList { addSubnet(): void { /* nobody calls the demo from outside */ } addAddress(): void { /* the same */ } check(): boolean { return false; } }
