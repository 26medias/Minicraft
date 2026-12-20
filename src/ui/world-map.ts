// The full-screen world map (docs/map.md), opened with M: drag to move, scroll to zoom, M or Esc to
// close. North is up. The picture is WorldMapImage (what this session has seen); the maths is in
// world-map-model.ts.
import { skinColor } from '../data/skins.data';
import type { ModMarker } from '../mods/types';
import type { GeoTag, Kingdom } from '../net/protocol';
import { tagColor } from './geotag-style';
import { WORLD_CHUNKS_X, WORLD_CHUNKS_Z } from '../engine/world/coords';
import { paintPreview } from './skin-preview';
import {
	MAP_H,
	MAP_W,
	type MapView,
	WorldMapImage,
	headingOnMap,
	kingdomLabels,
	kingdomOnScreen,
	openingView,
	panBy,
	placeLabels,
	type ScreenRect,
	screenToWorld,
	showTagLabel,
	tagOnScreen,
	worldToScreen,
	zoomAt,
	clampView,
} from './world-map-model';

export type MapMe = { x: number; z: number; yaw: number };
export type MapMarker = { id: number; name: string; skin: string; x: number; z: number; bot: boolean };

/** A mod marker's label is cut to this many characters (siege spec B §4). */
export const MOD_MARKER_LABEL_MAX = 24;
const MOD_MARKER_SIZE = 14;
const MOD_MARKER_FALLBACK = '#ffffff';
const MOD_LABEL_FONT = '600 13px sans-serif';
const MOD_LABEL_H = 18;
const MOD_LABEL_PAD = 5;
const MOD_LABEL_GAP = 6;

/** The label as drawn: cut at 24 characters. */
export function modMarkerLabel(label: string): string {
	return label.length > MOD_MARKER_LABEL_MAX ? label.slice(0, MOD_MARKER_LABEL_MAX) : label;
}

/** A '#rrggbb' colour, or white. */
export function modMarkerColor(color: string): string {
	return /^#[0-9a-fA-F]{6}$/.test(color) ? color : MOD_MARKER_FALLBACK;
}

/** One marker ready to draw: its square's centre on screen, its colour, and its label with the pill behind it (null = skipped, it would overlap one already placed). */
export type ModMarkerDraw = { x: number; y: number; color: string; label: string; pill: ScreenRect | null };

/**
 * Where the pack markers go on a w × h screen: those whose square is on screen, in order, each with its label unless the label's
 * pill would overlap one already kept (`placeLabels`; a skipped label does not block later ones; the square is always drawn).
 * `measure` is the text width in px at the label font.
 */
export function layoutModMarkers(
	view: MapView,
	w: number,
	h: number,
	markers: readonly ModMarker[],
	measure: (text: string) => number,
): ModMarkerDraw[] {
	const out: ModMarkerDraw[] = [];
	const pills: ScreenRect[] = [];
	const pillOwner: number[] = [];
	const half = MOD_MARKER_SIZE / 2 + 3;
	for (const m of markers) {
		const p = worldToScreen(view, w, h, m.x, m.z);
		const x = Math.round(p.x), y = Math.round(p.y);
		if (x < -half || x > w + half || y < -half || y > h + half) continue;
		const label = modMarkerLabel(m.label);
		let pill: ScreenRect | null = null;
		if (label !== '') {
			const tw = measure(label);
			pill = { x: x - tw / 2 - MOD_LABEL_PAD, y: y + half + MOD_LABEL_GAP - 2, w: tw + 2 * MOD_LABEL_PAD, h: MOD_LABEL_H };
			pills.push(pill);
			pillOwner.push(out.length);
		}
		out.push({ x, y, color: modMarkerColor(m.color), label, pill });
	}
	const shown = placeLabels(pills);
	pillOwner.forEach((o, i) => { if (!shown[i]) out[o].pill = null; });
	return out;
}

