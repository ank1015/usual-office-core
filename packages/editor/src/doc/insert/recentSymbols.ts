// The symbols last inserted (Insert › Symbol): one of the host's preferences.
import { preferencesOf } from '../../host.tsx';
import { recentList, type Preferences } from '../../preferences.ts';

export const RECENT_SYMBOLS = recentList('recent-symbols', 16);

export function rememberSymbol(glyph: string, preferences: Preferences = preferencesOf()) {
  RECENT_SYMBOLS.remember(preferences, glyph);
}
