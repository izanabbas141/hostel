/** The colours of the dashboard and the portal on this device: the device's own choice, light or dark. */
export const THEMES = [['system', 'Same as this device'], ['light', 'Light'], ['dark', 'Dark']] as const;
export type Theme = (typeof THEMES)[number][0];
export const getTheme = (): Theme => THEMES.find(([k]) => k === localStorage.getItem('theme'))?.[0] ?? 'system';
export function applyTheme(theme = getTheme()) {
  if (theme === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
}
export function setTheme(theme: Theme) { localStorage.setItem('theme', theme); applyTheme(theme); }
