/**
 * The parity script for geotags (the e2e leg `geotags`, test/e2e-geotags.ts, is its arbiter): one scripted conversation
 * between two bots through the port, run once against the fake (vitest, test/fake-tags.test.ts) and once against a real
 * `mcserver` through `realPort`. Both must produce exactly `TAG_TRANSCRIPT`, so the fake cannot drift from the server
 * and SDK. Times and ids are normalised (ids by order of first appearance); everything the spec fixes is kept.
 */
import type { GeoTag } from 'minicraft-bot';
import { tagErrorCode } from '../src/port.js';
import type { Port } from '../src/port.js';

const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v);

async function until(ok: () => boolean, ms = 4000): Promise<boolean> {
	const end = Date.now() + ms;
	while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 25));
	return ok();
}

/** `a` is the tagger (named "Robo"), `b` another bot ("Intruder"); both are connected to one world. */
export async function runTagScript(a: Port, b: Port): Promise<string[]> {
	const out: string[] = [];
	const ids = new Map<number, string>();
	const n = (id: number) => ids.get(id) ?? (ids.set(id, `#${ids.size + 1}`), ids.get(id)!);
	const data = (t: GeoTag) => sorted(Array.isArray(t.data.refs) ? { ...t.data, refs: (t.data.refs as number[]).map(n) } : t.data);
	const show = (t: GeoTag) => `${n(t.id)} ${t.type} ${t.key || '-'} [${t.box.join(',')}] ${t.visible ? 'visible' : 'invisible'} "${t.label}" r${t.rev} ${t.tagger} ${JSON.stringify(data(t))}`;
	const list = (ts: GeoTag[]) => ts.map((t) => n(t.id)).join(' ') || '(none)';
	const code = (p: Promise<unknown>) => p.then(() => 'accepted', tagErrorCode);
	const ga = a.world.geotags!, gb = b.world.geotags!;
	await Promise.all([ga.ready, gb.ready]);

	const road = { type: 'road', key: 'p/road', box: [10, 60, 10, 14, 60, 10] as [number, number, number, number, number, number], data: { segment: 'h0-0', dir: 'e', half: 2 } };
	const t1 = await a.body.tag(road);
	out.push(`create ${show(t1)}`);
	const same = await a.body.tag(road);
	out.push(`same key again: same id ${same.id === t1.id}, rev ${same.rev}`);
	const t1b = await a.body.tag({ ...road, data: { ...road.data, half: 3 } });
	out.push(`same key, new data: ${show(t1b)}`);
	const t2 = await a.body.tag({ type: 'building', key: 'p/hall', box: [505, 60, 20, 6, 62, 24], visible: true, label: 'Town Hall', data: { refs: [t1.id] } });
	out.push(`seam box ${show(t2)}`);
	const t1c = await a.body.updateTag(t1.id, { visible: true });
	out.push(`update visible: ${show(t1c)}`);

	out.push(`query type road: ${list(ga.query({ type: 'road' }))}`);
	out.push(`query key prefix p/: ${list(ga.query({ keyPrefix: 'p/' }))}`);
	out.push(`query key p/hall: ${list(ga.query({ key: 'p/hall' }))}`);
	out.push(`query visible false: ${list(ga.query({ visible: false }))}`);
	out.push(`query tagger robo: ${list(ga.query({ tagger: 'robo' }))}`);
	out.push(`query tagger Robo: ${list(ga.query({ tagger: 'Robo' }))}`); // the filter is a NameKey, compared exactly
	out.push(`query tagger intruder: ${list(ga.query({ tagger: 'intruder' }))}`);
	out.push(`within a seam box from x 510..2: ${list(ga.query({ within: [510, 0, 22, 2, 100, 22] }))}`);
	out.push(`within x 0..3: ${list(ga.query({ within: [0, 0, 22, 3, 100, 22] }))}`);
	out.push(`within x 200..210: ${list(ga.query({ within: [200, 0, 22, 210, 100, 22] }))}`);
	out.push(`near x 2 r 3 (across the seam): ${list(ga.query({ near: { x: 2, y: 61, z: 22, r: 3 } }))}`);
	out.push(`near x 300 r 5: ${list(ga.query({ near: { x: 300, y: 61, z: 22, r: 5 } }))}`);
	out.push(`referencing ${n(t1.id)}: ${list(ga.referencing(t1.id))}`);
	const near = ga.nearest({ x: 12, y: 60, z: 10 }, { type: 'road' });
	out.push(`nearest road to (12,60,10): ${near ? n(near.id) : '(none)'}`);
	out.push(`get a missing id: ${ga.get(999_999) === null}`);

	const bad = { type: 'road', box: [1, 60, 1, 3, 60, 1] as [number, number, number, number, number, number] };
	out.push(`bad type: ${await code(a.body.tag({ ...bad, type: 'Road' }))}`);
	out.push(`bad key: ${await code(a.body.tag({ ...bad, key: 'a b' }))}`);
	out.push(`bad label: ${await code(a.body.tag({ ...bad, label: 'smile \u{1F600}' }))}`);
	out.push(`bad data: ${await code(a.body.tag({ ...bad, data: [] as unknown as Record<string, unknown> }))}`);
	out.push(`bad box (fraction): ${await code(a.body.tag({ ...bad, box: [1, 60, 1, 3.5, 60, 1] }))}`);
	out.push(`bad box (x span 300): ${await code(a.body.tag({ ...bad, box: [1, 60, 1, 300, 60, 1] }))}`);
	out.push(`bad box (above the world): ${await code(a.body.tag({ ...bad, box: [1, 400, 1, 3, 400, 1] }))}`);

	// The other bot sees them (a tag reaches it after the ack, so wait), and may not touch them.
	out.push(`the other bot sees both: ${await until(() => gb.query({ keyPrefix: 'p/' }).length === 2)}`);
	out.push(`other bot removes ${n(t1.id)}: ${await code(b.body.removeTag(t1.id))}`);
	out.push(`other bot updates ${n(t1.id)}: ${await code(b.body.updateTag(t1.id, { label: 'mine' }))}`);
	out.push(`remove a missing id: ${await code(a.body.removeTag(999_999))}`); // no-such-tag means it is already gone: done
	out.push(`${n(t1.id)} is unchanged for the other bot: ${show(gb.get(t1.id)!)}`);

	const removed: string[] = [];
	const off = gb.on('remove', (t) => removed.push(n(t.id)));
	await a.body.removeTag(t2.id);
	out.push(`removed ${n(t2.id)}: gone for the tagger ${ga.get(t2.id) === null}, the other bot told ${await until(() => removed.length === 1)} (${removed.join(',')})`);
	off();
	out.push(`left after the removal: ${list(ga.query({ keyPrefix: 'p/' }))}`);

	// A box wholly on the east side, seen from x = 1: only a wrap-aware `near` finds it.
	const edge = await a.body.tag({ type: 'building', key: 'e/edge', box: [506, 60, 40, 508, 60, 40] });
	out.push(`near x 1 r 6 (the east-edge box ${n(edge.id)}, across the seam): ${list(ga.query({ near: { x: 1, y: 60, z: 40, r: 6 } }))}`);
	out.push(`near x 1 r 2 (too far): ${list(ga.query({ near: { x: 1, y: 60, z: 40, r: 2 } }))}`);
	out.push(`within x 0..3 (the east-edge box is not there): ${list(ga.query({ within: [0, 0, 40, 3, 100, 40] }))}`);

	// `on('set')` hands over the previous tag too. The other bot must hold r1 first: on a real server its broadcast can trail the tagger's ack.
	await until(() => gb.get(edge.id) !== null);
	const sets: string[] = [];
	const offSet = gb.on('set', (t, prev) => {
		if (t.key === 'e/edge') sets.push(`r${t.rev} prev ${prev ? `r${prev.rev}` : 'none'}`);
	});
	await a.body.updateTag(edge.id, { label: 'Edge' });
	out.push(`the other bot's set callback for the edge box: ${(await until(() => sets.length === 1)) ? sets[0] : 'never'}`);
	offSet();

	// `nearest` ranks by the gap from the box edges to the floored cell, not by the centre; ties go to the lowest id.
	await a.body.tag({ type: 'road', key: 'n/wide', box: [100, 60, 60, 140, 60, 60] });
	await a.body.tag({ type: 'road', key: 'n/point', box: [150, 60, 60, 150, 60, 60] });
	const key = (t: GeoTag | null) => t?.key ?? '(none)';
	out.push(`nearest to (141.9,60,60) of a wide box 1 away and a point box 9 away: ${key(ga.nearest({ x: 141.9, y: 60, z: 60 }, { keyPrefix: 'n/' }))}`);
	out.push(`nearest to (149.9,60,60): ${key(ga.nearest({ x: 149.9, y: 60, z: 60 }, { keyPrefix: 'n/' }))}`);
	await a.body.tag({ type: 'road', key: 't/b', box: [304, 60, 60, 304, 60, 60] });
	await a.body.tag({ type: 'road', key: 't/a', box: [300, 60, 60, 300, 60, 60] });
	out.push(`nearest at (302,60,60), two boxes 2 away (t/b was made first): ${key(ga.nearest({ x: 302, y: 60, z: 60 }, { keyPrefix: 't/' }))}`);

	const many = await a.body.tagMany([1, 2, 3].map((i) => ({ type: 'road', key: `m/${i}`, box: [20 + i, 60, 10, 20 + i, 60, 10] as [number, number, number, number, number, number] })));
	out.push(`tagMany: ${many.length} results, keys in order ${ga.query({ keyPrefix: 'm/' }).map((t) => t.key).join(' ')}`);
	return out;
}

