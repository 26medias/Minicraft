/**
 * How many treasure blocks a player has (kingdoms spec §3.1): one while they own no kingdom in this world, none
 * while they own one. Checked at join (after `resolvePlayerExtras` and the sessionStorage stash override in
 * `main.ts`) and again after every denied treasure op. Pure: the caller writes the count into the inventory and,
 * on a grant, puts the block on the hotbar with `craftedBlockSlot` (`craft-apply.ts`).
 */
import type { Inventory } from '../data/crafting.data';
import { AIR, BLOCKS, type BlockId } from '../data/blocks.data';
import type { Action } from '../data/keybindings.data';
import { TREASURE_ID } from '../net/kingdom-box';
import type { KingdomStore } from '../net/kingdoms';
import type { ModMsg } from '../net/protocol';
import { ACTIVE_PACKS } from '../mods/registry';
import type { Cell, PackDef } from '../mods/types';
import { variantInfo } from '../mods/variants';
import { keyText } from '../ui/controls-model';
import { craftedBlockSlot } from './craft-apply';
import { countOf, type CountMode } from './inventory';
import { ownsPackResearch } from './research';
import { buildKeyToAction } from './input-gate';
import type { Player } from './player';

const TREASURE = BLOCKS[TREASURE_ID].name;

/**
 * The §3.1 invariant. Ownership comes from the store (matched by `welcome.youKey`), never from the inventory.
 *
 * @param ownsInFlight true when one of my in-flight cells (sent and not yet echoed or denied, or not sent yet)
 *   holds 1009 locally: that op may still create my kingdom, so it counts as owning (gate 2 U-a).
 * @returns `count`: the treasure count to set (null: leave the inventory alone, as against an old server whose
 *   store is disabled). `granted`: the count went up from 0, so the block also goes on the hotbar. `hint`: the
 *   player holds one and owns no kingdom (the first-time toast; the caller shows it once per session).
 */
export function treasureGrant(inv: Inventory, store: KingdomStore, ownsInFlight: boolean): { count: number | null; granted: boolean; hint: boolean } {
	if (!store.enabled) return { count: null, granted: false, hint: false };
	const owns = ownsInFlight || store.mine() !== null;
	const count = owns ? 0 : 1;
	return { count, granted: count > countOf(inv, TREASURE), hint: count === 1 };
}

/**
 * The one idempotent grant (siege spec C section 4.5, plan C3b.1). It is the same rule as `treasureGrant`: one block while the player owns no
 * kingdom and has no treasure op in flight, none else. A second call with the same facts changes nothing. `changed` says the count is not what it
 * was; `count` is the count to set (null: the store is off, leave the inventory alone). Pure: it writes nothing.
 */
export function applyTreasureGrant(inv: Inventory, store: KingdomStore, ownsInFlight: boolean): { changed: boolean; count: number | null } {
	const g = treasureGrant(inv, store, ownsInFlight);
	if (g.count === null) return { changed: false, count: null };
	return { changed: countOf(inv, TREASURE) !== g.count, count: g.count };
}

/** What the multiplayer grant reads and writes. */
export type MpGrantPlayer = Pick<Player, 'inventory' | 'hotbar' | 'selected'>;

/**
 * `applyTreasureGrant` applied to a player: the count is set and, when the block was granted, it goes on the bar the way a crafted block does.
 * Mutates `player`. `changed` says the inventory or the bar changed (the caller refreshes the HUD and marks the save dirty); `hint` is the
 * first-time hint rule of `treasureGrant`. A call a second time, with the same facts, returns `changed: false` and leaves the bar alone.
 */
export function grantMpTreasure(player: MpGrantPlayer, store: KingdomStore, ownsInFlight: boolean, mustMine: CountMode): { changed: boolean; hint: boolean } {
	const g = treasureGrant(player.inventory, store, ownsInFlight);
	if (g.count === null) return { changed: false, hint: false };
	const changed = countOf(player.inventory, TREASURE) !== g.count;
	if (changed) player.inventory = { ...player.inventory, [TREASURE]: g.count };
	if (g.granted) {
		const slot = craftedBlockSlot(player.hotbar, player.selected, TREASURE_ID, player.inventory, mustMine, true);
		player.hotbar = player.hotbar.map((b, i) => (i === slot ? TREASURE_ID : b));
	}
	return { changed, hint: g.hint };
}

/**
 * The toast when the player makes a kingdom in multiplayer. With the siege on and no research learned yet, the siege hint is part of the SAME
 * toast (the next step: open the bag, then Craft); else it is the kingdom words alone. The key is the live inventory key ('' when unbound).
 */
