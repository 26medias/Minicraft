// Mod system S5b (spec §4): the controls screen row and the Options rebinding row for the R key, and how a stored binding on
// KeyR loads. The root project has the test pack compiled in; rotate.nopack.test.ts pins the screens with no facing block.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { controlRows } from './controls-model';
import { renderOptionsRows } from './options.test-utils';
import { bindingLabel, visibleActions as visibleFromOptions } from './options';
import { ACTIONS, ACTION_LABEL, DEFAULT_KEYBINDINGS, visibleActions } from '../data/keybindings.data';
import { loadOptions, saveOptions } from '../persistence/options';
import { hasFacingBlocks } from '../mods/registry';
import golden from '../mods/nopack.golden.json';

afterEach(() => vi.unstubAllGlobals());

describe('the controls screen row', () => {
	it('shows "Turn a block or the shape: R" right after "Swap a block" once the R key is live', () => {
		const rows = controlRows(DEFAULT_KEYBINDINGS, undefined, true);
		const i = rows.findIndex((r) => r.does === 'Swap a block');
		expect(rows[i + 1]).toEqual({ does: 'Turn a block or the shape', keys: 'R' });
		expect(rows[i + 2]).toEqual({ does: 'Change the shape', keys: 'T' });
		expect(rows).toHaveLength(18);
	});

	it('is hidden while the R key is not live, and then the rows are exactly the golden 17', () => {
		expect(controlRows(DEFAULT_KEYBINDINGS, undefined, false)).toEqual(golden.controlRows);
		expect(controlRows(DEFAULT_KEYBINDINGS)).toEqual(golden.controlRows);
	});

	it('with the row shown, every other row equals the golden row', () => {
		expect(controlRows(DEFAULT_KEYBINDINGS, undefined, true).filter((r) => r.does !== 'Turn a block or the shape')).toEqual(golden.controlRows);
	});

	it('follows a rebinding, and drops when unbound', () => {
		expect(controlRows({ ...DEFAULT_KEYBINDINGS, rotate: 'KeyG' }, undefined, true).find((r) => r.does === 'Turn a block or the shape')!.keys).toBe('G');
		expect(controlRows({ ...DEFAULT_KEYBINDINGS, rotate: '' }, undefined, true).find((r) => r.does === 'Turn a block or the shape')).toBeUndefined();
	});

	it('shows R on the action that really uses it: Light TNT rebound to R keeps R, the turn row drops', () => {
		const rows = controlRows({ ...DEFAULT_KEYBINDINGS, ignite: 'KeyR' }, undefined, true);
		expect(rows.find((r) => r.does === 'Light TNT')!.keys).toBe('R');
		expect(rows.find((r) => r.does === 'Turn a block or the shape')).toBeUndefined();
	});
});

describe('the Options screen', () => {
	it('lists the rotate row last when a facing block exists (root project)', () => {
		expect(hasFacingBlocks()).toBe(true);
		const rows = renderOptionsRows();
		expect(rows).toHaveLength(25);
		expect(rows[24]).toEqual({ label: ACTION_LABEL.rotate, button: 'KeyR' });
		expect(rows.slice(0, 24)).toEqual(golden.optionsActionRows.map((r) => ({ label: r.label, button: r.button })));
	});

	it('visibleActions is also exported by options.ts', () => {
		expect(visibleFromOptions).toBe(visibleActions);
		expect(visibleActions(true)).toHaveLength(ACTIONS.length);
		expect(bindingLabel('KeyR')).toBe('KeyR');
	});

	it('shows a stored binding for rotate', () => {
		const rows = renderOptionsRows({ keybindings: { ...DEFAULT_KEYBINDINGS, rotate: 'KeyG' } });
		expect(rows[24]).toEqual({ label: 'Turn a Block', button: 'KeyG' });
	});
});

describe('stored bindings', () => {
	const stub = (stored: unknown) => {
		const store = new Map<string, string>();
		if (stored !== null) store.set('minicraft:v1:options', JSON.stringify(stored));
		vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
		return store;
	};

	it('a saved binding already on KeyR is kept; rotate loads unbound', () => {
		// Catches a loadOptions that hands KeyR to the new action: Ignite would stop working for a player who chose R.
		const { rotate, ...old } = DEFAULT_KEYBINDINGS;
		void rotate;
		stub({ keybindings: { ...old, ignite: 'KeyR', toggleFly: 'KeyF' } });
		const o = loadOptions();
		expect(o.keybindings.ignite).toBe('KeyR');
		expect(o.keybindings.rotate).toBe('');
	});

	it('a save from before the R key (no rotate, nobody on KeyR) gives rotate its default', () => {
		const { rotate, ...old } = DEFAULT_KEYBINDINGS;
		void rotate;
		stub({ keybindings: old });
		expect(loadOptions().keybindings.rotate).toBe('KeyR');
	});

	it('a stored rotate binding is kept, and saving writes "rotate" into the JSON (accepted)', () => {
		const store = stub({ keybindings: { ...DEFAULT_KEYBINDINGS, rotate: 'KeyG' } });
		const o = loadOptions();
		expect(o.keybindings.rotate).toBe('KeyG');
		saveOptions(o);
		expect(JSON.parse(store.get('minicraft:v1:options')!).keybindings.rotate).toBe('KeyG');
	});
});
