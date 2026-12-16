import { useSyncExternalStore } from "react";

import {
  getServerTheme,
  getServerThemePreference,
  getTheme,
  getThemePreference,
  subscribeTheme,
  type Theme,
  type ThemePreference,
} from "~/lib/theme";

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(
    subscribeTheme,
    getThemePreference,
    getServerThemePreference,
  );
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribeTheme, getTheme, getServerTheme);
}
