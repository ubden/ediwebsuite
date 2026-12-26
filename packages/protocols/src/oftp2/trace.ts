/** Handing out trace events and turning them into a readable log. */
import type { OftpTraceEvent, TraceOptions } from './types.ts';

/** A broken log must not end a transfer, so errors of the callback are dropped. */
export function emitTrace(options: TraceOptions, event: OftpTraceEvent): void {
  try {
    options.onTrace?.(event);
  } catch {
    // Nobody left to tell.
  }
}

const value = (v: string | number | boolean): string => (typeof v === 'string' && /[^\x21-\x7e]|^$/.test(v) ? JSON.stringify(v) : String(v));

/**
 * One line of text for a log file, in English:
 * `2026-01-31T10:15:00.123Z 1a2b3c4d initiator ssid    > SSID SSIDLEV=5 SSIDCODE=O0013000001VW SSIDPSWD=*** ...`
 * `>` was sent, `<` received, `!` is an error and `?` a warning.
 */
export function formatTrace(event: OftpTraceEvent): string {
  const mark = event.direction ? (event.direction === 'out' ? '>' : '<') : event.level === 'error' ? '!' : event.level === 'warning' ? '?' : ' ';
  const fields = Object.entries(event.fields ?? {}).map(([k, v]) => `${k}=${value(v)}`).join(' ');
  return [
    event.at.toISOString(), event.sessionId.slice(0, 8), event.role, event.step.padEnd(7), mark, event.command ?? event.code, fields,
    event.detail ? `- ${event.detail}` : '', event.raw ? `[${event.raw}]` : '',
  ].filter((part) => part !== '').join(' ');
}
