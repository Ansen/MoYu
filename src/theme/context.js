import { createContext, useContext } from 'react';
import { getCanvasPalette } from '../config/theme';

export const ThemeContext = createContext({
  theme: 'system',
  setTheme: () => {},
  resolvedTheme: 'light',
  isDark: false,
  palette: getCanvasPalette(false),
});

export function useTheme() {
  return useContext(ThemeContext);
}
