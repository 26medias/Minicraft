/**
 * The child strings of the multiplayer Treasure Siege link (spec C section 8). Every export is a string a child can read, so
 * `mp-text.test.ts` runs `lintKidString` (at most 12 words a sentence, no banned word) on all of them. No panel strings are left (no switches, 2026-10-12).
 */

/** The toast when the host goes away. */
export const SLEEPING_TOAST = 'The siege is sleeping.';
/** The toast when the host is back, shown only after a "sleeping" toast. */
export const AWAKE_TOAST = 'The siege is awake again.';
/** The line while the host sleeps (the Esc panel is gone; kept for the link's `hostLine`). */
export const SLEEPING_LINE_FRIEND = 'The siege is sleeping. Try again later.';
/** The toast when the world stops listing the pack (a server without it). No switch does this any more; the link keeps the words. */
export const OFF_TOAST = 'The siege is off. Your blocks stay.';
