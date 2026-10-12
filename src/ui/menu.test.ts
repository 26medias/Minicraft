// No switches (2026-10-12): the Parents screens have NO Treasure Siege panel, in any build, with or without a multiplayer server, and the PIN gate
// still works. The menu is the real MainMenu over the small fake DOM, with a fake MpApi; the PIN and the plan live in a stub localStorage.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ACTIVE_PACKS, packByName } from '../mods/registry';
import type { MpApi, MpWorldRow } from '../net/mp-api';
import type { PersistenceAdapter } from '../persistence/adapter';
import { PIN_KEY, savePlan } from '../persistence/plan';
import type { Plan } from '../game/plan';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { MainMenu } from './menu';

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

const world = (uuid: string, name: string): MpWorldRow => ({ uuid, name, mustMine: false, createdAt: 1, online: [], mods: ['siege'] });

type FakeMp = { listWorlds: ReturnType<typeof vi.fn> };
const fakeMp = (rows: MpWorldRow[]): FakeMp => ({ listWorlds: vi.fn(async () => rows) });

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
		siegeBits: (): FakeEl[] => container.find((e) => e.id.startsWith('parents-siege') || e.id.startsWith('mods-switch') || /siege|treasure/i.test(e.textContent)),
		typePin: (pin: string): void => {
			const input = byId('pin-input');
			if (input === undefined) throw new Error('no PIN prompt');
			input.value = pin;
			byId('pin-go')?.click();
		},
	};
}

const PLAN: Plan = { id: 'p1', mode: 'mp', worldId: null, worldName: null, startAt: Date.now() - 60_000, limitMin: 45, extraMin: 0, createdAt: Date.now() - 3_600_000 };

describe('Parents has no Treasure Siege panel', () => {
	it('the siege is a shipped multiplayer pack here (so the old panel would have been drawn)', () => {
		// Red if this stops being true: the tests below would then pass for the wrong reason.
		expect(packByName('siege').multiplayer).toBe(true);
		expect(ACTIVE_PACKS.some((p) => p.multiplayer === true)).toBe(true);
	});

	it('Parents with a multiplayer server: no panel, no world list call, no switch', async () => {
		// Red on: siegePanels() coming back in renderParents (the server would be asked for the worlds and a panel drawn).
		const mp = fakeMp([world('u-1', 'Big World'), world('u-2', 'Small World')]);
		const m = mount(mp);
		m.parents();
		await m.flush();
		expect(m.siegeBits()).toEqual([]);
		expect(mp.listWorlds).not.toHaveBeenCalled();
	});

	it('Parents under a schedule: no panel either', async () => {
		store[PIN_KEY] = '1234';
		expect(savePlan(PLAN)).toBe(true);
		const mp = fakeMp([world('u-1', 'Big World')]);
		const m = mount(mp);
		m.planParents(true);
		await m.flush();
		expect(m.byId('plan-summary')).toBeDefined();
		expect(m.siegeBits()).toEqual([]);
		expect(mp.listWorlds).not.toHaveBeenCalled();
	});
});

describe('the PIN gate is unchanged', () => {
	it('with a PIN set the prompt shows first; a wrong PIN opens nothing; the right PIN opens Parents', async () => {
		store[PIN_KEY] = '1234';
		const m = mount(fakeMp([world('u-1', 'Big World')]));
		m.parents();
		await m.flush();
		expect(m.byId('pin-input')).toBeDefined();
		m.typePin('9999');
		await m.flush();
		expect(m.byId('pin-error')?.textContent).toBe('Wrong PIN');
		m.typePin('1234');
		await m.flush();
		expect(m.byId('pin-input')).toBeUndefined();
		expect(m.siegeBits()).toEqual([]);
	});
});
