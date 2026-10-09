// The round, rotating multiplayer minimap (spec §7.6). Geometry and colouring live in minimap-model.ts.
import { skinColor } from '../data/skins.data';
import { nearImageX } from '../engine/world/coords';
import type { GeoTag, Kingdom } from '../net/protocol';
import { tagColor } from './geotag-style';
import {
	ColumnCache,
	MAP_CELLS,
	MAP_RADIUS_BLOCKS,
	MAX_REBUILDS_PER_FRAME,
	fillMap,
	heightArrow,
	kingdomLabel,
	mapRotation,
	minimapKingdom,
	minimapTagRect,
	toMap,
	type MapWorld,
} from './minimap-model';

/** On-screen diameter, CSS px. */
const SIZE = 160;
const RADIUS = SIZE / 2;
/** A clamped dot sits this far inside the rim so it stays whole. */
const RIM_INSET = 7;
const DOT_RADIUS = 5;
const REDRAW_MS = 100;

export type MinimapPlayer = { position: readonly [number, number, number] };
export type MinimapOther = { x: number; y: number; z: number; skin: string };
type Placed = ReturnType<typeof minimapKingdom>;

export class Minimap {
	readonly canvas: HTMLCanvasElement;
	private readonly ctx: CanvasRenderingContext2D | null;
	private readonly terrain: HTMLCanvasElement;
	private readonly terrainCtx: CanvasRenderingContext2D | null;
	private readonly image: ImageData | null;
	private readonly cache = new ColumnCache();
	private readonly dpr: number;
	private lastDraw = -Infinity;

	constructor(app: HTMLElement, private readonly colorTable: Uint8Array, private readonly wraps = false) {
		this.dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
		this.canvas = document.createElement('canvas');
		this.canvas.id = 'minimap';
		this.canvas.width = Math.round(SIZE * this.dpr);
		this.canvas.height = Math.round(SIZE * this.dpr);
		this.ctx = this.canvas.getContext('2d');
		this.terrain = document.createElement('canvas');
		this.terrain.width = MAP_CELLS;
		this.terrain.height = MAP_CELLS;
		this.terrainCtx = this.terrain.getContext('2d');
		this.image = this.terrainCtx ? this.terrainCtx.createImageData(MAP_CELLS, MAP_CELLS) : null;
		app.appendChild(this.canvas);
	}

	/** Call every frame; redraws at 10 Hz. `yaw` is the camera's. */
	update(
		now: number,
		world: MapWorld,
		player: MinimapPlayer,
		yaw: number,
		others: readonly MinimapOther[],
		tags: readonly GeoTag[] = [],
		kingdoms: readonly Kingdom[] = [],
	): void {
		if (now - this.lastDraw < REDRAW_MS) return;
		this.lastDraw = now;
		const ctx = this.ctx;
		if (!ctx || !this.terrainCtx || !this.image) return;
		const [px, py, pz] = player.position;

		fillMap(this.image.data, world, px, pz, this.cache, this.colorTable, MAX_REBUILDS_PER_FRAME);
		this.terrainCtx.putImageData(this.image, 0, 0);

		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		ctx.clearRect(0, 0, SIZE, SIZE);
		ctx.save();
		ctx.beginPath();
		ctx.arc(RADIUS, RADIUS, RADIUS, 0, Math.PI * 2);
		ctx.clip();
		ctx.translate(RADIUS, RADIUS);
		ctx.save();
		ctx.rotate(mapRotation(yaw));
		ctx.imageSmoothingEnabled = false;
		// The player's point inside the image: its centre cell plus the fraction within the block.
		const cell = RADIUS / MAP_RADIUS_BLOCKS;
		const fx = px - Math.floor(px);
		const fz = pz - Math.floor(pz);
		ctx.drawImage(
			this.terrain,
			-(MAP_RADIUS_BLOCKS + fx) * cell,
			-(MAP_RADIUS_BLOCKS + fz) * cell,
			MAP_CELLS * cell,
			MAP_CELLS * cell,
		);
		// Geotags: inside the same clipped, rotated frame as the terrain, so they turn with it and the circle clips them.
		this.drawTags(ctx, px, pz, tags);
		// Kingdoms above the geotags and below the players (kingdoms spec §6.6): the footprints turn with the
		// terrain; the labels are drawn after the rotation is undone, so they stay upright, still clipped.
		const placed = kingdoms.map((k) => minimapKingdom(k.box, px, pz, yaw, this.wraps, RADIUS / MAP_RADIUS_BLOCKS));
		this.drawKingdoms(ctx, kingdoms, placed);
		ctx.restore();
		this.drawKingdomLabels(ctx, kingdoms, placed);
		ctx.restore();

		ctx.save();
		ctx.translate(RADIUS, RADIUS);
		for (const o of others) this.drawDot(ctx, px, py, pz, yaw, o);
		this.drawSelf(ctx);
		ctx.restore();
	}

