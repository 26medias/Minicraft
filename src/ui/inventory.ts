import { AIR, GROUP_ORDER, type BlockDef, type BlockId } from '../data/blocks.data';
import type { Inventory as Counts, PlayerTools } from '../data/crafting.data';
import type { CraftTabDef, Recipe } from '../data/recipes.data';
import type { LoadedAtlas, TileRect } from '../engine/render/atlas';
import type { CountMode } from '../game/inventory';
import {
	CRAFT_TAB_DEFS, NO_DOTS, collapseLocked, initialDots, blockTileTarget, blockTileView, craftCards, craftTabEntry, craftTabViews, inventoryRows, matchesSearch, pickaxeRow, searchCraftCards, searchKey, readyRecipeIds, resolveCraftTab, resolveInventoryTab, stepDots, tabRecipes, visibleCraftTabs,
	type CraftCardView, type CraftDots, type ExtraTabs, type HotbarBadge, type InventoryTab, type Picture, type PointTarget,
} from './craft-model';
import { EARN_START_TAB, EARN_TAB_PREFIX } from '../data/earn/branches.data';
import { EARN_RESEARCH_IDS } from '../data/earn/earn-research';
import { EARN_ACHIEVEMENT_GROUPS, EARN_ACHIEVEMENT_ROWS } from '../data/earn/achievements.earn.data';
import { BookScreen } from './book-screen';
import { bookView } from './book-model';
import { QuestBoard } from './quest-board';
import { questTarget, type BoardPanelView } from './quest-model';
import { artOrIcon, paintArt, researchArtUrl } from './earn-art';
import { ResearchTree } from './research-tree';
import { blockInfo, chipTarget } from './block-info';
import { BUBBLE_HOLD_MS, InfoBubble } from './info-bubble';
import { itemNameOf } from '../mods/variants';
import { stickerView } from './sticker-model';
import { paintSlot } from './hud';
import { StickerScreen } from './sticker-screen';

const TILE_PX = 48;

const NO_RESEARCH: ReadonlySet<string> = new Set();

/** The block a card makes (`outputKey` is `block:<name>`), else null: a pickaxe and a research card are not blocks. */
export function outputBlockOf(c: Pick<CraftCardView, 'outputKey'>): string | null {
	return c.outputKey.startsWith('block:') ? c.outputKey.slice('block:'.length) : null;
}

/** The research id of a card whose recipe makes a research (`outputKey` is `research:<id>`, see craftCards), else undefined. */
export function researchIdOfCard(c: Pick<CraftCardView, 'outputKey'>): string | undefined {
	return c.outputKey.startsWith('research:') ? c.outputKey.slice('research:'.length) : undefined;
}

/** What the I screen shows counts and cards from; pushed by main.ts on every change. `research` (mod system spec §5) opens the locked cards. */
export type InventoryState = { inv: Counts; tools: PlayerTools; mustMine: CountMode; research?: ReadonlySet<string> };

/**
 * Full-screen I screen with two tabs (spec §9), and two more in an earn world: Research (the research tree, earn plan 3) and Quests (the board of quests, earn plan 4),
 * and two more in an R2 world: Stickers and Book (earn plan 6; they draw only while on screen). A world that is not an earn world has the two tabs it always had (`enableTabs`). Blocks: the pickaxe row (click to
 * equip) over today's block grid, with count badges, must-mine dimming and
 * crafted-only blocks hidden at 0. Craft: three icon tabs (toys spec §5), each
 * showing its recipes' cards, with a green dot for "something new is craftable".
 * The strip at the bottom mirrors the HUD hotbar. Built once per game; the tabs,
 * the craft tab and the grid's scroll position survive open/close for the session.
 * Mod system spec §5: a pack's tabs follow the core three (a tab with no card is hidden, a pack tab with many cards
 * scrolls), a card whose research is missing is locked, and `setPacks` re-renders rows and tabs for the packs on in a world.
 */
