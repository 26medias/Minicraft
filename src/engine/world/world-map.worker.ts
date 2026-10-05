// Builds the whole-world map estimate off the main thread (spec §C3). One message in, one out (buffer transferred).
// Import closure must stay free of THREE, DOM and import.meta, like chunk.worker.ts.
import { buildEstimate } from './world-map';
import { columnFor } from './v3/columns';

export type MapJob = { token: number; seed: number; gen: 3 | 4; table: Uint8Array };
export type MapReply = { token: number; rgba: Uint8Array };

/** The worker's whole job, exported so a test can run it without a Worker. */
export function handleMapMessage(data: MapJob, post: (reply: MapReply, transfer: ArrayBuffer[]) => void): void {
	const { token, seed, gen, table } = data;
	const m = buildEstimate(seed, table, (s, x, z) => columnFor(gen, s, x, z));
	post({ token, rgba: m.rgba }, [m.rgba.buffer as ArrayBuffer]);
}

if (typeof self !== 'undefined' && 'postMessage' in self && typeof window === 'undefined') {
	self.onmessage = (e: MessageEvent<MapJob>) => handleMapMessage(e.data, (reply, transfer) => (self as unknown as Worker).postMessage(reply, transfer));
}
