import './ui/ui.css';
import './ui/menu.css';
import './ui/touch.css';
import { TouchControls, touchRows, trackTouch } from './ui/touch-controls';
import { World } from './engine/world/world';
import { loadAtlas } from './engine/render/atlas';
import { Renderer } from './engine/render/renderer';
import { CLOUD_UNIFORMS, cloudAltitude } from './engine/render/clouds';
import { FpCamera } from './engine/render/camera';
import { setupPointerLock } from './engine/input/pointerLock';
import { GameAudio } from './audio/game-audio';
import { audioContext, installVisibilityHandling } from './audio/engine';
import { music, startMusicOnFirstGesture } from './audio/music';
import { Player, findSafeSpawn, type Keys } from './game/player';
import { GameLoop } from './game/loop';
import { ChunkJobs, type WorkerLike } from './engine/world/chunk-jobs';
import { raycastVoxel } from './engine/input/raycast';
import { tryPlace, applyRemoved } from './game/place';
import { tryPlaceShape } from './game/place-shape';
import { BuildTool } from './game/build-tool';
import { placeAllowance, type CountMode } from './game/inventory';
import { EARN_RECIPES } from './data/earn/earn';
import { EARN_RESEARCH_RECIPES } from './data/earn/earn-research';
import { earnR2World, earnWorld } from './data/earn/flag';
import { facingFromYaw, variantId } from './mods/variants';
import { Hud } from './ui/hud';
import { PerfOverlay } from './ui/perf-overlay';
import { MainMenu } from './ui/menu';
import { OptionsMenu } from './ui/options';
import { LocalStorageAdapter } from './persistence/localStorage';
import { CloudAdapter } from './persistence/cloud';
import { DualAdapter } from './persistence/dual';
import { isLegacyId, newWorldId, seedFromLegacyId } from './persistence/uuid';
import { AutoSave } from './persistence/autosave';
import { ParticleSystem } from './engine/render/particles';
import { PrimedOverlay } from './engine/render/primed-overlay';
import { CrackOverlay } from './engine/render/crack-overlay';
import { MobRenderer } from './engine/render/mob-renderer';
import { crackStage, RemoteMining } from './game/crack';
import { FaceHighlight } from './engine/render/face-highlight';
import { BLOCKS, BLOCK_BY_NAME, type BlockId } from './data/blocks.data';
import { loadOptions, saveOptions } from './persistence/options';
import { getGraphicsSettings, onGraphicsSettings, type GraphicsSettings } from './persistence/graphics-settings';
import { ceilingFor } from './engine/world/planet-view';
import { overlayEditCells } from './engine/render/far-land';
import { PLANET_UNIFORMS } from './engine/render/planet-bend';
import { planetProbe } from './dev/planet-probe';
import { RENDER_SPACE } from './engine/render/render-space';
import { LightRegistry } from './engine/render/light-registry';
import { ColorPicker } from './ui/color-picker';
import { LIGHT_PALETTE } from './data/light-palette.data';
import { PICKAXES } from './data/crafting.data';
import { ROTATE_KEY_LIVE, type Action } from './data/keybindings.data';
import { worldFromSave, applySave } from './game/apply-save';
import { spawnV3 } from './engine/world/v3/spawn';
import { resolveContinue, type LoadOutcome } from './game/continue-policy';
import type { WorldSave } from './persistence/adapter';
import { PlaytimeController } from './game/playtime-controller';
import { loadSession, saveSession } from './persistence/playtime';
import { browserDeps, isLocalHost, PlayLog } from './persistence/play-log';
import { earnReport } from './game/earn-report';
import { loadPlan } from './persistence/plan';
import { planAllows, planDayEnd, planKey, playStatus, resolveSession } from './game/plan';
import { PlaytimeOverlay } from './ui/playtime-overlay';
import { TICK_MS } from './data/playtime.data';
import { Inventory } from './ui/inventory';
import { ModHud } from './ui/mod-hud';
import { createHostFor, ModsStore } from './mods/host-browser';
import { createModDrawing } from './mods/mod-drawing';
import { resolveMods } from './mods/resolve-mods';
import { RECIPES, type Recipe } from './data/recipes.data';
import { CORE_RESEARCH_RECIPES } from './data/research.data';
import { MpLink } from './game/mp-link';
import { applyCraft, applyModGive, BAG_TOAST } from './game/craft-apply';
import { NO_COUNT_HINT, shouldHintNoCount } from './game/place-hint';
import { learnedToast } from './game/research';
import { QUEST_RELEASES, ensureStats, runEarnLoad, questStep } from './game/earn-flow';
import { scanPlacedBlocks } from './game/earn-gift';
import { QUESTS, questToastText } from './game/quests';
import { STICKERS, createStickerStep } from './game/progress';
import { planStickerToast } from './game/sticker-toast';
import { boardView, openPointing, pointKey, trackerPin, trackerTarget, trackerView, type TrackerView } from './ui/quest-model';
import { QuestTracker, type TrackerStorage } from './ui/quest-tracker';
import { hotbarBadges, keycapLabel, worldCraftTabs } from './ui/craft-model';
import { playCraft, playNope } from './ui/sfx';
import { resolveHotbar } from './game/hotbar';
import { playerSave, resolvePlayerExtras } from './game/player-extras';
import { shouldHandleKey, buildKeyToAction, sneakKeyChange, actionForKey, rotateKeyAction, needsRotateHint } from './game/input-gate';
import { ACTIVE_PACKS, activePackNames, mpActivePacks } from './mods/registry';
import { buildMpLink, type MpModLink } from './mods/mp-link';
import { computeAway } from './mods/mp-away';
import { isMultiBlock, nextOwnedTier } from './game/tools';
import { isHandEdit } from './game/hand-edit';
import type { MenuAction } from './ui/menu';
import { escapeAction, shouldOpenOnUnlock, type PauseState } from './game/pause-model';
import { controlRows } from './ui/controls-model';
import { PauseMenu } from './ui/pause-menu';
import { createCraftView, earnCraftSet } from './ui/craft-view';
import { OFF_TOAST } from './mods/mp-text';
import { clampDuration } from './game/session-policy';
import { beginSolo, boot, clearAutojoin, failRejoin, setAutojoin, type AutojoinArgs } from './game/boot';
import { onFatalClose, type FatalDeps } from './game/mp-exit';
import { Reconnector } from './game/mp-reconnect';
import { LeavingCountdown, leavingText } from './game/leaving';
import { resolveMpSpawn } from './game/mp-spawn';
import { safeSpawn, surfaceFinder } from './game/kingdom-exit';
import { createMpTreasure, createSoloTreasure, grantMpTreasure, inventoryKeyText, kingdomMadeText, takeLostNotes } from './game/treasure-grant';
import { tntKey } from './game/tnt';
import { MpClient } from './net/mp-client';
import { GeotagStore } from './net/geotags';
import { KingdomStore } from './net/kingdoms';
import { TREASURE_ID } from './net/kingdom-box';
import { planDenyRestore } from './net/deny';
import { geotagsEnabled } from './net/geotag-switch';
import { MpSync, cleanExtras } from './net/mp-sync';
import { mpApiFromEnv } from './net/mp-api';
import { decodeSnapshot } from './net/snapshot';
import { CLIENT_VERSION, intToColor, POS_EVERY_MS, PROTO, welcomePose, type DenyMsg, type ExtrasData, type FxKind, type FxMsg, type Hello, type Kingdom, type Op, type Welcome } from './net/protocol';
import { catalogBlocks, catalogHotbar, catalogRecipes, listedPackRanges } from './net/catalog-filter';
import { ChunkOverlay } from './engine/world/overlay';
import { CHUNK_SIZE_X, CHUNK_SIZE_Z, WORLD_CHUNKS_X, WORLD_CHUNKS_Z, indexOf, worldToChunk, type WorldHeight } from './engine/world/coords';
import { generateChunk, NEWEST_GEN_VERSION } from './engine/world/generation';
import { Chunk } from './engine/world/chunk';
import { MESH_RADIUS } from './engine/world/radii';
import { KingdomFields } from './engine/render/kingdom-fields';
import { RemotePlayers } from './engine/render/remote-players';
import { colorTableFromAtlas } from './engine/render/block-colors';
import { Minimap } from './ui/minimap';
import { layoutLabel, loadKeyboardLayout } from './ui/keyboard-layout';
import { WorldMap, type MapMarker } from './ui/world-map';
import { WorldMapImage } from './ui/world-map-model';
import { drawOrder, type GenColumns } from './ui/world-map-gen';
import { PlayerList } from './ui/player-list';
import { playerRows } from './ui/player-list-model';
import { VoiceMesh, browserVoiceDeps, micNeedsPrompt, voiceSupported } from './net/voice';
import { loadVoiceEnabled, saveVoiceEnabled } from './persistence/voice-settings';
import { MpOverlays } from './ui/mp-overlays';
import { CHEAT_TOAST_COLOR, TOAST_MS, Toasts } from './ui/toasts';
import { applyCheat, routeCode } from './game/cheats';
import { loadMpPrefs } from './persistence/mp-prefs';
import { skinColor } from './data/skins.data';
import type { PlayerSave } from './persistence/adapter';
import { overlayCells, refReplay, worldHash, type RefAction, type RefReplayOpts } from './dev/mp-oracle';
import type { GeoTag, ServerMsg } from './net/protocol';

const REACH = 6;
/** Gate-2 K1: no `welcome` (plus its snapshot) within this long → the Multiplayer screen, sleeping. */
const JOIN_TIMEOUT_MS = 6_000;
/** Break chips from a block a friend is mining, one burst per this many ms. */
const PUFF_EVERY_MS = 450;
const LAMP_ID = BLOCK_BY_NAME['lamp'].id;
const TNT_ID = BLOCK_BY_NAME['tnt'].id;

/** What startGame needs to run a multiplayer session (spec §7.1). Undefined in solo. */
type MpSession = {
	client: MpClient;
	welcome: Welcome;
	overlay: ChunkOverlay;
	args: AutojoinArgs;
	link: MpLink;
	ui: MpOverlays;
};

