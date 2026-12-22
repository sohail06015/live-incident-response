import { store } from './net/api';

/** Light is easier for most people and in the sun. Dark, for the night, is one tap away and remembered. */
export type Theme = 'light' | 'dark';
export const theme = (): Theme => store.get<Theme>('theme') ?? 'light';
export const applyTheme = (): void => {
  document.documentElement.dataset.theme = theme();
};
export const flipTheme = (): void => {
  store.set('theme', theme() === 'dark' ? 'light' : 'dark');
  applyTheme();
};
