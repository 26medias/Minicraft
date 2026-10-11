// Siege spec C section 4.3 and plan C3b.3: the Parents panel "Treasure Siege" (the world switch). The menu is the real MainMenu over the small fake DOM,
// with a fake MpApi; the PIN and the plan live in a stub localStorage. The panel must sit inside the PIN gate of its screen, ask for it once, and
// keep every switch on the answer of the server.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ACTIVE_PACKS, packByName } from '../mods/registry';
import type { PackDef } from '../mods/types';
import { PARENTS_FAILED, PARENTS_LOADING, PARENTS_NO_PIN, PARENTS_RELOAD, PARENTS_SLEEPING } from '../mods/mp-text';
import type { MpApi, MpWorldRow } from '../net/mp-api';
import type { PersistenceAdapter } from '../persistence/adapter';
import { PIN_KEY, savePlan } from '../persistence/plan';
import type { Plan } from '../game/plan';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { lintKidString } from './kid-strings';
import { MainMenu } from './menu';
import { MODS_TEXT } from './mods-panel';

/** The small fake DOM, plus what the menu screens use beyond the inventory's needs. */
class El extends FakeEl {
	parent: El | null = null;
	onclick: (() => void) | null = null;
	onkeydown: ((e: { key: string }) => void) | null = null;
	attrs: Record<string, string> = {};
	htmlFor = ''; src = ''; alt = ''; inputMode = ''; maxLength = 0;
	setAttribute(k: string, v: string): void { this.attrs[k] = v; }
	querySelector<T = El>(sel: string): T | null {
		const id = sel.startsWith('#') ? sel.slice(1) : '';
		return (this.find((e) => e.id === id)[0] ?? null) as unknown as T | null;
	}
	set innerHTML(_v: string) { this.children = []; }
	get innerHTML(): string { return ''; }
	override appendChild(c: FakeEl): FakeEl { (c as El).parent = this; return super.appendChild(c); }
	override append(...cs: FakeEl[]): void { for (const c of cs) (c as El).parent = this; super.append(...cs); }
	insertBefore(c: FakeEl, ref: FakeEl | null): void {
		(c as El).parent = this;
		const at = ref === null ? -1 : this.children.indexOf(ref);
		if (at < 0) this.children.push(c); else this.children.splice(at, 0, c);
	}
	remove(): void { if (this.parent !== null) this.parent.children = this.parent.children.filter((x) => x !== this); }
	click(): void { this.onclick?.(); }
}

const store: Record<string, string> = {};
const localStorageMock = {
	getItem: (k: string) => store[k] ?? null,
	setItem: (k: string, v: string) => { store[k] = v; },
	removeItem: (k: string) => { delete store[k]; },
};

let undo: () => void;
beforeEach(() => {
	undo = installFakeDom();
	(globalThis as unknown as { document: { createElement(t: string): El } }).document.createElement = (t) => new El(t);
	vi.stubGlobal('localStorage', localStorageMock);
	for (const k of Object.keys(store)) delete store[k];
});
afterEach(() => { undo(); vi.unstubAllGlobals(); });

const siege = packByName('siege');
const world = (uuid: string, name: string, mods: string[] | undefined): MpWorldRow => ({ uuid, name, mustMine: false, createdAt: 1, online: [], ...(mods === undefined ? {} : { mods }) });

type FakeMp = { listWorlds: ReturnType<typeof vi.fn>; setWorldMods: ReturnType<typeof vi.fn> };
function fakeMp(rows: MpWorldRow[], put?: (uuid: string, mods: string[]) => Promise<MpWorldRow>): FakeMp {
	return {
		listWorlds: vi.fn(async () => rows),
		setWorldMods: vi.fn(put ?? (async (uuid: string, mods: string[]) => ({ ...(rows.find((r) => r.uuid === uuid) as MpWorldRow), mods }))),
	};
}

const adapter = {} as PersistenceAdapter;
function mount(mp: FakeMp | null) {
	const container = new El('div');
	const menu = new MainMenu(container as unknown as HTMLElement, adapter, mp as unknown as MpApi | null);
	const priv = menu as unknown as { renderParents(): void; renderPlanParents(unlocked?: boolean, flash?: string): void };
	const flush = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
	const byId = (id: string): El | undefined => container.find((e) => e.id === id)[0] as El | undefined;
	return {
		container, byId, flush,
		parents: (): void => priv.renderParents(),
		planParents: (unlocked: boolean): void => priv.renderPlanParents(unlocked),
		text: (): string => container.find(() => true).map((e) => e.textContent).join(' | '),
		switchOf: (uuid: string): El | undefined => byId(`parents-siege-switch-${uuid}`),
		typePin: (pin: string): void => {
			const input = byId('pin-input');
			if (input === undefined) throw new Error('no PIN prompt');
			input.value = pin;
			byId('pin-go')?.click();
		},
	};
}

