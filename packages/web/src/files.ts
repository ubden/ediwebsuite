/** Files dropped on the page. They are read in the browser and reach the server only when the user imports them. */
export interface OpenFile { name: string; bytes: Uint8Array; file: File }
let waiting: File[] = [];
export const keepFiles = (files: File[]): void => { waiting = files; };
export const takeFiles = (): File[] => { const f = waiting; waiting = []; return f; };
/** Files that another app has shared. The service worker (sw.js) keeps them for us until now. */
export async function sharedFiles(): Promise<File[]> {
  const c = await caches.open('webedi-shared');
  const files = await Promise.all((await c.keys()).map(async (k) => { const r = (await c.match(k))!; return new File([await r.blob()], decodeURIComponent(r.headers.get('x-name') ?? 'file')); }));
  await caches.delete('webedi-shared'); return files;
}
export const readFiles = (files: File[]): Promise<OpenFile[]> => Promise.all(files.slice(0, 50).map(async (file) => ({ name: file.name, file, bytes: new Uint8Array(await file.arrayBuffer()) })));
