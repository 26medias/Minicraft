/**
 * The mods' HUD (mod system spec §7.2, Mod API v2 spec B §4): rows of ONE line and ONE bar, keyed by mod and row name, stacked top-left under the
 * world name (by mod name, then in the order the mod made its rows). A mod sets them through the host (`api.hud.line` / `api.hud.bar`); a
 * null clears. A line with `big` is shown as large centre-top text instead of in the stack (a warning). `color` is a '#rrggbb' string
 * (anything else reads as the default). The DOM is written only when the text, the whole percent, the colour or the size changed, so a mod that
 * sets its line every tick costs nothing. `setLine(mod, text)` and `setBar(mod, f)` without options are the mod's `main` row. Styled inline
 * (no stylesheet entry), because nothing but the mods uses it.
 */

/** A bar's fraction as a whole percent in 0..100 (NaN reads as 0). */
export function barPercent(fraction: number): number {
	return fraction === fraction ? Math.round(Math.min(1, Math.max(0, fraction)) * 100) : 0;
}

export const MAIN_ROW = 'main';
const COLOR = /^#[0-9a-fA-F]{6}$/;
/** A colour string the page may use, or null for the default. */
export function hudColor(c: string | undefined): string | null {
	return c !== undefined && COLOR.test(c) ? c : null;
}

export type HudLineOpts = { row?: string; color?: string; big?: boolean };
export type HudBarOpts = { row?: string; color?: string };

type Row = {
	mod: string; el: HTMLDivElement; line: HTMLDivElement; bar: HTMLDivElement; fill: HTMLDivElement;
	text: string | null; pct: number | null; color: string | null; barColor: string | null; big: boolean;
};

const HOST_CSS = 'position:fixed;top:48px;left:12px;display:flex;flex-direction:column;gap:6px;pointer-events:none;z-index:15;';
const LINE_CSS = 'padding:3px 10px;border-radius:4px;background:rgba(0,0,0,0.45);color:#fff;font:600 15px system-ui,sans-serif;text-shadow:0 1px 2px rgba(0,0,0,0.8);';
const BAR_CSS = 'width:160px;height:8px;border-radius:4px;background:rgba(0,0,0,0.45);overflow:hidden;';
const FILL_CSS = 'height:100%;width:0%;';
const FILL_DEFAULT = '#f5c542';
const LINE_DEFAULT = '#ffffff';
const BIG_HOST_CSS = 'position:fixed;top:14%;left:0;right:0;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none;z-index:15;';
const BIG_CSS = 'padding:6px 22px;border-radius:8px;background:rgba(0,0,0,0.45);font:800 44px system-ui,sans-serif;text-align:center;text-shadow:0 2px 4px rgba(0,0,0,0.9);';

export class ModHud {
	/** Created on the first write: a world with no pack running adds nothing to the DOM. */
	private host: HTMLDivElement | null = null;
	private bigHost: HTMLDivElement | null = null;
	private readonly rows = new Map<string, Row>();

	constructor(private readonly container: HTMLElement) {}

	private ensureHost(): HTMLDivElement {
		if (this.host === null) {
			this.host = document.createElement('div');
			this.host.id = 'mod-hud';
			this.host.style.cssText = HOST_CSS;
			this.container.appendChild(this.host);
		}
		return this.host;
	}

	private ensureBigHost(): HTMLDivElement {
		if (this.bigHost === null) {
			this.bigHost = document.createElement('div');
			this.bigHost.id = 'mod-hud-big';
			this.bigHost.style.cssText = BIG_HOST_CSS;
			this.container.appendChild(this.bigHost);
		}
		return this.bigHost;
	}

	setLine(mod: string, text: string | null, opts: HudLineOpts = {}): void {
		const key = rowKey(mod, opts.row);
		const had = this.rows.get(key);
		const row = had ?? (text === null ? undefined : this.addRow(mod, key));
		if (row === undefined) return;
		const color = hudColor(opts.color);
		const big = opts.big === true;
		let relayout = had === undefined;
		if (row.text !== text) {
			row.text = text;
			row.line.textContent = text ?? '';
			row.line.style.display = text === null ? 'none' : '';
		}
		if (row.color !== color || row.big !== big) {
			relayout ||= row.big !== big;
			row.color = color;
			row.big = big;
			row.line.style.cssText = (big ? BIG_CSS : LINE_CSS) + `color:${color ?? LINE_DEFAULT};display:${row.text === null ? 'none' : ''};`;
		}
		if (relayout) this.layout();
		this.prune(key, row);
	}

	setBar(mod: string, fraction: number | null, opts: HudBarOpts = {}): void {
		const key = rowKey(mod, opts.row);
		const had = this.rows.get(key);
		const row = had ?? (fraction === null ? undefined : this.addRow(mod, key));
		if (row === undefined) return;
		if (had === undefined) this.layout();
		const pct = fraction === null ? null : barPercent(fraction);
		const color = hudColor(opts.color);
		if (row.barColor !== color) {
			row.barColor = color;
			row.fill.style.background = color ?? FILL_DEFAULT;
		}
		if (row.pct !== pct) {
			row.pct = pct;
			if (pct !== null) row.fill.style.width = `${pct}%`;
			row.bar.style.display = pct === null ? 'none' : '';
		}
		this.prune(key, row);
	}

	/** Removes every row of one mod (the host's cleanup on pack-off, a crash or dispose). */
	clearMod(mod: string): void {
		let any = false;
		for (const [key, row] of this.rows) {
			if (row.mod !== mod) continue;
			this.rows.delete(key);
			any = true;
		}
		if (any) this.layout();
	}

	private addRow(mod: string, key: string): Row {
		const el = document.createElement('div');
		el.className = 'mod-hud-row';
		el.style.cssText = 'display:flex;flex-direction:column;gap:3px;';
		const line = document.createElement('div');
		line.className = 'mod-hud-line';
		line.style.cssText = LINE_CSS + 'display:none;';
		const bar = document.createElement('div');
		bar.className = 'mod-hud-bar';
		bar.style.cssText = BAR_CSS + 'display:none;';
		const fill = document.createElement('div');
		fill.className = 'mod-hud-fill';
		fill.style.cssText = FILL_CSS + `background:${FILL_DEFAULT};`;
		bar.appendChild(fill);
		el.append(line, bar);
		const row: Row = { mod, el, line, bar, fill, text: null, pct: null, color: null, barColor: null, big: false };
		this.rows.set(key, row);
		return row; // the caller lays out once the row has its options
	}

	/** A row with neither a line nor a bar goes away. */
	private prune(key: string, row: Row): void {
		if (row.text !== null || row.pct !== null) return;
		this.rows.delete(key);
		this.layout();
	}

	/** The stack: by mod name, then in the order the mod made its rows (Map order; the sort is stable). Big rows go to the centre host. */
	private layout(): void {
		const all = [...this.rows.values()];
		const stacked = all.filter((r) => !r.big).sort((a, b) => (a.mod < b.mod ? -1 : a.mod > b.mod ? 1 : 0));
		const big = all.filter((r) => r.big);
		if (stacked.length > 0 || this.host !== null) this.ensureHost().replaceChildren(...stacked.map((r) => r.el));
		if (big.length > 0 || this.bigHost !== null) this.ensureBigHost().replaceChildren(...big.map((r) => r.el));
	}
}

/** Keys the rows: a mod name is [a-z0-9_-], so the NUL cannot be part of either. */
function rowKey(mod: string, row: string | undefined): string {
	return `${mod}\0${row ?? MAIN_ROW}`;
}