/** A pack marker in the style of a friend dot: a colour square with a dark rim, and the name in a dark pill below it. */
export function drawModMarker(ctx: CanvasRenderingContext2D, m: ModMarkerDraw): void {
	const size = MOD_MARKER_SIZE;
	ctx.save();
	ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
	ctx.fillRect(m.x - size / 2 - 3, m.y - size / 2 - 3, size + 6, size + 6);
	ctx.fillStyle = m.color;
	ctx.fillRect(m.x - size / 2, m.y - size / 2, size, size);
	if (m.pill) {
		ctx.font = MOD_LABEL_FONT;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
		ctx.fillRect(m.pill.x, m.pill.y, m.pill.w, m.pill.h);
		ctx.fillStyle = '#FFFFFF';
		ctx.fillText(m.label, m.pill.x + m.pill.w / 2, m.pill.y + m.pill.h / 2 + 1);
	}
	ctx.restore();
}

/** One wheel notch (deltaY 100) zooms by this factor. */
const WHEEL_ZOOM = 1.25;
const BUTTON_ZOOM = 1.6;
const KEY_PAN_PX = 60;

export class WorldMap {
	private readonly root: HTMLDivElement;
	private readonly canvas: HTMLCanvasElement;
	private readonly ctx: CanvasRenderingContext2D | null;
	private readonly terrain: HTMLCanvasElement;
	private readonly terrainCtx: CanvasRenderingContext2D | null;
	private readonly coords: HTMLDivElement;
	private readonly progress: HTMLDivElement;
	private readonly faces = new Map<string, HTMLCanvasElement>();
	private view: MapView = { cx: MAP_W / 2, cz: MAP_H / 2, scale: 1 };
	private uploaded = -1;
	private drag: { id: number; x: number; y: number } | null = null;
	private open_ = false;
	private me: MapMe = { x: 0, z: 0, yaw: 0 };
	/** M or Esc (or the ✕): main.ts closes the screen and takes the mouse back. */
	onClose: (() => void) | null = null;

	constructor(app: HTMLElement, private readonly image: WorldMapImage, title: string) {
		this.root = document.createElement('div');
		this.root.id = 'world-map';
		this.root.classList.add('hidden');
		this.canvas = document.createElement('canvas');
		this.canvas.className = 'world-map-canvas';
		this.ctx = this.canvas.getContext('2d');
		this.terrain = document.createElement('canvas');
		this.terrain.width = MAP_W;
		this.terrain.height = MAP_H;
		this.terrainCtx = this.terrain.getContext('2d');

		const head = document.createElement('div');
		head.className = 'world-map-head';
		const name = document.createElement('div');
		name.className = 'world-map-title';
		name.textContent = title;
		this.coords = document.createElement('div');
		this.coords.className = 'world-map-coords';
		head.append(name, this.coords);

		const compass = document.createElement('div');
		compass.className = 'world-map-compass';
		compass.innerHTML = '<span>N</span>▲';

		const tools = document.createElement('div');
		tools.className = 'world-map-tools';
		const tool = (id: string, text: string, title: string, f: () => void) => {
			const b = document.createElement('button');
			b.id = id;
			b.textContent = text;
			b.title = title;
			b.onclick = (e) => {
				e.stopPropagation();
				f();
			};
			tools.appendChild(b);
		};
		tool('world-map-in', '+', 'Zoom in', () => this.zoomCentre(BUTTON_ZOOM));
		tool('world-map-out', '−', 'Zoom out', () => this.zoomCentre(1 / BUTTON_ZOOM));
		tool('world-map-me', '◎', 'Back to me', () => this.centreOnMe());
		tool('world-map-close', '✕', 'Close the map', () => this.onClose?.());

		this.progress = document.createElement('div');
		this.progress.className = 'world-map-progress';

		const hint = document.createElement('div');
		hint.className = 'world-map-hint';
		hint.textContent = app.classList.contains('touch') ? 'Drag to move · Tap + or − to zoom' : 'Drag to move · Scroll to zoom · M to close';

		this.root.append(this.canvas, head, compass, tools, this.progress, hint);
		app.appendChild(this.root);
		this.wireInput();
	}

