export type Theme = 'light' | 'dark' | 'auto';
const system = matchMedia('(prefers-color-scheme: dark)');
let theme: Theme = (['light', 'dark'] as const).find((x) => x === localStorage.getItem('theme')) ?? 'auto';
const apply = (): void => { document.documentElement.dataset.theme = theme === 'auto' ? (system.matches ? 'dark' : 'light') : theme; };
export const getTheme = (): Theme => theme;
export function setTheme(t: Theme): void { theme = t; if (t === 'auto') localStorage.removeItem('theme'); else localStorage.setItem('theme', t); apply(); }
system.addEventListener('change', apply);
apply();
