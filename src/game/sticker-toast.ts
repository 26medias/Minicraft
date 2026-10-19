/**
 * The sticker toast queue (earn-every-block plan 6, Task 4). Pure: no DOM, no timer. main.ts owns the queue array, the `busy` flag (a sticker toast is
 * on screen) and the timer that calls this again after TOAST_MS. One sticker is shown at a time. When 3 or more are waiting at once (an old world loads,
 * a cheat code), they become ONE toast, so a burst never covers the screen.
 */
export type StickerToastPlan = { show: { text: string; ids: string[] } | null; queue: string[] };

/** The number of waiting stickers from which they merge into one toast. */
export const STICKER_MERGE_AT = 3;

/** The text of one sticker toast. */
export function stickerToastText(label: string): string {
	return `Sticker: ${label}!`;
}

/**
 * `fresh` joins the end of `queue`. Busy: nothing shows and everything waits. Not busy: 3 or more together become one toast and the queue is
 * empty; fewer show the first and keep the rest. The arguments are not changed.
 */
export function planStickerToast(queue: readonly string[], fresh: readonly string[], busy: boolean, label: (id: string) => string): StickerToastPlan {
	const all = [...queue, ...fresh];
	if (busy || all.length === 0) return { show: null, queue: all };
	if (all.length >= STICKER_MERGE_AT) return { show: { text: `${all.length} new stickers!`, ids: all }, queue: [] };
	return { show: { text: stickerToastText(label(all[0])), ids: [all[0]] }, queue: all.slice(1) };
}
