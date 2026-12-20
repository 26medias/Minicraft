import type { BlockId } from '../data/blocks.data';
import { BLOCKS } from '../data/blocks.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import type { HotbarBadge } from './craft-model';
import { pickaxeIconName } from '../data/atlas-derive';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RING_RADIUS = 16;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const SLOT_PX = 48;
const FLY_PIPS = 5;

/** Use the same CSS size for the slot and its atlas coordinates, even after rotation. */
export function paintSlot(el: HTMLElement, atlas: LoadedAtlas, id: BlockId) {
	const rect = atlas.tileRect(id, 'nz');
	if (!rect) {
		el.style.backgroundImage = '';
		return;
	}
	const scaled = (px: number) => `calc(var(--slot, ${SLOT_PX}px) * ${px / atlas.tileSize})`;
	el.style.backgroundImage = `url(${atlas.pngUrl})`;
	el.style.backgroundSize = scaled(atlas.size);
	el.style.backgroundPosition = `${scaled(-rect.u)} ${scaled(-rect.v)}`;
}

export class Hud {
	private root: HTMLElement;
	private hotbarEl: HTMLDivElement;
	private slotEls: HTMLDivElement[] = [];
	private slotBadges: HTMLSpanElement[] = [];
	private pickaxeEl: HTMLDivElement;
	private keycapEl: HTMLSpanElement;
	onSelectSlot?: (slot: number) => void;
	/** Click on the HUD pickaxe icon: main.ts opens the I screen (spec §5). */
	onPickaxeClick: (() => void) | null = null;
	private miningSvg: SVGSVGElement;
	private miningArc: SVGCircleElement;
	private atlas: LoadedAtlas;
	private flyEl: HTMLDivElement;
	private flyPips: HTMLDivElement[] = [];

	constructor(container: HTMLElement, atlas: LoadedAtlas) {
		this.root = container;
		this.atlas = atlas;

		const crosshair = document.createElement('div');
		crosshair.id = 'hud-crosshair';
		this.root.appendChild(crosshair);

		this.miningSvg = document.createElementNS(SVG_NS, 'svg');
		this.miningSvg.id = 'hud-mining';
		this.miningSvg.setAttribute('viewBox', '0 0 40 40');
		const track = document.createElementNS(SVG_NS, 'circle');
		track.setAttribute('cx', '20');
		track.setAttribute('cy', '20');
		track.setAttribute('r', String(RING_RADIUS));
		track.setAttribute('fill', 'none');
		track.setAttribute('stroke', 'rgba(0, 0, 0, 0.4)');
		track.setAttribute('stroke-width', '3');
		this.miningSvg.appendChild(track);
		this.miningArc = document.createElementNS(SVG_NS, 'circle');
		this.miningArc.setAttribute('cx', '20');
		this.miningArc.setAttribute('cy', '20');
		this.miningArc.setAttribute('r', String(RING_RADIUS));
		this.miningArc.setAttribute('fill', 'none');
		this.miningArc.setAttribute('stroke', 'white');
		this.miningArc.setAttribute('stroke-width', '3');
		this.miningArc.setAttribute('stroke-linecap', 'round');
		this.miningArc.setAttribute('stroke-dasharray', String(RING_CIRCUMFERENCE));
		this.miningArc.setAttribute('stroke-dashoffset', String(RING_CIRCUMFERENCE));
		this.miningArc.setAttribute('transform', 'rotate(-90 20 20)');
		this.miningSvg.appendChild(this.miningArc);
		this.root.appendChild(this.miningSvg);

		this.hotbarEl = document.createElement('div');
		this.hotbarEl.id = 'hud-hotbar';
		this.root.appendChild(this.hotbarEl);

		// Left of slot 1, inside the hotbar strip; also opens the inventory with a free mouse.
		this.pickaxeEl = document.createElement('div');
		this.pickaxeEl.id = 'hud-pickaxe';
		this.keycapEl = document.createElement('span');
		this.keycapEl.className = 'keycap';
		this.pickaxeEl.appendChild(this.keycapEl);
		this.pickaxeEl.addEventListener('click', (e) => {
			e.stopPropagation();
			this.onPickaxeClick?.();
		});
		this.hotbarEl.appendChild(this.pickaxeEl);

		this.flyEl = document.createElement('div');
		this.flyEl.id = 'hud-fly-speed';
		for (let i = 0; i < FLY_PIPS; i++) {
			const pip = document.createElement('div');
			pip.className = 'fly-pip';
			this.flyEl.appendChild(pip);
			this.flyPips.push(pip);
		}
		this.root.appendChild(this.flyEl);
	}

