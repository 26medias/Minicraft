// The multiplayer player list, stacked on top of the minimap: one row per player, [face] [voice] [name].
import { paintPreview } from './skin-preview';
import { voiceIcon, type PlayerRow } from './player-list-model';

export class PlayerList {
	readonly el: HTMLDivElement;
	private key = '';

	constructor(app: HTMLElement) {
		this.el = document.createElement('div');
		this.el.id = 'player-list';
		app.appendChild(this.el);
	}

	/** Rebuilds the rows only when something shown changed. */
	set(rows: readonly PlayerRow[]): void {
		const key = JSON.stringify(rows.map((r) => [r.id, r.name, r.skin, r.voice, r.self]));
		if (key === this.key) return;
		this.key = key;
		this.el.replaceChildren(
			...rows.map((r) => {
				const row = document.createElement('div');
				row.className = 'player-row' + (r.self ? ' self' : '');
				row.dataset.id = String(r.id);
				row.dataset.voice = r.voice ? 'on' : 'off';
				const face = document.createElement('canvas');
				face.className = 'player-face';
				paintPreview(face, r.skin, 'face');
				const icon = document.createElement('span');
				icon.className = 'player-voice';
				icon.textContent = voiceIcon(r.voice);
				icon.title = r.voice ? 'Talking' : 'Microphone off';
				const name = document.createElement('span');
				name.className = 'player-name';
				name.textContent = r.name;
				row.append(face, icon, name);
				return row;
			}),
		);
	}

	remove(): void {
		this.el.remove();
	}
}
