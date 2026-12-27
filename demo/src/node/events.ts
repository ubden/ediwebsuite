type Listener = (...args: never[]) => void;
export class EventEmitter {
  #listeners = new Map<string, Set<Listener>>();
  setMaxListeners(): this { return this; }
  on(name: string, f: Listener): this { const s = this.#listeners.get(name) ?? new Set(); this.#listeners.set(name, s.add(f)); return this; }
  off(name: string, f: Listener): this { this.#listeners.get(name)?.delete(f); return this; }
  emit(name: string, ...args: unknown[]): boolean { const s = this.#listeners.get(name); for (const f of [...(s ?? [])]) f(...(args as never[])); return Boolean(s?.size); }
}
