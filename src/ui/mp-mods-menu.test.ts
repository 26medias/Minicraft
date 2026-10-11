// Siege spec C section 8 and plan C3b.2: the multiplayer Esc entry, its switch (OFF at first), the host line, and the two toasts. `mountEsc` builds the
// REAL PauseMenu, the REAL multiplayer panel and the REAL MpModLink over the small fake DOM; only main.ts's own glue (a few lines) is copied here, and a
// source scan of main.ts at the end pins that glue.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createModDrawing, type MobDraw } from '../mods/mod-drawing';
import { buildMpLink, type MpModLink } from '../mods/mp-link';
import { OFF_TOAST, SLEEPING_LINE_FRIEND, SLEEPING_LINE_PARENT } from '../mods/mp-text';
import { ACTIVE_PACKS, mpActivePacks, packByName } from '../mods/registry';
import { extrasModsOn } from '../net/mp-sync';
import type { ExtrasData } from '../net/protocol';
import { FakeEl, installFakeDom } from './fake-dom.test-utils';
import { lintKidString } from './kid-strings';
import { MODS_TEXT, buildMpModsPanel, hostLineFor, listedKnownPacks, mpSwitchIsOn } from './mods-panel';
import { PauseMenu } from './pause-menu';

/** A FakeEl that finds descendants by `#id`, as PauseMenu's focus calls need (the same helper as pause-menu.test.ts). */
class El extends FakeEl {
	querySelector<T = El>(sel: string): T | null {
		const id = sel.slice(1);
		return (this.find((e) => e.id === id)[0] ?? null) as unknown as T | null;
	}
	set innerHTML(_v: string) { this.children = []; }
}

let undo: () => void;
beforeEach(() => {
	undo = installFakeDom();
	(globalThis as unknown as { document: { createElement(t: string): El } }).document.createElement = (t) => new El(t);
});
afterEach(() => undo());

const siege = packByName('siege');
const ME = 1;

type EscOpts = {
	welcomeMods: string[] | undefined;
	welcomeHosts?: string[];
	extras: ExtrasData | Record<string, unknown>;
	parentsPin?: boolean;
	cloudHealth?: 'down';
};

const textOf = (e: FakeEl): string => [e.textContent, ...e.children.map(textOf)].join(' ');

