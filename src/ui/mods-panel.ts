/**
 * The Mods panel in the solo Esc menu (mod system spec §9, rulings A8 and A14): one switch per compiled pack with its picture,
 * label and blurb; the persistent treasure line (a toast sits under the open menu); the pack gate; a pack that the save names and
 * the build lacks. The rows, the treasure line and the gate are pure, so they are tested without a DOM. Words are for a seven-year-old:
 * short, no "mod", no "game"; a pack is called by its label.
 */
import { TREASURE_TEXT, bagText } from '../game/treasure-grant';
import type { CraftTabDef, Recipe } from '../data/recipes.data';
import { mpActivePacks, packRecipes } from '../mods/registry';
import { OFF_TOAST, SLEEPING_LINE_FRIEND, SLEEPING_LINE_PARENT } from '../mods/mp-text';
import type { PackDef } from '../mods/types';
import { worldCraftTabs } from './craft-model';

/** The panel's words. */
export const MODS_TEXT = {
	on: 'On',
	off: 'Off',
	stays: 'Your blocks stay. Monsters stop. Turn it on again any time.',
	absent: 'Not in this version',
	notReady: 'Not ready yet',
} as const;

export type ModsRow = {
	/** The pack's name: the key in the world's `enabled` list. */
	name: string;
	label: string;
	blurb: string;
	/** The block whose tile is the picture (the pack's first block), null when there is none. */
	picture: string | null;
	on: boolean;
	/** The save names this pack and the build lacks it: the name stays in `enabled`, the row is greyed. */
	absent: boolean;
	/** The switch cannot be pressed. */
	disabled: boolean;
	/** The small grey words under the blurb. */
	note: string | null;
};

/**
 * The rows: the compiled packs in order, then the names the save keeps that the build lacks. `enabled` is the world's list.
 * `gateOk` false (ruling A14) greys a switch that is OFF ("Not ready yet"); a switch that is ON can always go off.
 */
export function modsPanelRows(packs: readonly PackDef[], enabled: readonly string[], gateOk: boolean): ModsRow[] {
	const rows: ModsRow[] = packs.map((p) => {
		const on = enabled.includes(p.name);
		const greyed = !on && !gateOk;
		return { name: p.name, label: p.label, blurb: p.blurb, picture: p.blocks[0]?.name ?? null, on, absent: false, disabled: greyed, note: greyed ? MODS_TEXT.notReady : null };
	});
	const seen = new Set(packs.map((p) => p.name));
	for (const name of enabled) {
		if (seen.has(name)) continue;
		seen.add(name);
		rows.push({ name, label: name, blurb: '', picture: null, on: true, absent: true, disabled: true, note: MODS_TEXT.absent });
	}
	return rows;
}

/** What the treasure line reads. All of it is live state of the player, read when the panel draws. */
export type TreasureLineState = {
	/** A pack that uses the treasure is running. */
	packOn: boolean;
	/** `player.treasure`: undefined never granted, null granted and not placed, a cell placed. */
	treasure: { x: number; y: number; z: number } | null | undefined;
	onBar: boolean;
	inBag: boolean;
	/** The live key of the inventory action (`inventoryKeyText`). */
	key: string;
};

/**
 * The words the panel keeps on screen while the treasure waits to be put down (spec §8): on the bar, or in the bag. null when no pack
 * uses the treasure, when it is placed, or when the player holds none.
 */
export function treasureLine(s: TreasureLineState): string | null {
	if (!s.packOn || (s.treasure !== null && s.treasure !== undefined)) return null;
	if (s.onBar) return TREASURE_TEXT.onBar;
	return s.inBag ? bagText(s.key) : null;
}

// ---- the pack gate (ruling A14) --------------------------------------------------------------------------------------------

