/** The light and the dark colors of the page. */

import type { Theme } from "./settings.ts";

/** The colors in the style sheet follow this property, and without it the system. */
export function showTheme(theme: Theme): void {
  document.documentElement.style.colorScheme = theme === "system" ? "" : theme;
}
