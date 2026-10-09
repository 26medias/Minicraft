// Kingdoms plan Task 6 (spec §7): the SDK never edits inside a kingdom, never places a treasure, and settles a `deny`.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotClient, type BotClientOptions, type ConnectResult } from '../src/index';
import { BLOCKS, BLOCK_BY_NAME } from '../../../src/data/blocks.data';
import { POS_EVERY_MS, type Kingdom, type Op, type PlayerInfo } from '../../../src/net/protocol';
import { boxContains, kingdomBox, TREASURE_ID } from '../../../src/net/kingdom-box';
import { miningDuration } from '../../../src/game/tools';
import { FakeWS, snapshot, welcome } from './fixtures';

const STONE = BLOCK_BY_NAME['stone'].id;
const DIRT = BLOCK_BY_NAME['dirt'].id;
const AIR = 0;

const tmpDirs: string[] = [];
afterAll(() => {
	for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
	FakeWS.all = [];
	vi.useFakeTimers();
	vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Noah's kingdom: treasure at (30, 200, 30), box x 15…45, y 185…215, z 15…45. High in the air (all generated cells are air). */
const NOAH: Kingdom = { owner: 'noah', name: 'Noah', skin: 'steve', x: 30, y: 200, z: 30, box: kingdomBox(30, 200, 30, 256), created: 1 };
/** A cell inside Noah's box, and one just outside its east face (x1 = 45). */
const IN = { x: 20, y: 200, z: 20 };
const OUT = { x: 46, y: 200, z: 20 };

type Conn = { bot: BotClient; ws: FakeWS; res: ConnectResult };

async function flush(): Promise<void> {
	for (let i = 0; i < 20; i++) await Promise.resolve();
}

async function connected(o: { over?: Partial<BotClientOptions>; cells?: Op[]; kingdoms?: Kingdom[]; players?: PlayerInfo[] } = {}): Promise<Conn> {
	const bot = new BotClient({ url: 'http://127.0.0.1:18080', token: 'e2e', WebSocket: FakeWS as never, editGapMs: 0, ...o.over });
	const p = bot.connect({ world: 'world-1', name: 'Robo', skin: 'enderman' });
	const ws = FakeWS.last;
	ws.open();
	ws.recv(welcome({ you: 1, players: o.players ?? [], ...(o.kingdoms ? { kingdoms: o.kingdoms, youKey: 'robo' } : {}) }));
	ws.recvBin(snapshot(o.cells ?? []));
	const res = await p;
	return { bot, ws, res };
}

/** Every cell the bot sent an op for, from message index `from` on. */
function sentCells(ws: FakeWS, from = 0): Array<[number, number, number]> {
	return ws.of('edit').slice(from).flatMap((m) => (m.ops as Op[]).map((op) => [op[0], op[1], op[2]] as [number, number, number]));
}

const inNoah = (c: [number, number, number]) => boxContains(NOAH.box, c[0], c[1], c[2]);

describe('kingdoms: the SDK never edits inside one', () => {
	it('after a `kingdom` frame: place, break, breakMany, placeMany, mine and revert send nothing inside the box, and still edit outside it', async () => {
		const { bot, ws } = await connected({
			cells: [[IN.x, IN.y + 1, IN.z, STONE, 0, 0], [OUT.x, OUT.y + 1, OUT.z, STONE, 0, 0], [IN.x, IN.y + 2, IN.z, STONE, 0, 0], [OUT.x, OUT.y + 2, OUT.z, STONE, 0, 0], [IN.x, IN.y + 3, IN.z, STONE, 0, 0], [OUT.x, OUT.y + 3, OUT.z, STONE, 0, 0]],
		});
		// Before the kingdom: one write inside and one outside, journaled (revert's material).
		await expect(bot.place(IN.x + 1, IN.y, IN.z, 'stone')).resolves.toBe(true);
		await vi.advanceTimersByTimeAsync(20);
		await expect(bot.place(OUT.x + 1, OUT.y, OUT.z, 'stone')).resolves.toBe(true);
		// A mine started inside before the kingdom: the break, after the mining time, is refused.
		const dur = Math.round(miningDuration(BLOCKS[STONE].hardness, 0, 'none') * 1000);
		let early: boolean | null = null;
		void bot.mine(IN.x, IN.y + 3, IN.z).then((v) => (early = v));
		expect(bot.inKingdom(IN.x, IN.y, IN.z)).toBe(false);

		ws.recv({ t: 'kingdom', kingdom: NOAH });
		expect(bot.kingdoms()).toEqual([NOAH]);
		expect(bot.inKingdom(IN.x, IN.y, IN.z)).toBe(true);
		expect(bot.inKingdom(IN.x + 512, IN.y, IN.z)).toBe(true); // x wraps
		expect(bot.inKingdom(OUT.x, OUT.y, OUT.z)).toBe(false);
		await vi.advanceTimersByTimeAsync(dur);
		await flush();
		expect(early).toBe(false);
		expect(bot.world.getBlock(IN.x, IN.y + 3, IN.z)).toBe(STONE);
		const from = ws.of('edit').length;

		await vi.advanceTimersByTimeAsync(20);
		await expect(bot.place(IN.x, IN.y, IN.z, 'stone')).resolves.toBe(false);
		await expect(bot.place(OUT.x, OUT.y, OUT.z, 'stone')).resolves.toBe(true);
		await vi.advanceTimersByTimeAsync(20);
		await expect(bot.break(IN.x, IN.y + 1, IN.z)).resolves.toBe(false);
		await expect(bot.break(OUT.x, OUT.y + 1, OUT.z)).resolves.toBe(true);
		await vi.advanceTimersByTimeAsync(20);
		expect(await bot.breakMany([{ x: IN.x, y: IN.y + 2, z: IN.z }, { x: OUT.x, y: OUT.y + 2, z: OUT.z }])).toEqual([{ x: OUT.x, y: OUT.y + 2, z: OUT.z }]);
		await vi.advanceTimersByTimeAsync(20);
		expect(await bot.placeMany([{ x: IN.x, y: IN.y - 1, z: IN.z, name: 'dirt' }, { x: OUT.x, y: OUT.y - 1, z: OUT.z, name: 'dirt' }])).toEqual([{ x: OUT.x, y: OUT.y - 1, z: OUT.z, name: 'dirt' }]);
		await vi.advanceTimersByTimeAsync(20);
		// A mine inside: false, no fx at all; outside: mined.
		const fx0 = ws.of('fx').length;
		await expect(bot.mine(IN.x, IN.y + 3, IN.z)).resolves.toBe(false);
		expect(ws.of('fx').length).toBe(fx0);
		const mined = bot.mine(OUT.x, OUT.y + 3, OUT.z);
		await vi.advanceTimersByTimeAsync(dur);
		await flush();
		await expect(mined).resolves.toBe(true);
		await vi.advanceTimersByTimeAsync(20);
		// revert: every outside write is undone; the inside one stays (kept in the journal for a later revert).
		const n = await bot.revert();
		expect(n).toBeGreaterThan(0);
		expect(bot.world.getBlock(IN.x + 1, IN.y, IN.z)).toBe(STONE);
		expect(bot.world.getBlock(OUT.x + 1, OUT.y, OUT.z)).toBe(AIR);
		expect(bot.journal().map((e) => [e.x, e.y, e.z])).toEqual([[IN.x + 1, IN.y, IN.z]]);

		const cells = sentCells(ws, from);
		expect(cells.filter(inNoah)).toEqual([]);
		// The positive controls really went out.
		for (const c of [[OUT.x, OUT.y, OUT.z], [OUT.x, OUT.y + 1, OUT.z], [OUT.x, OUT.y + 2, OUT.z], [OUT.x, OUT.y - 1, OUT.z], [OUT.x, OUT.y + 3, OUT.z], [OUT.x + 1, OUT.y, OUT.z]]) {
			expect(cells).toContainEqual(c);
		}
		// Nothing inside changed in the bot's world.
		expect(bot.world.getBlock(IN.x, IN.y, IN.z)).toBe(AIR);
		expect(bot.world.getBlock(IN.x, IN.y + 1, IN.z)).toBe(STONE);
		expect(bot.world.getBlock(IN.x, IN.y + 2, IN.z)).toBe(STONE);
		expect(bot.world.getBlock(IN.x, IN.y - 1, IN.z)).toBe(AIR);
	});

	it('welcome.kingdoms fills the store; across the seam a cell at x = 3 is inside a kingdom centred at x = 505', async () => {
		const seam: Kingdom = { ...NOAH, x: 505, box: kingdomBox(505, 200, 30, 256) };
		const { bot, ws } = await connected({ kingdoms: [seam] });
		expect(bot.kingdoms()).toEqual([seam]);
		expect(bot.inKingdom(3, 200, 30)).toBe(true);
		await expect(bot.place(3, 200, 30, 'stone')).resolves.toBe(false);
		await expect(bot.place(21, 200, 30, 'stone')).resolves.toBe(true); // x1 = 8: well outside
		expect(sentCells(ws)).toEqual([[21, 200, 30]]);
	});

	it('`kingdom-gone` re-enables the cells', async () => {
		const { bot, ws } = await connected({ kingdoms: [NOAH] });
		await expect(bot.place(IN.x, IN.y, IN.z, 'stone')).resolves.toBe(false);
		ws.recv({ t: 'kingdom-gone', owner: 'noah' });
		expect(bot.kingdoms()).toEqual([]);
		expect(bot.inKingdom(IN.x, IN.y, IN.z)).toBe(false);
		await expect(bot.place(IN.x, IN.y, IN.z, 'stone')).resolves.toBe(true);
		expect(sentCells(ws)).toEqual([[IN.x, IN.y, IN.z]]);
	});
});

describe('kingdoms: a bot never places a treasure block', () => {
	it('place and placeMany refuse treasure_block (1009); the same calls with stone go through', async () => {
		const { bot, ws } = await connected();
		expect(BLOCKS[TREASURE_ID].name).toBe('treasure_block');
		await expect(bot.place(OUT.x, OUT.y, OUT.z, 'treasure_block')).resolves.toBe(false);
		expect(await bot.placeMany([{ x: OUT.x + 1, y: OUT.y, z: OUT.z, name: 'treasure_block' }])).toEqual([]);
		expect(ws.of('edit')).toEqual([]);
		await expect(bot.place(OUT.x, OUT.y, OUT.z, 'stone')).resolves.toBe(true);
		await vi.advanceTimersByTimeAsync(20);
		expect(await bot.placeMany([{ x: OUT.x + 1, y: OUT.y, z: OUT.z, name: 'stone' }])).toHaveLength(1);
		expect(sentCells(ws)).toEqual([[OUT.x, OUT.y, OUT.z], [OUT.x + 1, OUT.y, OUT.z]]);
	});
});

describe('kingdoms: a `deny`', () => {
	const C = { x: 60, y: 200, z: 60 }, D = { x: 62, y: 200, z: 60 }, E = { x: 64, y: 200, z: 60 };

	it("restores the denied cells and drops only that cid's journal entries", async () => {
		const { bot, ws } = await connected();
		// cid 1: D gets stone, accepted (the echo puts it in the overlay).
		await bot.place(D.x, D.y, D.z, 'stone');
		expect(ws.of('edit').at(-1)).toMatchObject({ cid: 1 });
		ws.recv({ t: 'edit', seq: 1, by: 1, cid: 1, ops: [[D.x, D.y, D.z, STONE, 0, 0]] });
		await vi.advanceTimersByTimeAsync(20);
		// cid 2: D broken again; cid 3: C and E get dirt.
		expect(await bot.breakMany([D])).toHaveLength(1);
		expect(ws.of('edit').at(-1)).toMatchObject({ cid: 2 });
		await vi.advanceTimersByTimeAsync(20);
		expect(await bot.placeMany([{ ...C, name: 'dirt' }, { ...E, name: 'dirt' }])).toHaveLength(2);
		expect(ws.of('edit').at(-1)).toMatchObject({ cid: 3 });
		expect(bot.journal()).toHaveLength(4);
		const changes: Array<[number, number, number, number | null, number]> = [];
		bot.world.onBlockChange((x, y, z, oldId, newId) => changes.push([x, y, z, oldId, newId]));

		ws.recv({ t: 'deny', cid: 2, cells: [[D.x, D.y, D.z]] });
		ws.recv({ t: 'deny', cid: 3, cells: [[C.x, C.y, C.z]] });
		// D: the overlay's value (the accepted stone); C: the generated value (air); E (accepted) stays.
		expect(bot.world.getBlock(D.x, D.y, D.z)).toBe(STONE);
		expect(bot.world.getBlock(C.x, C.y, C.z)).toBe(AIR);
		expect(bot.world.getBlock(E.x, E.y, E.z)).toBe(DIRT);
		expect(bot.world.isEdited(C.x, C.y, C.z)).toBe(false); // the generated value is never written into the overlay
		expect(changes).toEqual([[D.x, D.y, D.z, AIR, STONE], [C.x, C.y, C.z, DIRT, AIR]]);
		// The journal keeps D's accepted write (cid 1) and E's (cid 3, not denied); D's cid 2 and C's cid 3 entries are gone.
		expect(bot.journal().map((e) => [e.x, e.oldId, e.newId])).toEqual([[D.x, AIR, STONE], [E.x, AIR, DIRT]]);
		expect(bot.journal().every((e) => !('cid' in e))).toBe(true);

		// A kid then puts dirt on C, the very block the denied write wanted: revert must leave it.
		ws.recv({ t: 'edit', seq: 2, by: 9, ops: [[C.x, C.y, C.z, DIRT, 0, 0]] });
		const from = ws.of('edit').length;
		expect(await bot.revert()).toBe(2);
		expect(bot.world.getBlock(C.x, C.y, C.z)).toBe(DIRT);
		expect(bot.world.getBlock(D.x, D.y, D.z)).toBe(AIR); // the earlier accepted write to a denied cell is still reverted
		expect(bot.world.getBlock(E.x, E.y, E.z)).toBe(AIR);
		expect(sentCells(ws, from).sort()).toEqual([[D.x, D.y, D.z], [E.x, E.y, E.z]].sort());
	});

	it('a deny for a cell the bot wrote again since is not restored (its newer write stands)', async () => {
		const { bot, ws } = await connected();
		await bot.place(C.x, C.y, C.z, 'stone'); // cid 1
		await vi.advanceTimersByTimeAsync(20);
		await bot.break(C.x, C.y, C.z); // cid 2
		await vi.advanceTimersByTimeAsync(20);
		await bot.place(C.x, C.y, C.z, 'dirt'); // cid 3
		ws.recv({ t: 'deny', cid: 1, cells: [[C.x, C.y, C.z]] });
		expect(bot.world.getBlock(C.x, C.y, C.z)).toBe(DIRT);
		expect(bot.journal().map((e) => e.newId)).toEqual([AIR, DIRT]);
		expect(ws.of('edit')).toHaveLength(3); // a restore never sends anything
	});

	it('never drops entries loaded from disk or made before a reconnect, and never persists a cid', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'mcbot-kingdoms-'));
		tmpDirs.push(dir);
		const statePath = join(dir, 'state.json');
		const { bot, ws } = await connected({ over: { statePath } });
		await bot.place(C.x, C.y, C.z, 'stone'); // cid 1 on the first connection
		const saved = JSON.parse(readFileSync(statePath, 'utf8')) as { journal: Array<Record<string, unknown>> };
		expect(saved.journal).toHaveLength(1);
		expect('cid' in saved.journal[0]).toBe(false);
		ws.serverClose(1006);
		await vi.advanceTimersByTimeAsync(1000);
		await flush();
		const ws2 = FakeWS.last;
		expect(ws2).not.toBe(ws);
		ws2.open();
		ws2.recv(welcome({ you: 2, kingdoms: [], youKey: 'robo' }));
		ws2.recvBin(snapshot([[C.x, C.y, C.z, STONE, 0, 0]]));
		await vi.advanceTimersByTimeAsync(POS_EVERY_MS);
		// cid 1 again, on the new connection: it answers a batch this connection sent, not the old entry.
		await bot.place(E.x, E.y, E.z, 'stone');
		expect(ws2.of('edit').at(-1)).toMatchObject({ cid: 1 });
		ws2.recv({ t: 'deny', cid: 1, cells: [[C.x, C.y, C.z], [E.x, E.y, E.z]] });
		expect(bot.journal().map((e) => [e.x, e.y, e.z])).toEqual([[C.x, C.y, C.z]]);
		expect(bot.world.getBlock(C.x, C.y, C.z)).toBe(STONE);
		expect(bot.world.getBlock(E.x, E.y, E.z)).toBe(AIR);
	});
});
