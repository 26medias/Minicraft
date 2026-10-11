/**
 * The child strings of the multiplayer Treasure Siege link (spec C section 8). Every export is a string a child can read, so
 * `mp-text.test.ts` runs `lintKidString` (at most 12 words a sentence, no banned word) on all of them. C3b adds the panel strings.
 */

/** The toast when the host goes away (only to a player whose switch is on). */
export const SLEEPING_TOAST = 'The siege is sleeping.';
/** The toast when the host is back, shown only after a "sleeping" toast. */
export const AWAKE_TOAST = 'The siege is awake again.';
/** The Esc panel line on a browser that has a Parents PIN: a parent can wake the host. */
export const SLEEPING_LINE_PARENT = 'The siege is sleeping. Ask a parent to wake it up.';
/** The Esc panel line on any other browser: the friend's parent cannot wake the host. */
export const SLEEPING_LINE_FRIEND = 'The siege is sleeping. Try again later.';
/** The toast when a parent switches the world off for a player whose switch is on. */
export const OFF_TOAST = 'The siege is off. Your blocks stay.';

// ---- The Parents panel (spec C section 4.3, plan C3b.3) ----

/** The Parents panel while the world list loads. */
export const PARENTS_LOADING = 'Looking for your worlds.';
/** The Parents panel when the site has no multiplayer address or the server is asleep. */
export const PARENTS_SLEEPING = 'The multiplayer server is sleeping.';
/** The Parents panel when the `PUT` failed: the switch goes back. */
export const PARENTS_FAILED = 'Could not change it. Try again.';
/**
 * The Parents panel, always. The server kicks only a client below version 4 when a world is switched on, and that page reloads once
 * (the outdated rule). A page that already runs the new build stays (playtest 1 saw no reload), so the line names the old page.
 */
export const PARENTS_RELOAD = 'Players with an old page reload once.';
/** The Parents panel, only when no PIN is set. */
export const PARENTS_NO_PIN = 'Anyone can use this. Set a PIN first.';