async function main() {
	// Multiplayer (plan I1): the boot decision comes FIRST, before anything reads the stored play
	// session. It applies the refresh rule (spec §8.1) and says whether this load is a reconnect.
	const mpUrl = (import.meta.env.VITE_MINICRAFT_MP_URL as string | undefined) || null;
	const mpToken = (import.meta.env.VITE_MINICRAFT_MP_TOKEN as string | undefined) ?? '';
	const booted = boot({ mpUrl, storage: sessionStorage });
	const mpApi = mpApiFromEnv();

	const app = document.getElementById('app')!;
	void loadKeyboardLayout();
	const atlas = await loadAtlas();
	const renderer = new Renderer(app, atlas);
	// Graphics screen (Esc menu and main menu): applied now and on every change.
	renderer.applyGraphics(getGraphicsSettings());
	onGraphicsSettings((g) => renderer.applyGraphics(g));
	const cam = new FpCamera();
	const hud = new Hud(app, atlas);
	const localAdapter = new LocalStorageAdapter();
	// Absent env var -> local-only. A missing URL must degrade, not throw.
	const apiUrl = import.meta.env.VITE_MINICRAFT_API_URL as string | undefined;
	const cloudAdapter = apiUrl ? new CloudAdapter(apiUrl) : null;
	const adapter = new DualAdapter(localAdapter, cloudAdapter);

	const saveStatus = document.createElement('div');
	saveStatus.id = 'save-status';
	saveStatus.className = 'saved';
	saveStatus.textContent = cloudAdapter ? 'Saved' : 'Saved on this device';
	app.appendChild(saveStatus);

	// One toast stack per page (cheat codes spec §8): multiplayer's toasts and the solo cheat toasts.
	const toasts = new Toasts(app);

	const menu = new MainMenu(app, adapter, mpApi);
	// Music from the main menu on (sound spec §7): browsers allow it after the first click or key.
	startMusicOnFirstGesture();
	installVisibilityHandling();
	if (import.meta.env.DEV) (window as unknown as { __music: typeof music }).__music = music;
	const options = new OptionsMenu(app);
	const lights = new LightRegistry(renderer.scene);
	const colorPicker = new ColorPicker(app, LIGHT_PALETTE);

	let touch: TouchControls | undefined;
	const usingTouch = trackTouch(app, renderer.gl.domElement, () => touch?.reset());
	const pointer = setupPointerLock(renderer.gl.domElement, (dx, dy) => cam.applyMouseDelta(dx, dy), usingTouch);

	function onMenuAction(action: MenuAction) {
		if (action.type === 'options') {
			menu.hide();   // stops the card's refresh interval while Options is up
			options.show(() => showMenu(), usingTouch() ? touchRows(!!mpUrl) : undefined);
			return;
		}
		// Belt and braces under the menu: never enter startGame (which hides the
		// menu and registers listeners) when the parent's plan says no: its phase,
		// its mode and its world. Applies to 'new' too, so a re-added New World
		// button cannot bypass it. Multiplayer too: a frozen timer that survives
		// blocks rejoining (spec §7.4).
		const target = action.type === 'mp' ? { mode: 'mp' as const, worldId: action.world } : { mode: 'solo' as const, worldId: action.id };
		if (!canPlayNow(target)) {
			showMenu();
			return;
		}
		if (action.type === 'mp') {
			if (!mpUrl || !mpApi) {
				showMenu();
				return;
			}
			const args: AutojoinArgs = { world: action.world, name: action.name, skin: action.skin, duration: action.duration };
			// The rejoin flag is NOT set here: only the game's own rejoin reloads set it (a plain F5 → menu).
			startMultiplayer(args, false);
			return;
		}
		if (action.type === 'new') startGame(action.id, action.seed, action.name, null, action.mustMine, action.duration);
		else if (action.type === 'continue') startGame(action.id, action.seed, action.name, 'continue', false, action.duration);
	}

	function canPlayNow(target: { mode: 'solo' | 'mp'; worldId: string }): boolean {
		const now = Date.now();
		return planAllows(target, { plan: loadPlan(now), session: loadSession(), now });
	}

	function showMenu(notice?: string) {
		menu.show(onMenuAction, notice);
	}

	let mpUi: MpOverlays | null = null;
	if (booted.kind === 'autojoin' && canPlayNow({ mode: 'mp', worldId: booted.args.world })) {
		startMultiplayer(booted.args, true);
	} else {
		if (booted.kind === 'autojoin') clearAutojoin(sessionStorage);
		showMenu();
	}

	/**
	 * Spec §7.1: join a multiplayer world. Shows "Joining…", opens the socket, and on `welcome`
	 * plus the snapshot hands a synthetic session to startGame. No `welcome` within 6 s (or the
	 * socket fails first) → the Multiplayer screen in its sleeping state, the world preselected
	 * (gate-2 K1, re-gate I1). A fatal close goes through onFatalClose (flag cleared first, K2).
	 */
	function startMultiplayer(args: AutojoinArgs, resume: boolean): void {
		menu.showBuilding('Joining…');
		// One set of overlays per page, even when a failed join is retried from the menu.
		const ui = (mpUi ??= new MpOverlays(app, toasts));
		const hello: Hello = {
			t: 'hello',
			world: args.world,
			name: args.name,
			skin: args.skin,
			bid: loadMpPrefs().bid,
			proto: PROTO,
			gen: NEWEST_GEN_VERSION,
			resume,
			ver: CLIENT_VERSION,
		};
		const link = new MpLink();
		const fatalDeps: FatalDeps = {
			storage: sessionStorage,
			reload: () => location.reload(),
			showScreen: (kind) => {
				menu.hide();
				ui.showFatal(kind, () => location.reload());
			},
			showUpdating: () => {
				menu.hide();
				ui.showUpdating();
			},
			// The automatic update reload rejoins the same world (mp-exit's `auto` ruling).
			replace: (url) => {
				setAutojoin(sessionStorage, args);
				location.replace(url);
			},
			href: location.href,
			now: () => Date.now(),
			setTimeout: (fn, ms) => setTimeout(fn, ms),
		};
		let welcome: Welcome | null = null;
		let settled = false;
		const failJoin = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			client.close();
			failRejoin(sessionStorage, args);
			menu.showMultiplayer(onMenuAction);
		};
		const timer = setTimeout(failJoin, JOIN_TIMEOUT_MS);
		const client: MpClient = new MpClient(mpUrl!, mpToken, hello, {
			onWelcome: (w) => {
				welcome = w;
			},
			onSnapshot: (buf) => {
				if (settled || !welcome) return;
				let cells: Int32Array;
				try {
					cells = decodeSnapshot(buf).cells;
				} catch (err) {
					console.error('snapshot', err);
					failJoin();
					return;
				}
				settled = true;
				clearTimeout(timer);
				const overlay = new ChunkOverlay();
				overlay.loadSnapshot(cells);
				const w: Welcome = welcome;
				void startGame(w.world.uuid, w.world.seed, w.world.name, null, w.world.mustMine, args.duration, { client, welcome: w, overlay, args, link, ui });
			},
			onMessage: (m) => {
				link.deliver(m);
			},
			onState: (state, code, err) => {
				if (state === 'fatal') {
					settled = true;
					clearTimeout(timer);
					link.fatal();
					onFatalClose(code, err, fatalDeps);
				} else if (state === 'lost') {
					if (!settled) failJoin();
					else link.lost();
				}
			},
		});
	}

	async function startGame(
		worldId: string,
		seed: number,
		name: string,
		mode: null | 'continue',
		newMustMine = false,
		duration: number | null = null,
		mp?: MpSession,
	) {
		// Multiplayer keeps "Joining…" up until the spawn is found.
		if (!mp) menu.hide();
		// Solo: the toast stack sits below the #save-status pill (spec §8).
		toasts.setSolo(!mp);
		// Starting any solo game clears the multiplayer autojoin flag (re-gate I1).
		if (!mp) beginSolo(sessionStorage);
		// Clear any lights from a prior session of startGame (returning from main menu to a new world).
		for (const entry of [...lights.entries()]) lights.remove(entry.x, entry.y, entry.z);
		// Multiplayer session start (gate-2 C3/I1): every coloured lamp in the overlay joins the registry.
		if (mp) {
			for (let cx = 0; cx < WORLD_CHUNKS_X; cx++) {
				for (let cz = 0; cz < WORLD_CHUNKS_Z; cz++) {
					for (const c of mp.overlay.colorsIn(cx, cz)) {
						const hex = intToColor(c.color);
						if (hex && mp.overlay.get(c.x, c.y, c.z)?.[0] === LAMP_ID) lights.add(c.x, c.y, c.z, hex);
					}
				}
			}
		}

		// Load BEFORE building anything. A failed load used to console.warn and start
		// a fresh world, whose first autosave pruned the local copy to zero chunks.
		let save: WorldSave | null = null;
		let localWon = false;
		if (mode === 'continue') {
			let outcome: LoadOutcome;
			try {
				const loaded = await adapter.loadWorld(worldId);
				// The newer local copy beat an older cloud copy with the same chunks; the
				// cloud has not seen it yet (crafting spec §10).
				localWon = loaded?.localWon === true;
				outcome = { save: loaded };
			} catch (err) {
				console.error('loadWorld failed', err);
				outcome = { error: err };
			}
			const decision = resolveContinue(outcome, name || 'this world');
			if (!decision.ok) {
				showMenu(decision.notice);
				return;
			}
			save = decision.save;
		}

		// A legacy (v1) world is adopted under a fresh uuid the first time it is played.
		// Writing v2 records under its `legacy:` id would make both namespaces yield the
		// same id next launch: the v1 copy would win the load and the prune sweep would
		// then delete this session's chunks. Adoption runs only AFTER a successful load,
		// so a legacy world that refuses to open really has had nothing changed.
		let activeId = worldId;
		if (!mp && isLegacyId(worldId)) {
			const seedOfLegacy = seedFromLegacyId(worldId);
			activeId = localAdapter.adoptedId(seedOfLegacy) ?? newWorldId();
			localAdapter.adoptLegacy(seedOfLegacy, activeId);
		}

		// The World comes from the record (its stored height is authoritative) or,
		// for a new world, from the newest generator's profile.
		// Multiplayer: seed plus the server's overlay, never a saved record (spec §7.1). A modified chunk
		// is evictable there: generation plus the overlay rebuild it (spec §6).
		let world: World;
		/** Multiplayer: the world's kingdoms (kingdoms spec §6.1). null in solo, where nothing changes. */
		let kingdoms: KingdomStore | null = null;
		if (mp) {
			const info = mp.welcome.world;
			world = new World(seed, { height: info.height as WorldHeight, genVersion: info.gen, saveVersion: 3 });
			world.overlay = mp.overlay;
			world.modifiedPins = false;
			// Kingdoms (docs/kingdoms.md): filled from the welcome before the spawn is resolved and the treasure counted.
			// A server whose catalog stops below the treasure block (an old one) gets a disabled store: no grant, no UI.
			kingdoms = new KingdomStore(world.height);
			kingdoms.reset(mp.welcome.catalogMax >= TREASURE_ID ? mp.welcome.kingdoms : undefined, mp.welcome.youKey);
		} else {
			world = save ? worldFromSave(save) : World.create(seed);
		}
		renderer.setCloudAltitude(cloudAltitude(world.height));
		// New v3 worlds: the spawn column is searched once, in memory (spec §9). Show the
		// message and yield TWO frames: the first rAF callback runs before style/layout/paint,
		// so a single yield lets the synchronous search start before the text is on screen.
		let v3Spawn: [number, number, number] | null = null;
		if (!save && !mp && world.genVersion >= 3) {
			menu.showBuilding('Building your world…');
			const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
			await nextFrame(); await nextFrame();
			const s = spawnV3(seed);
			v3Spawn = [s.x + 0.5, world.height - 1, s.z + 0.5];
			menu.hide();
		}
		let createdAt = Date.now();
		let worldName = name;
		const player = new Player([256.5, world.height - 1, 256.5], world.height);

		let savedSpawn: [number, number, number] | null = null;
		let savedHotbar: BlockId[] | undefined;
		let savedSelected = 0;
		if (save) {
			worldName = save.name;
			createdAt = save.createdAt;
			try {
				applySave(world, save);
			} catch (err) {
				console.error('applySave failed', err);
				const d = resolveContinue({ error: err }, save.name);
				showMenu(d.ok ? 'Nothing was changed.' : d.notice);
				return;
			}
			// Repairs a save written while the player was outside the world: one
			// world came back at y = -193917, which loads as an empty sky. Set
			// after the chunks are applied so there is terrain to stand on.
			savedSpawn = [save.player.x, save.player.y, save.player.z];
			cam.yaw = save.player.yaw;
			cam.pitch = save.player.pitch;
			savedHotbar = save.player.hotbar;
			savedSelected = save.player.selected;
			if (save.lights) {
				for (const l of save.lights) lights.add(l.x, l.y, l.z, l.color);
			}
		}

		// Planet worlds (spec §C): wrap worlds bend, open up when high and show the globe; v1/v2 worlds stay flat. The
		// edits put Noah's saved builds (solo: after applySave, so the chunks are in) and the server's edited cells
		// (multiplayer) on the globe at once.
		renderer.setPlanetWorld(
			world.wraps ? { seed: world.seed, gen: world.genVersion, height: world.height } : null,
			{ chunks: world.modifiedChunks(), cells: overlayEditCells(world.overlay) },
		);

		// Multiplayer: the extras the player comes back with. The stash from before a reconnect
		// reload may be newer than `welcome.extras` (C4 handoff), so it wins.
		const stashTag = mp ? `${mp.welcome.world.uuid}:${mp.args.name}` : '';
		const mpExtras: ExtrasData | null = mp ? (MpSync.readStash(sessionStorage, stashTag) ?? cleanExtras(mp.welcome.extras ?? {})) : null;
		// Treasure Siege in multiplayer (spec C section 8): the mods the world lists (a `mods` message changes it). Julien 2026-10-12: there is no
		// parent switch and no player switch. A pack the world lists and this build knows is on for every player.
		let mpListed: readonly string[] | undefined = mp?.welcome.mods;
		if (mp) {
			savedHotbar = mpExtras?.hotbar;
			savedSelected = mpExtras?.selected ?? 0;
			// Spec §7.2: the server picks the mode, the client the spot. A first join searches the
			// v3 spawn: show the message and yield two frames first, as a new solo world does.
			if (mp.welcome.spawn.mode === 'first') {
				menu.showBuilding('Building your world…');
				const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
				await nextFrame(); await nextFrame();
			}
			const spawn = resolveMpSpawn(world, seed, mp.welcome.spawn);
			// Kingdoms spec R10: never spawn inside a friend's kingdom (he could have walled it in); just outside it instead.
			const spot = kingdoms
				? safeSpawn({ x: spawn.pos[0], y: spawn.pos[1], z: spawn.pos[2] }, kingdoms, surfaceFinder(world))
				: { x: spawn.pos[0], y: spawn.pos[1], z: spawn.pos[2] };
			player.position = [spot.x, spot.y, spot.z];
			cam.yaw = spawn.yaw;
			cam.pitch = spawn.pitch;
			menu.hide();
		} else {
			// Ground the player only once every saved chunk is in the world, so there is
			// something to stand on. New worlds spawn on the generated surface (v2: ~120),
			// saved ones near where they left off.
			player.position = findSafeSpawn(world, savedSpawn ?? v3Spawn ?? [256.5, world.height - 1, 256.5]);
		}
		// Which world is this? Top-left, solo and multiplayer (multiplayer's name comes from `welcome`).
		hud.setWorldName(worldName);
		// Streaming starts here: everything before (spawn search behind "Building your world…") is a one-time cost.
		performance.mark('minicraft:world-ready');

		// Nine slots, saved per world. Saves from before the inventory hold the
		// whole block pool and get the default bar (see resolveHotbar).
		const opts = loadOptions();
		// Multiplayer: ids above the server's catalog are hidden for this session (spec §5 catalogMax), except the id ranges of the packs the
		// world lists (spec C section 8: catalogMax stays 1009, the siege ids are 1100-1299). An old server lists none.
		let packRanges = mp ? listedPackRanges(mp.welcome.mods, ACTIVE_PACKS) : [];
		let blocks = mp ? catalogBlocks(BLOCKS, mp.welcome.catalogMax, packRanges) : BLOCKS;
		const resolved = resolveHotbar(mp ? catalogHotbar(savedHotbar, mp.welcome.catalogMax, packRanges) : savedHotbar, savedSelected, blocks);
		player.hotbar = resolved.hotbar;
		player.selected = resolved.selected;
		// Counts, pickaxes and the world mode (crafting spec §10). A save from before
		// crafting has none of them and gets the defaults; a new world takes the New
		// World screen's choice. The mode is fixed for the life of the world.
		const extras = mp
			? resolvePlayerExtras(mpExtras as PlayerSave, mp.welcome.world.mustMine)
			: resolvePlayerExtras(save?.player, save ? save.mustMine : newMustMine);
		player.inventory = extras.inventory;
		player.tools = extras.tools;
		// Mod system spec §5, §8: learned research (unknown ids kept) and the solo treasure (undefined = never granted).
		player.research = new Set(extras.research);
		player.treasure = extras.treasure;
		// Earn fields (earn-every-block spec §5): undefined until an earn world writes them.
		player.stats = extras.stats;
		player.stickers = extras.stickers;
		player.quests = extras.quests;
		player.earn = extras.earn;
		/** The saved flag of the world: a boolean. AutoSave writes this one (below). */
		const mustMineSaved = extras.mustMine;
		/** How this world counts blocks: 'earn' in an earn world (spec §2: one predicate), else the saved flag. */
		const mustMine: CountMode = earnWorld(mustMineSaved, world.genVersion) ? 'earn' : mustMineSaved;
		/**
		 * Kingdoms spec §3.1: one treasure block while the player owns no kingdom in this world, none while they own one
		 * (or has a treasure op in flight, which may still make one). A grant also puts it on the hotbar, the way a
		 * crafted block goes there. Returns whether the count changed, and whether the first-time hint applies.
		 */
		const applyTreasureGrant = (ownsInFlight: boolean): { changed: boolean; hint: boolean } =>
			kingdoms ? grantMpTreasure(player, kingdoms, ownsInFlight, mustMine) : { changed: false, hint: false };
		// Earn worlds (earn plan 4): the kit of a NEW world, the one-time gift of an old one. It runs BEFORE the treasure grant (a birth must not erase a
		// treasure count: the kit is merged, never replaced) and before the first paint of the bar. `autosave` is declared with `let` much later than the
		// first syncHotbar(): until it exists a change sets `earnDirty`, and the flag is flushed where `autosave` is created.
		let earnDirty = false;
		let autosaveReady = false;
		const earnOn = mustMine === 'earn';
		const earnLoad = runEarnLoad(player, { earnOn, mp: !!mp, hasSave: !!save, mpExtrasShape: mp ? (mpExtras as PlayerSave) : undefined, scan: save ? () => scanPlacedBlocks(save.chunks) : null });
		if (earnLoad !== 'none') earnDirty = true;
		// R2 (earn plan 6): the counters, only in an earn world with R2 on (the flag is false: R2 ships dark; a dev build can turn it on with
		// localStorage['minicraft:earn2']). A world with R2 off never gets a `stats` key. Counters reach the save through playerSave and the extras.
		const earnR2On = earnR2World(extras.mustMine, world.genVersion);
		ensureStats(player, earnR2On);
		// At join: after resolvePlayerExtras and the stash override above. Saved with the extras once MpSync exists.
		const joinTreasure = applyTreasureGrant(false);
		// First paint of the bar, now that counts and the mode are known (the badges need both).
		hud.setHotbar(player.hotbar, player.selected, hotbarBadges(player.hotbar, player.inventory, mustMine));
		// The HUD pickaxe shows the cyclePickaxe key; an unbound action ('') hides the keycap.
		const pickaxeKeycap = keycapLabel(opts.keybindings.cyclePickaxe);
		const bagLabel = () => usingTouch() ? 'Bag' : inventoryKeyText(opts.keybindings, ROTATE_KEY_LIVE);
		hud.setPickaxe(player.tools.equipped, pickaxeKeycap);

		const keys: Keys = {
			forward: false,
			back: false,
			left: false,
			right: false,
			jump: false,
			sneak: false,
		};
		// One `paused` with three owners. `loop` is declared below; these closures
		// run only after it exists (same pattern as the ignite handler).
		let frozen = false;
		let inventoryOpen = false;
		/** Pause menu spec §3.2: the Esc menu is up. */
		let pauseOpen = false;
		/** The M map is up (docs/map.md). */
		let mapOpen = false;
		/** Spec §3.6: Quit was clicked; the reload is coming and nothing else may start. */
		let quitting = false;
		/** Sound spec: created with the loop below; the pause menu and inventory duck it to half. */
		let gameAudio: GameAudio | null = null;
		const syncTouch = () => touch?.setBlocked(loop.paused || colorPicker.isOpen);
		colorPicker.onChange = syncTouch;
		const updatePaused = () => {
			loop.paused = frozen || inventoryOpen || pauseOpen || mapOpen;
			syncTouch();
			gameAudio?.setPaused(inventoryOpen || pauseOpen || mapOpen);
			pushMpAway(); // multiplayer Treasure Siege: the Esc menu, the play-time freeze and a lost connection all pass here
		};
		const resetKeys = () => {
			keys.forward = keys.back = keys.left = keys.right = keys.jump = keys.sneak = false;
		};
		// Multiplayer: no recipe for a block the server would reject (spec §5 catalogMax).
		// Core research (the Build tab) is data of the game, not of a pack: it is on in solo and in multiplayer.
		// An earn world (spec §2) adds the earn research cards, the earn recipes and the 11 branch tabs (earnCraftSet).
		const earn = earnCraftSet(mustMine);
		const recipes: readonly Recipe[] = [
			...(mp ? catalogRecipes([...RECIPES, ...earn.recipes], mp.welcome.catalogMax, packRanges) : [...RECIPES, ...earn.recipes]),
			...CORE_RESEARCH_RECIPES,
		];
		/** The recipes the Craft button resolves: the core ones plus those of the packs on in this world (refreshPacks keeps it right). */
		const craftView = createCraftView(recipes, ACTIVE_PACKS, earn.tabs);
		const inventory = new Inventory(app, atlas, blocks, recipes, worldCraftTabs(ACTIVE_PACKS, earn.tabs));
		/** The releases of quests that are on: R1, and R2 (the quests that need the counters) in an R2 world. */
		const questReleases = QUEST_RELEASES(earnR2On);
		/** The sticker step (earn plan 6): only an R2 world has one. It remembers the objects it saw, so it runs the rules only after a change. */
		const stickerStep = earnR2On ? createStickerStep() : null;
		/**
		 * The sticker toast queue (earn plan 6, Task 4): one toast at a time, in its own `sticker` kind (the `cheat` kind replaces the previous toast).
		 * `stickerBusy` is true while a sticker toast is up; the timer frees it after TOAST_MS and shows the next one. 3 or more waiting merge into one toast.
		 */
		const stickerLabels = new Map(STICKERS.map((r) => [r.id, r.label] as const));
		let stickerQueue: string[] = [];
		let stickerBusy = false;
		let stickerTimer: ReturnType<typeof setTimeout> | undefined;
		const pumpStickerToasts = (fresh: readonly string[]): void => {
			const plan = planStickerToast(stickerQueue, fresh, stickerBusy, (id) => stickerLabels.get(id) ?? id);
			stickerQueue = plan.queue;
			if (plan.show === null) return;
			stickerBusy = true;
			toasts.show(plan.show.text, CHEAT_TOAST_COLOR, 'sticker');
			playCraft();
			clearTimeout(stickerTimer);
			stickerTimer = setTimeout(() => {
				stickerBusy = false;
				pumpStickerToasts([]);
			}, TOAST_MS);
		};
		/** The quest tracker (earn plan 4, Task 5): only an earn world has one. It is hidden for good by its x button (localStorage, may throw). */
		const trackerStorage = (): TrackerStorage | null => { try { return window.localStorage; } catch { return null; } };
		const tracker = earnOn ? new QuestTracker(app, atlas, trackerStorage()) : null;
		/** What the tracker shows now (null: nothing), and the key of the target the I screen was last pointed at ('' before the first time): see openPointing. */
		let trackedView: TrackerView | null = null;
		let lastPointedKey = '';
		/** Redraws the quest tracker and the board from the player. Call after ANY change to the counts, the research, the tools, the done list or the pin. */
		const refreshQuestUi = (): void => {
			if (tracker === null) return;
			const done = new Set(player.quests?.done ?? []);
			const pin = trackerPin(player.quests?.pinned, QUESTS, done, player.research, questReleases);
			trackedView = trackerView(pin, { inv: player.inventory, research: player.research, tools: player.tools, stats: player.stats }, done);
			tracker.setView(trackedView);
			inventory.setQuests(boardView(done, questReleases, pin));
		};
		/** Every HUD + I-screen view of hotbar, counts and tools. Call after ANY change to them. */
		const syncHotbar = (flashSlot?: number) => {
			const badges = hotbarBadges(player.hotbar, player.inventory, mustMine);
			hud.setHotbar(player.hotbar, player.selected, badges);
			hud.setPickaxe(player.tools.equipped, pickaxeKeycap);
			inventory.setHotbar(player.hotbar, player.selected, flashSlot, badges);
			inventory.setState({ inv: player.inventory, tools: player.tools, mustMine, research: player.research });
			// Earn quests (earn plan 4): settle after every change of counts, research or tools. This runs before `let autosave` exists at the first call.
			if (earnOn) {
				const fresh = questStep(player, questReleases);
				// R2 stickers (earn plan 6): evaluated only when the inventory, research, tools, stats or stickers object changed since the last run.
				// The new ids are merged into `player.stickers` by the step; this block marks the save, and the toast queue shows them (Task 4).
				const freshStickers = stickerStep === null ? [] : stickerStep(player);
				if (stickerStep !== null) inventory.setStickers(player.stickers); // the Stickers tab draws only while on screen; the Book reads the counts from setState
				if (fresh.length > 0 || freshStickers.length > 0) {
					earnDirty = true;
					if (autosaveReady) { earnDirty = false; autosave.markDirty(); }
				}
				if (fresh.length > 0) toasts.show(questToastText(fresh), CHEAT_TOAST_COLOR);
				if (freshStickers.length > 0) pumpStickerToasts(freshStickers);
				refreshQuestUi(); // the have / need rows change with every count
			}
		};
		syncHotbar();
		const openInventory = () => {
			// pauseOpen here is belt and braces: the I key is already dropped by onKey and #pause-root
			// covers the HUD pickaxe, so no path can reach this while the pause menu is up.
			if (inventoryOpen || frozen || colorPicker.isOpen || pauseOpen || mapOpen) return;
			inventoryOpen = true;
			updatePaused();
			loop.setLeftMouseDown(false);
			hud.setMiningProgress(0);
			if (document.pointerLockElement) document.exitPointerLock();
			syncHotbar();
			// An earn world: the I key opens on what he needs. The tracker cannot be tapped while the mouse is locked, so when the tracked target
			// changed since the screen was last pointed at it, point at it now (once; the same target at the next open leaves the screen as he left it).
			if (tracker !== null) {
				const plan = openPointing(lastPointedKey, trackedView);
				if (plan.target !== null) inventory.pointAt(plan.target);
				lastPointedKey = plan.key;
			}
			inventory.open();
		};
		const closeInventory = () => {
			if (!inventoryOpen) return;
			inventory.close();
			inventoryOpen = false;
			updatePaused();
			resetKeys();
		};
		inventory.onClose = closeInventory;
		// The M map (docs/map.md): what this session has seen, painted chunk by chunk as it loads.
		const mapImage = new WorldMapImage(colorTableFromAtlas(atlas));
		const worldMap = new WorldMap(app, mapImage, worldName);
		/** Multiplayer: the other players for the map (set once the session is wired). null in solo. */
		let mpMarkers: (() => MapMarker[]) | null = null;
		/** Multiplayer with geotags on: the visible geotags for the map (set once the session is wired). null in solo, and when hidden. */
		let mpTags: (() => readonly GeoTag[]) | null = null;
		/** Multiplayer: the kingdoms for the map (set once the session is wired). null in solo. */
		let mpKingdoms: (() => readonly Kingdom[]) | null = null;
		// The whole world, generated from the seed in a worker (docs/map.md): 10 s into the game, or at
		// once when the map is opened before that. Nearest chunks first.
		let mapGen: Worker | null = null;
		const startMapGen = () => {
			if (mapGen) return;
			try {
				mapGen = new Worker(new URL('./ui/map.worker.ts', import.meta.url), { type: 'module' });
			} catch (err) {
				console.warn('map worker', err);
				return;
			}
			const w = mapGen;
			w.onmessage = (ev: MessageEvent<GenColumns | { done: true }>) => {
				if ('done' in ev.data) w.terminate();
				else mapImage.paintGenerated(ev.data.cx, ev.data.cz, ev.data);
			};
			w.postMessage({ seed: world.seed, genVersion: world.genVersion, height: world.height, order: drawOrder(player.position[0], player.position[2]), edits: world.overlay?.flatCells() });
		};
		setTimeout(startMapGen, 10_000);
		const openMap = () => {
			if (mapOpen || inventoryOpen || frozen || colorPicker.isOpen || pauseOpen) return;
			mapOpen = true;
			updatePaused();
			loop.setLeftMouseDown(false);
			hud.setMiningProgress(0);
			resetKeys();
			mapImage.update(world, player.position[0], player.position[2], 64);
			startMapGen();
			worldMap.open({ x: player.position[0], z: player.position[2], yaw: cam.yaw });
			if (document.pointerLockElement) document.exitPointerLock();
		};
		/** `relock`: back to the game from M or Esc (a key press may take the mouse back); not on a freeze. */
		const closeMap = (relock: boolean) => {
			if (!mapOpen) return;
			worldMap.close();
			mapOpen = false;
			updatePaused();
			resetKeys();
			if (relock && !frozen) pointer.request();
		};
		worldMap.onClose = () => closeMap(true);
		const canvas = renderer.gl.domElement;
		const pauseMenu = new PauseMenu(app, () => usingTouch() ? touchRows(!!mp) : controlRows(opts.keybindings, layoutLabel, ROTATE_KEY_LIVE));
		const pauseState = (): PauseState => ({
			locked: document.pointerLockElement === canvas,
			pauseOpen,
			controlsShown: pauseMenu.controlsShown,
			quitting,
			inventoryOpen,
			pickerOpen: colorPicker.isOpen,
			mapOpen,
			frozen,
			focused: document.hasFocus(),
		});
		const openPause = () => {
			pauseOpen = true;
			updatePaused();
			loop.setLeftMouseDown(false); // multiplayer: mine-stop goes out on the next frame
			hud.setMiningProgress(0);
			pauseMenu.open(mp ? 'Game Menu' : 'Paused');
		};
		const closePause = () => {
			if (!pauseOpen) return;
			pauseMenu.close();
			pauseOpen = false;
			updatePaused();
			resetKeys();
		};
		inventory.onPick = (id) => {
			player.hotbar[player.selected] = id;
			syncHotbar(player.selected);
			autosave.markDirty();
		};
		// The Craft button (spec §9). applyCraft owns the rules and the markDirty; here: sound, refresh.
		// The earn recipes never go to the multiplayer host: the server takes 4 craft frames a second and the frame carries no quantity (spec §4.2).
		const EARN_RECIPE_IDS = new Set([...EARN_RECIPES, ...EARN_RESEARCH_RECIPES].map((r) => r.id));
		inventory.onCraft = (recipeId, qty) => {
			const recipe = craftView.recipe(recipeId);
			if (!recipe) return false;
			const out = applyCraft(player, recipe, mustMine, () => autosave.markDirty(), qty);
			if (!out.ok) return false;
			if (out.kind === 'pickaxe') loop.onPickaxeChanged(); // a crafted pickaxe is equipped: re-arm the floor
			if (out.kind === 'research') toasts.show(learnedToast(out.id), CHEAT_TOAST_COLOR); // mod system spec §5: the pack's learnedText, else "You learned …!"; the craft sound plays below
			modHost?.notifyCraft(0, recipeId, out.kind); // mod system spec §7.4: the packs on hear every craft
			if (!EARN_RECIPE_IDS.has(recipeId)) mpModLink?.sendCraft(recipeId, out.kind); // multiplayer: the host hears it too (pack recipes only)
			playCraft();
			syncHotbar(out.kind === 'block' && out.slot >= 0 ? out.slot : undefined);
			if (out.kind === 'block' && out.slot < 0) toasts.show(BAG_TOAST, CHEAT_TOAST_COLOR); // an earn world: no free slot, the count is in Blocks (not the 'cheat' kind: it replaces the previous toast)
			return true;
		};
		// Cheat codes (spec §5, §7): applyCheat makes the grant path's only markDirty call.
		inventory.onSearchEnter = (text) => {
			// A core cheat first; only an unknown code is offered to the packs on. Solo: the browser host answers now. Multiplayer: the rules run
			// on the host, so a text that is one of the packs' codes goes there (`mod-up code`) and the toast comes back from it.
			const hit = routeCode(text, modHost);
			if (hit === null) return mpModLink?.sendCode(text) ?? false;
			if (hit.kind === 'mod') {
				toasts.show(hit.message, CHEAT_TOAST_COLOR, 'cheat');
				return true;
			}
			const out = applyCheat(player, hit.cheat, () => autosave.markDirty());
			if (out.pickaxeChanged) loop.onPickaxeChanged();
			playCraft();
			syncHotbar();
			toasts.show(hit.cheat.message, CHEAT_TOAST_COLOR, 'cheat');
			return true;
		};
		hud.onPickaxeClick = () => openInventory();
		const selectSlot = (slot: number) => {
			player.selected = slot;
			syncHotbar();
		};
		inventory.onSelectSlot = selectSlot;
		// R turns a facing block (mod system spec §4), or the placing shape when no turnable block is aimed: it is live in every build.
		// The placing tool (the T and R keys): its shapes come from the research the player owns, in solo and in multiplayer.
		const buildTool = new BuildTool(() => player.research);
		const keyToAction: Record<string, Action> = buildKeyToAction(opts.keybindings, ROTATE_KEY_LIVE);
		/** The count-0 hint (place-hint.ts): the block names whose hint was shown in this session. */
		const noCountHinted = new Set<string>();
		/** The "Press R to turn it." toast shows once per game start (a per-world flag would need a save field). */
		let rotateHintShown = false;
		/** Multiplayer: sends one cosmetic `fx` (set below once the session is wired). null in solo. */
		let mpFx: ((kind: FxKind, x: number, y: number, z: number, tier: number) => void) | null = null;
		/** Multiplayer: the V key, voice on/off (set once the session is wired). null in solo. */
		let mpToggleVoice: (() => void) | null = null;
		/** Multiplayer: hangs up voice and releases the microphone when the game ends on this screen. */
		let mpStopVoice: (() => void) | null = null;
		/**
		 * Spec §5: the one equip path (P here; the I screen's pickaxe row in Phase D). An owned tier
		 * other than the equipped one: equip it, re-arm the mining floor and restart any mine in
		 * progress, mark the save dirty. `loop` and `autosave` are declared below; this runs only
		 * from input handlers, after both exist (same pattern as the ignite handler).
		 */
		const equipPickaxe = (tier: number) => {
			if (tier === player.tools.equipped || !player.tools.owned.includes(tier)) return;
			player.tools = { owned: player.tools.owned, equipped: tier };
			loop.onPickaxeChanged();
			syncHotbar(); // HUD pickaxe icon + the framed pickaxe in the I screen's row
			autosave.markDirty();
		};
		inventory.onEquip = equipPickaxe; // the pickaxe row goes through the one equip path (C10)
		// The Research tab (earn plan 3): only an earn world has it. Learning a card is a craft of its research recipe, so applyCraft, the toast and the sound are reused.
		// Stickers and Book (earn plan 6): R2 worlds only. EARN_R2 is false, so no world shows them until the release steps in docs/earn-blocks.md are done.
		inventory.enableTabs({ research: earn.recipes.length > 0, quests: earnOn, stickers: earnR2On, book: earnR2On });
		inventory.onLearn = (id) => inventory.onCraft?.(id, 1) ?? false;
		// The pin (earn plan 4, D11): the Quests board and the tree's Pin button write `player.quests.pinned` ('quest:<id>', 'card:<id>', or 'none'
		// = cleared on purpose). Pinning shows a hidden tracker again. Before `autosave` exists the save waits in `earnDirty`.
		const setPin = (pinned: string): void => {
			if (!earnOn) return;
			player.quests = { ...(player.quests ?? { done: [] }), pinned };
			if (pinned !== 'none') tracker?.setHidden(false);
			if (autosaveReady) autosave.markDirty(); else earnDirty = true;
			refreshQuestUi();
		};
		inventory.onPinQuest = setPin;
		inventory.onPinCard = (id) => setPin(`card:${id}`);
		// A tap on the tracker opens the I screen on the card it names (a Research card, or the Craft card of the block); a quest with no card only opens the screen.
		if (tracker !== null) {
			tracker.onOpen = (view) => {
				const target = trackerTarget(view);
				if (target !== null) {
					inventory.pointAt(target);
					lastPointedKey = pointKey(target); // pointed at by hand: the next I does not point at it again
				}
				openInventory();
			};
			// The mouse over a row of the tracker shows the info bubble for that block (only while the mouse is free: the pointer lock hides it in play).
			tracker.onRowHover = (name, el) => {
				if (name === null) inventory.hideInfo();
				else inventory.showInfo(name, el);
			};
		}

		const onKey = (down: boolean) => (e: KeyboardEvent) => {
			const a = actionForKey(e.code, e.key, keyToAction);
			if (a) handleAction(a, down, e);
		};
		const handleAction = (a: Action, down: boolean, e?: KeyboardEvent) => {
			if (!shouldHandleKey(down, a, { frozen, inventoryOpen, pickerOpen: colorPicker.isOpen, pauseOpen, mapOpen })) return;
			switch (a) {
				case 'forward':
					keys.forward = down;
					break;
				case 'back':
					keys.back = down;
					break;
				case 'left':
					keys.left = down;
					break;
				case 'right':
					keys.right = down;
					break;
				case 'jump':
					keys.jump = down;
					break;
				case 'toggleFly':
					if (down && !e?.repeat) player.toggleFly();
					break;
				case 'toggleVoice':
					if (down && !e?.repeat) mpToggleVoice?.();
					break;
				case 'toggleMap':
					if (down && !e?.repeat) {
						if (mapOpen) closeMap(true);
						else openMap();
					}
					break;
				case 'flySpeedUp':
					if (down && !e?.repeat) player.adjustFlySpeed(+1);
					break;
				case 'flySpeedDown':
					if (down && !e?.repeat) player.adjustFlySpeed(-1);
					break;
				case 'ignite':
					if (down && !e?.repeat) {
						const eye = player.eyePosition();
						const dir = cam.getLookDir();
						const hit = raycastVoxel(world, eye, [dir.x, dir.y, dir.z], REACH);
						if (hit && loop.ignite(hit, cam.yaw)) mpFx?.('prime', hit.x, hit.y, hit.z, world.getBlock(hit.x, hit.y, hit.z));
					}
					break;
				case 'pickLightColor':
					if (down && !e?.repeat) {
						const eye = player.eyePosition();
						const dir = cam.getLookDir();
						const hit = raycastVoxel(world, eye, [dir.x, dir.y, dir.z], REACH);
						const target =
							hit && world.getBlock(hit.x, hit.y, hit.z) === BLOCK_BY_NAME['lamp'].id
								? hit
								: null;
						colorPicker.onPick = (color) => {
							if (target) {
								lights.setColor(target.x, target.y, target.z, color);
								// Multiplayer (re-gate I1): a colour-only change is an edit too.
								mpSync?.record(target.x, target.y, target.z);
								autosave.markDirty();
							}
							opts.currentLightColor = color;
							saveOptions(opts);
						};
						colorPicker.show();
					}
					break;
				case 'inventory':
					// The key that opens the I screen must not type into the search box open() focuses (spec §5).
					if (down) e?.preventDefault();
					if (down && !e?.repeat) {
						if (inventoryOpen) closeInventory();
						else openInventory();
					}
					break;
				case 'rotate':
					// Turn the aimed facing block; the existing stone-place sound only when it turned (no sound for a no-op).
					if (down && (!e || rotateKeyAction(e, { frozen, inventoryOpen, pickerOpen: colorPicker.isOpen, pauseOpen, mapOpen, hasFacing: ROTATE_KEY_LIVE }))) {
						if (loop.rotateAimed()) gameAudio?.placed(BLOCK_BY_NAME['stone'].id);
						else {
							// No turnable block aimed: R turns the placing shape (flat, wall across the view, wall away). Said only when a shape is chosen.
							buildTool.rotate();
							if (buildTool.active()) toasts.show(buildTool.describe(), CHEAT_TOAST_COLOR, 'cheat');
						}
					}
					break;
				case 'cycleShape':
					// T: the next shape the player has researched; with none learned yet it stays at 1 block.
					if (down && !e?.repeat) {
						buildTool.cycle();
						toasts.show(buildTool.describe(), CHEAT_TOAST_COLOR, 'cheat');
					}
					break;
				case 'cyclePickaxe':
					// Spec §5: next owned tier, wrapping. shouldHandleKey already dropped it behind any modal.
					if (down && !e?.repeat) equipPickaxe(nextOwnedTier(player.tools));
					break;
				default: {
					if (down && a.startsWith('slot')) {
						const n = Number(a.slice(4)) - 1;
						if (n >= 0 && n < player.hotbar.length) {
							player.selected = n;
							syncHotbar();
						}
					}
				}
			}
		};
		window.addEventListener('keydown', onKey(true));
		window.addEventListener('keyup', onKey(false));
		// Toys spec §4: Shift is sneak (it stops pads). Its own listener, because onKey returns early for a key
		// with no action. Shift-replace reads e.shiftKey on the click and Shift+Tab reads it on Tab: no clash.
		const onSneak = (down: boolean) => (e: KeyboardEvent) => {
			const v = sneakKeyChange(e.code, down, { frozen, inventoryOpen, pickerOpen: colorPicker.isOpen, pauseOpen, mapOpen });
			if (v !== null) keys.sneak = v;
		};
		window.addEventListener('keydown', onSneak(true));
		window.addEventListener('keyup', onSneak(false));

		// Tab / Shift+Tab cycle through the hotbar. Not remappable via Options
		// because the keybinding system captures only e.code (no modifier combos).
		window.addEventListener('keydown', (e) => {
			if (e.code !== 'Tab') return;
			if (frozen) return;
			e.preventDefault();
			// Under the pause menu Tab does nothing at all (spec §5, gate 2): it neither cycles the
			// hotbar nor moves focus, so focus stays on Return to Game and can never reach Quit.
			if (pauseOpen) return;
			if (player.hotbar.length === 0) return;
			const delta = e.shiftKey ? -1 : 1;
			player.selected =
				(player.selected + delta + player.hotbar.length) % player.hotbar.length;
			syncHotbar();
		});

		// F3 toggles the performance overlay (spec §3.F). Gated more strictly than Tab on purpose:
		// nothing while frozen, with the inventory or colour picker open, or with an <input> (the PIN
		// field) focused. Only the key handler lives here; `loop.onFrame` is assigned after the loop
		// is constructed below, since `loop` is in its temporal dead zone at this point.
		const perfOverlay = new PerfOverlay(app);
		window.addEventListener('keydown', (e) => {
			if (e.code !== 'F3') return;
			if (frozen || inventoryOpen || colorPicker.isOpen || pauseOpen || mapOpen) return;
			if ((document.activeElement as HTMLElement | null)?.tagName === 'INPUT') return;
			e.preventDefault();
			perfOverlay.toggle();
		});

		// Multiplayer: MpSync stands in for autosave (spec §7.1). It is AutoSave-shaped, so every
		// markDirty/flush below works unchanged; nothing is saved to this device or the cloud.
		let autosave: { markDirty(): void; flush(): Promise<void> };
		let mpSync: MpSync | null = null;
		// Mod system spec §6, §7.4: the one live copy of the world's `mods` record. AutoSave reads it through getMods (undefined
		// until the world has ever had a pack on, so a world with no pack saves exactly what it did before).
		const modsStore = new ModsStore(resolveMods(save?.mods)); // resolveMods: a malformed local record must not stop the world from opening
		if (mp) {
			const extrasNow = (): ExtrasData => ({
				inventory: { ...player.inventory },
				tools: { owned: [...player.tools.owned], equipped: player.tools.equipped },
				hotbar: [...player.hotbar],
				selected: player.selected,
				research: [...player.research],
				...(player.stats !== undefined ? { stats: structuredClone(player.stats) } : {}),
				...(player.stickers !== undefined ? { stickers: [...player.stickers] } : {}),
				...(player.quests !== undefined ? { quests: structuredClone(player.quests) } : {}),
				...(player.earn !== undefined ? { earn: structuredClone(player.earn) } : {}),
				mods: { on: mpActivePacks(mpListed) }, // written for an older build that still reads the player switch
			});
			mpSync = new MpSync(world, lights, (m) => void mp.client.send(m), extrasNow, sessionStorage, (ops) => loop.enqueueRemote(ops), stashTag);
			world.onLocalWrite = mpSync.record;
			autosave = mpSync;
			saveStatus.style.display = 'none';
		} else {
			const soloSave = new AutoSave(
				adapter,
				world,
				() => playerSave(player, cam.yaw, cam.pitch),
				{ id: activeId, name: worldName, createdAt, mustMine: mustMineSaved },
				() => {
					saveStatus.textContent = 'Storage on this device is full';
				},
				() => [...lights.entries()],
				() => modsStore.get(),
			);
			// Upload the kept local copy even if he only looks around and closes the tab.
			if (localWon) soloSave.markDirty();
			soloSave.onStatus = (status) => {
				saveStatus.className = status;
				saveStatus.textContent =
					status === 'saving'
						? 'Saving…'
						: status === 'local-only'
							? 'Saved on this device only'
							: status === 'error'
								? 'Save failed'
								: 'Saved';
			};
			autosave = soloSave;
		}
		autosaveReady = true;
		if (earnDirty) { earnDirty = false; autosave.markDirty(); }
		// DEV oracle (cheat codes spec §11 test 9): count calls into the real AutoSave/MpSync
		// markDirty. Every caller goes through `autosave`, so the wrapper sees them all.
		let markDirtyCalls = 0;
		if (import.meta.env.DEV) {
			const inner = autosave;
			autosave = {
				markDirty: () => {
					markDirtyCalls++;
					inner.markDirty();
				},
				flush: () => inner.flush(),
			};
		}

		const particles = new ParticleSystem(renderer.scene, renderer.material, atlas);
		const overlay = new PrimedOverlay(renderer.scene);
		overlay.warm();
		// Mining cracks on the block being mined: yours in solo and multiplayer, a friend's in multiplayer.
		const cracks = new CrackOverlay(renderer.scene);
		const highlight = new FaceHighlight(renderer.scene);
		const loop = new GameLoop(
			world,
			renderer,
			cam,
			player,
			keys,
			atlas.uvFor,
			particles,
			overlay,
			lights,
			highlight,
			// Shadows + meshing off the main thread (spec §3.D); the URL is relative to src/main.ts. The
			// cast: ChunkJobs only assigns `onmessage` with a `{ data }` handler, which the DOM Worker's
			// MessageEvent satisfies, but strictFunctionTypes rejects the property assignment.
			new ChunkJobs(
				() => new Worker(new URL('./engine/world/chunk.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
				atlas.uvTable,
			),
		);
		loop.shapeProbe = () => {
			const held = player.hotbar[player.selected];
			if (!buildTool.active() || !buildTool.canShape(held)) return null;
			const id = variantId(held, facingFromYaw(cam.yaw), false);
			return { tool: buildTool, id, limit: placeAllowance(player.inventory, id, mustMine) };
		};
		// Mod system (spec §7.4): one host per solo world; none in multiplayer (ruling A2) and none when no pack is compiled in.
		// `give` is the only way a mod touches the inventory: counts, the bar when asked, the HUD and the save.
		const modHud = new ModHud(app);
		// The solo treasure (mod system spec §8): the grant, its words, the bar, and the two Mod API hooks. null in multiplayer, where the
		// KingdomStore owns the treasure. `enabledPacks` is read when a grant or an event happens, after `modHost` exists.
		const soloTreasure = mp ? null : createSoloTreasure({
			player,
			enabledPacks: () => modHost?.enabledPacks() ?? [],
			inventoryKey: bagLabel,
			toast: (text) => toasts.show(text, CHEAT_TOAST_COLOR, 'cheat'),
			changed: () => {
				syncHotbar();
				autosave.markDirty();
			},
			loseCells: (cells) => loop.loseTreasure(cells),
		});
		// What the Mod API v2 verbs draw and play (spec B §4). The ports are closures: the mob renderer is built lazily by `prepare`
		// (below), the audio is built further down, and a world with no pack that needs them builds nothing.
		const drawing = createModDrawing({
			packs: ACTIVE_PACKS,
			makeMobs: () => new MobRenderer(renderer.scene, { puff: (x, y, z, color, n) => particles.spawnPuff(x, y, z, color, n), wraps: world.wraps }),
			warm: (mobs) => {
				mobs.warm(renderer.gl, renderer.camera);
				particles.warm();
			},
			particles,
			cracks,
			audio: () => gameAudio,
		});
		// Before the packs start (they start inside createHostFor), so a pack's init can already spawn: the mob renderer of the packs that
		// load on. The audio does not exist yet; the call after it is built registers the sounds (repeating the renderer part is safe).
		drawing.prepare(activePackNames({ mods: modsStore.get() }, !!mp));
		const modHost = createHostFor(
			{
				world, loop, seed: world.seed, player,
				give: (itemName, count, o) => {
					if (!applyModGive(player, itemName, count, o.hotbar)) return false;
					syncHotbar();
					autosave.markDirty();
					return true;
				},
				toast: (text, o) => toasts.showMod(text, o?.merge),
				clearToasts: (mod) => toasts.clearMod(mod),
				hud: {
					setLine: (mod, text) => modHud.setLine(mod, text),
					setBar: (mod, f) => modHud.setBar(mod, f),
					row: { line: (mod, _row, text, o) => modHud.setLine(mod, text, o), bar: (mod, _row, f, o) => modHud.setBar(mod, f, o) },
					clearRows: (mod) => modHud.clearMod(mod),
				},
				storage: modsStore.io,
				markDirty: () => autosave.markDirty(),
				nowMs: () => performance.now(),
				playerName: loadMpPrefs().name?.trim() || 'Player',
				treasure: () => soloTreasure?.treasure() ?? null,
				loseTreasure: (_playerId, cells, note) => soloTreasure?.lose(cells, note) ?? false,
				mobs: drawing.ports.mobs,
				fx: drawing.ports.fx,
				sound: drawing.ports.sound,
			},
			{ mods: modsStore.get() },
			!!mp,
		);
		loop.modHost = modHost;
		if (soloTreasure) {
			loop.onTreasure = (ev) => soloTreasure.onEvent(ev);
			soloTreasure.grant(); // at load: a world with a pack on and no treasure yet gets one (there is no switch: a shipped pack is on in every solo world)
		}
		// Mod system spec §4, §5, §9: the Craft screen shows the recipes, tabs and rows of the packs that are on in THIS world (none in
		// multiplayer, ruling A2). Run at load and when the world's list changes. With no pack compiled in (production today) the
		// inventory is left exactly as it was built.
		const refreshPacks = () => {
			// Multiplayer: the packs the world lists and this build knows (no player switch).
			const set = craftView.set(mp ? mpActivePacks(mpListed) : modHost?.enabledPacks() ?? []);
			inventory.setPacks(blocks, set.recipes, set.tabs, set.isPackOn);
		};
		if (ACTIVE_PACKS.length > 0) refreshPacks();
		// ---- Treasure Siege in multiplayer (spec C section 8, MpModLink) ----
		// The link exists only while the world lists a pack this build knows (buildMpLink gives null otherwise): no object, no listener, no DOM.
		let mpModLink: MpModLink | null = null;
		/** True when a treasure op of ours is in flight (sent or not): it may still make our kingdom (the same rule as a `deny`). */
		const treasureInFlight = (): boolean => {
			if (!mpSync) return false;
			for (const [x, y, z] of mpSync.pendingCells()) {
				const { cx, cz } = worldToChunk(world.canonX(x), z);
				if (world.getChunk(cx, cz) && world.getBlock(x, y, z) === TREASURE_ID) return true;
			}
			return false;
		};
		/**
		 * The multiplayer treasure glue (siege spec C section 4.5): the block comes back on the owner's own `kingdom-gone` and on `lo`, every
		 * call idempotent. null in solo (the solo glue owns the treasure there) and against a server with no kingdoms.
		 */
		const mpTreasure = kingdoms !== null ? createMpTreasure({
			player,
			store: kingdoms,
			inFlight: treasureInFlight,
			mustMine,
			inventoryKey: bagLabel,
			toast: (text) => toasts.show(text, CHEAT_TOAST_COLOR, 'cheat'),
			changed: () => {
				syncHotbar();
				autosave.markDirty();
			},
		}) : null;
		/** Away (spec C section 8): the tab is hidden, the Esc menu is open, the play-time timer froze the game, or the connection is lost. */
		const pushMpAway = (): void => {
			mpModLink?.setAway(computeAway({ tabHidden: document.visibilityState !== 'visible', escOpen: pauseOpen, playTimeFrozen: loop.frozenByTimer, connected: !loop.mpDisconnected }));
		};
		const ensureMpModLink = (): void => {
			if (!mp || mpModLink !== null) return;
			mpModLink = buildMpLink({
				welcome: { you: mp.welcome.you, mods: mpListed ? [...mpListed] : undefined, hosts: mp.welcome.hosts },
				packs: ACTIVE_PACKS,
				send: (msg) => mp.client.send(msg),
				drawing,
				hud: modHud,
				toast: (text, o) => toasts.showMod(text, o?.merge),
				give: (item, count, hotbar) => {
					if (!applyModGive(player, item, count, hotbar)) return false;
					syncHotbar();
					autosave.markDirty();
					return true;
				},
				// The idempotent grant (C3b.1): the block comes back only while the player owns no kingdom and has no treasure op in flight.
				regrantTreasure: () => { mpTreasure?.regrant(); },
				// The pack left the world's list (the server stopped listing it): its merge toasts go, then the one reassuring toast. Its recipes, tabs and rows go with the next refreshPacks.
				onPackOff: () => {
					for (const p of ACTIVE_PACKS) toasts.clearMod(p.name);
					toasts.showMod(OFF_TOAST);
				},
				research: () => [...player.research],
				// The craft mark: the recipe id joins the research list, which the extras save and every `mod-up state` carries (mp-link.ts header).
				markCrafted: (recipe) => {
					if (player.research.has(recipe)) return;
					player.research.add(recipe);
					autosave.markDirty();
				},
				nowMs: () => performance.now(),
			});
			if (mpModLink === null) return;
			document.addEventListener('visibilitychange', pushMpAway); // only a world that lists a pack gets this listener
			mpModLink.setSwitch(true); // no switches: a listed pack is on for every player; the state tells the host to roster him
			pushMpAway();
		};
		/** A `mods` message: the world's list changed. A pack that left clears at once; one that came is offered (it is on at once: no switch). */
		const onMpMods = (mods: string[]): void => {
			if (!mp) return;
			mpListed = mods;
			packRanges = listedPackRanges(mods, ACTIVE_PACKS);
			blocks = catalogBlocks(BLOCKS, mp.welcome.catalogMax, packRanges);
			if (mpModLink !== null) mpModLink.onMods(mods);
			else ensureMpModLink();
			refreshPacks();
		};
		loop.setGraphics(getGraphicsSettings());
		onGraphicsSettings((g) => loop.setGraphics(g));
		const applyPlanet = (g: GraphicsSettings) => {
			player.ceiling = ceilingFor(world.wraps, g.farLand, world.height);
			player.planetBoost = world.wraps && g.farLand;
		};
		applyPlanet(getGraphicsSettings());
		onGraphicsSettings(applyPlanet);
		// Sound (docs/sound.md). The Play click already counts as the page's user gesture; any later
		// click or key also resumes a context the browser kept suspended.
		const audio = new GameAudio(world, player);
		gameAudio = audio;
		audio.begin();
		// The packs that are on at load: their sounds, and the mob renderer when one declares models (spec B §4).
		drawing.prepare(mp ? mpActivePacks(mpListed) : modHost?.enabledPacks() ?? []);
		for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, () => void audioContext(), { passive: true });
		/** Multiplayer per-frame work (flush, avatars, minimap, pos); null in solo. */
		let mpFrame: ((now: number) => void) | null = null;
		/** Multiplayer: told the local mining target every frame, to send `fx mine` / `mine-stop`. null in solo. */
		let mpMine: ((mi: ReturnType<typeof loop.miningInfo>) => void) | null = null;
		let lastMapPaint = -Infinity;
		const renderX = (x: number) => RENDER_SPACE.renderX(x);
		loop.onFrame = (dt, tickMs, frameMs) => {
			const now = performance.now();
			mpModLink?.update(dt * 1000); // the moves that are due, before the renderer slides them
			drawing.update(dt * 1000, loop.paused, renderX); // paused frames too: the camera may still move
			const mi = loop.miningInfo();
			if (mi) cracks.setGroup('local', mi.cells, crackStage(mi.elapsedMs, mi.durationMs));
			else cracks.clearGroup('local');
			mpMine?.(mi);
			mpFrame?.(now);
			// The map paints new or changed chunks: a few per frame while it is up, one every 100 ms otherwise.
			if (mapOpen || now - lastMapPaint >= 100) {
				lastMapPaint = now;
				mapImage.update(world, player.position[0], player.position[2], mapOpen ? 8 : 1);
			}
			if (mapOpen) worldMap.draw({ x: player.position[0], z: player.position[2], yaw: cam.yaw }, mpMarkers?.() ?? [], mpTags?.() ?? [], mpKingdoms?.() ?? [], mpModLink?.markers() ?? modHost?.markers() ?? []);
			audio.frame(now, mi, loop.paused);
			perfOverlay.tick(now, { t: now, frameMs, tickMs }, () => {
				const mem = (performance as { memory?: { usedJSHeapSize: number } }).memory;
				return {
					...loop.stats,
					...renderer.info(),
					heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : 'n/a',
					// Mod system spec §7.4: the mods' tick time, only while a pack is active.
					...(modHost !== null && modHost.enabledPacks().length > 0 ? { modTickMs: modHost.stats.lastTickMs, modPacks: modHost.enabledPacks().join(', ') } : {}),
				};
			});
		};
		// Spec §2: every block the player's actions remove counts +1; in must-mine worlds a block
		// that just became available joins the hotbar (§3). Every count change marks the save dirty.
		const countRemoved = (ids: BlockId[]) => {
			applyRemoved(player, ids, mustMine);
			soloTreasure?.settle(); // a mined-back treasure goes on the first empty slot
			syncHotbar(); // unconditional: the badges change with every count, not only when the bar does
			autosave.markDirty();
		};
		loop.onBlockBroken = (ev) => {
			countRemoved([ev.blockId]);
			audio.pickup();
		};
		loop.onBlocksRemoved = (removed) => {
			countRemoved(removed.map((r) => r.blockId));
			audio.pickup();
		};
		loop.onDetonate = (x, y, z, effect) => {
			if (effect !== 'firework') audio.boom(x, y, z);
		};
		loop.onWorldMutated = () => autosave.markDirty();
		loop.onMiningProgress = (p) => hud.setMiningProgress(p);
		loop.onFlyStateChange = (tier) => {
			hud.setFlySpeed(tier);
			touch?.setFlying(tier !== null);
		};
		// Kingdoms spec §6.2.2–3: a mine click or an ignite refused by a kingdom (multiplayer only) gets the soft "nope".
		loop.onDenied = () => playNope();
		// --- Play-time limit -------------------------------------------------
		// startGame runs at most once per page load (the menu is only reachable
		// at boot and from Options before a game starts; unlock is by reload),
		// so the interval and listener below need no owner, like the window
		// listeners above. The first tick runs before loop.start() on purpose:
		// a session already in its break must freeze before the first frame.
		// Under a plan the plan's session applies and the kid's choice is not asked;
		// otherwise the chosen duration starts a new session unless one is in force.
		const planNow = Date.now();
		const loadedPlan = loadPlan(planNow);
		const planSession = resolveSession(loadSession(), clampDuration(duration, null), loadedPlan, planNow);
		const status = playStatus({ plan: loadedPlan, session: planSession, now: planNow });
		// Free play with No limit still gets a timer, a day long and never saved, so a plan made
		// in another tab (or its day ending) can stop this game too.
		const unlimited = planSession === null;
		const session = planSession ?? { limitMs: 24 * 3_600_000, breakMs: null, playedMs: 0, frozenAt: null, startedAt: planNow, updatedAt: planNow };
		const startKey = planKey(loadedPlan);
		const planExpired = (): { title: string; text: string } | null => {
			const now = Date.now();
			const cur = loadPlan(now);
			if (planKey(cur) !== startKey) return { title: 'TIME TO STOP', text: 'A PARENT CHANGED THE PLAN' };
			if (cur.kind === 'set' && now >= planDayEnd(cur.plan)) return { title: 'ALL DONE!', text: 'GREAT BUILDING · YOUR WORLD IS SAVED' };
			return null;
		};
		// Multiplayer: the leaver's countdown messages (spec §7.4).
		const leaving = mp ? new LeavingCountdown((secondsLeft) => void mp.client.send({ t: 'leaving', secondsLeft })) : null;
		// The play log (docs/play-log.md): production builds on a real host only, so dev and tests never write to it.
		const prefs = loadMpPrefs();
		const playLog = apiUrl && import.meta.env.PROD && !isLocalHost(location.hostname)
			? new PlayLog(apiUrl, {
				mode: mp ? 'mp' : 'solo',
				worldId: activeId,
				worldName,
				// Solo has no name or skin of its own: the ones remembered from Multiplayer, if any.
				name: mp ? mp.args.name : prefs.name,
				skin: mp ? mp.args.skin : prefs.skin,
				bid: prefs.bid,
			}, {
				...browserDeps(),
				// The week-one numbers (earn plan 6): null unless this is an R2 world, so a world that is not one sends no `earn`.
				getEarn: () => earnReport(player, earnR2On),
			})
			: null;
		let playtime: PlaytimeController | null = null;
		{
			if (!unlimited) saveSession(session);
			playtime = new PlaytimeController(session, {
				overlay: new PlaytimeOverlay(app),
				lockedText: status.lockedText,
				freezeTitle: status.freezeTitle,
				expired: planExpired,
				load: unlimited ? undefined : loadSession,
				freeze: () => {
					playLog?.end('timeup');
					gameAudio?.silence();
					closeInventory();
					closeMap(false);
					if (!quitting) closePause();
					loop.setLeftMouseDown(false);
					frozen = true;
					loop.frozenByTimer = true;
					updatePaused();
					resetKeys();
					hud.setMiningProgress(0);
					if (document.pointerLockElement) document.exitPointerLock();
					if (mp) {
						mpStopVoice?.();
						// Spec §7.4 at 0: "went home" for the others, then the extras, then a normal close.
						// The flag goes first: nothing may rejoin a finished session.
						clearAutojoin(sessionStorage);
						leaving?.update(0);
						mp.ui.countdown(0);
						mpSync?.flushFrame();
						void autosave.flush();
						mp.client.close(1000);
						return;
					}
					void autosave.flush();
				},
				resume: () => {
					// PLAY AGAIN after the time was up: a new game in the play log.
					playLog?.start();
					resetKeys();
					frozen = false;
					loop.frozenByTimer = false;
					updatePaused();
					// Called from the PLAY AGAIN click, a user gesture, so the kid
					// does not need a second click on the canvas. Chrome returns a
					// promise that can reject; that is not an error worth surfacing.
					pointer.request();
				},
				save: unlimited ? () => {} : saveSession,
				now: () => Date.now(),
				visible: () => document.visibilityState === 'visible',
			});
			const pt = playtime;
			// Multiplayer: the timer is paused while disconnected (spec §7.5); the countdown messages
			// follow every tick (spec §7.4). The big 10…1 is drawn per frame (mpFrame).
			const tickPlaytime = () => {
				if (loop.mpDisconnected) return;
				pt.tick();
				if (mp && !loop.frozenByTimer) leaving?.update(pt.remainingMs());
			};
			tickPlaytime();
			setInterval(tickPlaytime, TICK_MS);
			document.addEventListener('visibilitychange', tickPlaytime);
		}
		/** DEV oracle (plan I2): the session's parts, and every server message but `tick`, in arrival order. */
		let mpDebug: { sync: MpSync; client: MpClient; remote: RemotePlayers; overlay: ChunkOverlay; log: ServerMsg[]; overlayCells: () => number[]; voice: VoiceMesh | null; tags: GeotagStore | null; kingdoms: KingdomStore; fields: KingdomFields } | null = null;
		if (mp && mpSync && kingdoms) wireMultiplayer(mp, mpSync, kingdoms);

		/**
		 * Spec §7.1–§7.5: everything a multiplayer session adds on top of the shared wiring. Runs
		 * after the loop, the save stand-in and the timer exist; drains the messages buffered
		 * since `welcome`.
		 */
		function wireMultiplayer(mp: MpSession, sync: MpSync, kingdoms: KingdomStore): void {
			const { client, welcome, link, ui } = mp;
			const you = welcome.you;
			loop.mp = { overlay: mp.overlay };
			ensureMpModLink(); // null (and nothing built) unless the world lists a pack this build knows
			const remote = new RemotePlayers(renderer.scene);
			const minimap = new Minimap(app, colorTableFromAtlas(atlas), world.wraps);
			// Geotags (docs/geotags.md): only here, in multiplayer, and only if the server sent welcome.tags and the
			// device has not hidden them (localStorage mc.hideGeotags). No store means nothing is routed and nothing is drawn.
			const tagStore = geotagsEnabled(client.tagLimits, (k) => localStorage.getItem(k)) ? new GeotagStore() : null;
			const who = new Map<number, { name: string; skin: string; bot: boolean; voice: boolean; ready: boolean }>();
			const addPlayer = (id: number, name: string, skin: string, bot: boolean, voiceOn = false, ready = false) => {
				if (id === you) return;
				who.set(id, { name, skin, bot, voice: voiceOn, ready: ready || voiceOn });
				remote.upsert(id, name, skin, bot);
			};
			for (const p of welcome.players) {
				addPlayer(p.id, p.name, p.skin, p.bot ?? false, p.voice ?? false, p.voiceReady ?? false);
				const pose = welcomePose(p);
				if (p.id !== you && pose) remote.pushPose(p.id, performance.now(), pose);
			}
			// Voice (docs/voice.md): opt-in from the game menu, remembered per device. While it is on,
			// WebRTC connects us to the players who have it on too, and M streams the microphone. A
			// browser without WebRTC, a microphone API or a secure page gets no voice at all.
			const canTalk = mpApi !== null && voiceSupported();
			let voice: VoiceMesh | null = null;
			/** Set once the game has ended on this screen: voice stays off. */
			let voiceEnded = false;
			const playerList = new PlayerList(app);
			const me = { id: you, name: mp.args.name.trim(), skin: mp.args.skin, bot: false };
			const refreshPlayerList = () =>
				playerList.set(playerRows(
					{ ...me, voice: voice?.isOn() ?? false, ready: voice !== null },
					[...who].map(([id, p]) => ({ id, ...p })),
				));
			const setVoiceEnabled = (on: boolean) => {
				if (on === (voice !== null) || (on && (!canTalk || voiceEnded || !mpApi))) return;
				if (on && mpApi) {
					const api = mpApi;
					voice = new VoiceMesh(you, browserVoiceDeps((m) => void client.send(m), () => api.iceServers()));
					client.send({ t: 'vstate', on: false, ready: true });
					voice.start([...who].filter(([, p]) => p.ready && !p.bot).map(([id]) => id));
				} else if (voice) {
					voice.dispose();
					voice = null;
					client.send({ t: 'vstate', on: false, ready: false });
				}
				refreshPlayerList();
			};
			setVoiceEnabled(loadVoiceEnabled());
			refreshPlayerList();
			// The game menu's "Talk to friends" switch (multiplayer only).
			pauseMenu.voiceItem = () => ({
				label: !canTalk ? "Talk to friends: doesn't work in this browser" : `Talk to friends: ${voice ? 'On' : 'Off'}`,
				disabled: !canTalk || voiceEnded,
			});
			pauseMenu.onVoiceToggle = () => {
				const next = voice === null;
				saveVoiceEnabled(next);
				setVoiceEnabled(next);
			};
			mpToggleVoice = () => {
				if (!canTalk) {
					ui.toast("Talking doesn't work in this browser", skinColor(me.skin));
					return;
				}
				const v = voice;
				if (!v) {
					ui.toast(usingTouch() ? 'Turn on “Talk to friends” in Menu first' : 'Turn on “Talk to friends” in the menu (Esc) first', skinColor(me.skin));
					return;
				}
				if (!v.isOn()) {
					void micNeedsPrompt().then((ask) => {
						if (!ask) return;
						// The browser's prompt needs a cursor: leave pointer lock (the pause menu opens behind it).
						if (document.pointerLockElement) document.exitPointerLock();
						ui.toast('Click “Allow” so your friends can hear you', skinColor(me.skin));
					});
				}
				void v.toggle().then((r) => {
					if (r === 'denied') ui.toast('The microphone is blocked. Ask a grown-up to allow it.', skinColor(me.skin));
					refreshPlayerList();
				});
			};

			mpMarkers = () => remote.positions().map((p) => ({ id: p.id, name: p.name, skin: p.skin, x: p.x, z: p.z, bot: p.bot }));
			if (tagStore) mpTags = () => tagStore.all();
			mpKingdoms = () => kingdoms.all();

			mpStopVoice = () => {
				voiceEnded = true;
				voice?.dispose();
				voice = null;
				refreshPlayerList();
			};

			// Extras mined just before a reconnect reload (C4 handoff).
			sync.resendStashed();

			// Kingdoms (docs/kingdoms.md). Every local write path asks the store: the loop (hand, area, blast, liquids),
			// and World.editGuard as the backstop for any write path that forgot (writeRemote never asks it).
			loop.kingdoms = kingdoms;
			world.editGuard = (x, y, z) => kingdoms.mayEdit(x, y, z);
			const fields = new KingdomFields(renderer.scene, kingdoms, (k) => kingdoms.isMine(k));
			// The count set at join is the server's to keep. The first-time hint shows once per session (a reconnect
			// reload is the same session), in the player's colour.
			if (joinTreasure.changed) autosave.markDirty();
			const HINT_KEY = `mp:treasure-hint:${stashTag}`;
			let hinted = false;
			try {
				hinted = sessionStorage.getItem(HINT_KEY) !== null;
			} catch {
				// private mode: show it every time
			}
			if (joinTreasure.hint && !hinted) {
				ui.toast('You have a Treasure Block! Place it to make your kingdom.', skinColor(me.skin));
				try {
					sessionStorage.setItem(HINT_KEY, '1');
				} catch {
					// best effort
				}
			}
			// Esc "Leave this kingdom" (kingdoms spec R10): shown while standing in a kingdom that is not ours; puts the
			// player just outside it on solid ground, then back to the game.
			const standingIn = (): Kingdom | null => {
				const [x, y, z] = player.position;
				return kingdoms.at(Math.floor(x), Math.floor(y), Math.floor(z));
			};
			pauseMenu.leaveKingdomItem = () => {
				const k = standingIn();
				return k !== null && !kingdoms.isMine(k);
			};
			pauseMenu.onLeaveKingdom = () => {
				const [x, y, z] = player.position;
				const s = safeSpawn({ x, y, z }, kingdoms, surfaceFinder(world));
				player.position = [s.x, s.y, s.z];
				player.vy = 0;
				closePause();
				pointer.request();
			};
			/**
			 * Kingdoms spec §6.3, a `deny` (a race): restore the denied cells the player has not written since, to the
			 * server's value (the overlay's, else the seed's from a scratch chunk generated once per chunk per deny), through
			 * the remote-apply path without the overlay write. A denied treasure re-applies the §3.1 count.
			 */
			const onDeny = (m: DenyMsg) => {
				const hadTreasure = m.cells.some(([x, y, z]) => loadedBlock(x, y, z) === TREASURE_ID);
				const scratch = new Map<string, Chunk>();
				const generated = (x: number, y: number, z: number): Op => {
					const { cx, cz, lx, lz } = worldToChunk(world.canonX(x), z);
					let c = scratch.get(`${cx},${cz}`);
					if (!c) {
						c = new Chunk(cx, cz, world.height);
						generateChunk(c, world.seed, world.genVersion);
						scratch.set(`${cx},${cz}`, c);
					}
					return [x, y, z, c.get(lx, y, lz), c.fluidMeta.get(indexOf(lx, y, lz)) ?? 0, 0];
				};
				const ops = planDenyRestore(
					m,
					sync,
					(x, y, z) => {
						const c = mp.overlay.get(x, y, z);
						return c ? [x, y, z, c[0], c[1], c[2]] : null;
					},
					(x, z) => world.getChunk(Math.floor(x / CHUNK_SIZE_X), Math.floor(z / CHUNK_SIZE_Z)) !== undefined,
					generated,
				);
				loop.restoreRemote(ops);
				if (!hadTreasure) return;
				// A treasure op of mine still in flight (sent or not, its cell holding 1009 here) may still make my kingdom.
				let inFlight = false;
				for (const [x, y, z] of sync.pendingCells()) if (loadedBlock(x, y, z) === TREASURE_ID) inFlight = true;
				if (applyTreasureGrant(inFlight).changed) {
					syncHotbar();
					autosave.markDirty();
				}
			};

			// Cosmetic TNT effects (spec §6): a remote fuse shows until fuse + 2 s, in case the igniter leaves.
			const remotePrimes = new Map<string, ReturnType<typeof setTimeout>>();
			const clearRemotePrime = (x: number, y: number, z: number) => {
				const k = tntKey(x, y, z);
				const t = remotePrimes.get(k);
				if (t === undefined) return;
				clearTimeout(t);
				remotePrimes.delete(k);
				overlay.remove(x, y, z);
			};
			// A friend's mining (fx mine / mine-stop): cracks until the break lands, a stop, or dur + grace.
			const remoteMining = new RemoteMining();
			const lastPuff = new Map<number, number>();
			let mining: string | null = null;
			let miningTarget: { x: number; y: number; z: number } | null = null;
			mpMine = (mi) => {
				// A multi-block tool's face is part of the key too, so a face change mid-mine (same target
				// cell, a different area) sends a fresh `mine` instead of being swallowed as "unchanged".
				const multi = mi ? isMultiBlock(mi.tier) : false;
				const key = mi ? `${mi.x},${mi.y},${mi.z},${multi ? mi.face : ''}` : null;
				if (key === mining) return;
				if (mi) {
					client.send({
						t: 'fx', kind: 'mine', x: mi.x, y: mi.y, z: mi.z, tier: mi.blockId, dur: Math.round(mi.durationMs),
						...(multi ? { tool: mi.tier, face: mi.face } : {}),
					});
					miningTarget = { x: mi.x, y: mi.y, z: mi.z };
				} else if (miningTarget) {
					client.send({ t: 'fx', kind: 'mine-stop', x: miningTarget.x, y: miningTarget.y, z: miningTarget.z });
					miningTarget = null;
				}
				mining = key;
			};
			// Never generate a chunk to answer "is the block still there?": an unloaded cell ends the mine.
			const loadedBlock = (x: number, y: number, z: number): number =>
				world.getChunk(Math.floor(x / 16), Math.floor(z / 16)) ? world.getBlock(x, y, z) : -1;
			const onFx = (m: FxMsg) => {
				if (m.kind === 'mine' || m.kind === 'mine-stop') {
					if (m.by === undefined) return;
					if (m.kind === 'mine') remoteMining.start(m.by, m.x, m.y, m.z, m.dur ?? 0, m.tier ?? 0, performance.now(), m.tool, m.face);
					else remoteMining.stop(m.by);
					return;
				}
				if (m.kind === 'prime') {
					clearRemotePrime(m.x, m.y, m.z);
					const fuse = (m.tier !== undefined ? BLOCKS[m.tier]?.tnt?.fuse : undefined) ?? BLOCKS[TNT_ID].tnt!.fuse;
					overlay.add(m.x, m.y, m.z);
					remotePrimes.set(tntKey(m.x, m.y, m.z), setTimeout(() => clearRemotePrime(m.x, m.y, m.z), (fuse + 2) * 1000));
					return;
				}
				clearRemotePrime(m.x, m.y, m.z);
				if (m.kind === 'firework') particles.spawnFirework(m.x + 0.5, m.y + 0.5, m.z + 0.5, true);
				else {
					particles.spawnBreak(m.x, m.y, m.z, m.tier !== undefined && BLOCKS[m.tier] ? m.tier : TNT_ID);
					audio.boom(m.x, m.y, m.z);
				}
			};
			mpFx = (kind, x, y, z, tier) => void client.send({ t: 'fx', kind, x, y, z, tier });
			loop.onDetonate = (x, y, z, effect, blockId) => {
				if (effect !== 'firework') audio.boom(x, y, z);
				mpFx?.(effect === 'firework' ? 'firework' : 'boom', x, y, z, blockId);
			};

			const debugLog: ServerMsg[] = [];
			link.setRoute((m) => {
				if (import.meta.env.DEV && m.t !== 'tick') debugLog.push(m);
				switch (m.t) {
					case 'edit': {
						// A friend's place or break swings their arm (spec §7); water flow, drains and explosions don't.
						// An edit by 0 is the Treasure Siege host (a fallen treasure): no friend swing and no friend sound.
						const friend = mpModLink !== null ? mpModLink.onRemoteEdit(m.by) : { swing: true, sound: true };
						if (m.by !== you && isHandEdit(m.ops, loadedBlock)) {
							if (friend.swing) remote.swing(m.by, performance.now());
							if (friend.sound) audio.remoteEdit(m.ops);
						}
						sync.onEdit(m, you);
						break;
					}
					case 'tick': {
						const now = performance.now();
						for (const [id, x, y, z, yaw, pitch] of m.poses) remote.pushPose(id, now, { x, y, z, yaw, pitch });
						break;
					}
					case 'join':
						addPlayer(m.id, m.name, m.skin, m.bot ?? false);
						refreshPlayerList();
						break;
					case 'left':
						// Re-gate I1: a plain `left` shows no toast; "went home" comes only from `leaving 0`.
						who.delete(m.id);
						remote.remove(m.id);
						remoteMining.forget(m.id);
						voice?.left(m.id);
						refreshPlayerList();
						break;
					case 'voice':
						voice?.receive(m);
						break;
					case 'tags':
					case 'tag':
					case 'tag-gone':
						tagStore?.apply(m);
						break;
					case 'kingdom':
						if (!kingdoms.enabled) break;
						kingdoms.upsert(m.kingdom);
						if (kingdoms.isMine(m.kingdom)) {
							// With the siege on, the siege hint is part of this one toast (C3b.1).
							ui.toast(
								kingdomMadeText(m.kingdom.name, { on: mpActivePacks(mpListed).length > 0, research: player.research, key: bagLabel() }),
								skinColor(me.skin),
							);
							// A welcome built before an old connection's treasure op landed granted one: owning a kingdom means none.
							if (applyTreasureGrant(false).changed) {
								syncHotbar();
								autosave.markDirty();
							}
						}
						break;
					case 'kingdom-gone':
						kingdoms.remove(m.owner);
						// The treasure fell (or was mined): the block comes back on our own kingdom-gone, even if the `lo` frame was lost.
						if (welcome.youKey !== undefined) mpModLink?.onKingdomGone(m.owner, welcome.youKey);
						break;
					case 'mod': {
						// `lo` (the treasure fell) is taken out here: the block is back first, then ONE toast with where it is and the note (C3b.1).
						// Only for a pack the world lists. The link gets the frame without it.
						const lost = mpModLink !== null && mpTreasure !== null && mpListed?.includes(m.mod) === true ? takeLostNotes(m, welcome.you) : null;
						for (const note of lost?.notes ?? []) mpTreasure?.onLost(note);
						if (lost === null || lost.notes.length === 0 || lost.rest.ev.length > 0) mpModLink?.onFrame(lost?.rest ?? m);
						break;
					}
					case 'mods':
						onMpMods(m.mods);
						break;
					case 'mod-host':
						mpModLink?.onHost(m.up);
										break;
					case 'mod-reset':
						mpModLink?.onReset();
										break;
					case 'deny':
						onDeny(m);
						break;
					case 'vstate': {
						const p = m.by !== undefined ? who.get(m.by) : undefined;
						if (p && m.by !== undefined) {
							const wasReady = p.ready;
							p.voice = m.on;
							p.ready = m.ready || m.on;
							// They turned voice off: hang up. (One who turns it on calls us; see VoiceMesh.)
							if (wasReady && !p.ready) voice?.left(m.by);
							refreshPlayerList();
						}
						break;
					}
					case 'fx':
						onFx(m);
						break;
					case 'leaving': {
						const p = m.by !== undefined ? who.get(m.by) : undefined;
						if (p) ui.toast(leavingText(p.name, m.secondsLeft), skinColor(p.skin));
						break;
					}
				}
			});

			let lastPosAt = -Infinity;
			let lastPos = '';
			mpFrame = (now) => {
				sync.flushFrame();
				// Spec §7.4, the leaver's big 10…1: drawn every frame from the time left between ticks, so a
				// late 1 s interval never skips a number (plan I2, E5). The freeze hides it (countdown(0)).
				if (playtime && !loop.mpDisconnected && !loop.frozenByTimer && document.visibilityState === 'visible') {
					ui.countdown(Math.ceil(playtime.remainingAt(Date.now()) / 1000));
				}
				const keep = new Set<string>(['local']);
				const miners = new Set<number>();
				for (const a of remoteMining.active(now, loadedBlock)) {
					const key = `p:${a.by}`;
					keep.add(key);
					miners.add(a.by);
					cracks.setGroup(key, a.cells, a.stage);
					// A few chips fly off while a friend mines, like hits on the block.
					if (now - (lastPuff.get(a.by) ?? -Infinity) >= PUFF_EVERY_MS) {
						lastPuff.set(a.by, now);
						particles.spawnBreak(a.x, a.y, a.z, a.blockId);
						audio.remoteHit(a.blockId, a.x, a.y, a.z);
					}
				}
				cracks.retain(keep);
				remote.update(now, renderer.camera, miners);
				minimap.update(now, world, player, cam.yaw, remote.positions(), tagStore ? tagStore.all() : [], kingdoms.all());
				// The force fields within the render distance (the mesh ring), at the camera's nearest image.
				fields.tick(player.position[0], player.position[1], player.position[2], now, MESH_RADIUS * CHUNK_SIZE_X);
				if (now - lastPosAt < POS_EVERY_MS) return;
				const [x, y, z] = player.position;
				const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)},${cam.yaw.toFixed(3)},${cam.pitch.toFixed(3)}`;
				if (key === lastPos) return;
				if (client.send({ t: 'pos', x, y, z, yaw: cam.yaw, pitch: cam.pitch })) {
					lastPos = key;
					lastPosAt = now;
				}
			};

			/** A deliberate rejoin: arm the one-shot flag (boot consumes it), then reload. */
			const rejoinReload = () => {
				setAutojoin(sessionStorage, mp.args);
				location.reload();
			};
			/** Connection lost or fatal: input, the simulation and the timer freeze (spec §7.5). */
			const freezeForNetwork = () => {
				if (loop.mpDisconnected) return;
				loop.mpDisconnected = true;
				mpStopVoice?.();
				tagStore?.clear();
				kingdoms.clear();
				audio.silence();
				closeInventory();
				closeMap(false);
				if (!quitting) closePause();
				loop.setLeftMouseDown(false);
				frozen = true;
				updatePaused();
				resetKeys();
				hud.setMiningProgress(0);
				if (document.pointerLockElement) document.exitPointerLock();
			};
			// Replays a loss or fatal close that arrived before this point (review of I1).
			link.wire(() => {
				if (loop.mpDisconnected || quitting) return;
				freezeForNetwork();
				ui.showReconnecting();
				new Reconnector({
					probe: () => (mpApi ? mpApi.listWorlds() : Promise.reject(new Error('no server'))),
					// Arm the one-shot rejoin flag, then reload: the page rejoins with `resume` (spec §7.5).
					onSuccess: () => rejoinReload(),
					onGiveUp: () => ui.showGiveUp(
						() => rejoinReload(),
						() => {
							clearAutojoin(sessionStorage);
							location.reload();
						},
					),
				}).start();
			}, freezeForNetwork);

			if (import.meta.env.DEV) mpDebug = { sync, client, remote, overlay: mp.overlay, log: debugLog, overlayCells: () => overlayCells(mp.overlay), get voice() { return voice; }, tags: tagStore, kingdoms, fields };
		}
		// Pause menu (spec §3). Return to Game asks for the lock and leaves the menu up: the menu
		// closes only when the lock is really granted, so a refusal (Chromium's ~1.5 s cooldown after
		// the kid's own Esc, M2) leaves it open and he just clicks again. No pointerlockerror handler
		// is needed for that reason.
		pauseMenu.onResume = () => {
			if (usingTouch()) closePause();
			else pointer.request();
		};
		const UNLOCK_JUDGE_MS = 150;
		document.addEventListener('pointerlockchange', () => {
			if (document.pointerLockElement === canvas) {
				if (!quitting) closePause();
				return;
			}
			// Judged a moment later: the window's blur (PrintScreen's screenshot tool, alt-tab) may
			// arrive just after the unlock, and a focus-loss unlock opens nothing.
			setTimeout(() => {
				if (!usingTouch() && document.pointerLockElement !== canvas && shouldOpenOnUnlock(pauseState())) openPause();
			}, UNLOCK_JUDGE_MS);
		});
		// Capture phase (spec §5.2): runs before the I screen's and the colour picker's own Esc
		// handlers, and still runs when the search box stops propagation — so the Esc that closes
		// one of them is judged on the state from before, and opens nothing.
		window.addEventListener(
			'keydown',
			(e) => {
				if (e.code !== 'Escape') return;
				const action = escapeAction(pauseState(), e.repeat);
				if (action === 'open') openPause();
				else if (action === 'back') pauseMenu.showCard();
			},
			true,
		);
		const QUIT_FLUSH_CAP_MS = 3000;
		pauseMenu.onQuit = () => {
			if (quitting) return;
			quitting = true;
			playLog?.end('quit');
			gameAudio?.silence();
			pauseMenu.setQuitting();
			// The world ends: the packs flush (ammo) and take down what they drew, then the mob renderer frees its memory.
			modHost?.dispose();
			mpModLink?.dispose();
			drawing.dispose();
			if (mp) {
				// Spec §3.6, in order: never rejoin, tell the friend, push the last edits.
				clearAutojoin(sessionStorage);
				// `leaving` exists in every multiplayer session, timer or not; update(0) sends 0 even on a
				// countdown that never started, and marks every threshold fired so nothing follows.
				leaving?.update(0);
				mpSync?.flushFrame();
			}
			// A stalled cloud upload must not leave "Saving…" up forever: the local copy is already
			// written synchronously inside the flush, and pagehide writes it again on the reload.
			const cap = new Promise<void>((r) => setTimeout(r, QUIT_FLUSH_CAP_MS));
			void Promise.race([autosave.flush().catch(() => {}), cap]).then(() => {
				if (mp) mp.client.close(1000);
				location.reload();
			});
		};
		// ----------------------------------------------------------------------
		loop.start();
		// A game frozen by its first tick (time already up) never started.
		if (playLog) {
			if (!frozen) playLog.start();
			document.addEventListener('visibilitychange', () => playLog.visibilityChanged());
			window.addEventListener('pagehide', () => playLog.end('closed'));
			// Back from the back/forward cache: pagehide ended the game, so this is a new one.
			window.addEventListener('pageshow', (e) => {
				if (e.persisted && !frozen && !quitting) playLog.start();
			});
		}
		if (import.meta.env.DEV) {
			// Debug oracle for manual checks at localhost only; tree-shaken from the build. `modLink.setSwitch` stands in for the Esc panel until C3b.2.
			// `apiUrl` lets the bench log which save API the page is wired to (never production).
			// `playtime.setRemaining(ms)` (plan I1, E5) sets the live session's time left; no fast clock.
			// `worldHash` and `refReplay` are the two-client suite's oracles (plan I2, scripts/mp-e2e.ts).
			(window as unknown as { __mc: unknown }).__mc = {
				world, player, loop, apiUrl, cam, highlight, mustMine, syncHotbar, keys, audio,
				renderer, planetUniforms: PLANET_UNIFORMS, renderSpace: RENDER_SPACE,
				playtime, mp: mpDebug, cracks, modHost, modDrawing: drawing, modLink: { state: () => mpModLink?.debugState() ?? null }, camera: renderer.camera, cloudUniforms: CLOUD_UNIFORMS,
				markDirtyCalls: () => markDirtyCalls,
				planetProbe: (pts: Array<[number, number, number]>) => planetProbe(renderer, pts),
				saveNow: async () => { autosave.markDirty(); await autosave.flush(); },
				pause: { isOpen: () => pauseOpen, controlsShown: () => pauseMenu.controlsShown, quitting: () => quitting },
				map: { isOpen: () => mapOpen, view: () => worldMap.viewState(), explored: (cx: number, cz: number) => mapImage.explored(cx, cz), drawn: (cx: number, cz: number) => mapImage.drawn(cx, cz), generated: () => mapImage.generatedCount },
				worldHash: (chunks: Array<[number, number]>) => worldHash(world, chunks),
				refReplay: (actions: RefAction[], o: Omit<RefReplayOpts, 'seed' | 'height' | 'gen'>) =>
					refReplay(actions, { ...o, seed: world.seed, height: world.height, gen: world.genVersion }),
			};
		}

		const place = (replace: boolean) => {
			const eye = player.eyePosition();
			const dir = cam.getLookDir();
			const hit = raycastVoxel(world, eye, [dir.x, dir.y, dir.z], REACH);
			if (!hit) return;
			// Shift replaces the aimed block instead of building next to it. tryPlace owns the
			// count refusal, the world write and the count update; the loop's placeBlock /
			// replaceBlock fire onWorldMutated, which marks the save dirty.
			const placing = player.hotbar[player.selected];
			const shaped = !replace && buildTool.active() && buildTool.canShape(placing);
			const placed = shaped
				? tryPlaceShape({ loop, player, tool: buildTool, hit, mustMine, lampColor: opts.currentLightColor, yaw: cam.yaw })
				: tryPlace({ loop, world, player, hit, shift: replace, mustMine, lampColor: opts.currentLightColor, yaw: cam.yaw });
			soloTreasure?.settle(); // a shift-replaced treasure came back to the count: it goes on the first empty slot
			if (placed.ok) {
				syncHotbar();
				if (placing !== undefined) gameAudio?.placed(placing);
				if (placing !== undefined && needsRotateHint(placing, rotateHintShown)) {
					rotateHintShown = true;
					toasts.show(usingTouch() ? 'Tap More, then Turn.' : 'Press R to turn it.', CHEAT_TOAST_COLOR, 'cheat');
				}
			} // a place that needed a count spent one; markDirty comes from onWorldMutated
			else if (placed.reason === 'no-count' || placed.reason === 'kingdom') {
				playNope(); // spec §3's soft "nope"; kingdoms spec §6.2.1
				// Earn world, count 0: say why, once for each block name in a session (playtest: only a grey slot). Not the 'cheat' kind: it replaces the toast before it.
				if (placed.reason === 'no-count' && mustMine === 'earn' && placing !== undefined && shouldHintNoCount(noCountHinted, BLOCKS[placing].name)) {
					if (usingTouch()) toasts.show('Make it first. Tap Bag.', CHEAT_TOAST_COLOR);
					else toasts.show(NO_COUNT_HINT, CHEAT_TOAST_COLOR);
				}
			}
		};

		const canTouch = () => usingTouch() && !loop.paused && !colorPicker.isOpen && !quitting;
		hud.onSelectSlot = (slot) => {
			if (canTouch()) selectSlot(slot);
		};
		touch = new TouchControls(app, canvas, !!mp, (action) => {
			if (!canTouch()) return;
			switch (action) {
				case 'pause': openPause(); break;
				case 'place': place(false); break;
				case 'replace': place(true); break;
				case 'stats': perfOverlay.toggle(); break;
				case 'cyclePickaxe':
					handleAction(action, true);
					toasts.show(PICKAXES[player.tools.equipped].label, CHEAT_TOAST_COLOR, 'cheat');
					break;
				default: handleAction(action, true);
			}
		}, (down) => {
			if (!down || canTouch()) loop.setLeftMouseDown(down);
		}, (dx, dy) => {
			if (canTouch()) cam.applyMouseDelta(dx * 3, dy * 3);
		});
		keys.touch = touch.input;
		syncTouch();

		window.addEventListener('mousedown', (e) => {
			if (loop.paused || usingTouch() || document.pointerLockElement !== canvas) return;
			if (e.button === 0) loop.setLeftMouseDown(true);
			if (e.button === 2) place(e.shiftKey);
		});

		window.addEventListener('mouseup', (e) => {
			if (!usingTouch() && e.button === 0) loop.setLeftMouseDown(false);
		});

		window.addEventListener('contextmenu', (e) => e.preventDefault());
	}
}

main();