function mountEsc(o: EscOpts) {
	let listed: string[] | undefined = o.welcomeMods;
	let modsOn = extrasModsOn(o.extras as ExtrasData);
	const toasts: string[] = [];
	const sent: { kind?: string; data?: { on?: boolean } }[] = [];
	const spawned: number[] = [];
	let nextId = 100;
	const mobs: MobDraw = {
		registerModel: () => undefined,
		spawn: () => { const id = nextId++; spawned.push(id); return id; },
		move: () => undefined, hurt: () => undefined, remove: () => undefined, update: () => undefined, warm: () => undefined, dispose: () => undefined,
	};
	const drawing = createModDrawing({
		packs: [siege],
		makeMobs: () => mobs,
		warm: () => undefined,
		particles: { spawnPuff: () => undefined, spawnBlast: () => undefined, spawnShot: () => undefined },
		cracks: { setGroup: () => undefined, clearGroup: () => undefined, clearPrefix: () => undefined },
		audio: () => ({
			at: () => undefined, local: () => undefined, boomNow: () => undefined, registerSynths: () => undefined, clearSynths: () => undefined,
		}),
	});
	// The cloud gate must never be asked: a fetch that fails (the cloud is down) is the control for "the panel does not read /health".
	const fetchSpy = vi.fn(async () => { throw new Error('cloud is down'); });
	if (o.cloudHealth === 'down') vi.stubGlobal('fetch', fetchSpy);

	// main.ts: buildMpLink with these deps, then setSwitch(mpSwitchOn()).
	const link: MpModLink | null = buildMpLink({
		welcome: { you: ME, mods: listed ? [...listed] : undefined, hosts: o.welcomeHosts },
		packs: [siege],
		send: (msg) => { sent.push(msg as (typeof sent)[number]); return true; },
		drawing,
		hud: { setLine: () => undefined, setBar: () => undefined, clearMod: () => undefined },
		toast: (text) => { toasts.push(text); },
		give: () => true,
		regrantTreasure: () => undefined, markCrafted: () => undefined,
		onPackOff: () => { toasts.push(OFF_TOAST); },
		research: () => [],
		nowMs: () => 0,
	});
	const switchOn = (): boolean => mpActivePacks(listed, { on: modsOn }).length > 0;
	link?.setSwitch(switchOn());

	// main.ts: setMpPackSwitch, the panel, the entry.
	let panel: { refresh(): void } | null = null;
	const setOn = (name: string, on: boolean): void => {
		modsOn = on ? [...new Set([...modsOn, name])] : modsOn.filter((n) => n !== name);
		link?.setSwitch(switchOn());
	};
	const container = new El('div');
	const menu = new PauseMenu(container as unknown as HTMLElement, () => []);
	menu.modsPacks = () => listedKnownPacks(listed, ACTIVE_PACKS);
	menu.modsPanel = (card) => {
		panel = buildMpModsPanel(card, {
			packs: () => listedKnownPacks(listed, ACTIVE_PACKS),
			isOn: (name) => mpSwitchIsOn(listed, modsOn, name),
			setOn,
			hostLine: () => hostLineFor(link, o.parentsPin === true),
			paintPicture: () => undefined,
		});
	};
	const click = (e: FakeEl): void => (e as unknown as { onclick: () => void }).onclick();
	const openCard = (): void => { menu.open('Paused'); };
	const openPanel = (): void => {
		if (menu.isOpen && container.find((e) => e.id === 'mods-panel').length > 0) return;   // already looking at it: a re-open would reset the panel
		openCard();
		const entry = container.find((e) => e.id === 'pause-mods')[0];
		if (entry === undefined) throw new Error('no Esc entry');
		click(entry);
	};
	const sw = (): El => container.find((e) => e.id === 'mods-switch-siege')[0] as El;
	return {
		/** The Esc entry on the card, null when the world offers none. */
		entry: (): FakeEl | null => { openCard(); return container.find((e) => e.id === 'pause-mods')[0] ?? null; },
		switchState: (): boolean => { openPanel(); return sw().dataset.state === 'on'; },
		switchDisabled: (): boolean => { openPanel(); return sw().disabled; },
		panelText: (): string => { openPanel(); return textOf(container.find((e) => e.id === 'mods-panel')[0]); },
		panelTitle: (): string => container.find((e) => e.id === 'pause-title')[0].textContent,
		flipSwitch: (to: boolean): void => {
			openPanel();
			if ((sw().dataset.state === 'on') === to) throw new Error(`the switch is already ${to ? 'on' : 'off'}`);
			sw().fire('click');
		},
		hostLine: (): string | null => { openPanel(); return container.find((e) => e.id === 'mods-host')[0]?.textContent ?? null; },
		/** main.ts `case 'mod-host'`: the link, then the panel draws again. */
		hostFrame: (up: boolean): void => { link?.onHost(up); panel?.refresh(); },
		/** main.ts `case 'mod-reset'`. */
		modReset: (): void => { link?.onReset(); panel?.refresh(); },
		spawnMob: (): void => { link?.onFrame({ t: 'mod', mod: 'siege', n: 1, ev: [['ms', 1, 'zombie', 10, 64, 10, 0, null]] }); },
		/** A parent switched the pack off in the world. */
		packOff: (): void => { listed = []; link?.onMods([]); panel?.refresh(); },
		setListed: (v: string[] | undefined): void => { listed = v; },
		drawnMobs: (): number => link?.debugState().mobs ?? 0,
		toasts: (): string[] => toasts,
		sentStates: (): boolean[] => sent.filter((m) => m.kind === 'state').map((m) => m.data?.on === true),
		hasLink: (): boolean => link !== null,
		fetchCalls: (): number => fetchSpy.mock.calls.length,
		modsOn: (): string[] => modsOn,
		menu,
	};
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('the multiplayer siege entry', () => {
	it('shows only in a world that lists a known pack, and the switch starts OFF', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: {} });
		expect(m.entry()?.textContent).toBe('Treasure Siege');
		expect(m.switchState()).toBe(false);
		expect(mountEsc({ welcomeMods: [], extras: {} }).entry()).toBeNull();
		expect(mountEsc({ welcomeMods: ['unknown_pack'], extras: {} }).entry()).toBeNull();
		expect(mountEsc({ welcomeMods: undefined, extras: {} }).entry()).toBeNull();   // an old server sends no list
	});

	it('the panel is titled by the pack, keeps the id pause-mods, and has the blurb', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: {} });
		expect(m.entry()?.id).toBe('pause-mods');
		expect(m.panelText()).toContain(siege.blurb);
		expect(m.panelTitle()).toBe('Treasure Siege');
		expect(m.panelText()).toContain(MODS_TEXT.off);
	});

	it('a world that lists only a pack this build lacks shows no entry, and one that lists both shows the known one', () => {
		expect(mountEsc({ welcomeMods: ['unknown_pack', 'siege'], extras: {} }).entry()?.textContent).toBe('Treasure Siege');
	});

	it('the world switches the pack off while the Esc menu is closed: the entry is gone at the next open', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: {} });
		expect(m.entry()).not.toBeNull();
		m.setListed([]);
		expect(m.entry()).toBeNull();
	});

	it('a friend who joins a world that was just switched on starts OFF', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: { inventory: {}, tools: [], hotbar: [], selected: 0 } });   // no `mods` key
		expect(m.switchState()).toBe(false);
		expect(m.sentStates().filter(Boolean)).toEqual([]);       // the link sent no `on: true`
	});

	it('a saved ON switch comes back ON, and a switch for a pack the world does not list does nothing', () => {
		const on = mountEsc({ welcomeMods: ['siege'], extras: { mods: { on: ['siege'] } } });
		expect(on.switchState()).toBe(true);
		expect(on.sentStates()).toEqual([true]);
		const stale = mountEsc({ welcomeMods: [], extras: { mods: { on: ['siege'] } } });
		expect(stale.entry()).toBeNull();
	});

	it('pressing the switch turns it ON, keeps it in the extras and tells the host', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: {} });
		m.flipSwitch(true);
		expect(m.modsOn()).toEqual(['siege']);
		expect(m.sentStates().at(-1)).toBe(true);
		expect(m.switchState()).toBe(true);
	});
});

