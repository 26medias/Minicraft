// Siege spec C section 4.5 and plan C3b.1: the multiplayer treasure. The owner never loses the block. It comes back on the owner's own
// `kingdom-gone` and on `lo`; every call is idempotent; a lost `lo`, a reload between `mod-lose` and the ack, and a double call cost nothing.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { AIR, BLOCK_BY_NAME } from '../data/blocks.data';
import type { Inventory } from '../data/crafting.data';
import { kingdomBox, TREASURE_ID } from '../net/kingdom-box';
import { KingdomStore } from '../net/kingdoms';
import type { Kingdom, ModMsg } from '../net/protocol';
import { lintKidString } from '../ui/kid-strings';
import { countOf } from './inventory';
import {
	applyTreasureGrant, createMpTreasure, grantMpTreasure, kingdomMadeText, lostText, takeLostNotes, treasureGrant,
	type MpGrantPlayer,
} from './treasure-grant';

const H = 256;
const TREASURE = 'treasure_block';
const stone = BLOCK_BY_NAME['stone'].id, dirt = BLOCK_BY_NAME['dirt'].id;

function k(owner: string, x = 100, y = 64, z = 100): Kingdom {
	return { owner, name: owner.toUpperCase(), skin: 'sky', x, y, z, box: kingdomBox(x, y, z, H), created: 1 };
}
function store(list: Kingdom[] | undefined, youKey: string | undefined): KingdomStore {
	const s = new KingdomStore(H);
	s.reset(list, youKey);
	return s;
}
const emptyBar = (...ids: number[]): number[] => [...ids, ...Array(9 - ids.length).fill(AIR)];
const blocksOnBar = (p: MpGrantPlayer): number => p.hotbar.filter((b) => b === TREASURE_ID).length;

/** A player who placed the treasure: count 0, the bar without it. */
function placedPlayer(): MpGrantPlayer {
	return { inventory: { [TREASURE]: 0 }, hotbar: emptyBar(stone, dirt), selected: 0 };
}

function rig(opts: { player?: MpGrantPlayer; kingdoms?: Kingdom[]; inFlight?: boolean } = {}) {
	const player = opts.player ?? placedPlayer();
	const s = store(opts.kingdoms ?? [k('noah')], 'noah');
	const toasts: string[] = [];
	let changes = 0;
	let inFlight = opts.inFlight ?? false;
	const t = createMpTreasure({
		player, store: s, mustMine: false,
		inFlight: () => inFlight,
		inventoryKey: () => 'I',
		toast: (text) => { toasts.push(text); },
		changed: () => { changes++; },
	});
	return { player, s, t, toasts, get changes() { return changes; }, setInFlight: (v: boolean) => { inFlight = v; } };
}

describe('applyTreasureGrant: the one idempotent entry', () => {
	it('says what changes: a player at 0 who owns nothing goes to 1', () => {
		expect(applyTreasureGrant({ [TREASURE]: 0 }, store([], 'noah'), false)).toEqual({ changed: true, count: 1 });
	});
	it('the same facts a second time change nothing', () => {
		expect(applyTreasureGrant({ [TREASURE]: 1 }, store([], 'noah'), false)).toEqual({ changed: false, count: 1 });
	});
	it('an owner, or a treasure op in flight, is at 0 and a stray 1 is lowered', () => {
		expect(applyTreasureGrant({ [TREASURE]: 1 }, store([k('noah')], 'noah'), false)).toEqual({ changed: true, count: 0 });
		expect(applyTreasureGrant({ [TREASURE]: 0 }, store([], 'noah'), true)).toEqual({ changed: false, count: 0 });
	});
	it('an old server (store off) leaves the inventory alone', () => {
		expect(applyTreasureGrant({}, store(undefined, undefined), false)).toEqual({ changed: false, count: null });
	});
	it('agrees with treasureGrant on the count, for every case of its test', () => {
		const invs: Inventory[] = [{}, { [TREASURE]: 0 }, { [TREASURE]: 1 }, { [TREASURE]: 4 }];
		for (const inv of invs) {
			for (const list of [[], [k('noah')], [k('emma')]] as Kingdom[][]) {
				for (const flight of [false, true]) {
					const s = store(list, 'noah');
					expect(applyTreasureGrant(inv, s, flight).count).toBe(treasureGrant(inv, s, flight).count);
				}
			}
		}
	});
});