export class Inventory {
	private root: HTMLDivElement;
	private tabButtons = new Map<InventoryTab, HTMLButtonElement>();
	private blocksPanel: HTMLDivElement;
	private craftPanel: HTMLDivElement;
	/** Holds the research tree (earn worlds). */
	private researchPanel: HTMLDivElement;
	/** Holds the quest board (earn worlds). */
	private questsPanel: HTMLDivElement;
	private board: QuestBoard;
	/** Holds the Stickers screen and the Block Book (R2 worlds). */
	private stickersPanel: HTMLDivElement;
	private bookPanel: HTMLDivElement;
	private stickerScreen: StickerScreen;
	private bookScreen: BookScreen;
	/** The sticker ids he has earned (main.ts pushes them). */
	private stickersEarned: ReadonlySet<string> = new Set();
	/** The catalog the Book lists from (the same list as the Blocks tab). */
	private blocks: BlockDef[];
	private tree: ResearchTree;
	/** Which of the extra tabs are on: all off until main.ts calls `enableTabs`. */
	private enabled: ExtraTabs = { research: false, quests: false, stickers: false, book: false };
	private craftGrid: HTMLDivElement;
	private craftTabsEl: HTMLDivElement;
	private craftTabButtons = new Map<string, HTMLButtonElement>();
	/** The search box of the Craft panel: built on the first state of an earn world, so no other world has one. */
	private craftSearch: HTMLInputElement | null = null;
	private craftTab = 'pickaxes';
	/** Earn worlds: the start dots are seeded on the first setState (the constructor sees an empty state). */
	private dotsSeeded = false;
	/** The tab the grid shows now: a render of another tab scrolls to the top. */
	private renderedCraftTab = '';
	/** The research card to frame after a locked card sent him to the Research tab; cleared when he picks a tab himself. */
	private highlight: string | null = null;
	private tabDefs: readonly CraftTabDef[];
	private isPackOn: (pack: string) => boolean = () => true;
	private dots: CraftDots = NO_DOTS;
	private pickRow: HTMLDivElement;
	private grid: HTMLDivElement;
	private tiles: Array<{ def: BlockDef; el: HTMLButtonElement; badge: HTMLSpanElement }> = [];
	private groupHeads: Array<{ el: HTMLDivElement; members: HTMLButtonElement[] }> = [];
	private search: HTMLInputElement;
	private nameEl: HTMLDivElement;
	private strip: HTMLDivElement;
	private slotEls: HTMLDivElement[] = [];
	private slotBadges: HTMLSpanElement[] = [];
	private labels = new Map<BlockId, string>();
	private tab: InventoryTab = 'blocks';
	/** The info bubble (earn worlds): built on the first earn state, so no other world has one. It lives in the container, above the I screen, so the quest tracker can use it too. */
	private bubble: InfoBubble | null = null;
	/** The block id of each hotbar slot of the strip (the bubble and the tooltip read it). */
	private slotIds: BlockId[] = [];
	private state: InventoryState = { inv: {}, tools: { owned: [0], equipped: 0 }, mustMine: false };
	private cardEls = new Map<string, HTMLDivElement>();
	onPick: ((id: BlockId) => void) | null = null;
	onSelectSlot: ((slot: number) => void) | null = null;
	onClose: (() => void) | null = null;
	/** Returns true when the craft happened (main.ts re-checks canCraft). */
	onCraft: ((recipeId: string, qty: number) => boolean) | null = null;
	onEquip: ((tier: number) => void) | null = null;
	/** The Learn button of the research tree: returns true when the learn happened (main.ts sends it down the Craft path with a quantity of 1). */
	onLearn: ((recipeId: string) => boolean) | null = null;
	/** The Pin button of the research tree: the card id (main.ts pins it to the tracker). */
	onPinCard: ((id: string) => void) | null = null;
	/** The Pin and Unpin buttons of the quest board: `quest:<id>`, or `none`. */
	onPinQuest: ((pin: string) => void) | null = null;
	/** Enter over a code-shaped query (cheat codes spec §5). True: a code was granted, and the box is emptied. */
	onSearchEnter: ((text: string) => boolean) | null = null;

	constructor(private container: HTMLElement, private atlas: LoadedAtlas, blocks: BlockDef[], private recipes: readonly Recipe[], tabDefs: readonly CraftTabDef[] = CRAFT_TAB_DEFS) {
		this.tabDefs = tabDefs;
		this.blocks = blocks;
		this.root = document.createElement('div');
		this.root.id = 'inventory-root';
		this.root.classList.add('hidden');

		const card = document.createElement('div');
		card.className = 'inventory-card';
		// A click on the card never takes focus out of the search box (spec §5); the box itself still takes clicks.
		card.addEventListener('mousedown', (e) => {
			if (!this.container.classList.contains('touch') && e.target !== this.search && e.target !== this.craftSearch) e.preventDefault();
		});

		const tabs = document.createElement('div');
		tabs.className = 'inventory-tabs';
		for (const [tab, text] of [['blocks', 'Blocks'], ['craft', 'Craft'], ['research', 'Research'], ['quests', 'Quests'], ['stickers', 'Stickers'], ['book', 'Book']] as const) {
			const b = document.createElement('button');
			b.className = 'inventory-tab';
			b.dataset.tab = tab;
			b.textContent = text;
			b.tabIndex = -1;
			if (tab !== 'blocks' && tab !== 'craft') b.style.display = 'none'; // off until enableTabs
			b.addEventListener('click', (e) => {
				e.stopPropagation();
				b.blur();
				this.setTab(tab);
			});
			tabs.appendChild(b);
			this.tabButtons.set(tab, b);
		}
		const close = document.createElement('button');
		close.className = 'inventory-close';
		close.textContent = 'Done';
		close.addEventListener('click', () => this.onClose?.());
		const header = document.createElement('div');
		header.className = 'inventory-header';
		header.append(tabs, close);
		card.appendChild(header);

		this.blocksPanel = document.createElement('div');
		this.blocksPanel.className = 'inventory-panel';
		this.pickRow = document.createElement('div');
		this.pickRow.className = 'pickaxe-row';
		this.blocksPanel.appendChild(this.pickRow);

		// Search box: filters the tiles by name. Keys typed here never reach the game (number keys, I, Tab, Shift).
		this.search = document.createElement('input');
		this.search.type = 'text';
		this.search.className = 'inventory-search';
		this.search.placeholder = '🔍 Search blocks';
		this.search.autocomplete = 'off';
		this.search.spellcheck = false;
		this.search.addEventListener('input', () => this.applySearch());
		this.search.addEventListener('keyup', (e) => e.stopPropagation());
		this.search.addEventListener('keydown', (e) => {
			e.stopPropagation();
			// A held letter must not type "iiww" (spec §5); held Enter/Esc/Backspace keep their own rules.
			if (e.repeat && e.key.length === 1) {
				e.preventDefault();
				return;
			}
			const action = searchKey(e.code, this.search.value, e.isComposing, e.key);
			if (action === 'type') return;
			e.preventDefault();
			if (action === 'submit') {
				if (!this.isOpen) return;
				// No match: nothing at all, exactly as before (a reaction would reveal that codes exist).
				if (this.onSearchEnter?.(this.search.value)) {
					this.search.value = '';
					this.applySearch();
				}
			} else if (action === 'clear') {
				this.search.value = '';
				this.applySearch();
			} else {
				this.search.blur();
				this.onClose?.();
			}
		});
		// Tab, Shift+Tab or a backdrop click must not leave the box: the next I would close the
		// screen and Space would jump (spec §5). One frame later, so Esc/close and the Craft tab win.
		this.search.addEventListener('blur', () => {
			requestAnimationFrame(() => this.keepSearchFocus());
		});
		this.blocksPanel.appendChild(this.search);

		this.grid = document.createElement('div');
		this.grid.className = 'inventory-grid';
		this.buildBlockRows(blocks);
		this.blocksPanel.appendChild(this.grid);
		card.appendChild(this.blocksPanel);

		this.craftPanel = document.createElement('div');
		this.craftPanel.className = 'inventory-panel craft-panel';
		this.craftTabsEl = document.createElement('div');
		this.craftTabsEl.className = 'craft-tabs';
		this.buildCraftTabs();
		this.craftGrid = document.createElement('div');
		this.craftGrid.className = 'craft-grid';
		this.craftPanel.append(this.craftTabsEl, this.craftGrid);
		card.appendChild(this.craftPanel);

		// The Research panel is a flex column like the Craft panel (`craft-panel`): the tree's own flex layout keeps the hotbar strip on screen.
		this.researchPanel = document.createElement('div');
		this.researchPanel.className = 'inventory-panel craft-panel';
		this.tree = new ResearchTree(this.researchPanel, atlas);
		this.tree.onLearn = (id) => this.onLearn?.(id) ?? false;
		this.tree.onPin = (id) => this.onPinCard?.(id);
		this.tree.onInfo = (name, el) => this.hoverInfo(name, el);
		this.tree.onChipTap = (name, el) => this.tapChip(name, el);
		card.appendChild(this.researchPanel);
		this.questsPanel = document.createElement('div');
		this.questsPanel.className = 'inventory-panel craft-panel';
		this.board = new QuestBoard(this.questsPanel, atlas);
		this.board.onPin = (pin) => this.onPinQuest?.(pin);
		this.board.onOpen = (id) => {
			const target = questTarget(id);
			if (target !== null) this.pointAt(target);
		};
		card.appendChild(this.questsPanel);
		// The Stickers screen and the Block Book (earn plan 6): two more flex columns that scroll inside the card. They draw only while shown (see render).
		this.stickersPanel = document.createElement('div');
		this.stickersPanel.className = 'inventory-panel craft-panel';
		this.stickerScreen = new StickerScreen(this.stickersPanel, atlas);
		card.appendChild(this.stickersPanel);
		this.bookPanel = document.createElement('div');
		this.bookPanel.className = 'inventory-panel craft-panel';
		this.bookScreen = new BookScreen(this.bookPanel, atlas);
		card.appendChild(this.bookPanel);

		this.nameEl = document.createElement('div');
		this.nameEl.className = 'inventory-name';
		this.nameEl.textContent = ' ';
		card.appendChild(this.nameEl);

		this.strip = document.createElement('div');
		this.strip.className = 'inventory-strip';
		card.appendChild(this.strip);

		this.root.appendChild(card);
		this.root.addEventListener('click', (e) => e.stopPropagation());
		window.addEventListener('keydown', (e) => {
			if (!this.isOpen || e.code !== 'Escape') return;
			e.preventDefault();
			this.hideInfo();
			this.onClose?.();
		});
		container.appendChild(this.root);
		this.setTab('blocks');
		this.updateTabButtons();
	}