export function kingdomMadeText(kingdomName: string, siege: { on: boolean; research: ReadonlySet<string> | undefined; key: string }): string {
	const base = `You made the Kingdom of ${kingdomName}!`;
	if (!siege.on || siege.research === undefined || ownsPackResearch(siege.research)) return base;
	return `${base} Open ${siege.key === '' ? 'your bag' : siege.key}, then Craft, to make shooters.`;
}

/**
 * The `lo` events of a `mod` frame that are for this player, taken out of the frame. The server cuts `to` before the relay, so a frame that still
 * holds `to` is for that id only. `rest` is the frame without them (the link gets `rest`, so a note is never shown twice); `notes` are their notes
 * in order. A bad `lo` (no string note) is dropped and not shown. A frame that is not for this player is returned as it is, with no notes.
 */
export function takeLostNotes(m: ModMsg, myId: number): { rest: ModMsg; notes: string[] } {
	if (m.to !== undefined && m.to !== myId) return { rest: m, notes: [] };
	if (!Array.isArray(m.ev)) return { rest: m, notes: [] };
	const notes: string[] = [];
	const keep: unknown[] = [];
	for (const e of m.ev) {
		if (Array.isArray(e) && e[0] === 'lo') {
			if (e.length === 2 && typeof e[1] === 'string') notes.push(e[1]);
		} else keep.push(e);
	}
	return notes.length === 0 && keep.length === m.ev.length ? { rest: m, notes } : { rest: { ...m, ev: keep }, notes };
}

export type MpTreasureEnv = {
	player: MpGrantPlayer;
	store: KingdomStore;
	/** True when a treasure op of mine is in flight (sent or not): it may still make my kingdom. */
	inFlight(): boolean;
	mustMine: CountMode;
	/** The live inventory key (`inventoryKeyText` over the current bindings). */
	inventoryKey(): string;
	toast(text: string): void;
	/** The counts or the bar changed: refresh the HUD and mark the save dirty. */
	changed(): void;
};

/**
 * The glue main.ts builds for a multiplayer world that lists a pack (siege spec C section 4.5). The owner never loses the block: it comes back on the
 * owner's own `kingdom-gone` and again on `lo`, so a lost `lo` frame costs the words and nothing else. Every call is idempotent.
 */
export function createMpTreasure(env: MpTreasureEnv) {
	/** The idempotent grant. True when it changed the inventory or the bar. */
	const regrant = (): boolean => {
		const g = grantMpTreasure(env.player, env.store, env.inFlight(), env.mustMine);
		if (g.changed) env.changed();
		return g.changed;
	};
	return {
		regrant,
		/** The `lo` event: the block is back on the bar first, then ONE toast with where it is and the note. */
		onLost(note: string): void {
			regrant();
			env.toast(lostText(env.player.hotbar.includes(TREASURE_ID), env.inventoryKey(), note));
		},
	};
}

export type MpTreasure = ReturnType<typeof createMpTreasure>;

// ---- The solo treasure (mod system spec §8, §7.3 "Treasure bookkeeping") ----------------------------------------------------
// Single player has no KingdomStore: `player.treasure` is the whole state (undefined = never granted, null = granted and not
// placed, a cell = placed). The loop keeps it right on place, replace, mine back and loseTreasure (loop.ts); this file is the
// grant and the words.

/** The solo treasure's toasts (spec §8). */
export const TREASURE_TEXT = {
	onBar: 'Your Treasure Block is on your hotbar. Put it down where you want your base.',
	placed: 'Your treasure is here. Keep it safe.',
	pickedUp: 'Treasure picked up. Put it down to play again.',
	pickedUpPlain: 'Treasure picked up.',
} as const;

/**
 * The toast when the treasure is placed. A player who has learned no research yet gets the next step as well: open the bag, then Craft
 * (the Research tab is there), to make shooters. Later placements say the short words only. The key is the live inventory key ('' when unbound).
 */
export function placedText(research: ReadonlySet<string> | undefined, key: string): string {
	if (research === undefined || ownsPackResearch(research)) return TREASURE_TEXT.placed;
	return `Your treasure is here. Open ${key === '' ? 'your bag' : key}, then Craft, to make shooters.`;
}

/** The toast limit of a mod's toast (`api.toast` cuts at 120); the lost toast with its note follows it. */
const TOAST_LIMIT = 120;
/** A cut looks back this far for a space, so a long note ends on a whole word; a word longer than this is cut where the limit falls. */
const WORD_LOOKBACK = 24;

