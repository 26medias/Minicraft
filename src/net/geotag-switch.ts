// The geotag kill switch (docs/geotags.md): the site draws tags only if the server sent `welcome.tags`
// and `localStorage['mc.hideGeotags']` is not exactly '1'. One condition, so a misbehaving bot can be
// silenced on a device without a deploy.
import type { TagLimits } from './protocol';

export const HIDE_GEOTAGS_KEY = 'mc.hideGeotags';

/** `read` is `localStorage.getItem` in the game; it may throw (private window, blocked site data). */
export function geotagsEnabled(limits: TagLimits | null | undefined, read: (key: string) => string | null): boolean {
	if (!limits) return false;
	try {
		return read(HIDE_GEOTAGS_KEY) !== '1';
	} catch {
		return true;
	}
}
