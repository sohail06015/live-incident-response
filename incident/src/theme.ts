import { store } from './net/api';

/** Light reads better in the sun, dark at night. Follows the device until someone chooses. */
export type Theme = 'light' | 'dark';
export const theme = (): Theme => store.get<Theme>('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
export const applyTheme = (): void => {
  document.documentElement.dataset.theme = theme();
};
export const flipTheme = (): void => {
  store.set('theme', theme() === 'dark' ? 'light' : 'dark');
  applyTheme();
};