/** The text cut to `limit` characters: at a word boundary when one is near, and never between the two halves of a character outside the BMP. */
export function cutText(text: string, limit: number): string {
	if (text.length <= limit) return text;
	if (text[limit] === ' ') return text.slice(0, limit);
	const space = text.lastIndexOf(' ', limit - 1);
	if (space >= limit - WORD_LOOKBACK) return text.slice(0, space);
	const hard = text.slice(0, limit);
	const last = hard.charCodeAt(hard.length - 1);
	return last >= 0xd800 && last <= 0xdbff ? hard.slice(0, -1) : hard;
}

/**
 * The one toast when a mod takes the treasure (spec B §4), after the block is back with the player: where it is and what to do, then the
 * optional `note` of `loseTreasure(..., { note })`. On the bar it says "on your bar"; in the bag it names the live key like `bagText`.
 */
export function lostText(onBar: boolean, key: string, note?: string): string {
	const base = onBar
		? 'Your treasure fell! It is on your bar. Put it down again.'
		: `Your treasure fell! It is in your bag. ${key === '' ? 'Open your bag' : `Open it with ${key}`} and put it on your bar.`;
	return note === undefined || note === '' ? base : cutText(`${base} ${note}`, TOAST_LIMIT);
}

/** The bag words, built from the live key of the inventory action (`inventoryKeyText`). With no key they still say where it is. */
export function bagText(key: string): string {
	return key === '' ? 'Your Treasure Block is in your bag. Open your bag and put it on your bar.' : `Your Treasure Block is in your bag. Open it with ${key} and put it on your bar.`;
}

/**
 * The key that opens the inventory now, as the Controls view shows it: the letter that is typed (inventory is a letter action, so
 * an AZERTY keyboard shows what its player types), and '' when the action is unbound or another action won its key.
 */
export function inventoryKeyText(bindings: Record<Action, string>, hasFacing = false): string {
	const code = bindings.inventory;
	return code !== '' && buildKeyToAction(bindings, hasFacing)[code] === 'inventory' ? keyText(code) : '';
}

/** True when a pack that uses the treasure is among the packs running now (`packs` is the compiled set). */
export function treasurePackOn(enabled: readonly string[], packs: readonly PackDef[] = ACTIVE_PACKS): boolean {
	return packs.some((p) => p.usesTreasure === true && enabled.includes(p.name));
}

/** The first EMPTY hotbar slot (never the held block's), -1 when the bar is full. */
export function firstEmptyHotbarSlot(hotbar: readonly BlockId[]): number {
	return hotbar.indexOf(AIR);
}

/** What the grant reads and writes (no hand). */
type GrantPlayer = Pick<Player, 'treasure' | 'inventory' | 'hotbar'>;
type SoloTreasurePlayer = GrantPlayer & Pick<Player, 'selected'> & Partial<Pick<Player, 'research'>>;

/** Puts the block on the first empty slot unless the bar has it; true when it is on the bar afterwards. Never overwrites a slot. */
function toBar(player: GrantPlayer): boolean {
	if (player.hotbar.includes(TREASURE_ID)) return true;
	const slot = firstEmptyHotbarSlot(player.hotbar);
	if (slot < 0) return false;
	player.hotbar = player.hotbar.map((b, i) => (i === slot ? TREASURE_ID : b));
	return true;
}

/**
 * The treasure comes back after a mod took it (spec B §4): it goes to the SELECTED slot, the one in the hand. A block already on the bar
 * stays where it is. An empty selected slot takes it. Else, when the bar has a free slot, the held block steps aside into it; else, when
 * the held block is a plain one (no variants: the count stays in the bag), the treasure takes its slot. A pack block in the hand with a full
 * bar stays and the treasure waits in the bag. True when the treasure is on the bar afterwards.
 */
function toSelectedSlot(player: SoloTreasurePlayer): boolean {
	if (player.hotbar.includes(TREASURE_ID)) return true;
	const sel = player.selected, held = player.hotbar[sel];
	if (held === undefined) return toBar(player);
	const free = firstEmptyHotbarSlot(player.hotbar);
	if (held !== AIR && free < 0 && variantInfo(held) !== null) return false;
	player.hotbar = player.hotbar.map((b, i) => (i === sel ? TREASURE_ID : i === free && held !== AIR ? held : b));
	return true;
}

