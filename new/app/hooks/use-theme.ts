import { useSyncExternalStore } from "react";

import {
  getServerTheme,
  getTheme,
  subscribeTheme,
  type Theme,
} from "~/lib/theme";

export function useTheme(): Theme {
  return useSyncExternalStore(subscribeTheme, getTheme, getServerTheme);
}