describe('the host line and the two toasts', () => {
	it('the sleeping line shows after up:false; awake again shows only after a sleeping toast', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } }, parentsPin: true });
		expect(m.hostLine()).toBeNull();
		m.hostFrame(true);                                        // up:true with no earlier up:false: the server's first poll
		expect(m.toasts()).toEqual([]);                           // no false "awake again"
		m.hostFrame(false);
		expect(m.hostLine()).toBe('The siege is sleeping. Ask a parent to wake it up.');
		expect(m.toasts()).toEqual(['The siege is sleeping.']);
		m.hostFrame(true);
		expect(m.toasts().at(-1)).toBe('The siege is awake again.');
		expect(m.hostLine()).toBeNull();
	});

	it('a browser with no Parents PIN gets a line without "Ask a parent"', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: [], extras: { mods: { on: ['siege'] } }, parentsPin: false });   // no host was ever seen
		expect(m.hostLine()).toBe('The siege is sleeping. Try again later.');
		expect(m.toasts()).toEqual([]);                           // the line only: no toast at the start
	});

	it('the line shows at once when the host was never seen, and the words depend only on the PIN', () => {
		expect(mountEsc({ welcomeMods: ['siege'], welcomeHosts: [], extras: {}, parentsPin: true }).hostLine()).toBe(SLEEPING_LINE_PARENT);
		expect(mountEsc({ welcomeMods: ['siege'], welcomeHosts: [], extras: {}, parentsPin: false }).hostLine()).toBe(SLEEPING_LINE_FRIEND);
		expect(mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: {}, parentsPin: false }).hostLine()).toBeNull();
	});

	it('an old server (no hosts list) shows no line until a mod-host says up:false', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: undefined, extras: {}, parentsPin: true });
		expect(m.hostLine()).toBeNull();
		m.hostFrame(false);
		expect(m.hostLine()).toBe(SLEEPING_LINE_PARENT);
	});

	it('both toasts go only to a player whose switch is on; the line shows for both', () => {
		const off = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: {}, parentsPin: false });
		off.hostFrame(false);
		off.hostFrame(true);
		expect(off.toasts()).toEqual([]);
		const on = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } }, parentsPin: false });
		on.hostFrame(false);
		on.hostFrame(true);
		expect(on.toasts()).toEqual(['The siege is sleeping.', 'The siege is awake again.']);
		const offAsleep = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: {}, parentsPin: false });
		offAsleep.hostFrame(false);
		expect(offAsleep.hostLine()).toBe(SLEEPING_LINE_FRIEND);
	});

	it('a host that is back in under 15 s gives no toast, and the mobs are cleared by mod-reset', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } } });
		m.spawnMob();
		expect(m.drawnMobs()).toBe(1);                            // the control: something is drawn before the reset
		m.modReset();
		expect(m.toasts()).toEqual([]);
		expect(m.drawnMobs()).toBe(0);
	});
});

