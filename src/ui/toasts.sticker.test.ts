// Earn plan 6, Task 4: the `sticker` toast kind. It has its own kind, so a cheat toast does not evict it and it does not evict a cheat toast
// (the `cheat` kind replaces the previous toast: reusing it would lose a quest toast or another sticker toast).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { Toasts, nextToasts, type ToastKind } from './toasts';

const t = (kind: ToastKind, id: string) => ({ kind, id });

describe('nextToasts with sticker toasts', () => {
	it('a cheat toast does not evict a sticker toast, and a sticker toast does not evict a cheat toast', () => {
		// Catches: a sticker toast that uses the `cheat` kind (it would replace the previous toast).
		const s = t('sticker', 's'), c = t('cheat', 'c'), c2 = t('cheat', 'c2');
		expect(nextToasts([s], c)).toEqual({ keep: [s, c], drop: [] });
		expect(nextToasts([c], s)).toEqual({ keep: [c, s], drop: [] });
		expect(nextToasts([s, c], c2)).toEqual({ keep: [s, c2], drop: [c] });
	});
	it('sticker toasts stack and are never capped by the pure rule (the queue shows one at a time)', () => {
		const a = t('sticker', 'a'), b = t('sticker', 'b');
		expect(nextToasts([a], b)).toEqual({ keep: [a, b], drop: [] });
	});
});

describe('Toasts.show with the sticker kind', () => {
	let undo: () => void;
	const parents: FakeEl[] = [];
	beforeEach(() => {
		undo = installFakeDom();
		parents.length = 0;
		vi.useFakeTimers();
		// FakeEl has no remove() (nothing else needed it): a toast that is evicted leaves its parent.
		const g = globalThis as unknown as { document: { createElement: (tag: string) => FakeEl } };
		const make = g.document.createElement;
		g.document.createElement = (tag) => {
			const el = make(tag);
			(el as unknown as { remove: () => void }).remove = () => { for (const p of parents) p.children = p.children.filter((c) => c !== el); };
			if (el.tag === 'div') parents.push(el);
			return el;
		};
	});
	afterEach(() => { vi.useRealTimers(); undo(); });
	it('a sticker toast carries the sticker-toast class (the sparkle) and a cheat toast does not', () => {
		// Catches: a sparkle class missing, or on every toast.
		const host = new FakeEl('div');
		const toasts = new Toasts(host as unknown as HTMLElement);
		toasts.show('Sticker: Digger!', '#f5c542', 'sticker');
		toasts.show('Quest done: Dig!', '#f5c542', 'cheat');
		const list = (host.children[0] as FakeEl).children;
		expect(list).toHaveLength(2);
		expect(list[0].has('sticker-toast')).toBe(true);
		expect(list[1].has('sticker-toast')).toBe(false);
	});
	it('a cheat toast leaves the sticker toast on screen', () => {
		const host = new FakeEl('div');
		const toasts = new Toasts(host as unknown as HTMLElement);
		toasts.show('Sticker: Digger!', '#f5c542', 'sticker');
		toasts.show('one', '#f5c542', 'cheat');
		toasts.show('two', '#f5c542', 'cheat');
		const el = host.children[0] as FakeEl;
		expect(el.children.map((c) => c.find((e) => e.has('mp-toast-text'))[0].textContent)).toEqual(['Sticker: Digger!', 'two']);
	});
});
