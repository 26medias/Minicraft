import { describe, it, expect } from 'vitest';
import { STICKERS } from './progress';
import { lintKidString } from '../ui/kid-strings';
import { planStickerToast, stickerToastText } from './sticker-toast';

const label = (id: string): string => `L-${id}`;

describe('planStickerToast (earn plan 6, Task 4)', () => {
	it('one fresh sticker, nothing busy: shows it at once and queues nothing', () => {
		// Catches: a sticker that waits for no reason, or one that is queued and shown twice.
		expect(planStickerToast([], ['a'], false, label)).toEqual({ show: { text: 'Sticker: L-a!', ids: ['a'] }, queue: [] });
	});
	it('two fresh stickers: shows the first and queues the second', () => {
		// Catches: the second sticker lost, or both shown in one toast below the merge threshold.
		expect(planStickerToast([], ['a', 'b'], false, label)).toEqual({ show: { text: 'Sticker: L-a!', ids: ['a'] }, queue: ['b'] });
	});
	it('the next call (the timer) shows the queued sticker', () => {
		expect(planStickerToast(['b'], [], false, label)).toEqual({ show: { text: 'Sticker: L-b!', ids: ['b'] }, queue: [] });
	});
	it('nothing to show: no toast and an empty queue', () => {
		expect(planStickerToast([], [], false, label)).toEqual({ show: null, queue: [] });
		expect(planStickerToast([], [], true, label)).toEqual({ show: null, queue: [] });
	});
	it('busy: nothing is shown and everything waits, in order (the queue first, then the fresh ids)', () => {
		// Catches: a second toast on top of the first one, or a fresh sticker put before the older ones.
		expect(planStickerToast(['a'], ['b'], true, label)).toEqual({ show: null, queue: ['a', 'b'] });
	});
	it('busy with 3 fresh: nothing shown, 3 queued; the next call, not busy, merges them into one toast', () => {
		// Catches: the merge decided too early (while busy) or never decided for a queue that grew while a toast was up.
		const first = planStickerToast([], ['a', 'b', 'c'], true, label);
		expect(first).toEqual({ show: null, queue: ['a', 'b', 'c'] });
		expect(planStickerToast(first.queue, [], false, label)).toEqual({ show: { text: '3 new stickers!', ids: ['a', 'b', 'c'] }, queue: [] });
	});
	it('3 at once, not busy (an old world loads): ONE merged toast "3 new stickers!" and an empty queue', () => {
		// Catches: a burst of toasts when an old world first loads (Review Focus 5); a merge threshold of 4.
		expect(planStickerToast([], ['a', 'b', 'c'], false, label)).toEqual({ show: { text: '3 new stickers!', ids: ['a', 'b', 'c'] }, queue: [] });
	});
	it('the queue and the fresh ids count together: 2 waiting and 1 fresh merge', () => {
		expect(planStickerToast(['a', 'b'], ['c'], false, label).show?.text).toBe('3 new stickers!');
	});
	it('60 at once (a cheat code) is still one toast', () => {
		const ids = Array.from({ length: 60 }, (_, i) => `s${i}`);
		const plan = planStickerToast([], ids, false, label);
		expect(plan.show?.text).toBe('60 new stickers!');
		expect(plan.show?.ids).toEqual(ids);
		expect(plan.queue).toEqual([]);
	});
	it('does not change its arguments', () => {
		const queue = ['a'], fresh = ['b', 'c'];
		planStickerToast(queue, fresh, false, label);
		expect(queue).toEqual(['a']);
		expect(fresh).toEqual(['b', 'c']);
	});
	it('every real sticker label makes a toast text that passes lintKidString, and so does a merged one', () => {
		// Catches: a label that makes the toast sentence too long for a child.
		for (const row of STICKERS) {
			const text = stickerToastText(row.label);
			expect(lintKidString(text), text).toEqual([]);
		}
		expect(lintKidString(planStickerToast([], ['a', 'b', 'c'], false, label).show!.text)).toEqual([]);
		const longest = [...STICKERS].sort((a, b) => b.label.split(' ').length - a.label.split(' ').length)[0].label;
		expect(lintKidString(stickerToastText(longest)), longest).toEqual([]);
		// The lint is real: a label of 12 words breaks the 12-word limit once "Sticker:" is added.
		expect(lintKidString(stickerToastText('one two three four five six seven eight nine ten eleven twelve'))).not.toEqual([]);
	});
});
