import { cleanEarnReport, type EarnReport } from '../game/earn-report';
import { newWorldId } from './uuid';

/**
 * The play log (docs/play-log.md): each game, solo or multiplayer, is reported to
 * the save API at its start, every minute while the tab is visible, and at its end.
 * Best effort: a failed report is dropped, and nothing here can stop a game.
 */

export const BEAT_MS = 60_000;

export type PlayInfo = {
	mode: 'solo' | 'mp';
	worldId: string;
	worldName: string;
	name: string | null;
	skin: string | null;
	bid: string | null;
};

/** localhost, a LAN address or a .local name: a dev or preview page, never logged. */
export function isLocalHost(host: string): boolean {
	return /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.endsWith('.local');
}

export type EndReason = 'quit' | 'timeup' | 'closed';

export type PlayLogDeps = {
	/** Sends one report. `keepalive` so the last one survives the page closing. */
	send: (url: string, body: string) => void;
	now: () => number;
	visible: () => boolean;
	setInterval: (fn: () => void, ms: number) => unknown;
	clearInterval: (h: unknown) => void;
	newId: () => string;
	/**
	 * The week-one numbers (docs/play-log.md), or null when the world is not an R2 world. Read at each beat and at the end, never at the start.
	 * Absent in a test and in a game with no player to ask: no `earn` key is sent then.
	 */
	getEarn?: () => EarnReport | null;
};

/** text/plain keeps the POST a CORS simple request: no preflight, which a closing page never waits for. */
function sendReport(url: string, body: string): void {
	try {
		void fetch(url, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {});
	} catch {
		// Best effort.
	}
}

export const browserDeps = (): PlayLogDeps => ({
	send: sendReport,
	now: () => Date.now(),
	visible: () => document.visibilityState === 'visible',
	setInterval: (fn, ms) => setInterval(fn, ms),
	clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
	newId: newWorldId,
});

/**
 * One game. `start()` opens it; `end()` closes it (idempotent). `visibilityChanged()`
 * keeps `activeMs` to the time the tab was visible. A game restarted after an end
 * (PLAY AGAIN after the time is up) is a new game with a new id: call `start()` again.
 */
export class PlayLog {
	private id: string | null = null;
	private startedAt = 0;
	private activeMs = 0;
	private visibleSince: number | null = null;
	private timer: unknown = null;

	constructor(
		private readonly apiUrl: string,
		private readonly info: PlayInfo,
		private readonly deps: PlayLogDeps = browserDeps(),
	) {}

	get running(): boolean {
		return this.id !== null;
	}

	start(): void {
		if (this.id) return;
		this.id = this.deps.newId();
		this.startedAt = this.deps.now();
		this.activeMs = 0;
		this.visibleSince = this.deps.visible() ? this.startedAt : null;
		this.report('start');
		this.timer = this.deps.setInterval(() => {
			if (this.deps.visible()) this.report('beat');
		}, BEAT_MS);
	}

	visibilityChanged(): void {
		if (!this.id) return;
		this.checkpoint();
		this.visibleSince = this.deps.visible() ? this.deps.now() : null;
	}

	end(reason: EndReason): void {
		if (!this.id) return;
		this.report('end', reason);
		this.deps.clearInterval(this.timer);
		this.timer = null;
		this.id = null;
	}

	/** Folds the visible stretch so far into activeMs. */
	private checkpoint(): void {
		const now = this.deps.now();
		if (this.visibleSince !== null) {
			this.activeMs += Math.max(0, now - this.visibleSince);
			this.visibleSince = now;
		}
	}

	/** `{ earn }` when the numbers are there and valid, else nothing. A throwing or bad getEarn never costs the report. */
	private earn(): { earn: EarnReport } | Record<string, never> {
		try {
			const earn = cleanEarnReport(this.deps.getEarn?.() ?? null);
			return earn ? { earn } : {};
		} catch {
			return {};
		}
	}

	private report(event: 'start' | 'beat' | 'end', endReason?: EndReason): void {
		this.checkpoint();
		const body = {
			event,
			...this.info,
			startedAt: this.startedAt,
			activeMs: this.activeMs,
			...(endReason ? { endReason } : {}),
			...(event !== 'start' ? this.earn() : {}),
		};
		try {
			this.deps.send(`${this.apiUrl.replace(/\/$/, '')}/sessions/${this.id}`, JSON.stringify(body));
		} catch {
			// Best effort.
		}
	}
}