describe('turning the switch off, and the world switching it off', () => {
	it('turning the Esc switch off shows MODS_TEXT.stays (the solo words), and turning it on again takes them away', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: { mods: { on: ['siege'] } } });
		expect(m.panelText()).not.toContain(MODS_TEXT.stays);
		m.flipSwitch(false);
		expect(m.panelText()).toContain(MODS_TEXT.stays);
		expect(MODS_TEXT.stays).toBe('Your blocks stay. Monsters stop. Turn it on again any time.');
		expect(m.modsOn()).toEqual([]);
		expect(m.sentStates().at(-1)).toBe(false);
		m.flipSwitch(true);
		expect(m.panelText()).not.toContain(MODS_TEXT.stays);
	});

	it('a player whose switch is off gets no toast, and one whose switch is on gets the switch-off toast', () => {
		const off = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: {} });
		off.hostFrame(false);
		off.packOff();
		expect(off.toasts()).toEqual([]);
		const on = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } } });
		on.packOff();
		expect(on.toasts()).toEqual(['The siege is off. Your blocks stay.']);
	});

	it('a parent switches the world off while the panel is open: the panel keeps one line and is never an empty box', () => {
		for (const extras of [{ mods: { on: ['siege'] } }, {}]) {
			const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras });
			expect(m.panelText()).toContain(siege.label);       // open, the switch is there
			expect(m.panelText()).not.toContain(OFF_TOAST);
			m.packOff();
			const text = m.panelText();                          // still the same open panel (no re-open)
			expect(text).toContain(OFF_TOAST);
			expect(text).not.toContain(MODS_TEXT.on);
			expect(m.panelTitle()).toBe('Treasure Siege');
		}
	});

	it('the child turned his switch off, then a parent switches the world off with the panel open: one line, no repeat and no "turn it on again"', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } } });
		m.flipSwitch(false);
		expect(m.panelText()).toContain(MODS_TEXT.stays);      // the switch is still there: the reassurance is true
		m.packOff();
		const text = m.panelText();
		expect(text).toContain(OFF_TOAST);
		expect(text.split('Your blocks stay').length - 1, 'the words once').toBe(1);
		expect(text).not.toContain('Turn it on again');        // there is no switch left to turn on
		expect(text).not.toContain(MODS_TEXT.stays);
	});

	it('the Esc entry is gone and the mobs are cleared when a parent switches the pack off', () => {
		const m = mountEsc({ welcomeMods: ['siege'], welcomeHosts: ['siege'], extras: { mods: { on: ['siege'] } } });
		m.spawnMob();
		m.packOff();
		expect(m.drawnMobs()).toBe(0);
		expect(m.entry()).toBeNull();
	});
});

describe('the multiplayer panel does not use the cloud gate', () => {
	it('the panel works when the cloud /health gate fails: the switch is enabled and says nothing about "Not ready yet"', () => {
		const m = mountEsc({ welcomeMods: ['siege'], extras: {}, cloudHealth: 'down' });
		expect(m.switchDisabled()).toBe(false);
		expect(m.panelText()).not.toContain(MODS_TEXT.notReady);
		m.flipSwitch(true);
		expect(m.switchState()).toBe(true);
		expect(m.fetchCalls()).toBe(0);
	});

	it('the builder holds no gate call and no "Not ready yet"', () => {
		const src = buildMpModsPanel.toString();
		expect(src).not.toMatch(/gate|packGateAllows|notReady|fetch/i);
	});
});

