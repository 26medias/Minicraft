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
