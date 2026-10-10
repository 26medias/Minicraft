/**
 * The mods' HUD (mod system spec §7.2): ONE line and ONE bar per mod, stacked by mod name, top-left under the world name. A mod
 * sets them through the host (`api.hud.line` / `api.hud.bar`); a null clears. The DOM is written only when the text or the whole
 * percent changed, so a mod that sets its line every tick costs nothing. Styled inline (no stylesheet entry), because nothing
 * but the mods uses it.
 */

/** A bar's fraction as a whole percent in 0..100 (NaN reads as 0). */
export function barPercent(fraction: number): number {
	return fraction === fraction ? Math.round(Math.min(1, Math.max(0, fraction)) * 100) : 0;
}

type Row = { el: HTMLDivElement; line: HTMLDivElement; bar: HTMLDivElement; fill: HTMLDivElement; text: string | null; pct: number | null };

const HOST_CSS = 'position:fixed;top:48px;left:12px;display:flex;flex-direction:column;gap:6px;pointer-events:none;z-index:15;';
const LINE_CSS = 'padding:3px 10px;border-radius:4px;background:rgba(0,0,0,0.45);color:#fff;font:600 15px system-ui,sans-serif;text-shadow:0 1px 2px rgba(0,0,0,0.8);';
const BAR_CSS = 'width:160px;height:8px;border-radius:4px;background:rgba(0,0,0,0.45);overflow:hidden;';
const FILL_CSS = 'height:100%;width:0%;background:#f5c542;';

export class ModHud {
	/** Created on the first write: a world with no pack running adds nothing to the DOM. */
	private host: HTMLDivElement | null = null;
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

	setLine(mod: string, text: string | null): void {
		const row = this.rows.get(mod) ?? (text === null ? undefined : this.addRow(mod));
		if (row === undefined || row.text === text) return;
		row.text = text;
		row.line.textContent = text ?? '';
		row.line.style.display = text === null ? 'none' : '';
		this.prune(mod, row);
	}

	setBar(mod: string, fraction: number | null): void {
		const row = this.rows.get(mod) ?? (fraction === null ? undefined : this.addRow(mod));
		if (row === undefined) return;
		const pct = fraction === null ? null : barPercent(fraction);
		if (row.pct === pct) return;
		row.pct = pct;
		if (pct !== null) row.fill.style.width = `${pct}%`;
		row.bar.style.display = pct === null ? 'none' : '';
		this.prune(mod, row);
	}

	private addRow(mod: string): Row {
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
		fill.style.cssText = FILL_CSS;
		bar.appendChild(fill);
		el.append(line, bar);
		const row: Row = { el, line, bar, fill, text: null, pct: null };
		this.rows.set(mod, row);
		this.layout();
		return row;
	}

	/** A row with neither a line nor a bar goes away. */
	private prune(mod: string, row: Row): void {
		if (row.text !== null || row.pct !== null) return;
		this.rows.delete(mod);
		this.layout();
	}

	/** Stacked by mod name. */
	private layout(): void {
		this.ensureHost().replaceChildren(...[...this.rows.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, r]) => r.el));
	}
}
