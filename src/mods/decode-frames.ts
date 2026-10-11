/**
 * The browser's decode path for `mod` frames, with a recorder as the draw target (spec C section 8, C3a). It takes the frames the host sent
 * (`{ n, to?, ev }`), decodes the events with the strict decoder of `mod-wire`, and replays them on a `PortRecorder`, so a test can read what
 * the browser would have drawn, played and shown. The real link (MpModLink) replays the same events on the real renderer instead.
 *
 * - Ids: the host numbers its mobs; the recorder gives its own ids. A map joins them. A `mm`, `mh` or `mr` for a host id with no earlier `ms`
 *   (or one the pack lacks, or one cleared by `mc`) records nothing.
 * - Keys on the wire are pack-relative. The decoder adds the pack: a crack key `k` is `mod:<pack>:k`, a crack prefix `p` is `mod:<pack>:p`, a
 *   marker key `k` is `<pack>:k` (the same names the ports take).
 * - Who it is for: a frame with `to` is for that roster id. With `forPlayer`, a frame for someone else is ignored and the viewer's HUD is
 *   `hudOf(0)`; without it nothing is filtered, each player's HUD is kept under his id, and a sound keeps its `to`.
 * - Toasts, gives and the lost note are not ports: they are in `extras`.
 *
 * Imported by tests only; the game never imports it.
 */
import { decodeEvents } from '../net/mod-wire';
import { createPortRecorder, type PortRecorder } from './port-recorder';
import type { PackDef } from './types';

export type DecodedFrames = PortRecorder & {
	extras: {
		toasts: { text: string; merge?: string }[];
		gives: { item: string; count: number; hotbar: boolean }[];
		lost: string[];
	};
};

export function decodeFrames(frames: readonly { n: number; to?: number; ev: unknown[] }[], pack: PackDef, forPlayer?: number): DecodedFrames {
	const r = createPortRecorder({ packs: [pack], boxCap: Number.MAX_SAFE_INTEGER });
	const extras: DecodedFrames['extras'] = { toasts: [], gives: [], lost: [] };
	const ids = new Map<number, number>();
	const name = pack.name;
	for (const frame of frames) {
		if (forPlayer !== undefined && frame.to !== undefined && frame.to !== forPlayer) continue;
		const viewer = forPlayer !== undefined ? 0 : frame.to ?? 0;
		for (const e of decodeEvents(frame.ev)) {
			switch (e.c) {
				case 'ms': {
					if (!pack.mobModels.some((m) => m.name === e.model)) break;
					const id = r.ports.mobs.spawn(name, e.model, e.x, e.y, e.z, e.yaw, e.tint ?? undefined);
					if (id >= 0) ids.set(e.id, id);
					break;
				}
				case 'mm': { const id = ids.get(e.id); if (id !== undefined) r.ports.mobs.move(id, e.x, e.y, e.z, e.yaw); break; }
				case 'mh': { const id = ids.get(e.id); if (id !== undefined) r.ports.mobs.hurt(id); break; }
				case 'mr': {
					const id = ids.get(e.id);
					if (id === undefined) break;
					ids.delete(e.id);
					r.ports.mobs.remove(id, e.how === 1 ? 'puff' : 'silent');
					break;
				}
				case 'mc': ids.clear(); r.ports.mobs.clear(name); break;
				case 'fs': r.ports.fx.shot(name, { x: e.from[0], y: e.from[1], z: e.from[2] }, { x: e.to[0], y: e.to[1], z: e.to[2] }, e.arc !== 0 ? { speed: e.speed, look: e.look, arc: e.arc } : { speed: e.speed, look: e.look }); break;
				case 'fp': r.ports.fx.puff(e.x, e.y, e.z, { color: e.color, n: e.n }); break;
				case 'fb': r.ports.fx.blast(e.x, e.y, e.z, e.radius); break;
				case 'fc': r.ports.fx.cracks(`mod:${name}:${e.key}`, e.cells === null ? null : e.cells.map((c) => ({ x: c[0], y: c[1], z: c[2] })), e.stage); break;
				case 'fk': r.ports.fx.clearCracks(`mod:${name}:${e.prefix}`); break;
				case 'mk': r.markers.set(`${name}:${e.key}`, e.marker); break;
				case 'sd': {
					const at = e.at === null ? null : { x: e.at[0], y: e.at[1], z: e.at[2] };
					if (forPlayer === undefined && frame.to !== undefined) r.ports.sound.play(name, e.name, at, e.gain, frame.to);
					else r.ports.sound.play(name, e.name, at, e.gain);
					break;
				}
				case 'hl': r.hud.row!.line(name, e.row, e.text, { ...(e.color !== null ? { color: e.color } : {}), ...(e.big ? { big: true } : {}) }, viewer); break;
				case 'hb': r.hud.row!.bar(name, e.row, e.fraction, e.color !== null ? { color: e.color } : {}, viewer); break;
				case 'hc': r.hud.clearPlayer!(name, viewer); break;
				case 'to': extras.toasts.push(e.merge === null ? { text: e.text } : { text: e.text, merge: e.merge }); break;
				case 'gv': extras.gives.push({ item: e.item, count: e.count, hotbar: e.hotbar }); break;
				case 'lo': extras.lost.push(e.note); break;
			}
		}
	}
	return { ...r, extras };
}
