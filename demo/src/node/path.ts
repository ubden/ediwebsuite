export const join = (...parts: string[]): string => parts.filter(Boolean).join('/').replaceAll('\\', '/').replace(/\/{2,}/g, '/');
export const dirname = (path: string): string => path.replace(/\/[^/]*$/, '') || '/';