/** The part of `fetch` the gate uses; tests inject a fake. */
export type FetchLike = (url: string, init: { cache: 'no-store' }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * May a pack be switched ON? With no cloud URL: yes. Otherwise the API must answer `<api>/health` (never from cache) with JSON that has
 * `modsField: 1`: an old API would reject or strip the new save fields. A network failure or CORS (fetch rejects) allows it, because
 * offline play is local. Any other answer (HTML with 200, 4xx, 5xx, JSON without `modsField: 1`) says "not ready yet". Switching OFF is
 * never gated, so the caller does not ask.
 */
export async function packGateAllows(apiUrl: string | undefined, fetchFn: FetchLike): Promise<boolean> {
	if (!apiUrl) return true;
	let res: Awaited<ReturnType<FetchLike>>;
	try {
		res = await fetchFn(`${apiUrl.replace(/\/$/, '')}/health`, { cache: 'no-store' });
	} catch {
		return true;
	}
	if (!res.ok) return false;
	try {
		const body = await res.json();
		return typeof body === 'object' && body !== null && (body as { modsField?: unknown }).modsField === 1;
	} catch (err) {
		// Not JSON (an HTML page) is an answer from the wrong host; a body that fails to arrive is the network.
		return !(err instanceof SyntaxError);
	}
}

// ---- switching a pack, and what the Craft screen shows for it --------------------------------------------------------------

/** What `Inventory.setPacks` takes, for the packs running now. */
export type CraftSet = { recipes: readonly Recipe[]; tabs: CraftTabDef[]; isPackOn: (pack: string) => boolean };

/**
 * The Craft screen's view of a world's packs (spec §4, §5): `set(running)` gives the recipes (core plus those of the packs running),
 * tabs and the pack test for the rows; `recipe(id)` resolves a Craft press against the same list, so a pack recipe is craftable while
 * its pack is on and unknown once it is off. Blocks, counts and the treasure are not touched by a switch.
 */
export function createCraftView(core: readonly Recipe[], packs: readonly PackDef[]) {
	let recipes = core;
	return {
		set(running: readonly string[]): CraftSet {
			const on = packs.filter((p) => running.includes(p.name));
			recipes = [...core, ...packRecipes(on)];
			return { recipes, tabs: worldCraftTabs(on), isPackOn: (pack) => on.some((p) => p.name === pack) };
		},
		recipe(id: string): Recipe | undefined {
			return recipes.find((r) => r.id === id);
		},
	};
}

/** What a switch needs from main.ts. */
export type PackSwitchEnv = {
	/** HostCore.setPackEnabled: records the name, starts or stops the pack, marks the save dirty. */
	setPackEnabled(name: string, on: boolean): void;
	/** createSoloTreasure's grant (reads the running packs when called); null in multiplayer. */
	grant: (() => boolean) | null;
	/** Rebuild the Craft screen from the packs running now. */
	refresh(): void;
};

/** One switch, in this order: the host first (so the grant sees the pack on), then the treasure (only on switch-on), then the Craft screen. */
export function switchPack(env: PackSwitchEnv, name: string, on: boolean): void {
	env.setPackEnabled(name, on);
	if (on) env.grant?.();
	env.refresh();
}

// ---- the DOM --------------------------------------------------------------------------------------------------------------

/** The part of the atlas that paints one tile as a CSS background (the same maths as the inventory's tiles). */
export type TileAtlas = { pngUrl: string; size: number; tileSize: number };

export function paintTile(el: HTMLElement, atlas: TileAtlas, rect: { u: number; v: number } | null, px: number): void {
	if (!rect) {
		el.style.backgroundImage = '';
		return;
	}
	const scale = px / atlas.tileSize;
	el.style.backgroundImage = `url(${atlas.pngUrl})`;
	el.style.backgroundSize = `${atlas.size * scale}px ${atlas.size * scale}px`;
	el.style.backgroundPosition = `-${rect.u * scale}px -${rect.v * scale}px`;
}

export type ModsPanelDeps = {
	/** The compiled packs. */
	packs: readonly PackDef[];
	/** The world's `enabled` list, names the build lacks included. */
	enabled(): readonly string[];
	/** Switch a pack on or off. main.ts: host, treasure grant on switch-on, recipes, tabs and rows. */
	setPackOn(name: string, on: boolean): void;
	treasure(): TreasureLineState;
	/** The pack gate: true when a pack may be switched on. */
	gate(): Promise<boolean>;
	/** Paint a block's tile into the picture box. */
	paintPicture(el: HTMLElement, blockName: string): void;
};

const PICTURE_PX = 40;

function text(tag: string, className: string, content: string): HTMLElement {
	const el = document.createElement(tag);
	el.className = className;
	el.textContent = content;
	return el;
}

/**
 * Draws the panel into `card` and keeps it right: a press re-draws the panel's own box, not the menu. The gate is asked when the panel
 * opens (to grey the switches early) and again at every press that switches ON (the answer that counts).
 */
export function buildModsPanel(card: HTMLElement, deps: ModsPanelDeps): void {
	const box = document.createElement('div');
	box.id = 'mods-panel';
	card.appendChild(box);
	let gateOk = true;
	let busy = false;

	const render = (): void => {
		const kids: HTMLElement[] = [];
		for (const row of modsPanelRows(deps.packs, deps.enabled(), gateOk)) {
			const sw = document.createElement('button');
			sw.id = `mods-switch-${row.name}`;
			sw.className = 'mods-switch';
			sw.dataset.state = row.absent ? 'absent' : row.on ? 'on' : 'off';
			sw.disabled = row.disabled;
			sw.style.display = 'flex';
			sw.style.alignItems = 'center';
			sw.style.gap = '12px';
			sw.style.textAlign = 'left';
			const picture = document.createElement('div');
			picture.className = 'mods-picture';
			picture.style.width = `${PICTURE_PX}px`;
			picture.style.height = `${PICTURE_PX}px`;
			picture.style.flex = 'none';
			picture.style.imageRendering = 'pixelated';
			if (row.picture !== null) deps.paintPicture(picture, row.picture);
			const words = document.createElement('div');
			words.style.flex = '1';
			words.append(text('div', 'mods-label', row.label));
			if (row.blurb !== '') words.append(text('div', 'mods-blurb', row.blurb));
			if (row.note !== null) words.append(text('div', 'mods-note', row.note));
			sw.append(picture, words, text('div', 'mods-state', row.on ? MODS_TEXT.on : MODS_TEXT.off));
			sw.addEventListener('click', () => void press(row.name, row.on, row.disabled));
			kids.push(sw);
		}
		const line = treasureLine(deps.treasure());
		if (line !== null) {
			const el = text('p', 'mods-treasure', line);
			el.id = 'mods-treasure';
			kids.push(el);
		}
		const stays = text('p', 'mods-stays', MODS_TEXT.stays);
		stays.id = 'mods-stays';
		kids.push(stays);
		box.replaceChildren(...kids);
	};

	const press = async (name: string, on: boolean, disabled: boolean): Promise<void> => {
		if (disabled || busy) return;
		if (on) {
			deps.setPackOn(name, false);
			render();
			return;
		}
		busy = true;
		try {
			gateOk = await deps.gate();
			if (gateOk) deps.setPackOn(name, true);
		} finally {
			busy = false;
		}
		render();
	};

	render();
	deps.gate().then((ok) => {
		if (ok === gateOk) return;
		gateOk = ok;
		render();
	}, () => {});
}

// ---- the multiplayer panel (siege spec C section 8, plan C3b.2) ---------------------------------------------------------------

/**
 * The packs the multiplayer Esc entry is made for: the packs this build knows AND the world lists, in build order. An old server sends no
 * list, so there is none and the Esc menu is exactly the old one.
 */
export function listedKnownPacks(listed: readonly string[] | undefined, packs: readonly PackDef[]): PackDef[] {
	if (!Array.isArray(listed)) return [];
	return packs.filter((p) => listed.includes(p.name));
}

/**
 * The player's own switch for one pack. It is ON only when the world lists the pack AND the player's extras name it. A friend who joins a world
 * that was just switched on has no `mods` key in his extras: his switch is OFF, whatever the world says.
 */
export function mpSwitchIsOn(listed: readonly string[] | undefined, on: readonly string[], name: string, packs?: readonly PackDef[]): boolean {
	return mpActivePacks(listed, { on: [...on] }, packs).includes(name);
}

/**
 * The line under the switch while the host sleeps (spec C section 8). `link` is the multiplayer link, null when there is none. The words depend
 * on the browser: with a Parents PIN a parent can wake the host; on any other browser nobody here can, so the line says to try later.
 */
export function hostLineFor(link: { hostLine(): string | null } | null, hasPin: boolean): string | null {
	if (link === null || link.hostLine() === null) return null;
	return hasPin ? SLEEPING_LINE_PARENT : SLEEPING_LINE_FRIEND;
}

export type MpModsPanelDeps = {
	/** The packs to show (`listedKnownPacks`), read at each draw: the world's list can change while the panel is up. */
	packs(): readonly PackDef[];
	/** The player's switch for a pack. */
	isOn(name: string): boolean;
	/** The player pressed a switch: main.ts keeps it in the extras and tells the host. */
	setOn(name: string, on: boolean): void;
	/** The host line (`hostLineFor`), null while the host is awake or unknown. */
	hostLine(): string | null;
	paintPicture(el: HTMLElement, blockName: string): void;
};

/**
 * The multiplayer panel of the Esc menu: one switch per pack the world lists (OFF at first), its blurb, and the host line. It does not use
 * the solo cloud `/health` gate (that gate would say "Not ready yet" when the cloud is down, and the cloud has nothing to do with this
 * switch). Turning the switch off shows the same words as solo (`MODS_TEXT.stays`). `refresh` draws it again (the host line changed).
 */
export function buildMpModsPanel(card: HTMLElement, deps: MpModsPanelDeps): { refresh(): void } {
	const box = document.createElement('div');
	box.id = 'mods-panel';
	card.appendChild(box);
	/** Set when the player turned a switch off in this panel: the reassurance shows until he turns it on or leaves. */
	let stays = false;

	const render = (): void => {
		const kids: HTMLElement[] = [];
		for (const pack of deps.packs()) {
			const on = deps.isOn(pack.name);
			const sw = document.createElement('button');
			sw.id = `mods-switch-${pack.name}`;
			sw.className = 'mods-switch';
			sw.dataset.state = on ? 'on' : 'off';
			sw.style.display = 'flex';
			sw.style.alignItems = 'center';
			sw.style.gap = '12px';
			sw.style.textAlign = 'left';
			const picture = document.createElement('div');
			picture.className = 'mods-picture';
			picture.style.width = `${PICTURE_PX}px`;
			picture.style.height = `${PICTURE_PX}px`;
			picture.style.flex = 'none';
			picture.style.imageRendering = 'pixelated';
			const first = pack.blocks[0]?.name;
			if (first !== undefined) deps.paintPicture(picture, first);
			const words = document.createElement('div');
			words.style.flex = '1';
			words.append(text('div', 'mods-label', pack.label));
			if (pack.blurb !== '') words.append(text('div', 'mods-blurb', pack.blurb));
			sw.append(picture, words, text('div', 'mods-state', on ? MODS_TEXT.on : MODS_TEXT.off));
			sw.addEventListener('click', () => {
				const next = !deps.isOn(pack.name);
				deps.setOn(pack.name, next);
				stays = !next;
				render();
			});
			kids.push(sw);
		}
		// A parent switched the world off while the panel is open: no pack is left to show. A box with only a title would look broken.
		// The one line says all of it (it holds "Your blocks stay"), and there is no switch left to turn on, so the `stays` line is not shown.
		const worldOff = kids.length === 0;
		if (worldOff) {
			const el = text('p', 'mods-off', OFF_TOAST);
			el.id = 'mods-off';
			kids.push(el);
		}
		const host = deps.hostLine();
		if (host !== null) {
			const el = text('p', 'mods-host', host);
			el.id = 'mods-host';
			kids.push(el);
		}
		if (stays && !worldOff) {
			const el = text('p', 'mods-stays', MODS_TEXT.stays);
			el.id = 'mods-stays';
			kids.push(el);
		}
		box.replaceChildren(...kids);
	};

	render();
	return { refresh: render };
}