	/** Rebuilds the Blocks tab's tiles and group headings from `blocks`; a pack row is listed once and only while its pack is on. */
	private buildBlockRows(blocks: BlockDef[]): void {
		this.grid.replaceChildren();
		this.tiles = [];
		this.groupHeads = [];
		this.labels = new Map();
		for (const b of blocks) this.labels.set(b.id, b.label);
		for (const group of GROUP_ORDER) {
			const rows = inventoryRows(blocks, group, this.isPackOn); // every ore in the ORE row, variants beside their plain ore
			if (rows.length === 0) continue;
			const h = document.createElement('div');
			h.className = 'inventory-group';
			h.textContent = group.toUpperCase();
			this.grid.appendChild(h);
			const members: HTMLButtonElement[] = [];
			for (const b of rows) {
				const tile = document.createElement('button');
				tile.className = 'inventory-tile';
				this.setTitle(tile, b.label);
				tile.dataset.block = b.name;
				tile.tabIndex = -1; // a focused tile would re-fire on Space (his jump reflex)
				this.paintBlock(tile, b.id, TILE_PX);
				const badge = document.createElement('span');
				badge.className = 'count-badge';
				tile.appendChild(badge);
				tile.addEventListener('mouseenter', () => { this.nameEl.textContent = b.label; });
				this.hookInfo(tile, () => b.variantOf ?? b.name);
				tile.addEventListener('click', (e) => {
					e.stopPropagation();
					// An earn world: a grey block (count 0) that can be made opens its recipe, or its research card. Every other tap assigns, as it always did.
					const target = this.state.mustMine === 'earn' ? blockTileTarget(b.variantOf ?? b.name, this.state.inv, this.state.research ?? NO_RESEARCH) : null;
					if (target !== null) {
						this.pointAt(target);
						return;
					}
					this.keepSearchFocus();
					this.onPick?.(b.id);
				});
				this.grid.appendChild(tile);
				this.tiles.push({ def: b, el: tile, badge });
				members.push(tile);
			}
			this.groupHeads.push({ el: h, members });
		}
	}

