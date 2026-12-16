export type Theme = "light" | "dark";
export type ThemePreference = "system" | Theme;

export const THEME_STORAGE_KEY = "bjs-theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

const listeners = new Set<() => void>();
let fallbackPreference: ThemePreference = "system";

function parsePreference(value: string | null): ThemePreference {
  return value === "light" || value === "dark" || value === "system"
    ? value
    : "system";
}

function prefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(DARK_QUERY).matches
  );
}

function resolveTheme(preference: ThemePreference): Theme {
  if (preference === "system") return prefersDark() ? "dark" : "light";
  return preference;
}

function applyTheme(preference: ThemePreference) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", resolveTheme(preference));
}

/**
 * Runs in <head> before first paint so a stored dark preference, or a
 * dark-OS visitor on the default system setting, never flashes the light
 * theme. Keep this in sync with getThemePreference()/resolveTheme() below.
 */
export const THEME_INIT_SCRIPT = `(function(){var d=!1;try{var t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(t==="dark")d=!0;else if(t==="light")d=!1;else d=!!(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);}catch(e){d=!!(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);}document.documentElement.setAttribute("data-theme",d?"dark":"light");})();`;

export function getThemePreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    return parsePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return fallbackPreference;
  }
}

export function getServerThemePreference(): ThemePreference {
  return "system";
}

export function getTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return resolveTheme(getThemePreference());
}

export function getServerTheme(): Theme {
  return "light";
}

export function nextThemePreference(
  preference: ThemePreference,
): ThemePreference {
  if (preference === "system") return "light";
  if (preference === "light") return "dark";
  return "system";
}

export function setThemePreference(preference: ThemePreference) {
  if (typeof document === "undefined") return;
  fallbackPreference = preference;
  applyTheme(preference);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage can be unavailable (private mode); the toggle still works.
  }
  for (const listener of listeners) listener();
}

export function cycleThemePreference() {
  setThemePreference(nextThemePreference(getThemePreference()));
}

export function subscribeTheme(listener: () => void) {
  listeners.add(listener);

  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    const next = parsePreference(event.newValue);
    fallbackPreference = next;
    applyTheme(next);
    listener();
  };

  const media =
    typeof window.matchMedia === "function"
      ? window.matchMedia(DARK_QUERY)
      : null;
  const onMediaChange = () => {
    if (getThemePreference() !== "system") return;
    applyTheme("system");
    listener();
  };

  window.addEventListener("storage", onStorage);
  media?.addEventListener("change", onMediaChange);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    media?.removeEventListener("change", onMediaChange);
  };
}
