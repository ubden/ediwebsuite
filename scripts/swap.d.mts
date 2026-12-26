interface Journal { from: string; to: string; entries: string[]; sameLock: boolean; state: string }
export function updateState(root: string): 'moving' | 'starting' | undefined;
export function applyUpdate(root: string): Journal;
export function rollBack(root: string, reason?: string): Journal | undefined;
export function finishUpdate(root: string): void;