	/** One icon button per tab of `tabDefs`; renderCraft shows the ones that have cards. */
	private buildCraftTabs(): void {
		this.craftTabsEl.replaceChildren();
		this.craftTabButtons = new Map();
		for (const def of this.tabDefs) {
			const t = craftTabEntry(def);
			const b = document.createElement('button');
			b.className = 'craft-tab';
			b.dataset.craftTab = t.tab;
			b.title = t.title;
			b.tabIndex = -1;
			const pic = document.createElement('div');
			pic.className = 'craft-pic';
			this.paintPicture(pic, t.picture, 40);
			const dot = document.createElement('span');
			dot.className = 'craft-dot';
			b.append(pic, dot);
			b.addEventListener('click', (e) => {
				e.stopPropagation();
				b.blur();
				this.setCraftTab(t.tab);
			});
			this.craftTabsEl.appendChild(b);
			this.craftTabButtons.set(t.tab, b);
		}
		if (this.craftSearch !== null) this.craftTabsEl.appendChild(this.craftSearch); // the strip was rebuilt (setPacks): the box stays its last item
	}

	/**
	 * The packs on in a world changed (mod system spec §5): new rows, recipes and tabs. Rebuilds the Blocks tiles and the tab
	 * buttons, restarts the dot memory, and falls back to the first tab when the active one is gone (its pack was switched off).
	 * `blocks` is the whole catalog; `isPackOn` (by pack name) hides the blocks of a pack that is off. `tabs` is the full tab list (see worldCraftTabs).
	 */
	setPacks(blocks: BlockDef[], recipes: readonly Recipe[], tabs: readonly CraftTabDef[], isPackOn: (pack: string) => boolean = () => true): void {
		this.recipes = recipes;
		this.tabDefs = tabs;
		this.isPackOn = isPackOn;
		this.blocks = blocks;
		this.buildBlockRows(blocks);
		this.buildCraftTabs();
		this.dots = NO_DOTS;
		this.highlight = null;
		this.craftTab = resolveCraftTab(this.craftTab, visibleCraftTabs(recipes, tabs)); // before the dot step, which clears the tab being viewed
		if (this.state.mustMine === 'earn') this.seedDots(); // main.ts calls setState before setPacks: the state is already the world's
		else this.refreshDots();
		this.updateTabButtons(); // also while the Craft tab is not on screen: the active tab and the hidden buttons are right when it opens
		this.render();
	}

	private paintRect(el: HTMLElement, rect: TileRect | null, px: number) {
		if (!rect) {
			el.style.backgroundImage = '';
			return;
		}
		const scale = px / this.atlas.tileSize;
		el.style.backgroundImage = `url(${this.atlas.pngUrl})`;
		el.style.backgroundSize = `${this.atlas.size * scale}px ${this.atlas.size * scale}px`;
		el.style.backgroundPosition = `-${rect.u * scale}px -${rect.v * scale}px`;
	}

	private paintBlock(el: HTMLElement, id: BlockId, px: number) {
		this.paintRect(el, id === AIR ? null : this.atlas.tileRect(id, 'nz'), px);
	}

	private paintPicture(el: HTMLElement, p: Picture, px: number) {
		if (p.kind === 'block') this.paintBlock(el, p.id, px);
		else this.paintRect(el, this.atlas.tileRectByName(p.name), px);
	}

	/**
	 * The main picture of a card. When `researchId` is set (the recipe makes a research) and an emblem exists, the emblem is drawn (smooth,
	 * `earn-art`); else the picture is painted as before. A recipe that makes a block or a pickaxe never passes a research id, and the small
	 * icon of the research that a locked card needs stays a block icon.
	 */
	private paintCardPicture(el: HTMLElement, p: Picture, px: number, researchId?: string): void {
		const art = researchId === undefined ? ({ kind: 'icon' } as const) : artOrIcon(researchArtUrl(researchId));
		if (art.kind === 'art') paintArt(el, art.url);
		else this.paintPicture(el, p, px);
	}

	/** The text of the Craft search box, trimmed ('' in a world that has no box). */
	private get craftQuery(): string {
		return this.craftSearch?.value.trim() ?? '';
	}

	private get craftSearching(): boolean {
		return this.craftQuery !== '';
	}

	/**
	 * The Craft search box (an earn world only): built once, the last item of the tab strip. Keys typed in it never reach the game (the same
	 * rules as the Blocks box: stopPropagation, a held letter does not repeat, an IME composition only types); Esc clears the text, then closes the screen.
	 * It does not take the focus when the Craft tab opens (a tap on it does), and Enter does nothing: cheat codes are for the Blocks box only.
	 */
	private ensureCraftSearch(): void {
		if (this.craftSearch !== null) return;
		const box = document.createElement('input');
		box.type = 'text';
		box.className = 'craft-search';
		box.placeholder = '🔍 Search';
		box.autocomplete = 'off';
		box.spellcheck = false;
		box.addEventListener('input', () => {
			this.refreshDots();
			this.render();
		});
		box.addEventListener('keyup', (e) => e.stopPropagation());
		box.addEventListener('keydown', (e) => {
			e.stopPropagation();
			if (e.repeat && e.key.length === 1) {
				e.preventDefault();
				return;
			}
			const action = searchKey(e.code, box.value, e.isComposing, e.key);
			if (action === 'type' || action === 'submit') return; // 'submit' is a cheat code: not here
			e.preventDefault();
			if (action === 'clear') {
				box.value = '';
				this.refreshDots();
				this.render();
			} else {
				box.blur();
				this.onClose?.();
			}
		});
		this.craftSearch = box;
		// The box is the LAST item of the tab strip, which wraps: at 1024x600 it fills the free half of the second row of tab buttons (a row of its own would push the grid down by 48 px and clip the first row of cards).
		this.craftTabsEl.appendChild(box);
	}

	/** True in an earn world: the info bubble exists there and nowhere else. */
	private get earn(): boolean {
		return this.state.mustMine === 'earn';
	}

	/** Shows the info bubble for a block next to `el`. Only an earn world has one; a name the bubble has nothing to say about hides it. */
	showInfo(name: string, el: { getBoundingClientRect(): { left: number; top: number; width: number; height: number } }, holdMs?: number): void {
		if (!this.earn) return;
		this.bubble ??= new InfoBubble(this.container, this.atlas);
		const r = el.getBoundingClientRect();
		this.bubble.show(blockInfo(name, { inv: this.state.inv, tools: this.state.tools, research: this.state.research ?? NO_RESEARCH }), { left: r.left, top: r.top, width: r.width, height: r.height }, holdMs);
	}

