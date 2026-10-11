/**
 * HostLoop (spec C section 7.3): a `setTimeout` chain on an ABSOLUTE 100 ms grid. Each slot calls `tick(dtSeconds, nowMs)` (the rules, through the
 * spec A `Stepper`) and then `after()` (the tick's frames and the window loader).
 *
 * - A slot that fires late by up to 500 ms is not a stall: `dt` is the real gap, and the grid does not move.
 * - A stall over 500 ms is logged. The slot ticks ONCE with dt 0.1 (no catch-up, no burst of ticks) and the grid starts again from the next slot.
 * - A tick that throws is logged (the token redacted) and the loop goes on: one bad slot must not end the host.
 */
import { redactToken } from './mod-client';

export const SLOT_MS = 100;
/** A slot later than this is a stall. */
export const STALL_MS = 500;

export type HostLoopOpts = {
	tick(dtSeconds: number, nowMs: number): void;
	after(): void;
	nowMs(): number;
	setTimeout(fn: () => void, ms: number): unknown;
	clearTimeout(h: unknown): void;
	log?(line: string): void;
};

export class HostLoop {
	private handle: unknown = null;
	private running = false;
	/** When the next slot is due, on the grid. */
	private due = 0;
	private last = 0;

	constructor(private readonly opts: HostLoopOpts) {}

	start(): void {
		if (this.running) return;
		this.running = true;
		const now = this.opts.nowMs();
		this.last = now;
		this.due = now + SLOT_MS;
		this.schedule();
	}

	stop(): void {
		this.running = false;
		if (this.handle !== null) this.opts.clearTimeout(this.handle);
		this.handle = null;
	}

	private schedule(): void {
		this.handle = this.opts.setTimeout(() => this.fire(), Math.max(0, this.due - this.opts.nowMs()));
	}

	private fire(): void {
		this.handle = null;
		if (!this.running) return;
		const now = this.opts.nowMs();
		const late = now - this.due;
		let dt: number;
		if (late > STALL_MS) {
			this.opts.log?.(`host loop stall: the slot is ${Math.round(late)} ms late; one tick, no catch-up`);
			dt = SLOT_MS / 1000;
		} else {
			dt = Math.max(0, now - this.last) / 1000;
		}
		this.last = now;
		// `after` runs even when `tick` threw: the frames of the slot must still go out.
		for (const [what, run] of [['tick', () => this.opts.tick(dt, now)], ['after', () => this.opts.after()]] as const) {
			try {
				run();
			} catch (e) {
				this.opts.log?.(`host loop: ${what} threw: ${redactToken((e as Error)?.stack ?? String(e))}`);
			}
		}
		// The next slot of the grid after `now`: missed slots are skipped, not run.
		this.due += SLOT_MS;
		if (this.due <= now) this.due += Math.ceil((now - this.due + 1) / SLOT_MS) * SLOT_MS;
		if (this.running) this.schedule();
	}
}
