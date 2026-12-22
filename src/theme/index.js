import {
  createContext,
  createElement,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  THEME_STORAGE_KEY,
  THEME_META_COLOR,
  normalizeThemeMode,
  resolveIsDark,
  getWindowBackgroundColor,
  getCanvasPalette,
} from '../config/theme';
import { isTauriRuntime } from '../utils/runtime';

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

function getInitialTheme() {
  try {
    return normalizeThemeMode(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

function getSystemPrefersDark() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

function applyDocumentTheme(isDark) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.remove(isDark ? 'light' : 'dark');
  root.classList.add(isDark ? 'dark' : 'light');
  root.style.backgroundColor = getWindowBackgroundColor(isDark);

  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', isDark ? THEME_META_COLOR.dark : THEME_META_COLOR.light);
  }
}

function syncNativeWindowBackground(isDark) {
  if (!isTauriRuntime()) return;
  invoke('set_window_theme_background', { isDark }).catch(() => {});
}

/**
 * 全局主题上下文提供者：同步 HTML 类名、meta 主题色、持久化配置及 Tauri 原生窗口底色。
 */
export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(getInitialTheme);
  const [systemPrefersDark, setSystemPrefersDark] = useState(getSystemPrefersDark);
  const didMountRef = useRef(false);

  const setTheme = useCallback((nextTheme) => {
    setThemeState((prev) => {
      const resolvedNext = typeof nextTheme === 'function' ? nextTheme(prev) : nextTheme;
      return normalizeThemeMode(resolvedNext);
    });
  }, []);

  const isDark = resolveIsDark(theme, systemPrefersDark);
  const resolvedTheme = isDark ? 'dark' : 'light';

  // 同步 DOM 类名、窗口底色与持久化
  useEffect(() => {
    applyDocumentTheme(isDark);

    try {
      if (theme !== 'system') {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
      } else {
        localStorage.removeItem(THEME_STORAGE_KEY);
      }
    } catch {
      // 忽略存储异常
    }

    // 首帧由 App.jsx 的 show_main_window 统一传递 isDark，运行期切换时再同步原生窗口底色
    if (didMountRef.current) {
      syncNativeWindowBackground(isDark);
    } else {
      didMountRef.current = true;
    }
  }, [theme, isDark]);

  // 监听操作系统深浅模式切换
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = (e) => {
      setSystemPrefersDark(Boolean(e?.matches ?? mediaQuery.matches));
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleSystemThemeChange);
      return () => mediaQuery.removeEventListener('change', handleSystemThemeChange);
    }
    mediaQuery.addListener(handleSystemThemeChange);
    return () => mediaQuery.removeListener(handleSystemThemeChange);
  }, []);

  const palette = useMemo(() => getCanvasPalette(isDark), [isDark]);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      resolvedTheme,
      isDark,
      palette,
    }),
    [theme, setTheme, resolvedTheme, isDark, palette]
  );

  return createElement(ThemeContext.Provider, { value }, children);
}
