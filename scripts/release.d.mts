export function filesOf(root: string): string[];
export function pack(root: string, version: string, files: string[], at?: Date): Record<string, Buffer>;
export function notesOf(changelog: string, version: string): string;
