// The whole-world map's generator (docs/map.md): one request, then one message per chunk.
import { generatedColumns, groupEdits, type MapGenRequest } from './world-map-gen';

self.onmessage = (ev: MessageEvent<MapGenRequest>) => {
	const { seed, genVersion, height, order, edits } = ev.data;
	const grouped = edits ? groupEdits(edits) : undefined;
	for (const [cx, cz] of order) {
		const c = generatedColumns(seed, genVersion, height, cx, cz, grouped);
		(self as unknown as Worker).postMessage(c, [c.top.buffer, c.floor.buffer, c.topY.buffer]);
	}
	(self as unknown as Worker).postMessage({ done: true });
};
