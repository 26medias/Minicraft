// Mod system S6.4 (spec §7.2 HUD): the `mod` toast kind. At most 3 mod toasts on screen; toasts with the same merge key within
// 2 s become one ("+1 Bone", "+2 Bone" -> "+3 Bone"). The rules are pure so they are tested without a DOM.
import { describe, it, expect } from 'vitest';
import { nextToasts, mergeToastText, planModToast, modToastsOf, MOD_TOASTS_MAX, MOD_MERGE_MS, type ToastKind } from './toasts';

const t = (kind: ToastKind, id: string) => ({ kind, id });
type Rec = { key: string | null; text: string; at: number; id: string };
const rec = (id: string, key: string | null, text: string, at: number): Rec => ({ id, key, text, at });

describe('nextToasts with mod toasts', () => {
	it('at most 3 mod toasts: a fourth drops the oldest mod toast', () => {
		expect(MOD_TOASTS_MAX).toBe(3);
		const a = t('mod', 'a'), b = t('mod', 'b'), c = t('mod', 'c'), d = t('mod', 'd');
		expect(nextToasts([a, b], c)).toEqual({ keep: [a, b, c], drop: [] });
		expect(nextToasts([a, b, c], d)).toEqual({ keep: [b, c, d], drop: [a] });
	});
	it('a mod toast never evicts a multiplayer or cheat toast, and a cheat toast never evicts a mod toast', () => {
		const mp = t('mp', 'm'), ch = t('cheat', 'c'), a = t('mod', 'a'), b = t('mod', 'b'), c = t('mod', 'c'), d = t('mod', 'd');
		expect(nextToasts([mp, ch, a, b, c], d)).toEqual({ keep: [mp, ch, b, c, d], drop: [a] });
		const ch2 = t('cheat', 'c2');
		expect(nextToasts([a, ch], ch2)).toEqual({ keep: [a, ch2], drop: [ch] });
	});
});

describe('mergeToastText', () => {
	it('adds the counts of "+N name" with the same name', () => {
		expect(mergeToastText('+1 Bone', '+2 Bone')).toBe('+3 Bone');
		expect(mergeToastText('+10 Bone', '+5 Bone')).toBe('+15 Bone');
	});
	it('replaces the text when the names differ or there is no count', () => {
		expect(mergeToastText('+1 Bone', '+2 Arrow')).toBe('+2 Arrow');
		expect(mergeToastText('Wave 1', 'Wave 2')).toBe('Wave 2');
		expect(mergeToastText('+1 Bone', 'Gone')).toBe('Gone');
	});
});

describe('planModToast', () => {
	it('merges into the latest toast with the same key inside 2 s', () => {
		expect(MOD_MERGE_MS).toBe(2000);
		const live = [rec('x', 'siege:bone', '+1 Bone', 1000), rec('y', 'siege:arrow', '+1 Arrow', 1500)];
		const p = planModToast(live, { text: '+2 Bone', merge: 'siege:bone' }, 2900);
		expect(p).toEqual({ kind: 'merge', target: live[0], text: '+3 Bone' });
	});
	it('does not merge after 2 s, for another key, or without a key: it adds', () => {
		const live = [rec('x', 'siege:bone', '+1 Bone', 1000)];
		expect(planModToast(live, { text: '+2 Bone', merge: 'siege:bone' }, 3001)).toEqual({ kind: 'add', drop: [] });
		expect(planModToast(live, { text: '+2 Bone', merge: 'siege:other' }, 1500)).toEqual({ kind: 'add', drop: [] });
		expect(planModToast(live, { text: '+2 Bone' }, 1500)).toEqual({ kind: 'add', drop: [] });
	});
	it('adding past the cap names the toast to drop', () => {
		const live = [rec('a', null, 'A', 0), rec('b', null, 'B', 0), rec('c', null, 'C', 0)];
		expect(planModToast(live, { text: 'D' }, 10)).toEqual({ kind: 'add', drop: [live[0]] });
	});
});

describe('modToastsOf', () => {
	it('picks the merge toasts of one mod by the `<mod>:` prefix, and no others', () => {
		const live = [rec('a', 'siege:bone', '', 0), rec('b', 'siege2:bone', '', 0), rec('c', null, '', 0), rec('d', 'siege:arrow', '', 0)];
		expect(modToastsOf(live, 'siege').map((r) => r.id)).toEqual(['a', 'd']);
	});
});