	get isOpen(): boolean {
		return this.open_;
	}

	/** Opens centred on the player. */
	open(me: MapMe): void {
		this.open_ = true;
		this.me = me;
		this.root.classList.remove('hidden');
		this.resize();
		this.view = openingView(me.x, me.z, this.w(), this.h());
		this.coords.textContent = '';
	}

	close(): void {
		this.open_ = false;
		this.drag = null;
		this.root.classList.add('hidden');
	}

	/** DEV/tests: the current view. */
	viewState(): MapView {
		return { ...this.view };
	}

	/** Every frame while open: the terrain if it changed, then the geotags, the kingdoms, the packs' markers, then the friends and me. */
	draw(me: MapMe, others: readonly MapMarker[], tags: readonly GeoTag[] = [], kingdoms: readonly Kingdom[] = [], modMarkers: readonly ModMarker[] = []): void {
		if (!this.open_ || !this.ctx) return;
		this.me = me;
		this.resize();
		if (this.uploaded !== this.image.version && this.terrainCtx) {
			this.terrainCtx.putImageData(new ImageData(this.image.rgba, MAP_W, MAP_H), 0, 0);
			this.uploaded = this.image.version;
		}
		const ctx = this.ctx;
		const dpr = this.dpr();
		const w = this.w(), h = this.h();
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = '#0b0d10';
		ctx.fillRect(0, 0, w, h);

		const o = worldToScreen(this.view, w, h, 0, 0);
		const s = this.view.scale;
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(this.terrain, o.x, o.y, MAP_W * s, MAP_H * s);
		// Chunk lines once a chunk is big enough on screen to tell apart.
		if (s >= 6) {
			ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
			ctx.lineWidth = 1;
			ctx.beginPath();
			for (let x = 16; x < MAP_W; x += 16) {
				ctx.moveTo(Math.round(o.x + x * s) + 0.5, o.y);
				ctx.lineTo(Math.round(o.x + x * s) + 0.5, o.y + MAP_H * s);
			}
			for (let z = 16; z < MAP_H; z += 16) {
				ctx.moveTo(o.x, Math.round(o.y + z * s) + 0.5);
				ctx.lineTo(o.x + MAP_W * s, Math.round(o.y + z * s) + 0.5);
			}
			ctx.stroke();
		}
		// The edge of the world.
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
		ctx.lineWidth = 2;
		ctx.strokeRect(o.x, o.y, MAP_W * s, MAP_H * s);

		for (const t of tags) this.drawTag(ctx, t);
		this.drawKingdoms(ctx, kingdoms);
		if (modMarkers.length > 0) {
			ctx.font = MOD_LABEL_FONT;
			for (const d of layoutModMarkers(this.view, w, h, modMarkers, (t) => ctx.measureText(t).width)) drawModMarker(ctx, d);
		}
		for (const m of others) this.drawFriend(ctx, m);
		this.drawMe(ctx);
		const done = this.image.generatedCount;
		const total = WORLD_CHUNKS_X * WORLD_CHUNKS_Z;
		this.progress.textContent = done < total ? `Drawing the whole world… ${Math.floor((done * 100) / total)} %` : '';
	}

	// ── input ──