/** What the script must print, on the fake and on the real server. Update only with a spec change. */
export const TAG_TRANSCRIPT: string[] = [
	`create #1 road p/road [10,60,10,14,60,10] invisible "" r1 robo {"dir":"e","half":2,"segment":"h0-0"}`,
	`same key again: same id true, rev 1`,
	`same key, new data: #1 road p/road [10,60,10,14,60,10] invisible "" r2 robo {"dir":"e","half":3,"segment":"h0-0"}`,
	`seam box #2 building p/hall [505,60,20,6,62,24] visible "Town Hall" r1 robo {"refs":["#1"]}`,
	`update visible: #1 road p/road [10,60,10,14,60,10] visible "" r3 robo {"dir":"e","half":3,"segment":"h0-0"}`,
	`query type road: #1`,
	`query key prefix p/: #1 #2`,
	`query key p/hall: #2`,
	`query visible false: (none)`,
	`query tagger robo: #1 #2`,
	`query tagger Robo: (none)`,
	`query tagger intruder: (none)`,
	`within a seam box from x 510..2: #2`,
	`within x 0..3: #2`,
	`within x 200..210: (none)`,
	`near x 2 r 3 (across the seam): #2`,
	`near x 300 r 5: (none)`,
	`referencing #1: #2`,
	`nearest road to (12,60,10): #1`,
	`get a missing id: true`,
	`bad type: bad-type`,
	`bad key: bad-key`,
	`bad label: bad-label`,
	`bad data: bad-data`,
	`bad box (fraction): bad-box`,
	`bad box (x span 300): bad-box`,
	`bad box (above the world): bad-box`,
	`the other bot sees both: true`,
	`other bot removes #1: not-yours`,
	`other bot updates #1: not-yours`,
	`remove a missing id: accepted`,
	`#1 is unchanged for the other bot: #1 road p/road [10,60,10,14,60,10] visible "" r3 robo {"dir":"e","half":3,"segment":"h0-0"}`,
	`removed #2: gone for the tagger true, the other bot told true (#2)`,
	`left after the removal: #1`,
	`near x 1 r 6 (the east-edge box #3, across the seam): #3`,
	`near x 1 r 2 (too far): (none)`,
	`within x 0..3 (the east-edge box is not there): (none)`,
	`the other bot's set callback for the edge box: r2 prev r1`,
	`nearest to (141.9,60,60) of a wide box 1 away and a point box 9 away: n/wide`,
	`nearest to (149.9,60,60): n/point`,
	`nearest at (302,60,60), two boxes 2 away (t/b was made first): t/b`,
	`tagMany: 3 results, keys in order m/1 m/2 m/3`,
];