	hideInfo(): void {
		this.bubble?.hide();
	}

	/**
	 * A tap on a chip (a cost of a Craft card or a Research card): the block with a recipe he can use opens it in the Craft tab, a block whose recipe is locked opens
	 * the card that unlocks it, and a block that is only mined opens the bubble with its hint for 4 seconds (any later show, hide or tab change ends it early).
	 */
	private tapChip(name: string, el: HTMLElement): void {
		if (!this.earn) return;
		const target = chipTarget(name, { inv: this.state.inv, tools: this.state.tools, research: this.state.research ?? NO_RESEARCH });
		if (target === null) {
			this.showInfo(name, el, BUBBLE_HOLD_MS);
			return;
		}
		this.hideInfo();
		this.pointAt(target);
	}

	/** The one callback of a hover: a name shows the bubble, null hides it. */
	private hoverInfo(name: string | null, el: HTMLElement): void {
		if (name === null) this.hideInfo();
		else this.showInfo(name, el);
	}

	/** Mouse enter shows the bubble for the block `name()` names (null: none), mouse leave hides it. The listeners do nothing outside an earn world. */
	private hookInfo(el: HTMLElement, name: () => string | null): void {
		el.addEventListener('mouseenter', () => {
			const n = name();
			if (n !== null) this.showInfo(n, el);
		});
		el.addEventListener('mouseleave', () => this.hideInfo());
	}

	/** One tooltip: the bubble in an earn world (no `title`, so the browser draws no second one), the old `title` in every other world. */
	private applyTitles(): void {
		for (const t of this.tiles) this.setTitle(t.el, t.def.label);
		for (let i = 0; i < this.slotEls.length; i++) this.setTitle(this.slotEls[i], this.slotIds[i] === undefined || this.slotIds[i] === AIR ? '' : (this.labels.get(this.slotIds[i]) ?? ''));
	}

	private setTitle(el: HTMLElement, label: string): void {
		if (this.earn) {
			el.title = '';
			if (label !== '') el.setAttribute('aria-label', label);
		} else el.title = label;
	}

	/** Blocks tab open: focus goes back to the search box (spec §5, J1). */
	private keepSearchFocus(): void {
		if (this.isOpen && this.tab === 'blocks' && !this.container.classList.contains('touch')) this.search.focus();
	}

	get isOpen(): boolean {
		return !this.root.classList.contains('hidden');
	}

	get activeTab(): InventoryTab {
		return this.tab;
	}

	/** The icon tab the Craft panel shows (remembered for the session). */
	get activeCraftTab(): string {
		return this.craftTab;
	}

	open(): void {
		this.hideInfo(); // a bubble the tracker opened must not stay under the new screen
		this.root.classList.remove('hidden');
		this.tree.setVisible(this.tab === 'research');
		this.refreshDots();
		this.render();
		this.keepSearchFocus(); // after .hidden is gone: a hidden input cannot take focus
	}

	close(): void {
		this.hideInfo();
		this.root.classList.add('hidden');
		this.tree.setVisible(false);
		this.search.blur();
		if (this.craftSearch !== null) { this.craftSearch.value = ''; this.craftSearch.blur(); } // the next open shows the tab, not the old search
	}

	setTab(wanted: InventoryTab): void {
		const tab = resolveInventoryTab(wanted, this.enabled); // a tab that is off is Blocks
		this.hideInfo();
		this.tab = tab;
		for (const [t, b] of this.tabButtons) b.classList.toggle('active', t === tab);
		this.blocksPanel.classList.toggle('hidden', tab !== 'blocks');
		this.craftPanel.classList.toggle('hidden', tab !== 'craft');
		this.researchPanel.classList.toggle('hidden', tab !== 'research');
		this.questsPanel.classList.toggle('hidden', tab !== 'quests');
		this.stickersPanel.classList.toggle('hidden', tab !== 'stickers');
		this.bookPanel.classList.toggle('hidden', tab !== 'book');
		this.tree.setVisible(this.isOpen && tab === 'research'); // the tree draws only while it is on screen
		this.nameEl.style.display = tab === 'research' || tab === 'quests' || tab === 'stickers' || tab === 'book' ? 'none' : ''; // those tabs have no name line: its 36 px go to the tree (the smoke at 1024x600 showed an empty band above the strip)
		this.refreshDots();
		this.render();
		// Also runs from the constructor while the screen is hidden: keepSearchFocus checks isOpen.
		if (tab === 'blocks') {
			this.nameEl.textContent = ' '; // the Craft tab left its title ("Start") on the name line: the Blocks tab names a tile only while the mouse is over it
			this.keepSearchFocus();
		} else this.search.blur();
		if (tab !== 'craft') this.craftSearch?.blur();
	}

	/** What the Quests tab draws (main.ts, after every change). It costs nothing while nothing changed. */
	setQuests(view: BoardPanelView): void {
		this.board.setView(view);
	}

	/** The sticker ids he has earned (main.ts, after every change). The Stickers tab redraws at once when it is on screen; otherwise it costs nothing. */
	setStickers(earned: readonly string[] | undefined): void {
		this.stickersEarned = new Set(earned ?? []);
		if (this.isOpen && this.tab === 'stickers') this.render();
	}