	setHotbar(ids: BlockId[], selected: number, badges?: Array<HotbarBadge | null>) {
		while (this.slotEls.length < ids.length) {
			const el = document.createElement('div');
			el.className = 'hotbar-slot';
			const slot = this.slotEls.length;
			el.addEventListener('pointerup', (e) => {
				if (e.pointerType !== 'mouse' && document.elementFromPoint(e.clientX, e.clientY) === el) this.onSelectSlot?.(slot);
			});
			const badge = document.createElement('span');
			badge.className = 'count-badge';
			el.appendChild(badge);
			this.hotbarEl.appendChild(el);
			this.slotEls.push(el);
			this.slotBadges.push(badge);
		}
		while (this.slotEls.length > ids.length) {
			const el = this.slotEls.pop()!;
			this.slotBadges.pop();
			el.remove();
		}
		for (let i = 0; i < ids.length; i++) {
			const id = ids[i];
			const def = BLOCKS[id];
			const slot = this.slotEls[i];
			slot.classList.toggle('selected', i === selected);
			slot.title = def ? def.label : '';

			paintSlot(slot, this.atlas, id);
			const b = badges?.[i] ?? null;
			this.slotBadges[i].textContent = b ? b.text : '';
			slot.classList.toggle('grey', b?.grey === true);
		}
	}

	/** The equipped tier's icon, with the cyclePickaxe key on a small keycap ('' hides it). */
	setPickaxe(tier: number, keycap: string) {
		const rect = this.atlas.tileRectByName(pickaxeIconName(tier));
		const scale = SLOT_PX / this.atlas.tileSize;
		this.pickaxeEl.dataset.tier = String(tier);
		if (rect) {
			this.pickaxeEl.style.backgroundImage = `url(${this.atlas.pngUrl})`;
			this.pickaxeEl.style.backgroundSize = `${this.atlas.size * scale}px ${this.atlas.size * scale}px`;
			this.pickaxeEl.style.backgroundPosition = `-${rect.u * scale}px -${rect.v * scale}px`;
		} else {
			this.pickaxeEl.style.backgroundImage = '';
		}
		this.keycapEl.textContent = keycap;
		this.keycapEl.classList.toggle('hidden', keycap === '');
	}

	setMiningProgress(progress: number) {
		const clamped = Math.max(0, Math.min(1, progress));
		this.miningSvg.classList.toggle('active', clamped > 0);
		this.miningArc.setAttribute(
			'stroke-dashoffset',
			String(RING_CIRCUMFERENCE * (1 - clamped)),
		);
	}

	/** The world's name, top-left, so you always know which world you are in. */
	setWorldName(name: string): void {
		let el = document.getElementById('world-name');
		if (!el) {
			el = document.createElement('div');
			el.id = 'world-name';
			this.root.appendChild(el);
		}
		el.textContent = name;
	}

	setFlySpeed(tier: number | null) {
		this.flyEl.classList.toggle('visible', tier !== null);
		const filled = tier ?? 0;
		for (let i = 0; i < this.flyPips.length; i++) {
			this.flyPips[i].classList.toggle('filled', i < filled);
		}
	}
}