const PLAN: Plan = { id: 'p1', mode: 'mp', worldId: null, worldName: null, startAt: Date.now() - 60_000, limitMin: 45, extraMin: 0, createdAt: Date.now() - 3_600_000 };

describe('the Parents panel "Treasure Siege"', () => {
	it('shows a loading line, then one switch per world with the state of its `mods`', async () => {
		const mp = fakeMp([world('u-1', 'Big World', ['siege']), world('u-2', 'Small World', []), world('u-3', 'Old Server World', undefined)]);
		const m = mount(mp);
		m.parents();
		expect(m.byId('parents-siege-status')?.textContent).toBe(PARENTS_LOADING);
		expect(m.byId('parents-siege-panel')?.find((e) => e.tag === 'h2')[0].textContent).toBe('Treasure Siege');
		expect(m.byId('parents-siege-panel')?.find((e) => e.textContent === siege.blurb)).toHaveLength(1);
		await m.flush();
		expect(m.byId('parents-siege-status')).toBeUndefined();     // the loading line is gone
		expect(m.switchOf('u-1')?.dataset.state).toBe('on');
		expect(m.switchOf('u-1')?.textContent).toBe(MODS_TEXT.on);
		expect(m.switchOf('u-2')?.dataset.state).toBe('off');
		expect(m.switchOf('u-2')?.textContent).toBe(MODS_TEXT.off);
		expect(m.switchOf('u-3')?.dataset.state).toBe('off');       // no `mods` at all: off
		expect(m.text()).toContain('Big World');
		expect(mp.listWorlds).toHaveBeenCalledTimes(1);
		// Only a pack that runs in multiplayer gets a panel: the test pack of the root project does not.
		expect(ACTIVE_PACKS.some((p) => p.name !== 'siege' && p.multiplayer !== true)).toBe(true);
		expect(m.container.find((e) => e.id.startsWith('parents-') && e.id !== 'parents-how' && !e.id.startsWith('parents-siege')).filter((e) => e.id.includes('panel'))).toEqual([]);
		expect(m.container.find((e) => e.tag === 'h2' && e.textContent === 'Probe')).toEqual([]);
	});

	it('a switch change sends the exact PUT and shows the state from the ANSWER, not from the request', async () => {
		const mp = fakeMp([world('u-1', 'Big World', [])], async (uuid) => world(uuid, 'Big World', []));   // the server answers "still off"
		const m = mount(mp);
		m.parents();
		await m.flush();
		m.switchOf('u-1')?.click();
		expect(m.switchOf('u-1')?.dataset.state).toBe('on');         // flips at once
		expect(m.switchOf('u-1')?.disabled).toBe(true);              // held while the PUT runs
		await m.flush();
		expect(mp.setWorldMods).toHaveBeenCalledTimes(1);
		expect(mp.setWorldMods).toHaveBeenCalledWith('u-1', ['siege']);
		expect(m.switchOf('u-1')?.dataset.state).toBe('off');        // the answer says off
		expect(m.switchOf('u-1')?.disabled).toBe(false);
	});

	it('turning a world on keeps the other mods of the row, and turning it off removes only this pack', async () => {
		const mp = fakeMp([world('u-1', 'Big World', ['other_pack'])]);
		const m = mount(mp);
		m.parents();
		await m.flush();
		m.switchOf('u-1')?.click();
		await m.flush();
		expect(mp.setWorldMods).toHaveBeenLastCalledWith('u-1', ['other_pack', 'siege']);
		expect(m.switchOf('u-1')?.dataset.state).toBe('on');
		m.switchOf('u-1')?.click();
		await m.flush();
		expect(mp.setWorldMods).toHaveBeenLastCalledWith('u-1', ['other_pack']);
		expect(m.switchOf('u-1')?.dataset.state).toBe('off');
	});

	it('a failed PUT puts the switch back and says so; the next good one clears the words', async () => {
		let fail = true;
		const mp = fakeMp([world('u-1', 'Big World', [])], async (uuid, mods) => {
			if (fail) throw new Error('503');
			return world(uuid, 'Big World', mods);
		});
		const m = mount(mp);
		m.parents();
		await m.flush();
		m.switchOf('u-1')?.click();
		await m.flush();
		expect(m.switchOf('u-1')?.dataset.state).toBe('off');        // back where it was
		expect(m.switchOf('u-1')?.textContent).toBe(MODS_TEXT.off);
		expect(m.switchOf('u-1')?.disabled).toBe(false);
		expect(m.byId('parents-siege-msg')?.textContent).toBe('Could not change it. Try again.');
		expect(m.byId('parents-siege-msg')?.textContent).toBe(PARENTS_FAILED);
		fail = false;
		m.switchOf('u-1')?.click();
		await m.flush();
		expect(m.switchOf('u-1')?.dataset.state).toBe('on');
		expect(m.byId('parents-siege-msg')?.textContent).toBe('');
	});

	it('a second press while the PUT is out sends nothing more', async () => {
		let release: (r: MpWorldRow) => void = () => undefined;
		const mp = fakeMp([world('u-1', 'Big World', [])], () => new Promise<MpWorldRow>((res) => { release = res; }));
		const m = mount(mp);
		m.parents();
		await m.flush();
		m.switchOf('u-1')?.click();
		m.switchOf('u-1')?.click();
		expect(mp.setWorldMods).toHaveBeenCalledTimes(1);
		release(world('u-1', 'Big World', ['siege']));
		await m.flush();
		expect(m.switchOf('u-1')?.dataset.state).toBe('on');
	});

	it('a server that is asleep shows the sleeping line and no list', async () => {
		const down: FakeMp = { listWorlds: vi.fn(async () => { throw new Error('timed out'); }), setWorldMods: vi.fn() };
		const a = mount(down);
		a.parents();
		await a.flush();
		expect(a.byId('parents-siege-sleeping')?.textContent).toBe('The multiplayer server is sleeping.');
		expect(a.byId('parents-siege-sleeping')?.textContent).toBe(PARENTS_SLEEPING);
		expect(a.container.find((e) => e.id.startsWith('parents-siege-switch-'))).toEqual([]);
		expect(a.byId('parents-siege-reload')).toBeUndefined();
	});

	it('a site with no multiplayer address shows no siege panel at all, in Parents and under a schedule', () => {
		const b = mount(null);
		b.parents();
		expect(b.byId('parents-siege-panel')).toBeUndefined();     // nothing to ask: a "sleeping" line would be a false alarm
		expect(b.byId('parents-siege-sleeping')).toBeUndefined();
		expect(b.byId('parents-siege-status')).toBeUndefined();
		expect(b.container.find((e) => e.tag === 'h2' && e.textContent === siege.label)).toEqual([]);
		expect(b.container.find((e) => e.id.startsWith('parents-siege-switch-'))).toEqual([]);
		savePlan(PLAN);
		const c = mount(null);
		c.planParents(true);
		expect(c.byId('parents-siege-panel')).toBeUndefined();
		expect(c.byId('parents-siege-sleeping')).toBeUndefined();
	});

	it('says "Players with an old page reload once." always, and "Anyone can use this. Set a PIN first." only when no PIN is set', async () => {
		const m = mount(fakeMp([world('u-1', 'Big World', [])]));
		m.parents();
		await m.flush();
		expect(m.byId('parents-siege-reload')?.textContent).toBe('Players with an old page reload once.');
		expect(m.byId('parents-siege-reload')?.textContent).toBe(PARENTS_RELOAD);
		expect(m.byId('parents-siege-nopin')?.textContent).toBe('Anyone can use this. Set a PIN first.');
		expect(m.byId('parents-siege-nopin')?.textContent).toBe(PARENTS_NO_PIN);

		store[PIN_KEY] = '1234';
		const withPin = mount(fakeMp([world('u-1', 'Big World', [])]));
		withPin.parents();
		withPin.typePin('1234');
		await withPin.flush();
		expect(withPin.byId('parents-siege-reload')).toBeDefined();
		expect(withPin.byId('parents-siege-nopin')).toBeUndefined();
	});
});

