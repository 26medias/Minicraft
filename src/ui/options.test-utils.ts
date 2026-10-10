// A minimal DOM and localStorage for rendering the Options screen in a node test (S5b). Not shipped.
import { vi } from 'vitest';
import { OptionsMenu } from './options';

class FakeEl {
	id = '';
	className = '';
	textContent = '';
	children: FakeEl[] = [];
	onclick: (() => void) | null = null;
	classList = { add: () => {}, remove: () => {}, toggle: () => {} };
	set innerHTML(_v: string) { this.children = []; }
	appendChild(c: FakeEl): FakeEl { this.children.push(c); return c; }
}

const walk = (el: FakeEl, out: FakeEl[] = []): FakeEl[] => {
	out.push(el);
	for (const c of el.children) walk(c, out);
	return out;
};

/** The keybinding rows the Options screen renders for these stored options (null = nothing stored): label and button text. */
export function renderOptionsRows(stored: unknown = null): Array<{ label: string; button: string }> {
	const store = new Map<string, string>();
	if (stored !== null) store.set('minicraft:v1:options', JSON.stringify(stored));
	vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
	vi.stubGlobal('document', { createElement: () => new FakeEl() });
	try {
		const container = new FakeEl();
		const menu = new OptionsMenu(container as unknown as HTMLElement);
		menu.show(() => {});
		return walk(container)
			.filter((e) => e.className === 'keybinding-row')
			.map((row) => ({ label: row.children[0].textContent, button: row.children[1].textContent }));
	} finally {
		vi.unstubAllGlobals();
	}
}
