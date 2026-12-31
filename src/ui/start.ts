/**
 * Runs before anything is drawn. The rest of the page loads much later, because
 * the data comes first, and until then the wrong colors would be shown.
 */

import { loadSettings } from "./settings.ts";
import { showTheme } from "./theme.ts";

showTheme(loadSettings().theme);
