import { AIR } from '../data/blocks.data';
import type { LoadedAtlas } from '../engine/render/atlas';
import type { Picture } from './craft-model';

/** Paints a picture (a block's north face or a named atlas tile) as the background of `el`, `px` pixels wide. A blank picture clears it. */
export function paintPicture(el: HTMLElement, atlas: LoadedAtlas, p: Picture, px: number): void {
	const rect = p.kind === 'block' ? (p.id === AIR ? null : atlas.tileRect(p.id, 'nz')) : atlas.tileRectByName(p.name);
	if (!rect) {
		el.style.backgroundImage = '';
		return;
	}
	const scale = px / atlas.tileSize;
	el.style.backgroundImage = `url(${atlas.pngUrl})`;
	el.style.backgroundSize = `${atlas.size * scale}px ${atlas.size * scale}px`;
	el.style.backgroundPosition = `-${rect.u * scale}px -${rect.v * scale}px`;
}