/**
 * The solo grant (spec §8): when `player.treasure` is undefined and a pack that uses the treasure is on, `treasure` becomes null
 * ALWAYS (even when the inventory already holds a block, so the world is never granted twice), and the inventory gets one block
 * only if it holds none, on the first empty hotbar slot, else it stays in the bag. Mutates `player`. `changed` says the player
 * was granted (the caller refreshes the HUD and marks the save dirty); `text` is the toast.
 */
export function grantSoloTreasure(player: GrantPlayer, opts: { packOn: boolean; inventoryKey: string }): { changed: boolean; text: string | null } {
	if (player.treasure !== undefined || !opts.packOn) return { changed: false, text: null };
	player.treasure = null;
	// A block already in the inventory is not given again and not moved: the player put it where it is.
	if (countOf(player.inventory, TREASURE) < 1) {
		player.inventory = { ...player.inventory, [TREASURE]: 1 };
		toBar(player);
	}
	return { changed: true, text: player.hotbar.includes(TREASURE_ID) ? TREASURE_TEXT.onBar : bagText(opts.inventoryKey) };
}

/** What the loop tells the glue: the treasure was placed, picked up (mined or replaced), or lost to a mod. */
export type TreasureEvent = 'placed' | 'back' | 'lost';

export type SoloTreasureEnv = {
	player: SoloTreasurePlayer;
	/** The packs running now. */
	enabledPacks(): readonly string[];
	/** The compiled packs (default ACTIVE_PACKS). */
	packs?: readonly PackDef[];
	/** The live inventory key (`inventoryKeyText` over the current bindings). */
	inventoryKey(): string;
	toast(text: string): void;
	/** The counts or the bar changed: refresh the HUD and mark the save dirty. */
	changed(): void;
	/** GameLoop.loseTreasure. */
	loseCells(cells: readonly Cell[]): boolean;
};

/**
 * The glue main.ts builds for a solo world (and the browser host test rig): the grant, the words, the bar, and the two hooks the
 * Mod API reads. `grant` is what the Mods panel calls at switch-on (after the pack is enabled); main.ts also calls it at load.
 */
export function createSoloTreasure(env: SoloTreasureEnv) {
	const packOn = (): boolean => treasurePackOn(env.enabledPacks(), env.packs);
	/** A mined or replaced treasure: the count is updated by the caller after the loop's hook, so the bar waits for `settle`. */
	let waiting = false;
	/** The note of the `lose` call in progress: the loop fires 'lost' inside `loseCells`, and the toast reads it there. */
	let note: string | undefined;
	return {
		/** True when this call granted. */
		grant(): boolean {
			const g = grantSoloTreasure(env.player, { packOn: packOn(), inventoryKey: env.inventoryKey() });
			if (!g.changed) return false;
			env.changed();
			if (g.text !== null) env.toast(g.text);
			return true;
		},
		/** GameLoop.onTreasure. */
		onEvent(ev: TreasureEvent): void {
			if (ev === 'placed') {
				env.toast(packOn() ? placedText(env.player.research, env.inventoryKey()) : TREASURE_TEXT.placed);
			} else if (ev === 'back') {
				waiting = true;
				env.toast(packOn() ? TREASURE_TEXT.pickedUp : TREASURE_TEXT.pickedUpPlain);
			} else {
				// Lost to a mod: nothing else counts it, so the block comes back here.
				env.player.inventory = { ...env.player.inventory, [TREASURE]: 1 };
				const onBar = toSelectedSlot(env.player);
				env.changed();
				env.toast(lostText(onBar, env.inventoryKey(), note));
			}
		},
		/** After the count of a mined or replaced treasure is updated: the block goes on the first empty slot. True when the bar changed. */
		settle(): boolean {
			if (!waiting) return false;
			waiting = false;
			if (countOf(env.player.inventory, TREASURE) < 1) return false;
			const had = env.player.hotbar;
			toBar(env.player);
			return env.player.hotbar !== had;
		},
		/** The Mod API's treasure(): a copy of the placed cell, else null. */
		treasure(): Cell | null {
			const t = env.player.treasure;
			return t ? { x: t.x, y: t.y, z: t.z } : null;
		},
		/** The Mod API's loseTreasure(): the loop writes the cells; its 'lost' event does the rest, and the toast carries `note`. */
		lose(cells: readonly Cell[], loseNote?: string): boolean {
			note = loseNote;
			try {
				return env.loseCells(cells);
			} finally {
				note = undefined;
			}
		},
	};
}

export type SoloTreasure = ReturnType<typeof createSoloTreasure>;
