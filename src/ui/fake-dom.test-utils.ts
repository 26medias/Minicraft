// A very small DOM for tests of the UI classes that only build elements and listen to clicks (not shipped; only *.test.ts import it).
// Enough for ui/inventory.ts and ui/research-tree.ts: createElement, createElementNS (an SVG element is a FakeEl too), setAttribute, classList, dataset, style, children, listeners. It is not a browser: no layout, no CSS.
type Handler = (e: Record<string, unknown>) => void;

export class FakeEl {
	children: FakeEl[] = [];
	id = '';
	title = '';
	tabIndex = 0;
	textContent = '';
	type = '';
	placeholder = '';
	autocomplete = '';
	spellcheck = false;
	value = '';
	disabled = false;
	offsetWidth = 0;
	offsetHeight = 0;
	/** What getBoundingClientRect returns: a test sets it to place an element on the fake screen. */
	rect = { left: 0, top: 0, width: 0, height: 0 };
	scrollTop = 0;
	scrollLeft = 0;
	clientWidth = 0;
	clientHeight = 0;
	scrollWidth = 0;
	scrollHeight = 0;
	attrs: Record<string, string> = {};
	dataset: Record<string, string> = {};
	style: Record<string, string> = {};
	private classes = new Set<string>();
	private listeners = new Map<string, Handler[]>();
	readonly classList = {
		add: (...c: string[]) => { for (const x of c) this.classes.add(x); },
		remove: (...c: string[]) => { for (const x of c) this.classes.delete(x); },
		toggle: (c: string, force?: boolean) => {
			const on = force ?? !this.classes.has(c);
			if (on) this.classes.add(c); else this.classes.delete(c);
			return on;
		},
		contains: (c: string) => this.classes.has(c),
	};
	constructor(readonly tag: string) {}
	get className(): string { return [...this.classes].join(' '); }
	set className(v: string) { this.classes = new Set(v.split(/\s+/).filter(Boolean)); }
	appendChild(c: FakeEl): FakeEl { this.children.push(c); return c; }
	append(...cs: FakeEl[]): void { this.children.push(...cs); }
	replaceChildren(...cs: FakeEl[]): void { this.children = [...cs]; }
	addEventListener(type: string, fn: Handler): void { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
	setAttribute(name: string, value: string): void { this.attrs[name] = value; }
	getAttribute(name: string): string | null { return this.attrs[name] ?? null; }
	getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number } {
		const r = this.rect;
		return { ...r, right: r.left + r.width, bottom: r.top + r.height };
	}
	focus(): void {}
	blur(): void {}
	scrollIntoView(): void {}
	/** Runs the element's listeners for `type`, as a click or key would. */
	fire(type: string, extra: Record<string, unknown> = {}): void {
		for (const fn of this.listeners.get(type) ?? []) fn({ stopPropagation() {}, preventDefault() {}, ...extra });
	}
	/** Every descendant (and this element) for which `pred` holds, depth first. */
	find(pred: (e: FakeEl) => boolean): FakeEl[] {
		return [...(pred(this) ? [this] : []), ...this.children.flatMap((c) => c.find(pred))];
	}
	has(cls: string): boolean { return this.classes.has(cls); }
}

/** Installs `document`, `window` and `requestAnimationFrame` as fakes; returns what undoes it. */
export function installFakeDom(): () => void {
	const g = globalThis as unknown as Record<string, unknown>;
	const saved = { document: g.document, window: g.window, requestAnimationFrame: g.requestAnimationFrame };
	g.document = { createElement: (tag: string) => new FakeEl(tag), createElementNS: (_ns: string, tag: string) => new FakeEl(tag) };
	g.window = { addEventListener() {} };
	g.requestAnimationFrame = () => 0;
	return () => {
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete g[k]; else g[k] = v;
		}
	};
}
