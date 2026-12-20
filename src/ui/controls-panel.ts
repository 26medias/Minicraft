import type { ControlLine } from './controls-model';

export function buildControlsPanel(card: HTMLElement, rows: ControlLine[]) {
	for (const r of rows) {
		const line = document.createElement('div');
		line.className = 'controls-row';
		const does = document.createElement('span');
		does.className = 'controls-does';
		does.textContent = r.does;
		const keys = document.createElement('span');
		keys.className = 'controls-keys';
		keys.textContent = r.keys;
		line.append(does, keys);
		card.appendChild(line);
	}
}
