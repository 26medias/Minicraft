import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { BucketLike } from './handlers';

/**
 * The play log: one object per game played, solo or multiplayer, written by the
 * browser at the start, every minute, and at the end (docs/play-log.md). The IP
 * and the country come from the request, never from the body.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const short = (max: number) => z.string().max(max);

const count = z.number().int().min(0).max(1e9);

/**
 * The week-one numbers of an earn world with the progress layer on (docs/play-log.md, docs/earn-blocks.md). A zod object STRIPS keys it does not
 * know. `.catch(undefined)` on the field below: a bad `earn` is dropped alone, so it can never cost the time data of the report.
 */
export const earnReportSchema = z.object({
	mined: count,
	placed: count,
	crafted: count,
	/** Paid research cards learned. */
	cards: count,
	stickers: count,
	/** 1 when a pin is set on the tracker, else 0. */
	pinned: z.number().int().min(0).max(1),
});
export type EarnReport = z.infer<typeof earnReportSchema>;

export const playEventSchema = z.object({
	event: z.enum(['start', 'beat', 'end']),
	mode: z.enum(['solo', 'mp']),
	worldId: short(64),
	worldName: short(100),
	name: short(40).nullable(),
	skin: short(40).nullable(),
	bid: short(64).nullable(),
	/** The client's clock when the game started (ms). */
	startedAt: z.number().finite(),
	/** Time in the game with the tab visible (ms). */
	activeMs: z.number().finite().min(0).max(7 * 24 * 3_600_000),
	endReason: z.enum(['quit', 'timeup', 'closed']).optional(),
	earn: earnReportSchema.optional().catch(undefined),
});
export type PlayEvent = z.infer<typeof playEventSchema>;

/** What is stored in `sessions/<id>.json`. Times are the server's unless named `client…`. */
export type PlayRecord = {
	id: string;
	mode: 'solo' | 'mp';
	worldId: string;
	worldName: string;
	name: string | null;
	skin: string | null;
	bid: string | null;
	ip: string | null;
	country: string | null;
	userAgent: string | null;
	origin: string | null;
	clientStartedAt: number;
	startedAt: number;
	lastSeenAt: number;
	endedAt: number | null;
	endReason: 'quit' | 'timeup' | 'closed' | null;
	/** lastSeenAt − startedAt: wall time from the first report to the last. */
	durationMs: number;
	activeMs: number;
	beats: number;
	/** The latest week-one numbers reported (R2 worlds only). Absent when no report carried them. */
	earn?: EarnReport;
};

/** IP → ISO country code, or null when unknown. */
export type GeoLookup = (ip: string) => string | null;

/**
 * The client's IP. Cloud Run appends the address it accepted the connection
 * from to X-Forwarded-For, after anything the client sent itself, so the
 * rightmost entry is the one that cannot be forged.
 */
