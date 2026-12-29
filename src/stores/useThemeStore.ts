/**
 * 主题状态管理
 * 从原项目 src/modules/theme.js 迁移
 */

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';
import type { Theme } from '@/types';
import { STORAGE_KEY_THEME } from '@/utils/constants';

type ResolvedTheme = 'light' | 'dark';
type AppliedTheme = ResolvedTheme | 'white';

const SUPPORTED_THEMES: readonly Theme[] = ['light', 'white', 'dark', 'auto'];

export const isSupportedTheme = (value: unknown): value is Theme =>
  typeof value === 'string' && SUPPORTED_THEMES.includes(value as Theme);

interface ThemeState {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  initializeTheme: () => () => void;
}

const getSystemTheme = (): ResolvedTheme => {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
};

const resolveAutoTheme = (): AppliedTheme => {
  return getSystemTheme() === 'dark' ? 'dark' : 'white';
};

const normalizeResolvedTheme = (theme: AppliedTheme): ResolvedTheme => {
  return theme === 'dark' ? 'dark' : 'light';
};

const resolveTheme = (theme: Theme): AppliedTheme => {
  if (theme === 'auto') {
    return resolveAutoTheme();
  }
  if (theme === 'white') {
    return 'white';
  }
  return theme;
};

const applyTheme = (resolved: AppliedTheme) => {
  if (typeof document === 'undefined' || !document.documentElement) {
    return;
  }

  if (resolved === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    return;
  }

  if (resolved === 'white') {
    document.documentElement.setAttribute('data-theme', 'white');
    return;
  }

  document.documentElement.removeAttribute('data-theme');
};

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme: 'light',
      resolvedTheme: 'light',

      setTheme: (theme) => {
        const safeTheme: Theme = isSupportedTheme(theme) ? theme : 'light';
        const resolved = resolveTheme(safeTheme);
        applyTheme(resolved);
        set({
          theme: safeTheme,
          resolvedTheme: normalizeResolvedTheme(resolved),
        });
      },

      initializeTheme: () => {
        const { theme, setTheme } = get();

        // Apply saved theme (without writing back to storage if unchanged).
        const safeTheme: Theme = isSupportedTheme(theme) ? theme : 'light';
        const resolved = resolveTheme(safeTheme);
        applyTheme(resolved);
        if (safeTheme !== theme || normalizeResolvedTheme(resolved) !== get().resolvedTheme) {
          setTheme(safeTheme);
        }

        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
          return () => {};
        }

        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        const listener = () => {
          const { theme: currentTheme } = get();
          if (currentTheme === 'auto') {
            const nextResolved = resolveAutoTheme();
            applyTheme(nextResolved);
            set({ resolvedTheme: normalizeResolvedTheme(nextResolved) });
          }
        };

        mediaQuery.addEventListener('change', listener);

        return () => mediaQuery.removeEventListener('change', listener);
      },
    }),
    {
      storage: createJSONStorage(() => optionalLocalStorage),
      name: STORAGE_KEY_THEME,
      merge: (persistedState, currentState) => {
        const record =
          persistedState && typeof persistedState === 'object'
            ? (persistedState as Partial<ThemeState>)
            : {};
        const nextTheme = isSupportedTheme(record.theme) ? record.theme : currentState.theme;
        const resolved = resolveTheme(nextTheme);
        return {
          ...currentState,
          theme: nextTheme,
          resolvedTheme: normalizeResolvedTheme(resolved),
        };
      },
    }
  )
);