describe('grantMpTreasure: a call twice leaves exactly one block', () => {
	it('the first call gives one block on the bar, the second changes nothing at all', () => {
		const p = placedPlayer();
		const s = store([], 'noah');
		expect(grantMpTreasure(p, s, false, false).changed).toBe(true);
		expect(countOf(p.inventory, TREASURE)).toBe(1);
		expect(blocksOnBar(p)).toBe(1);
		const bar = p.hotbar, inv = p.inventory;
		expect(grantMpTreasure(p, s, false, false)).toEqual({ changed: false, hint: true });
		expect(p.hotbar).toBe(bar);                                  // the same array: nothing was rewritten
		expect(p.inventory).toBe(inv);
		expect(countOf(p.inventory, TREASURE)).toBe(1);
		expect(blocksOnBar(p)).toBe(1);
	});
	it('with the bar full and nothing greyed, the block takes the selected slot and still only one is made', () => {
		const p: MpGrantPlayer = { inventory: { [TREASURE]: 0 }, hotbar: [1, 2, 3, 4, 5, 6, 7, 8, 9], selected: 3 };
		const s = store([], 'noah');
		grantMpTreasure(p, s, false, false);
		grantMpTreasure(p, s, false, false);
		expect(p.hotbar.indexOf(TREASURE_ID)).toBe(3);
		expect(blocksOnBar(p)).toBe(1);
		expect(countOf(p.inventory, TREASURE)).toBe(1);
	});
	it('in an earn world with a full bar and every block counted, the block still takes the selected slot (the treasure keeps the old fallback)', () => {
		// Catches: the earn rule (slot -1) reaching the treasure grant: the block would never reach the bar. Every slot holds a count above 0, so no slot is greyed
		// and only keepSelectedFallback decides (with an empty inventory the first slot would be "greyed" and win).
		const names = ['stone', 'dirt', 'sand', 'oak_planks', 'glass', 'oak_log', 'cobblestone', 'bricks', 'lamp'];
		const inventory: Inventory = { [TREASURE]: 0, ...Object.fromEntries(names.map((n) => [n, 5])) };
		const p: MpGrantPlayer = { inventory, hotbar: names.map((n) => BLOCK_BY_NAME[n].id), selected: 3 };
		grantMpTreasure(p, store([], 'noah'), false, 'earn');
		expect(p.hotbar.indexOf(TREASURE_ID)).toBe(3);
		expect(countOf(p.inventory, TREASURE)).toBe(1);
	});
	it('a store that is off never touches the player', () => {
		const p = placedPlayer();
		expect(grantMpTreasure(p, store(undefined, undefined), false, false)).toEqual({ changed: false, hint: false });
		expect(countOf(p.inventory, TREASURE)).toBe(0);
		expect(blocksOnBar(p)).toBe(0);
	});
});