describe('the PIN gate', () => {
	it('is unchanged: with a PIN set nothing of the panel is drawn and the server is not asked until the PIN is right', async () => {
		store[PIN_KEY] = '1234';
		const mp = fakeMp([world('u-1', 'Big World', [])]);
		const m = mount(mp);
		m.parents();
		await m.flush();
		expect(m.byId('pin-input')).toBeDefined();
		expect(m.byId('parents-siege-panel')).toBeUndefined();
		expect(mp.listWorlds).not.toHaveBeenCalled();
		m.typePin('9999');                                           // a wrong PIN opens nothing
		await m.flush();
		expect(m.byId('pin-error')?.textContent).toBe('Wrong PIN');
		expect(m.byId('parents-siege-panel')).toBeUndefined();
		expect(mp.listWorlds).not.toHaveBeenCalled();
		m.typePin('1234');
		await m.flush();
		expect(m.byId('parents-siege-panel')).toBeDefined();
		expect(m.switchOf('u-1')).toBeDefined();
		expect(mp.listWorlds).toHaveBeenCalledTimes(1);
	});

	it('a flip never asks for the PIN again', async () => {
		store[PIN_KEY] = '1234';
		const mp = fakeMp([world('u-1', 'Big World', [])]);
		const m = mount(mp);
		m.parents();
		m.typePin('1234');
		await m.flush();
		m.switchOf('u-1')?.click();
		await m.flush();
		expect(m.byId('pin-input')).toBeUndefined();
		expect(m.switchOf('u-1')?.dataset.state).toBe('on');
		expect(mp.setWorldMods).toHaveBeenCalledTimes(1);
	});
});