	/**
	 * An earn world turns the Research and Quests tabs on, and an R2 world the Stickers and Book tabs (main.ts, once). A tab that is turned off while
	 * it is on screen falls back to Blocks.
	 */
	enableTabs(tabs: { research?: boolean; quests?: boolean; stickers?: boolean; book?: boolean }): void {
		this.enabled = { research: tabs.research === true, quests: tabs.quests === true, stickers: tabs.stickers === true, book: tabs.book === true };
		for (const [t, b] of this.tabButtons) {
			if (t !== 'blocks' && t !== 'craft') b.style.display = this.enabled[t] ? '' : 'none';
		}
		if (resolveInventoryTab(this.tab, this.enabled) !== this.tab) this.setTab('blocks');
	}

	/**
	 * Shows a card (the tracker, a locked Craft card): the tab and the card. It does not open the I screen (main.ts does).
	 * `research` selects the card of the tree in its own branch and does nothing while the Research tab is off;
	 * `craft` goes to the tab of that recipe, clears the search box, scrolls to its card and frames it, and does nothing for an id no recipe has;
	 * `craft-tab` opens the Craft screen on that tab as it is (a step with no recipe: the Start tab).
	 */
	pointAt(target: PointTarget): void {
		if (target.tab === 'research') {
			if (!this.enabled.research) return;
			this.setTab('research');
			this.tree.select(target.id);
			return;
		}
		if (target.tab === 'craft-tab') {
			this.highlight = null;
			this.setTab('craft');
			this.showCraftTab(target.id);
			return;
		}
		const recipe = this.recipes.find((r) => r.id === target.id);
		if (recipe === undefined) return;
		this.highlight = recipe.id; // setTab keeps it; renderCraft frames the card and scrolls to it
		this.setTab('craft');
		this.showCraftTab(recipe.tab);
	}

	/** He picked a tab: the highlight of a locked card's jump goes. */
	setCraftTab(tab: string): void {
		this.highlight = null;
		this.showCraftTab(tab);
	}

	private showCraftTab(tab: string): void {
		this.craftTab = tab;
		if (this.craftSearch !== null) this.craftSearch.value = ''; // a tab, a pointed card and a locked card's jump all leave the search
		this.refreshDots();
		this.render();
	}

	/** New counts/tools/mode. Steps the dot rule always (it must see every change); re-renders only while open. */
	setState(state: InventoryState): void {
		this.state = state;
		this.hideInfo(); // a count changed: what the bubble says may be old
		if (state.mustMine === 'earn') this.ensureCraftSearch();
		this.applyTitles();
		this.tree.setState({ inv: state.inv, tools: state.tools, research: state.research ?? NO_RESEARCH }); // draws only while shown
		if (state.mustMine === 'earn' && !this.dotsSeeded) this.seedDots();
		else this.refreshDots();
		if (this.isOpen) this.render();
	}

	/** Earn worlds: the start dots (spec 4.2). Runs once, on the first state that is an earn world's, and again after setPacks. */
	private seedDots(): void {
		// The first earn state: the Craft screen opens on the Start tab (every recipe he knows is there). Later seeds (setPacks) keep the tab he is on.
		if (!this.dotsSeeded && this.tabDefs.some((t) => t.id === EARN_START_TAB)) this.craftTab = EARN_START_TAB;
		this.dotsSeeded = true;
		const { inv, tools, research } = this.state;
		this.dots = initialDots(this.recipes, readyRecipeIds(this.recipes, inv, tools, research ?? NO_RESEARCH), this.craftTab);
		this.updateTabButtons();
	}

	/** One step of the dot rule (toys spec §5): the craft tab counts as viewed only while it is on screen. */
	private refreshDots(): void {
		const viewing = this.isOpen && this.tab === 'craft' && !this.craftSearching ? this.craftTab : null; // while he searches, no tab is being viewed
		this.dots = stepDots(this.dots, this.recipes, readyRecipeIds(this.recipes, this.state.inv, this.state.tools, this.state.research ?? NO_RESEARCH), viewing);
	}

	/** A short sparkle on a card, after a successful craft (spec §9). */
	sparkle(recipeId: string): void {
		const el = this.cardEls.get(recipeId);
		if (!el) return;
		el.classList.remove('sparkle');
		void el.offsetWidth; // restart the animation
		el.classList.add('sparkle');
	}

	private render(): void {
		if (this.tab === 'blocks') this.renderBlocks();
		else if (this.tab === 'craft') this.renderCraft();
		else {
			this.nameEl.textContent = ' '; // the other tabs have no name line
			// Research and Quests draw themselves. Stickers and Book draw here, only while on screen: the Book has 376 tiles.
			if (this.tab === 'stickers') this.stickerScreen.setView(stickerView(EARN_ACHIEVEMENT_ROWS, EARN_ACHIEVEMENT_GROUPS, this.stickersEarned));
			else if (this.tab === 'book') this.bookScreen.setView(bookView(this.blocks, this.state.inv));
		}
	}

	private renderBlocks(): void {
		const { inv, tools, mustMine } = this.state;
		this.pickRow.replaceChildren();
		for (const p of pickaxeRow(tools)) {
			const b = document.createElement('button');
			b.className = 'pickaxe-button';
			b.classList.toggle('equipped', p.equipped);
			b.dataset.tier = String(p.tier);
			b.title = p.label;
			b.tabIndex = -1;
			this.paintRect(b, this.atlas.tileRectByName(p.icon), 40);
			b.addEventListener('click', (e) => {
				e.stopPropagation();
				this.keepSearchFocus();
				this.onEquip?.(p.tier);
			});
			this.pickRow.appendChild(b);
		}
		for (const t of this.tiles) {
			const v = blockTileView(t.def, inv, mustMine);
			t.el.classList.toggle('hidden', !v.visible);
			t.el.classList.toggle('dimmed', v.dimmed);
			t.badge.textContent = v.badge ?? '';
		}
		this.applySearch();
	}