describe('listedKnownPacks and mpSwitchIsOn', () => {
	it('lists the known packs the world lists, in build order; none for an old server', () => {
		expect(listedKnownPacks(['siege'], ACTIVE_PACKS).map((p) => p.name)).toEqual(['siege']);
		expect(listedKnownPacks(['nope', 'siege'], ACTIVE_PACKS).map((p) => p.name)).toEqual(['siege']);
		expect(listedKnownPacks([], ACTIVE_PACKS)).toEqual([]);
		expect(listedKnownPacks(undefined, ACTIVE_PACKS)).toEqual([]);
	});

	it('is ON only when the world lists the pack AND the extras name it', () => {
		expect(mpSwitchIsOn(['siege'], [], 'siege')).toBe(false);
		expect(mpSwitchIsOn(['siege'], ['siege'], 'siege')).toBe(true);
		expect(mpSwitchIsOn([], ['siege'], 'siege')).toBe(false);
		expect(mpSwitchIsOn(undefined, ['siege'], 'siege')).toBe(false);
		expect(mpSwitchIsOn(['siege'], ['probe'], 'siege')).toBe(false);
	});

	it('hostLineFor: null with no link or an awake host; the words follow the PIN', () => {
		expect(hostLineFor(null, true)).toBeNull();
		expect(hostLineFor({ hostLine: () => null }, true)).toBeNull();
		expect(hostLineFor({ hostLine: () => 'x' }, true)).toBe(SLEEPING_LINE_PARENT);
		expect(hostLineFor({ hostLine: () => 'x' }, false)).toBe(SLEEPING_LINE_FRIEND);
	});

	it('every word the panel adds passes the kid-string lint', () => {
		for (const s of [MODS_TEXT.on, MODS_TEXT.off, MODS_TEXT.stays, OFF_TOAST, SLEEPING_LINE_PARENT, SLEEPING_LINE_FRIEND, siege.label, siege.blurb]) expect(lintKidString(s), s).toEqual([]);
	});
});

// main.ts is one big function with no unit harness: a source scan pins the glue that mountEsc copies.
describe('main.ts wiring of the multiplayer panel', () => {
	const main = readFileSync('src/main.ts', 'utf8');
	const block = main.slice(main.indexOf('pauseMenu.modsPacks = '), main.indexOf('if (modHost) {', main.indexOf('pauseMenu.modsPacks = ')));
	it('the Esc entry is made from the listed known packs, and the panel is the multiplayer one with no cloud gate', () => {
		expect(block).toMatch(/pauseMenu\.modsPacks = \(\) => listedKnownPacks\(mpListed, ACTIVE_PACKS\)/);
		expect(block).toMatch(/buildMpModsPanel\(card, \{/);
		expect(block).toMatch(/isOn: \(name\) => mpSwitchIsOn\(mpListed, mpModsOn, name\)/);
		expect(block).toMatch(/setOn: setMpPackSwitch/);
		expect(block).toMatch(/hostLine: \(\) => hostLineFor\(mpModLink, loadPin\(\) !== null\)/);
		expect(block).not.toMatch(/gate|packGateAllows|buildModsPanel\(/);
	});
	it('the panel draws again on mod-host, mod-reset and mods', () => {
		expect(main).toMatch(/mpModLink\?\.onHost\(m\.up\);\s*mpPanel\?\.refresh\(\);/);
		expect(main).toMatch(/mpModLink\?\.onReset\(\);\s*mpPanel\?\.refresh\(\);/);
		expect(main).toMatch(/refreshPacks\(\);\s*mpPanel\?\.refresh\(\);/);
	});
	it('a pack that goes off shows the switch-off toast once, after the old merge toasts go', () => {
		const at = main.indexOf('onPackOff: () => {');
		expect(at).toBeGreaterThan(0);
		const body = main.slice(at, main.indexOf('},', at));
		expect(body).toMatch(/toasts\.clearMod\(p\.name\)/);
		expect(body.match(/toasts\.showMod\(OFF_TOAST\)/g)).toHaveLength(1);
		expect(body.indexOf('clearMod')).toBeLessThan(body.indexOf('showMod'));
	});
});
