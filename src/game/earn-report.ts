import type { EarnQuests, EarnStats } from '../persistence/adapter';
import { STICKER_RESEARCH } from './progress';

/**
 * The week-one numbers of the play log (earn-every-block spec §7, plan 6 task 7; docs/play-log.md). Julien reads them in the log to see how Noah
 * is doing, with no new screen. Pure: no DOM. The report exists only in an R2 world (`earnReport` is null otherwise), so a world that is not an
 * R2 world adds nothing to the play log.
 */
export type EarnReport = { mined: number; placed: number; crafted: number; cards: number; stickers: number; pinned: 0 | 1 };

const COUNT_MAX = 1e9;
const COUNT_KEYS = ['mined', 'placed', 'crafted', 'cards', 'stickers'] as const;

/** The six integer fields, or null for anything else (not an object, a missing field, a negative, a float, a string, a number over 1e9, a pin that is not 0 or 1). Other keys are dropped. */
export function cleanEarnReport(x: unknown): EarnReport | null {
	if (typeof x !== 'object' || x === null || Array.isArray(x)) return null;
	const o = x as Record<string, unknown>;
	const out: Record<string, number> = {};
	for (const k of COUNT_KEYS) {
		const v = o[k];
		if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > COUNT_MAX) return null;
		out[k] = v;
	}
	if (o.pinned !== 0 && o.pinned !== 1) return null;
	return { ...out, pinned: o.pinned } as EarnReport;
}

/** A saved counter as a safe integer: a missing, negative, NaN or non-number value reads as 0. */
const counter = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(COUNT_MAX, Math.max(0, Math.floor(v))) : 0);

/** The part of the player the report reads. */
export type EarnReportPlayer = { stats: EarnStats | undefined; stickers: string[] | undefined; quests: EarnQuests | undefined; research: ReadonlySet<string> };

const PAID_CARDS = STICKER_RESEARCH.filter((r) => r.needs.length > 0);

/**
 * The report for a player, or null when R2 is off. `cards` is the paid research cards he learned (the three free roots, the Wide Placing cards and
 * the siege research never count, as for the scholar stickers). `pinned` is 1 when a pin is set; 'none' means he cleared it on purpose.
 */
export function earnReport(p: EarnReportPlayer, r2On: boolean): EarnReport | null {
	if (!r2On) return null;
	const pin = p.quests?.pinned;
	return {
		mined: counter(p.stats?.mined),
		placed: counter(p.stats?.placed),
		crafted: counter(p.stats?.crafted),
		cards: PAID_CARDS.filter((r) => p.research.has(r.id)).length,
		stickers: Math.min(COUNT_MAX, p.stickers?.length ?? 0),
		pinned: typeof pin === 'string' && pin !== '' && pin !== 'none' ? 1 : 0,
	};
}