	private wireInput(): void {
		const c = this.canvas;
		c.addEventListener('pointerdown', (e) => {
			if (e.button !== 0) return;
			this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
			c.setPointerCapture(e.pointerId);
			c.classList.add('dragging');
		});
		c.addEventListener('pointermove', (e) => {
			this.setHover(e.clientX, e.clientY);
			if (!this.drag || this.drag.id !== e.pointerId) return;
			this.view = panBy(this.view, this.w(), this.h(), e.clientX - this.drag.x, e.clientY - this.drag.y);
			this.drag.x = e.clientX;
			this.drag.y = e.clientY;
		});
		const end = (e: PointerEvent) => {
			if (this.drag?.id !== e.pointerId) return;
			this.drag = null;
			c.classList.remove('dragging');
		};
		c.addEventListener('pointerup', end);
		c.addEventListener('pointercancel', end);
		c.addEventListener('pointerleave', () => {
			this.coords.textContent = '';
		});
		c.addEventListener(
			'wheel',
			(e) => {
				e.preventDefault();
				// Trackpads send small deltas: the factor follows the delta, so one notch = WHEEL_ZOOM.
				const factor = Math.pow(WHEEL_ZOOM, -e.deltaY / 100);
				this.view = zoomAt(this.view, this.w(), this.h(), factor, e.clientX, e.clientY);
				this.setHover(e.clientX, e.clientY);
			},
			{ passive: false },
		);
		c.addEventListener('dblclick', (e) => {
			this.view = zoomAt(this.view, this.w(), this.h(), 2, e.clientX, e.clientY);
		});
		window.addEventListener('keydown', (e) => {
			if (!this.open_) return;
			if (e.code === 'Escape') {
				e.preventDefault();
				this.onClose?.();
			} else if (e.code === 'Equal' || e.code === 'NumpadAdd') {
				this.zoomCentre(BUTTON_ZOOM);
			} else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
				this.zoomCentre(1 / BUTTON_ZOOM);
			} else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
				e.preventDefault();
				const dx = e.code === 'ArrowLeft' ? KEY_PAN_PX : e.code === 'ArrowRight' ? -KEY_PAN_PX : 0;
				const dy = e.code === 'ArrowUp' ? KEY_PAN_PX : e.code === 'ArrowDown' ? -KEY_PAN_PX : 0;
				this.view = panBy(this.view, this.w(), this.h(), dx, dy);
			}
		});
	}

	private zoomCentre(factor: number): void {
		this.view = zoomAt(this.view, this.w(), this.h(), factor, this.w() / 2, this.h() / 2);
	}

	private centreOnMe(): void {
		this.view = clampView({ cx: this.me.x, cz: this.me.z, scale: Math.max(this.view.scale, 4) }, this.w(), this.h());
	}

	private setHover(sx: number, sy: number): void {
		const p = screenToWorld(this.view, this.w(), this.h(), sx, sy);
		const x = Math.floor(p.x), z = Math.floor(p.z);
		const inside = x >= 0 && z >= 0 && x < MAP_W && z < MAP_H;
		this.coords.textContent = inside ? `X ${x} · Z ${z}` : '';
	}

	// ── markers ──

	/** A visible geotag's footprint (each half of a seam box), a label when zoomed in. No tooltip. */
	private drawTag(ctx: CanvasRenderingContext2D, t: GeoTag): void {
		const s = tagOnScreen(this.view, this.w(), this.h(), t.box);
		if (!s) return;
		const color = tagColor(t.type);
		for (const r of s.rects) {
			ctx.fillStyle = color;
			ctx.globalAlpha = s.large ? 0.18 : 0.8;
			ctx.fillRect(r.x, r.y, r.w, r.h);
			ctx.globalAlpha = 1;
			ctx.lineWidth = s.large ? 2 : 1;
			ctx.strokeStyle = s.large ? color : 'rgba(0, 0, 0, 0.7)';
			ctx.strokeRect(r.x + 0.5, r.y + 0.5, Math.max(0, r.w - 1), Math.max(0, r.h - 1));
		}
		if (!showTagLabel(this.view.scale, t.label)) return;
		if (s.anchor.x < 0 || s.anchor.x > this.w() || s.anchor.y < 0 || s.anchor.y > this.h()) return;
		ctx.font = '600 12px sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'bottom';
		const tw = ctx.measureText(t.label).width;
		ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
		ctx.fillRect(s.anchor.x - tw / 2 - 4, s.anchor.y - 18, tw + 8, 16);
		ctx.fillStyle = '#FFFFFF';
		ctx.fillText(t.label, s.anchor.x, s.anchor.y - 3);
	}

	/**
	 * Kingdoms (kingdoms spec §6.6): each footprint (both halves of a seam box) in the owner's colour, then the
	 * "Kingdom of {name}" labels at every zoom, a label that would overlap one already drawn skipped. Under the markers.
	 */
	private drawKingdoms(ctx: CanvasRenderingContext2D, kingdoms: readonly Kingdom[]): void {
		if (kingdoms.length === 0) return;
		const w = this.w(), h = this.h();
		for (const k of kingdoms) {
			const s = kingdomOnScreen(this.view, w, h, k.box);
			if (!s) continue;
			const color = skinColor(k.skin);
			for (const r of s.rects) {
				ctx.fillStyle = color;
				ctx.globalAlpha = 0.25;
				ctx.fillRect(r.x, r.y, r.w, r.h);
				ctx.globalAlpha = 1;
				ctx.lineWidth = 2;
				ctx.strokeStyle = color;
				ctx.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.w - 2), Math.max(0, r.h - 2));
			}
		}
		ctx.font = '600 12px sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		for (const l of kingdomLabels(this.view, w, h, kingdoms, (t) => ctx.measureText(t).width)) {
			ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
			ctx.fillRect(l.rect.x, l.rect.y, l.rect.w, l.rect.h);
			ctx.fillStyle = '#FFFFFF';
			ctx.fillText(l.text, l.x, l.y + 1);
		}
	}

	private drawMe(ctx: CanvasRenderingContext2D): void {
		const p = worldToScreen(this.view, this.w(), this.h(), this.me.x, this.me.z);
		const pulse = 10 + 4 * Math.sin(performance.now() / 300);
		ctx.save();
		ctx.translate(p.x, p.y);
		ctx.beginPath();
		ctx.arc(0, 0, pulse, 0, Math.PI * 2);
		ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
		ctx.fill();
		ctx.rotate(headingOnMap(this.me.yaw));
		ctx.beginPath();
		ctx.moveTo(0, -11);
		ctx.lineTo(8, 8);
		ctx.lineTo(0, 4);
		ctx.lineTo(-8, 8);
		ctx.closePath();
		ctx.fillStyle = '#FFFFFF';
		ctx.fill();
		ctx.lineWidth = 2;
		ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
		ctx.stroke();
		ctx.restore();
	}

	private drawFriend(ctx: CanvasRenderingContext2D, m: MapMarker): void {
		const p = worldToScreen(this.view, this.w(), this.h(), m.x, m.z);
		const size = 22;
		const color = skinColor(m.skin);
		ctx.save();
		ctx.translate(Math.round(p.x), Math.round(p.y));
		ctx.fillStyle = color;
		ctx.fillRect(-size / 2 - 3, -size / 2 - 3, size + 6, size + 6);
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(this.face(m.skin), -size / 2, -size / 2, size, size);
		const label = m.bot ? `🤖 ${m.name}` : m.name;
		ctx.font = '600 13px sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		const tw = ctx.measureText(label).width;
		ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
		ctx.fillRect(-tw / 2 - 5, size / 2 + 6, tw + 10, 18);
		ctx.fillStyle = '#FFFFFF';
		ctx.fillText(label, 0, size / 2 + 8);
		ctx.restore();
	}

	private face(skin: string): HTMLCanvasElement {
		let c = this.faces.get(skin);
		if (!c) {
			c = document.createElement('canvas');
			paintPreview(c, skin, 'face');
			this.faces.set(skin, c);
		}
		return c;
	}

	// ── size ──

	private dpr(): number {
		return Math.max(1, Math.min(3, window.devicePixelRatio || 1));
	}

	private w(): number {
		return this.root.clientWidth || window.innerWidth;
	}

	private h(): number {
		return this.root.clientHeight || window.innerHeight;
	}

	private resize(): void {
		const dpr = this.dpr();
		const w = Math.round(this.w() * dpr), h = Math.round(this.h() * dpr);
		if (this.canvas.width !== w || this.canvas.height !== h) {
			this.canvas.width = w;
			this.canvas.height = h;
		}
	}
}