describe('the same panel under a schedule (renderPlanParents)', () => {
	it('shows the switches after the PIN, and a flip keeps the plan screen and asks for no second PIN', async () => {
		store[PIN_KEY] = '1234';
		expect(savePlan(PLAN)).toBe(true);
		const mp = fakeMp([world('u-1', 'Big World', ['siege']), world('u-2', 'Small World', [])]);
		const m = mount(mp);
		m.planParents(false);
		await m.flush();
		expect(m.byId('pin-input')).toBeDefined();                   // locked until the PIN
		expect(m.byId('parents-siege-panel')).toBeUndefined();
		expect(mp.listWorlds).not.toHaveBeenCalled();
		m.typePin('1234');
		await m.flush();
		expect(m.byId('plan-summary')).toBeDefined();                // the plan screen is the one that shows it
		expect(m.switchOf('u-1')?.dataset.state).toBe('on');
		expect(m.switchOf('u-2')?.dataset.state).toBe('off');
		m.switchOf('u-2')?.click();
		await m.flush();
		expect(mp.setWorldMods).toHaveBeenCalledWith('u-2', ['siege']);
		expect(m.switchOf('u-2')?.dataset.state).toBe('on');
		expect(m.byId('pin-input')).toBeUndefined();                 // no second PIN prompt
		expect(m.byId('plan-summary')).toBeDefined();
		expect(m.byId('plan-end')).toBeDefined();
	});

	it('already unlocked (the Parents button of the locked screen after a PIN): the panel shows with no prompt', async () => {
		store[PIN_KEY] = '1234';
		savePlan(PLAN);
		const m = mount(fakeMp([world('u-1', 'Big World', [])]));
		m.planParents(true);
		await m.flush();
		expect(m.byId('pin-input')).toBeUndefined();
		expect(m.switchOf('u-1')).toBeDefined();
	});
});

describe('a build with no multiplayer pack', () => {
	it('draws no panel, asks the server nothing, and leaves the Parents screen as it was', async () => {
		const saved = [...ACTIVE_PACKS];
		const packs = ACTIVE_PACKS as PackDef[];
		packs.length = 0;
		try {
			const mp = fakeMp([world('u-1', 'Big World', [])]);
			const m = mount(mp);
			m.parents();
			await m.flush();
			expect(m.container.find((e) => e.id.startsWith('parents-siege'))).toEqual([]);
			expect(mp.listWorlds).not.toHaveBeenCalled();
			expect(m.text()).toContain('Parent PIN');
		} finally {
			packs.push(...saved);
		}
		expect(ACTIVE_PACKS.length).toBe(saved.length);
	});
});

describe('the words of the panel', () => {
	it('every string the panel adds passes the kid-string lint', () => {
		for (const s of [PARENTS_LOADING, PARENTS_SLEEPING, PARENTS_FAILED, PARENTS_RELOAD, PARENTS_NO_PIN, MODS_TEXT.on, MODS_TEXT.off, siege.label, siege.blurb]) {
			expect(lintKidString(s), s).toEqual([]);
		}
	});
});