export function clientIp(req: Request): string | null {
	const xff = req.headers['x-forwarded-for'];
	const raw = Array.isArray(xff) ? xff.join(',') : xff;
	const parts = (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
	const ip = parts.length > 0 ? parts[parts.length - 1] : req.socket.remoteAddress ?? null;
	return ip ? ip.replace(/^::ffff:/, '') : null;
}

function header(req: Request, name: string, max: number): string | null {
	const v = req.headers[name];
	return typeof v === 'string' && v !== '' ? v.slice(0, max) : null;
}

/** The body as sent: JSON, or JSON in a text/plain body (a CORS simple request, so a page closing can still send it). */
function bodyOf(req: Request): unknown {
	if (typeof req.body === 'string') {
		try {
			return JSON.parse(req.body);
		} catch {
			return null;
		}
	}
	if (Buffer.isBuffer(req.body)) {
		try {
			return JSON.parse(req.body.toString());
		} catch {
			return null;
		}
	}
	return req.body;
}

/** The stored record and its generation (0: none yet), for a write that fails if another landed in between. */
async function readRecord(bucket: BucketLike, name: string): Promise<{ rec: PlayRecord | null; generation: string | number }> {
	try {
		const file = bucket.file(name);
		const [meta] = await file.getMetadata();
		const [buf] = await file.download();
		return { rec: JSON.parse(buf.toString()) as PlayRecord, generation: meta.generation };
	} catch (err) {
		if ((err as { code?: number }).code === 404) return { rec: null, generation: 0 };
		throw err;
	}
}

export function registerSessionRoutes(
	app: Express,
	bucket: BucketLike,
	geo: GeoLookup,
	now: () => number = Date.now,
): void {
	app.post('/sessions/:id', async (req: Request, res: Response) => {
		const id = req.params.id;
		if (!UUID_RE.test(id)) {
			res.status(400).json({ code: 'BAD_ID', error: 'id must be a uuid' });
			return;
		}
		const parsed = playEventSchema.safeParse(bodyOf(req));
		if (!parsed.success) {
			res.status(400).json({ code: 'BAD_BODY', error: parsed.error.issues[0]?.message ?? 'invalid body' });
			return;
		}
		const ev = parsed.data;
		const objectName = `sessions/${id}.json`;
		// A start and an end a few ms apart (a tab closed right after loading) race: the
		// write is conditional on what was read, and the loser reads again and retries.
		for (let attempt = 0; ; attempt++) {
			try {
				await writeEvent(req, bucket, objectName, id, ev, geo, now());
				res.status(204).end();
				return;
			} catch (err) {
				if ((err as { code?: number }).code === 412 && attempt < 2) continue;
				res.status(500).json({ code: 'SERVER', error: (err as Error).message });
				return;
			}
		}
	});
}

async function writeEvent(
	req: Request,
	bucket: BucketLike,
	objectName: string,
	id: string,
	ev: PlayEvent,
	geo: GeoLookup,
	t: number,
): Promise<void> {
	const { rec: prev, generation } = await readRecord(bucket, objectName);
	// A start that never arrived: the first beat or end opens the record.
	const ip = prev?.ip ?? clientIp(req);
	let country = prev?.country ?? null;
	if (!prev && ip) {
		try {
			country = geo(ip);
		} catch {
			country = null;
		}
	}
	const startedAt = prev?.startedAt ?? t;
	const lastSeenAt = Math.max(prev?.lastSeenAt ?? t, t);
	const ended = ev.event === 'end';
	const rec: PlayRecord = {
		id,
		mode: ev.mode,
		worldId: ev.worldId,
		worldName: ev.worldName,
		name: ev.name,
		skin: ev.skin,
		bid: ev.bid,
		ip,
		country,
		userAgent: prev?.userAgent ?? header(req, 'user-agent', 300),
		origin: prev?.origin ?? header(req, 'origin', 100),
		clientStartedAt: prev?.clientStartedAt ?? ev.startedAt,
		startedAt,
		lastSeenAt,
		// The first end wins: a late beat must not reopen a finished game.
		endedAt: prev?.endedAt ?? (ended ? t : null),
		endReason: prev?.endReason ?? (ended ? (ev.endReason ?? 'closed') : null),
		durationMs: lastSeenAt - startedAt,
		activeMs: Math.max(prev?.activeMs ?? 0, ev.activeMs),
		beats: (prev?.beats ?? 0) + 1,
		// The LATEST numbers win (they only grow over a game); a report without them keeps the ones already stored.
		...((ev.earn ?? prev?.earn) ? { earn: ev.earn ?? prev?.earn } : {}),
	};
	await bucket.file(objectName).save(JSON.stringify(rec), {
		preconditionOpts: { ifGenerationMatch: generation },
		metadata: {
			contentType: 'application/json',
			cacheControl: 'no-store',
			metadata: {
				mode: rec.mode,
				name: rec.name ?? '',
				country: rec.country ?? '',
				startedAt: String(rec.startedAt),
				durationMs: String(rec.durationMs),
			},
		},
	});
}
