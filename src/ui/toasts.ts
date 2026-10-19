/** How long a toast stays up. */
export const TOAST_MS = 6_000;
/** The cheat toast's dot (spec §8). */
export const CHEAT_TOAST_COLOR = '#f5c542';

export type ToastKind = 'mp' | 'cheat' | 'mod' | 'sticker';

/** Mod system spec §7.2: at most this many mod toasts on screen. */
export const MOD_TOASTS_MAX = 3;
/** Mod toasts with the same merge key inside this window become one. */
export const MOD_MERGE_MS = 2_000;

/**
 * The cap (spec §8): at most one cheat toast; a new one replaces it. Multiplayer toasts are
 * never evicted and never capped. A mod toast (mod system spec §7.2) keeps at most MOD_TOASTS_MAX mod toasts on screen:
 * the oldest goes first. Pure, so the rule is unit-tested without a DOM.
 */
export function nextToasts<T extends { kind: ToastKind }>(current: readonly T[], incoming: T): { keep: T[]; drop: T[] } {
	if (incoming.kind === 'mod') {
		const mods = current.filter((x) => x.kind === 'mod');
		const drop = mods.slice(0, Math.max(0, mods.length - (MOD_TOASTS_MAX - 1)));
		return { keep: [...current.filter((x) => !drop.includes(x)), incoming], drop };
	}
	if (incoming.kind !== 'cheat') return { keep: [...current, incoming], drop: [] };
	return {
		keep: [...current.filter((x) => x.kind !== 'cheat'), incoming],
		drop: current.filter((x) => x.kind === 'cheat'),
	};
}

/** "+1 Bone" then "+2 Bone" read "+3 Bone"; any other pair of texts reads the newer one. */
export function mergeToastText(prev: string, next: string): string {
	const a = /^\+(\d+) (.+)$/.exec(prev), b = /^\+(\d+) (.+)$/.exec(next);
	return a && b && a[2] === b[2] ? `+${Number(a[1]) + Number(b[1])} ${a[2]}` : next;
}

type ModRec = { key: string | null; text: string; at: number };

/** A new mod toast: merge into the newest toast with its key inside the window, else add it (and drop what the cap pushes out). */
export function planModToast<T extends ModRec>(live: readonly T[], incoming: { text: string; merge?: string }, now: number): { kind: 'merge'; target: T; text: string } | { kind: 'add'; drop: T[] } {
	if (incoming.merge !== undefined) {
		for (let i = live.length - 1; i >= 0; i--) {
			if (live[i].key === incoming.merge && now - live[i].at <= MOD_MERGE_MS) return { kind: 'merge', target: live[i], text: mergeToastText(live[i].text, incoming.text) };
		}
	}
	return { kind: 'add', drop: live.slice(0, Math.max(0, live.length - (MOD_TOASTS_MAX - 1))) };
}

/** The mod toasts that carry a merge key of this mod (`<mod>:<key>`). */
export function modToastsOf<T extends { key: string | null }>(live: readonly T[], mod: string): T[] {
	return live.filter((x) => x.key !== null && x.key.startsWith(`${mod}:`));
}

type Live = { kind: ToastKind; el: HTMLDivElement; key: string | null; text: string; at: number; label: HTMLSpanElement; timer: ReturnType<typeof setTimeout> | undefined };

/**
 * The one top-right toast stack of the page, shared by solo and multiplayer (spec §8). The DOM
 * names stay the multiplayer ones: E5 and menu.ts rely on them. `.solo` moves the stack
 * below the #save-status pill.
 */
export class Toasts {
	private host: HTMLDivElement;
	private live: Live[] = [];

	constructor(app: HTMLElement) {
		this.host = document.createElement('div');
		this.host.id = 'mp-toasts';
		app.appendChild(this.host);
	}

	setSolo(solo: boolean): void {
		this.host.classList.toggle('solo', solo);
	}

	show(text: string, color?: string, kind: ToastKind = 'mp'): void {
		const el = document.createElement('div');
		el.className = kind === 'sticker' ? 'mp-toast sticker-toast' : 'mp-toast';
		if (color !== undefined) {
			const dot = document.createElement('span');
			dot.className = 'mp-dot';
			dot.style.background = color;
			el.appendChild(dot);
		}
		const span = document.createElement('span');
		span.className = 'mp-toast-text';
		span.textContent = text;
		el.appendChild(span);
		const entry: Live = { kind, el, key: null, text, at: Date.now(), label: span, timer: undefined };
		const { keep, drop } = nextToasts(this.live, entry);
		for (const d of drop) this.remove(d);
		this.live = keep;
		this.host.appendChild(el);
		this.arm(entry);
	}

	/**
	 * A toast from a mod (mod system spec §7.2): at most 3 on screen, and one with the same merge key as a toast up less than 2 s
	 * becomes that toast ("+1 Bone" + "+2 Bone" = "+3 Bone"), which stays up for a fresh TOAST_MS.
	 */
	showMod(text: string, merge?: string): void {
		const now = Date.now();
		const plan = planModToast(this.live.filter((x) => x.kind === 'mod'), { text, merge }, now);
		if (plan.kind === 'merge') {
			plan.target.text = plan.text;
			plan.target.at = now;
			plan.target.label.textContent = plan.text;
			this.arm(plan.target);
			return;
		}
		this.show(text, undefined, 'mod');
		const entry = this.live[this.live.length - 1];
		entry.key = merge ?? null;
	}

	/** Remove the merge toasts of one mod (it was switched off). */
	clearMod(mod: string): void {
		for (const t of modToastsOf(this.live.filter((x) => x.kind === 'mod'), mod)) this.remove(t);
	}

	private arm(entry: Live): void {
		clearTimeout(entry.timer);
		entry.timer = setTimeout(() => this.remove(entry), TOAST_MS);
	}

	private remove(entry: Live): void {
		clearTimeout(entry.timer);
		entry.el.remove();
		this.live = this.live.filter((x) => x !== entry);
	}
}
