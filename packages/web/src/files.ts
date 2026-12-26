/** Files dropped on the page. They are read in the browser and reach the server only when the user imports them. */
export interface OpenFile { name: string; bytes: Uint8Array; file: File }
let waiting: File[] = [];
export const keepFiles = (files: File[]): void => { waiting = files; };
export const takeFiles = (): File[] => { const f = waiting; waiting = []; return f; };
export const readFiles = (files: File[]): Promise<OpenFile[]> => Promise.all(files.slice(0, 50).map(async (file) => ({ name: file.name, file, bytes: new Uint8Array(await file.arrayBuffer()) })));