describe('createMpTreasure: the treasure falls', () => {
	it('an own kingdom-gone brings the block back to the bar, and a second call changes nothing', () => {
		const r = rig();
		expect(r.t.regrant()).toBe(false);                           // the kingdom still stands: the owner has 0
		r.s.remove('noah');                                          // kingdom-gone, before the lo frame
		expect(r.t.regrant()).toBe(true);
		expect(countOf(r.player.inventory, TREASURE)).toBe(1);
		expect(blocksOnBar(r.player)).toBe(1);
		expect(r.changes).toBe(1);
		expect(r.t.regrant()).toBe(false);
		expect(r.changes).toBe(1);
		expect(blocksOnBar(r.player)).toBe(1);
	});

	it('an own kingdom-gone with the block already on the bar changes nothing', () => {
		const player: MpGrantPlayer = { inventory: { [TREASURE]: 1 }, hotbar: emptyBar(stone, TREASURE_ID), selected: 0 };
		const r = rig({ player, kingdoms: [] });
		const bar = player.hotbar, inv = player.inventory;
		expect(r.t.regrant()).toBe(false);
		expect(r.changes).toBe(0);
		expect(player.hotbar).toBe(bar);
		expect(player.inventory).toBe(inv);
	});

	it('the order kingdom-gone, then lo: one block and ONE toast that holds the note once', () => {
		const r = rig();
		r.s.remove('noah');
		r.t.regrant();                                               // main.ts: the link calls it on the own kingdom-gone
		r.t.onLost('Next time it can break blocks near it.');
		expect(countOf(r.player.inventory, TREASURE)).toBe(1);
		expect(blocksOnBar(r.player)).toBe(1);
		expect(r.toasts).toEqual([lostText(true, 'I', 'Next time it can break blocks near it.')]);
		expect(r.toasts[0].split('Next time').length - 1).toBe(1);
		expect(r.toasts[0]).toContain('It is on your bar');
	});

	it('lo alone (the kingdom-gone was handled on the same tick) gives the block and the toast; no second block', () => {
		const r = rig();
		r.s.remove('noah');
		r.t.onLost('Careful.');
		expect(blocksOnBar(r.player)).toBe(1);
		expect(countOf(r.player.inventory, TREASURE)).toBe(1);
		expect(r.toasts).toEqual([lostText(true, 'I', 'Careful.')]);
	});

	it('a lost lo frame costs the words and nothing else: the block is back from kingdom-gone alone', () => {
		const r = rig();
		r.s.remove('noah');
		r.t.regrant();
		expect(blocksOnBar(r.player)).toBe(1);
		expect(r.toasts).toEqual([]);
	});

	it('with no note the toast is the plain lost words; an empty note adds nothing', () => {
		const r = rig();
		r.s.remove('noah');
		r.t.onLost('');
		expect(r.toasts).toEqual(['Your treasure fell! It is on your bar. Put it down again.']);
	});

	it('the owner placed the block again at once (an op in flight): the fall gives no second block', () => {
		const r = rig({ inFlight: true });
		r.s.remove('noah');
		expect(r.t.regrant()).toBe(false);
		expect(countOf(r.player.inventory, TREASURE)).toBe(0);
		expect(blocksOnBar(r.player)).toBe(0);
	});

	it('a reload between mod-lose and the ack: the saved extras (count 0) plus the join grant give exactly one block, and late frames add none', () => {
		// The page reloads after the server took the cells and sent kingdom-gone. The saved extras still say "placed": count 0, no block on the bar.
		const saved = placedPlayer();
		const reloaded: MpGrantPlayer = { inventory: { ...saved.inventory }, hotbar: [...saved.hotbar], selected: saved.selected };
		const r = rig({ player: reloaded, kingdoms: [] });           // the new welcome lists no kingdom of mine
		expect(grantMpTreasure(reloaded, r.s, false, false).changed).toBe(true);   // the join grant (main.ts applyTreasureGrant(false))
		expect(blocksOnBar(reloaded)).toBe(1);
		r.t.regrant();                                               // a late own kingdom-gone, if it arrives at all
		r.t.onLost('');                                              // and a late lo
		expect(countOf(reloaded.inventory, TREASURE)).toBe(1);
		expect(blocksOnBar(reloaded)).toBe(1);
	});

	it('a friend whose kingdom ends is not a grant for me: my count stays 0 while my kingdom stands', () => {
		const r = rig({ kingdoms: [k('noah'), k('emma', 300)] });
		r.s.remove('emma');
		expect(r.t.regrant()).toBe(false);
		expect(countOf(r.player.inventory, TREASURE)).toBe(0);
	});
});

