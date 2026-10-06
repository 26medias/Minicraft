// The fake geotag server is the stand-in every bot test relies on; these tests pin it to the spec (§3, §5). Its parity
// with the REAL server and SDK is proven by the e2e leg `geotags` (test/e2e-geotags.ts), which runs one script on both.
import { describe, expect, it } from 'vitest';
import type { TagInput } from 'minicraft-bot';
import { attachTags, FakeBody, FakeWorld, tagErrorCode } from './fake-port.js';
import { runTagScript, TAG_TRANSCRIPT } from './geotag-script.js';

const road = (key: string, box: TagInput['box'], extra: Partial<TagInput> = {}): TagInput => ({ type: 'road', key, box, data: { segment: 'h0-0', dir: 'e', half: 2 }, ...extra });
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', tagErrorCode);

function pair(name = 'Mayor') {
	const body = new FakeBody();
	const world = new FakeWorld();
	const server = attachTags(body, world, name);
	return { body, world, server };
}

describe('the fake geotag server', () => {
	it('a create returns the stored tag with the defaults of spec §3.1 (invisible, empty label and data, rev 1, NameKey tagger)', async () => {
		const { body } = pair('Mayor');
		const t = await body.tag({ type: 'road', box: [1, 60, 1, 3, 60, 1] });
		expect(t).toMatchObject({ id: 1, type: 'road', key: '', visible: false, label: '', data: {}, rev: 1, tagger: 'mayor', by: 'Mayor' });
		// Red on: a fake that defaults visible to true, or stores the display name as tagger.
	});

	it('the same key replaces instead of duplicating; an identical replace is ignored (no rev bump, no change logged)', async () => {
		const { body, server } = pair();
		const a = await body.tag(road('t/1/road', [1, 60, 1, 3, 60, 1]));
		const b = await body.tag(road('t/1/road', [1, 60, 1, 3, 60, 1]));
		expect(b.id).toBe(a.id);
		expect(b.rev).toBe(1);
		expect(server.changes).toHaveLength(1);
		const c = await body.tag(road('t/1/road', [1, 60, 1, 4, 60, 1]));
		expect(c).toMatchObject({ id: a.id, rev: 2, box: [1, 60, 1, 4, 60, 1] });
		expect(server.tags.size).toBe(1);
		// Red on: a fake with no key idempotence (the restart test would then see duplicates), or one that bumps rev on a no-op.
	});

	it('refuses with the codes of spec §3.5, and a refusal changes nothing', async () => {
		const { body, server } = pair();
		const base = { type: 'road', box: [1, 60, 1, 3, 60, 1] } as TagInput;
		expect(await codeOf(body.tag({ ...base, type: 'Road' }))).toBe('bad-type');
		expect(await codeOf(body.tag({ ...base, key: 'has space' }))).toBe('bad-key');
		expect(await codeOf(body.tag({ ...base, label: 'smile \u{1F600}' }))).toBe('bad-label');
		expect(await codeOf(body.tag({ ...base, data: [] as unknown as Record<string, unknown> }))).toBe('bad-data');
		expect(await codeOf(body.tag({ ...base, data: { s: 'x'.repeat(5000) } }))).toBe('too-big');
		expect(await codeOf(body.tag({ ...base, box: [1, 60, 1, 3.5, 60, 1] }))).toBe('bad-box');
		expect(await codeOf(body.tag({ ...base, box: [1, 60, 1, 300, 60, 1] }))).toBe('bad-box');
		expect(await codeOf(body.tag({ ...base, box: [10, 60, 1, 400, 60, 1] }))).toBe('bad-box'); // x span 391
		expect(await codeOf(body.tag({ ...base, box: [1, 300, 1, 3, 300, 1] }))).toBe('bad-box'); // above the world
		// The server's order is type, key, box, label, data: a request with two faults gets the first one's code.
		expect(await codeOf(body.tag({ ...base, key: 'a b', box: [1, 60, 1, 3.5, 60, 1] }))).toBe('bad-key');
		expect(await codeOf(body.tag({ ...base, box: [1, 60, 1, 3.5, 60, 1], label: 'smile \u{1F600}' }))).toBe('bad-box');
		expect(await codeOf(body.tag({ ...base, label: 'smile \u{1F600}', data: [] as unknown as Record<string, unknown> }))).toBe('bad-label');
		expect(server.tags.size).toBe(0);
		// Red on: a fake that accepts any box or type (the producer's mapping would then ship bad tags that the real server refuses), or one that checks the label before the box (the two-fault lines).
	});

	it('only the tagger may update or remove; updating an unknown id is no-such-tag, removing one is done (a retried removal)', async () => {
		const { body, server } = pair('Mayor');
		const other = new FakeBody();
		attachTags(other, new FakeWorld(), 'Baron', server);
		const t = await body.tag(road('t/1/road', [1, 60, 1, 3, 60, 1]));
		expect(await codeOf(other.removeTag(t.id))).toBe('not-yours');
		expect(await codeOf(other.updateTag(t.id, { label: 'x' }))).toBe('not-yours');
		expect(await codeOf(body.updateTag(999, { label: 'x' }))).toBe('no-such-tag');
		expect(await codeOf(body.removeTag(999))).toBe('ok'); // the SDK treats the server's no-such-tag as done
		expect(server.writes.at(-1)).toMatchObject({ op: 'remove', id: 999, ok: true, changed: false });
		expect(server.changes.map((w) => w.op)).toEqual(['tag']);
		expect(server.tags.has(t.id)).toBe(true);
		// Red on: a fake that lets any bot edit any tag (the sweep test would pass by deleting another bot's tags), or one whose removeTag of a missing id rejects (the SDK resolves, so a retried sweep would look failed).
	});

	it('updateTag changes only the patched fields and bumps rev; a patch that changes nothing does not', async () => {
		const { body } = pair();
		const t = await body.tag(road('t/1/road', [1, 60, 1, 3, 60, 1], { label: 'Main' }));
		const u = await body.updateTag(t.id, { visible: true });
		expect(u).toMatchObject({ id: t.id, rev: 2, visible: true, label: 'Main', key: 't/1/road', data: { segment: 'h0-0', dir: 'e', half: 2 } });
		expect((await body.updateTag(t.id, { visible: true })).rev).toBe(2);
		// Red on: an update that resets omitted fields (spec §3.5 makes a replace total, the SDK's read-modify-write hides that).
	});

	it('queries filter by type, tagger, visible, key prefix and box, and a seam box is found from both sides', async () => {
		const { body, server } = pair('Mayor');
		const seam = await body.tag({ type: 'building', key: 'p/seam', box: [505, 60, 20, 6, 62, 24], visible: true });
		const flat = await body.tag(road('p/flat', [100, 60, 20, 104, 60, 20]));
		const view = server.view();
		expect(view.query({ type: 'building' }).map((t) => t.id)).toEqual([seam.id]);
		expect(view.query({ visible: true }).map((t) => t.id)).toEqual([seam.id]);
		expect(view.query({ keyPrefix: 'p/' }).map((t) => t.id)).toEqual([seam.id, flat.id]);
		expect(view.query({ tagger: 'mayor' }).length).toBe(2);
		expect(view.query({ tagger: 'Mayor' })).toEqual([]); // a NameKey, compared exactly (the SDK does not normalise it)
		expect(view.query({ within: [510, 0, 22, 2, 100, 22] }).map((t) => t.id)).toEqual([seam.id]);
		expect(view.query({ within: [0, 0, 22, 3, 100, 22] }).map((t) => t.id)).toEqual([seam.id]);
		expect(view.query({ within: [507, 0, 22, 508, 100, 22] }).map((t) => t.id)).toEqual([seam.id]);
		expect(view.query({ within: [200, 0, 22, 210, 100, 22] })).toEqual([]);
		expect(view.query({ near: { x: 2, y: 61, z: 22, r: 3 } }).map((t) => t.id)).toEqual([seam.id]);
		expect(view.query({ near: { x: 509, y: 61, z: 22, r: 5 } }).map((t) => t.id)).toEqual([seam.id]);
		expect(view.query({ near: { x: 300, y: 61, z: 22, r: 5 } })).toEqual([]);
		expect(view.nearest({ x: 1, y: 61, z: 22 }, {})?.id).toBe(seam.id);
		// A box wholly on the east side is found from x = 1 across the seam, and not from too far.
		const east = await body.tag({ type: 'building', key: 'p/east', box: [506, 60, 40, 508, 60, 40] });
		expect(view.query({ near: { x: 1, y: 60, z: 40, r: 6 } }).map((t) => t.id)).toEqual([east.id]);
		expect(view.query({ near: { x: 1, y: 60, z: 40, r: 2 } })).toEqual([]);
		// Red on: a `within` / `near` that ignores the seam (Review Focus 4: the same box seen from x = 2), or a `tagger` filter that normalises its argument.
	});

	it('nearest ranks by the gap from the box edges to the floored cell, ties by lowest id (the SDK rule, not the centre)', async () => {
		const { body, server } = pair();
		const wide = await body.tag(road('n/wide', [100, 60, 60, 140, 60, 60])); // centre x 120, edge at 140
		const point = await body.tag(road('n/point', [150, 60, 60, 150, 60, 60])); // centre 150
		const view = server.view();
		// From x 141.9 (cell 141): the wide box's edge is 1 away, the point 9; by centre it would be 21 against 9.
		expect(view.nearest({ x: 141.9, y: 60, z: 60 }, { keyPrefix: 'n/' })?.id).toBe(wide.id);
		expect(view.nearest({ x: 149.9, y: 60, z: 60 }, { keyPrefix: 'n/' })?.id).toBe(point.id);
		// Two boxes the same distance away: the lower id wins, whichever was nearer in insertion order or position.
		const second = await body.tag(road('t/b', [304, 60, 60, 304, 60, 60]));
		const first = await body.tag(road('t/a', [300, 60, 60, 300, 60, 60]));
		expect(second.id).toBeLessThan(first.id);
		expect(view.nearest({ x: 302, y: 60, z: 60 }, { keyPrefix: 't/' })?.id).toBe(second.id);
		// The point is floored: x 301.9 is cell 301, three from t/b (304) and one from t/a (300).
		expect(view.nearest({ x: 301.9, y: 60, z: 60 }, { keyPrefix: 't/' })?.id).toBe(first.id);
		expect(view.nearest({ x: 0, y: 0, z: 0 }, { type: 'nope' })).toBeNull();
		// Red on: a nearest that ranks by box centre (wide would lose at x 141), or breaks ties by position instead of id.
	});

	it('referencing finds the tags whose data.refs holds the id', async () => {
		const { body, server } = pair();
		const a = await body.tag(road('a', [1, 60, 1, 3, 60, 1]));
		const link = await body.tag({ type: 'link', key: 'l', box: [1, 60, 1, 1, 60, 1], data: { refs: [a.id, 77] } });
		expect(server.view().referencing(a.id).map((t) => t.id)).toEqual([link.id]);
		expect(server.view().referencing(5)).toEqual([]);
		// Red on: a referencing() that looks at the wrong field, which would hide every `link`.
	});

	it('a player view never sees an invisible tag; a bot view sees both (spec §3.4)', async () => {
		const { body, server } = pair();
		await body.tag(road('v', [1, 60, 1, 3, 60, 1], { visible: true }));
		await body.tag(road('h', [5, 60, 1, 7, 60, 1]));
		expect(server.view({ bot: true }).query().map((t) => t.key)).toEqual(['v', 'h']);
		expect(server.view({ bot: false }).query().map((t) => t.key)).toEqual(['v']);
		expect(server.view({ bot: false }).get(2)).toBeNull();
		// Red on: a fake view that ignores `bot` (the e2e's player check has no unit twin otherwise).
	});

	it('on() fires set (with the previous tag) for a create and an effective change, remove for a removal, not for a no-op', async () => {
		const { body, server } = pair();
		const seen: string[] = [];
		const off1 = server.view().on('set', (t, prev) => seen.push(`set ${t.key} r${t.rev} prev ${prev ? `r${prev.rev}` : 'none'}`));
		const off2 = server.view().on('remove', (t) => seen.push(`remove ${t.key}`));
		const t = await body.tag(road('k', [1, 60, 1, 3, 60, 1]));
		await body.tag(road('k', [1, 60, 1, 3, 60, 1]));
		await body.updateTag(t.id, { label: 'A' });
		await body.removeTag(t.id);
		off1();
		off2();
		await body.tag(road('k2', [1, 60, 1, 3, 60, 1]));
		expect(seen).toEqual(['set k r1 prev none', 'set k r2 prev r1', 'remove k']);
		// Red on: a fake that fires on a no-op replace, keeps firing after the unsubscribe, or drops the previous tag (the SDK passes `(tag, prev)`).
	});

	it('rejectAll refuses every write with the given code and leaves reads working; no server means unsupported', async () => {
		const { body, server } = pair();
		await body.tag(road('a', [1, 60, 1, 3, 60, 1]));
		server.rejectAll = 'full';
		expect(await codeOf(body.tag(road('b', [1, 60, 1, 3, 60, 1])))).toBe('full');
		expect(await codeOf(body.updateTag(1, { label: 'x' }))).toBe('full');
		expect(await codeOf(body.removeTag(1))).toBe('full');
		expect(server.view().query()).toHaveLength(1);
		const bare = new FakeBody();
		expect(await codeOf(bare.tag(road('b', [1, 60, 1, 3, 60, 1])))).toBe('unsupported');
		// Red on: a rejectAll that is not honoured (B2's best-effort test would then pass without ever failing a call).
	});

	it('ready stays pending until released', async () => {
		const { server } = pair();
		server.holdReady();
		let ready = false;
		void server.view().ready.then(() => {
			ready = true;
		});
		await new Promise((r) => setTimeout(r, 20));
		expect(ready).toBe(false);
		server.releaseReady();
		await server.view().ready;
		await new Promise((r) => setTimeout(r, 5));
		expect(ready).toBe(true);
		// Red on: a `ready` that is always resolved (the "reconcile after ready" test could not go red).
	});
});

describe('the parity script on the fake', () => {
	it('prints exactly the transcript the real server must print (test/e2e-geotags.ts runs the same script against mcserver)', async () => {
		const a = new FakeBody(), b = new FakeBody();
		const wa = new FakeWorld(), wb = new FakeWorld();
		const server = attachTags(a, wa, 'Robo');
		attachTags(b, wb, 'Intruder', server);
		expect(await runTagScript({ body: a, world: wa }, { body: b, world: wb })).toEqual(TAG_TRANSCRIPT);
		// Red on: a fake that drifts from the spec (an edit to the fake, or to the transcript, that the real server does not agree with is caught by the e2e leg).
	});
});
