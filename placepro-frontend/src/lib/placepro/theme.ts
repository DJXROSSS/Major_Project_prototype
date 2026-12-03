export type ThemePreference = "system" | "light" | "dark";

const STORAGE_KEY = "placepro-theme";
const CHANGE_EVENT = "placepro-theme-change";

// RootLayout runs this before hydration: apply the saved/system theme before paint,
// then keep the document class in sync with OS changes and preference changes in any tab.
export const initializeTheme = `(() => {
  const root = document.documentElement;
  const storageKey = ${JSON.stringify(STORAGE_KEY)};
  const changeEvent = ${JSON.stringify(CHANGE_EVENT)};
  const system = window.matchMedia("(prefers-color-scheme: dark)");

  function apply() {
    const theme = root.dataset.theme;
    root.classList.toggle("dark", theme === "dark" || (theme === "system" && system.matches));
  }

  function readPreference() {
    let saved;
    try { saved = localStorage.getItem(storageKey); } catch {}
    root.dataset.theme = saved === "light" || saved === "dark" ? saved : "system";
    apply();
  }

  readPreference();
  system.addEventListener("change", apply);
  window.addEventListener(changeEvent, apply);
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) readPreference();
  });
})();`;

/**
 * Read the theme preference currently stored on the document root.
 * Unrecognized or missing values fall back to the system preference.
 */
export function getThemePreference(): ThemePreference {
  const theme = document.documentElement.dataset.theme;
  return theme === "light" || theme === "dark" ? theme : "system";
}

/**
 * Update the document immediately, persist the preference when storage is available,
 * and emit the same-tab event consumed by SettingsDialog's theme subscription.
 * Storage events propagate changes from other tabs; storage failure only skips persistence.
 */
export function setThemePreference(theme: string) {
  if (theme !== "system" && theme !== "light" && theme !== "dark") return;
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(STORAGE_KEY, theme); } catch { /* Apply the preference for this tab. */ }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Subscribe to local and cross-tab theme changes.
 * Returns a cleanup function that removes both event listeners.
 */
export function subscribeToTheme(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