	/** Hide tiles whose name does not match the search box, and group headings left with no visible tile. */
	private applySearch(): void {
		const q = this.search.value;
		for (const t of this.tiles) t.el.classList.toggle('search-hidden', !matchesSearch(t.def.label, q));
		const shown = (m: HTMLElement) => !m.classList.contains('hidden') && !m.classList.contains('search-hidden');
		for (const g of this.groupHeads) g.el.classList.toggle('hidden', !g.members.some(shown));
	}

	/** Which tab buttons are drawn (core always, a pack's only with cards), which is active, which carries a dot. */
	private updateTabButtons(): void {
		const visible = visibleCraftTabs(this.recipes, this.tabDefs);
		this.craftTab = resolveCraftTab(this.craftTab, visible);
		const shown = new Set(visible.map((t) => t.id));
		for (const [tab, b] of this.craftTabButtons) b.style.display = shown.has(tab) ? '' : 'none';
		for (const v of craftTabViews(this.recipes, this.dots, this.craftSearching ? '' : this.craftTab, this.tabDefs)) { // a search shows cards of every tab: no button is lit
			const b = this.craftTabButtons.get(v.tab)!;
			b.classList.toggle('active', v.active);
			b.classList.toggle('dot', v.dot);
		}
	}

	private renderCraft(): void {
		const { inv, tools } = this.state;
		const research = this.state.research ?? NO_RESEARCH;
		this.updateTabButtons();
		// Every tab scrolls through the CSS (.craft-grid). A tab switch goes back to the top; a re-render after a craft keeps the place.
		this.craftGrid.replaceChildren();
		const query = this.craftQuery;
		const searching = query !== '';
		const view = searching ? `?${query}` : this.craftTab; // a new tab or a new query starts at the top
		if (this.renderedCraftTab !== view) {
			this.craftGrid.scrollTop = 0;
			this.renderedCraftTab = view;
		}
		// The name line says which tab is open: the branch tabs are icons that look alike.
		this.nameEl.textContent = searching ? 'Search' : (this.tabDefs.find((t) => t.id === this.craftTab)?.title ?? ' ');
		this.cardEls.clear();
		// A search shows the matching cards of EVERY tab, locked ones too (a locked card still sends him to its research). Nothing is collapsed.
		let cards = craftCards(searching ? searchCraftCards(this.recipes, query) : tabRecipes(this.recipes, this.craftTab), inv, tools, research);
		// An earn branch tab does not draw a wall of padlocks: the far ones are counted in one "+N later" tile (the dots and the tab list use all recipes).
		let hidden = 0;
		if (!searching && this.state.mustMine === 'earn' && this.craftTab.startsWith(EARN_TAB_PREFIX)) ({ shown: cards, hidden } = collapseLocked(cards, research, this.highlight));
		if (searching && cards.length === 0) {
			const none = document.createElement('div');
			none.className = 'craft-empty';
			none.textContent = 'Nothing found.';
			this.craftGrid.appendChild(none);
		}
		for (const c of cards) {
			const el = this.buildCard(c);
			if (c.recipeId === this.highlight) {
				el.classList.add('highlight');
				el.style.outline = '4px solid #ffe066';
				el.style.outlineOffset = '-3px'; // inside the card: the grid scrolls, so an outline outside the card was cut at the edges
			}
			this.cardEls.set(c.recipeId, el);
			this.craftGrid.appendChild(el);
		}
		if (hidden > 0) {
			const more = document.createElement('div');
			more.className = 'craft-more';
			more.textContent = `+${hidden} later`;
			this.craftGrid.appendChild(more);
		}
		const lit = this.highlight === null ? undefined : this.cardEls.get(this.highlight);
		lit?.scrollIntoView?.({ block: 'nearest' });
	}

	/** A locked card (mod system spec §5): a lock and the picture of the research it needs; no text, bars or button. Tapping it shows that research. */
	private buildLockedCard(c: CraftCardView, locked: NonNullable<CraftCardView['locked']>): HTMLDivElement {
		const card = document.createElement('div');
		card.className = 'craft-card locked';
		card.dataset.recipe = c.recipeId;
		card.dataset.output = c.outputKey;
		const head = document.createElement('div');
		head.className = 'craft-head';
		const pic = document.createElement('div');
		if (this.state.mustMine === 'earn') {
			// An earn world: the dim OUTPUT block (what is locked), the small research icon (what opens it) and the lock.
			pic.className = 'craft-pic craft-silhouette';
			this.paintCardPicture(pic, locked.silhouette, 40, researchIdOfCard(c));
			const research = document.createElement('div');
			research.className = 'craft-pic craft-research-icon';
			this.paintPicture(research, locked.picture, 24);
			card.appendChild(research);
		} else {
			pic.className = 'craft-pic';
			this.paintPicture(pic, locked.picture, 40);
		}
		if (this.state.mustMine === 'earn') this.hookInfo(pic, () => outputBlockOf(c));
		const lock = document.createElement('div');
		lock.className = 'craft-lock';
		lock.textContent = '🔒';
		lock.style.fontSize = '34px';
		head.append(pic, lock);
		card.appendChild(head);
		card.addEventListener('click', (e) => {
			e.stopPropagation();
			// An earn world: the tap opens the Research tab on the card that unlocks this one (playtest: the old jump did nothing he could see). A pack's research keeps the old jump.
			if (this.state.mustMine === 'earn' && this.enabled.research && EARN_RESEARCH_IDS.has(locked.researchId)) {
				this.pointAt({ tab: 'research', id: locked.researchId });
				return;
			}
			if (locked.tab === '') return; // a research no pack in this build has: nowhere to go
			this.highlight = locked.researchId;
			this.showCraftTab(locked.tab);
		});
		return card;
	}