describe('takeLostNotes: the lo events leave the frame the link gets', () => {
	const frame = (ev: unknown[], to?: number): ModMsg => (to === undefined ? { t: 'mod', mod: 'siege', n: 5, ev } : { t: 'mod', mod: 'siege', n: 5, to, ev });

	it('takes every lo of a frame for me, in order, and keeps the other events in order', () => {
		const m = frame([['ms', 1], ['lo', 'A'], ['to', 'Hi', null], ['lo', 'B']], 1);
		const { rest, notes } = takeLostNotes(m, 1);
		expect(notes).toEqual(['A', 'B']);
		expect(rest.ev).toEqual([['ms', 1], ['to', 'Hi', null]]);
		expect(rest).toMatchObject({ t: 'mod', mod: 'siege', n: 5, to: 1 });
	});
	it('a frame the server relayed has no `to`: it is for me', () => {
		expect(takeLostNotes(frame([['lo', 'Yours']]), 7).notes).toEqual(['Yours']);
	});
	it('a frame for another id is returned as it is, with no notes', () => {
		const m = frame([['lo', 'Not yours']], 2);
		const { rest, notes } = takeLostNotes(m, 1);
		expect(notes).toEqual([]);
		expect(rest).toBe(m);
	});
	it('a frame with no lo is returned as the same object', () => {
		const m = frame([['to', 'Hi', null]]);
		expect(takeLostNotes(m, 1).rest).toBe(m);
	});
	it('a bad lo (no string note, extra items) is dropped from the frame and shows nothing', () => {
		const { rest, notes } = takeLostNotes(frame([['lo'], ['lo', 5], ['lo', 'a', 'b'], ['ms', 1]]), 1);
		expect(notes).toEqual([]);
		expect(rest.ev).toEqual([['ms', 1]]);
	});
	it('an ev that is not an array is left to the link', () => {
		const m = { t: 'mod', mod: 'siege', n: 1, ev: 'x' } as unknown as ModMsg;
		expect(takeLostNotes(m, 1)).toEqual({ rest: m, notes: [] });
	});
});

describe('kingdomMadeText: the placed toast and the siege hint are one toast', () => {
	const none = new Set<string>();
	it('with the siege on and nothing learned, the hint is in the same toast', () => {
		expect(kingdomMadeText('Noah', { on: true, research: none, key: 'I' })).toBe('You made the Kingdom of Noah! Open I, then Craft, to make shooters.');
		expect(kingdomMadeText('Noah', { on: true, research: none, key: '' })).toBe('You made the Kingdom of Noah! Open your bag, then Craft, to make shooters.');
	});
	it('with the siege off, or something learned, or no research list, it is the kingdom words alone', () => {
		expect(kingdomMadeText('Noah', { on: false, research: none, key: 'I' })).toBe('You made the Kingdom of Noah!');
		expect(kingdomMadeText('Noah', { on: true, research: new Set(['siege_shooters']), key: 'I' })).toBe('You made the Kingdom of Noah!');
		expect(kingdomMadeText('Noah', { on: true, research: undefined, key: 'I' })).toBe('You made the Kingdom of Noah!');
	});
	it('every text passes the kid-string lint', () => {
		for (const on of [true, false]) {
			for (const key of ['I', '']) {
				expect(lintKidString(kingdomMadeText('Noah', { on, research: none, key }))).toEqual([]);
			}
		}
		expect(lintKidString(lostText(true, 'I', 'Careful.'))).toEqual([]);
		expect(lintKidString(lostText(false, '', ''))).toEqual([]);
	});
});

// main.ts is one big function with no unit harness, so a source scan pins the three joins the tests above cannot reach.
describe('main.ts wiring of the multiplayer treasure', () => {
	const main = readFileSync('src/main.ts', 'utf8');
	it('the link regrants through the one idempotent glue, and the join grant uses the same function', () => {
		expect(main).toMatch(/regrantTreasure: \(\) => \{ mpTreasure\?\.regrant\(\); \}/);
		expect(main).toMatch(/grantMpTreasure\(player, kingdoms, ownsInFlight, mustMine\)/);
	});
	it('a mod frame loses its lo events before the link sees it, and each note goes to onLost', () => {
		const at = main.indexOf("case 'mod': {");
		expect(at).toBeGreaterThan(0);
		const body = main.slice(at, main.indexOf("case 'mods':", at));
		expect(body).toMatch(/takeLostNotes\(m, welcome\.you\)/);
		expect(body).toMatch(/mpTreasure\?\.onLost\(note\)/);
		expect(body.indexOf('takeLostNotes')).toBeLessThan(body.indexOf('mpModLink?.onFrame('));
		expect(body).toMatch(/mpModLink\?\.onFrame\(lost\?\.rest \?\? m\)/);   // the link never gets the original frame when a note was taken
	});
	it('the kingdom toast is the one with the siege hint in it', () => {
		expect(main).toMatch(/kingdomMadeText\(m\.kingdom\.name, \{ on: mpActivePacks\(mpListed\)\.length > 0/);
		expect(main).not.toMatch(/`You made the Kingdom of \$\{m\.kingdom\.name\}!`/);
	});
});