	/** Visible geotags as footprints (docs/geotags.md): a solid chip, or an outline plus a faint fill when large. No label. */
	private drawTags(ctx: CanvasRenderingContext2D, px: number, pz: number, tags: readonly GeoTag[]): void {
		const cell = RADIUS / MAP_RADIUS_BLOCKS;
		for (const t of tags) {
			const r = minimapTagRect(t.box, px, pz, this.wraps, cell);
			if (!r) continue;
			const color = tagColor(t.type);
			ctx.fillStyle = color;
			ctx.globalAlpha = r.large ? 0.18 : 0.85;
			ctx.fillRect(r.x, r.y, r.w, r.h);
			ctx.globalAlpha = 1;
			ctx.lineWidth = 1;
			ctx.strokeStyle = r.large ? color : 'rgba(0, 0, 0, 0.6)';
			ctx.strokeRect(r.x + 0.5, r.y + 0.5, Math.max(0, r.w - 1), Math.max(0, r.h - 1));
		}
	}

	/** Kingdom footprints in the rotated frame: an outline in the owner's colour plus a faint fill. */
	private drawKingdoms(ctx: CanvasRenderingContext2D, kingdoms: readonly Kingdom[], placed: readonly Placed[]): void {
		for (let i = 0; i < kingdoms.length; i++) {
			const r = placed[i]?.rect;
			if (!r) continue;
			const color = skinColor(kingdoms[i].skin);
			ctx.fillStyle = color;
			ctx.globalAlpha = 0.2;
			ctx.fillRect(r.x, r.y, r.w, r.h);
			ctx.globalAlpha = 1;
			ctx.lineWidth = 1.5;
			ctx.strokeStyle = color;
			ctx.strokeRect(r.x + 0.75, r.y + 0.75, Math.max(0, r.w - 1.5), Math.max(0, r.h - 1.5));
		}
	}

	/** "Kingdom of {name}", small and upright at each kingdom's centre (the frame is translated, not rotated). */
	private drawKingdomLabels(ctx: CanvasRenderingContext2D, kingdoms: readonly Kingdom[], placed: readonly Placed[]): void {
		ctx.font = 'bold 9px sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		for (let i = 0; i < kingdoms.length; i++) {
			const at = placed[i]?.label;
			if (!at) continue;
			const text = kingdomLabel(kingdoms[i].name);
			ctx.lineWidth = 3;
			ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
			ctx.strokeText(text, at.x, at.y);
			ctx.fillStyle = '#FFFFFF';
			ctx.fillText(text, at.x, at.y);
		}
	}

	remove(): void {
		this.canvas.remove();
	}

	private drawDot(
		ctx: CanvasRenderingContext2D,
		px: number,
		py: number,
		pz: number,
		yaw: number,
		o: MinimapOther,
	): void {
		const ox = nearImageX(o.x, px, this.wraps); // planet §A3: a friend across the seam is near, not 510 blocks away
		const p = toMap(px, pz, yaw, ox, o.z, MAP_RADIUS_BLOCKS, RADIUS);
		let { x, y } = p;
		if (p.clamped) {
			const k = (RADIUS - RIM_INSET) / RADIUS;
			x *= k;
			y *= k;
		}
		ctx.beginPath();
		ctx.arc(x, y, DOT_RADIUS, 0, Math.PI * 2);
		ctx.fillStyle = skinColor(o.skin);
		ctx.fill();
		ctx.lineWidth = 2;
		ctx.strokeStyle = '#FFFFFF';
		ctx.stroke();
		const arrow = heightArrow(o.y - py);
		if (arrow) {
			ctx.font = 'bold 10px sans-serif';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			// Beside the dot, toward the centre, so a rim dot's arrow stays on the map.
			const side = x > 0 ? -1 : 1;
			ctx.lineWidth = 3;
			ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
			ctx.strokeText(arrow, x + side * (DOT_RADIUS + 6), y);
			ctx.fillStyle = '#FFFFFF';
			ctx.fillText(arrow, x + side * (DOT_RADIUS + 6), y);
		}
	}

	/** A white arrow at the centre, pointing up: the map is forward-up. */
	private drawSelf(ctx: CanvasRenderingContext2D): void {
		ctx.beginPath();
		ctx.moveTo(0, -8);
		ctx.lineTo(6, 6);
		ctx.lineTo(0, 3);
		ctx.lineTo(-6, 6);
		ctx.closePath();
		ctx.fillStyle = '#FFFFFF';
		ctx.fill();
		ctx.lineWidth = 1.5;
		ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
		ctx.stroke();
	}
}