	private buildCard(c: CraftCardView): HTMLDivElement {
		if (c.state === 'locked' && c.locked) return this.buildLockedCard(c, c.locked);
		const card = document.createElement('div');
		card.className = `craft-card ${c.state}`;
		card.dataset.recipe = c.recipeId;
		card.dataset.output = c.outputKey;

		const head = document.createElement('div');
		head.className = 'craft-head';
		const pic = document.createElement('div');
		pic.className = 'craft-pic';
		this.paintCardPicture(pic, c.picture, 40, researchIdOfCard(c));
		const title = document.createElement('div');
		title.className = 'craft-title';
		title.textContent = c.countLabel ? `${c.title} ${c.countLabel}` : c.title;
		head.append(pic, title);
		card.appendChild(head);
		const earnChip = this.state.mustMine === 'earn';
		if (earnChip) {
			this.hookInfo(pic, () => outputBlockOf(c));
			this.hookInfo(title, () => outputBlockOf(c));
		}

		for (const i of c.ingredients) {
			const row = document.createElement('div');
			row.className = 'craft-ing';
			row.classList.toggle('short', i.short);
			// One tooltip: an earn world has the bubble (the first accepted block), every other world keeps the 'A or B or C' title.
			if (earnChip) {
				this.hookInfo(row, () => i.name);
				row.addEventListener('click', (e) => {
					e.stopPropagation();
					this.tapChip(i.name, row);
				});
			} else row.title = i.title;
			// An earn world draws up to 3 accepted blocks; every other world keeps the one picture it always drew (a core pickaxe has an any-of need).
			const icons = (earnChip ? i.pictures : [i.picture]).map((p) => {
				const icon = document.createElement('div');
				icon.className = 'craft-ing-icon';
				this.paintPicture(icon, p, 24);
				return icon;
			});
			let iconCell: HTMLElement = icons[0];
			if (earnChip) {
				iconCell = document.createElement('div');
				iconCell.className = 'craft-ing-icons';
				iconCell.append(...icons);
				row.classList.add('chip');
			}
			const text = document.createElement('div');
			text.className = 'craft-ing-text';
			text.textContent = `${i.have} / ${i.need}`;
			const bar = document.createElement('div');
			bar.className = 'craft-bar';
			const fill = document.createElement('div');
			fill.className = 'craft-bar-fill';
			fill.style.width = `${Math.round(i.fill * 100)}%`;
			bar.appendChild(fill);
			row.append(iconCell, text, bar);
			card.appendChild(row);
		}

		if (c.state === 'owned') {
			const done = document.createElement('div');
			done.className = 'craft-owned';
			done.textContent = '✔';
			card.appendChild(done);
		} else {
			const btn = document.createElement('button');
			btn.className = 'craft-button';
			btn.disabled = c.state !== 'ready';
			btn.tabIndex = -1;
			const bpic = document.createElement('div');
			bpic.className = 'craft-pic';
			this.paintPicture(bpic, c.picture, 32);
			btn.appendChild(bpic);
			btn.addEventListener('click', (e) => {
				e.stopPropagation();
				btn.blur();
				if (btn.disabled) return;
				this.highlight = null; // crafting the card he was sent to ends the pointing; main's refresh inside onCraft re-renders without it
				if (this.onCraft?.(c.recipeId, 1)) this.sparkle(c.recipeId);
			});
			card.appendChild(btn);
			// Make max (spec §4.2): an earn world only, and only after the stone pickaxe (in the first hour it would turn the start logs into planks).
			if (c.state === 'ready' && this.state.mustMine === 'earn' && this.state.tools.owned.includes(2) && c.maxQty >= 2) {
				const qty = c.maxQty; // the model already caps it at 16 (`MAX_QTY`)
				const max = document.createElement('button');
				max.className = 'craft-button craft-max';
				max.tabIndex = -1;
				const mpic = document.createElement('div');
				mpic.className = 'craft-pic';
				this.paintPicture(mpic, c.picture, 32);
				const label = document.createElement('span');
				label.className = 'craft-max-count';
				label.textContent = `×${qty * c.outputCount}`;
				max.append(mpic, label);
				max.addEventListener('click', (e) => {
					e.stopPropagation();
					max.blur();
					this.highlight = null;
					if (this.onCraft?.(c.recipeId, qty)) this.sparkle(c.recipeId);
				});
				card.appendChild(max);
			}
		}
		return card;
	}

	/** Mirrors Hud.setHotbar; `flashSlot` pulses that slot (every pick, even a repeat). */
	setHotbar(ids: BlockId[], selected: number, flashSlot?: number, badges?: Array<HotbarBadge | null>): void {
		while (this.slotEls.length < ids.length) {
			const i = this.slotEls.length;
			const el = document.createElement('div');
			el.className = 'hotbar-slot';
			el.addEventListener('click', (e) => {
				e.stopPropagation();
				this.onSelectSlot?.(i);
			});
			this.hookInfo(el, () => (this.slotIds[i] === undefined || this.slotIds[i] === AIR ? null : itemNameOf(this.slotIds[i])));
			const badge = document.createElement('span');
			badge.className = 'count-badge';
			el.appendChild(badge);
			this.strip.appendChild(el);
			this.slotEls.push(el);
			this.slotBadges.push(badge);
		}
		for (let i = 0; i < ids.length; i++) {
			const el = this.slotEls[i];
			el.classList.toggle('selected', i === selected);
			this.slotIds[i] = ids[i];
			this.setTitle(el, ids[i] === AIR ? '' : (this.labels.get(ids[i]) ?? ''));
			paintSlot(el, this.atlas, ids[i]);
			const b = badges?.[i] ?? null;
			this.slotBadges[i].textContent = b ? b.text : '';
			el.classList.toggle('grey', b?.grey === true);
			if (i === flashSlot) {
				el.classList.remove('flash');
				void el.offsetWidth; // restart the animation
				el.classList.add('flash');
			}
		}
	}
}
