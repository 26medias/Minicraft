/**
 * HUD rows of the siege, with the host calls kept to real changes: a row says its text, its colour and its bar only when one
 * of them differs from what it said last (the director would otherwise repeat the same line ten times a second).
 */
import type { ModApi } from '../../../src/mods/types';

export const GOLD = '#ffd24a', WHITE = '#ffffff', RED = '#ff5a4a';

export class Rows {
	private readonly sig = new Map<string, string>();

	/** `playerId`: whose HUD it is (solo: 0). */
	constructor(private readonly api: Pick<ModApi, 'hud'>, private readonly playerId = 0) {}

	line(row: string, text: string | null, o: { color?: string; big?: boolean } = {}): void {
		const s = text === null ? '' : `${text}|${o.color ?? ''}|${o.big === true ? 1 : 0}`;
		if ((this.sig.get(`L${row}`) ?? '') === s) return;
		if (s === '') this.sig.delete(`L${row}`);
		else this.sig.set(`L${row}`, s);
		this.api.hud.line(this.playerId, text, { row, ...o });
	}

	/** The bar of a row; a fraction is told at a resolution of 1/100. */
	bar(row: string, f: number | null, color?: string): void {
		const s = f === null ? '' : `${Math.round(Math.min(1, Math.max(0, f)) * 100)}|${color ?? ''}`;
		if ((this.sig.get(`B${row}`) ?? '') === s) return;
		if (s === '') this.sig.delete(`B${row}`);
		else this.sig.set(`B${row}`, s);
		this.api.hud.bar(this.playerId, f, { row, ...(color !== undefined ? { color } : {}) });
	}

	/** Takes the line and the bar of a row down (only what is shown). */
	clear(row: string): void {
		this.line(row, null);
		this.bar(row, null);
	}

	/** Takes a row down whether or not this object thinks it is shown (a host may hold a line from before). */
	force(row: string): void {
		this.sig.delete(`L${row}`);
		this.sig.delete(`B${row}`);
		this.api.hud.line(this.playerId, null, { row });
		this.api.hud.bar(this.playerId, null, { row });
	}
}
