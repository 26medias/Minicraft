import { ACTION_LABEL, DEFAULT_KEYBINDINGS, ROTATE_KEY_LIVE, visibleActions, type Options } from '../data/keybindings.data';
import { loadOptions, saveOptions } from '../persistence/options';
import { buildControlsPanel } from './controls-panel';
import type { ControlLine } from './controls-model';
import { bindingFromEvent } from '../game/input-gate';

export { visibleActions };

/** A binding as the Options screen shows it: the unbound value '' reads as a dash (spec §11). */
export function bindingLabel(code: string): string {
	return code === '' ? '—' : code;
}

export class OptionsMenu {
	private root: HTMLDivElement;
	private onClose: (() => void) | null = null;
	private current: Options;

	constructor(container: HTMLElement) {
		this.root = document.createElement('div');
		this.root.id = 'menu-root';
		this.root.classList.add('hidden');
		container.appendChild(this.root);
		this.current = loadOptions();
	}

	show(onClose: () => void, touch?: ControlLine[]) {
		this.onClose = onClose;
		this.current = loadOptions();
		this.root.classList.remove('hidden');
		this.root.scrollTop = 0;
		if (!touch) return this.render();
		const card = document.createElement('div');
		card.className = 'menu-card';
		card.innerHTML = '<h1>Touch controls</h1>';
		buildControlsPanel(card, touch);
		const keyboard = document.createElement('button');
		keyboard.textContent = 'Keyboard settings';
		keyboard.onclick = () => this.render();
		const back = document.createElement('button');
		back.className = 'menu-back';
		back.textContent = 'Back';
		back.onclick = () => {
			this.root.classList.add('hidden');
			onClose();
		};
		card.append(keyboard, back);
		this.root.replaceChildren(card);
	}

	private render() {
		this.root.scrollTop = 0;
		this.root.innerHTML = '';
		const card = document.createElement('div');
		card.className = 'menu-card';
		card.innerHTML = `<h1>Options</h1>`;

		const kb = document.createElement('div');
		kb.innerHTML = '<div class="menu-section">Keybindings</div>';
		for (const action of visibleActions(ROTATE_KEY_LIVE)) {
			const row = document.createElement('div');
			row.className = 'keybinding-row';
			const label = document.createElement('span');
			label.textContent = ACTION_LABEL[action];
			const btn = document.createElement('button');
			btn.textContent = bindingLabel(this.current.keybindings[action]);
			btn.onclick = () => {
				btn.textContent = 'Press a key…';
				const capture = (e: KeyboardEvent) => {
					e.preventDefault();
					// A letter action keeps the letter typed (layout-proof), the rest the physical key.
					const code = bindingFromEvent(action, e.code, e.key);
					this.current.keybindings[action] = code;
					btn.textContent = bindingLabel(code);
					window.removeEventListener('keydown', capture, true);
				};
				window.addEventListener('keydown', capture, true);
			};
			row.appendChild(label);
			row.appendChild(btn);
			kb.appendChild(row);
		}
		card.appendChild(kb);

		const actions = document.createElement('div');
		actions.className = 'menu-actions';
		const reset = document.createElement('button');
		reset.textContent = 'Reset Keybindings';
		reset.onclick = () => {
			this.current.keybindings = { ...DEFAULT_KEYBINDINGS };
			this.render();
		};
		const save = document.createElement('button');
		save.textContent = 'Save & Back';
		save.className = 'play-big';
		save.onclick = () => {
			saveOptions(this.current);
			this.root.classList.add('hidden');
			this.onClose?.();
		};
		actions.appendChild(reset);
		actions.appendChild(save);
		card.appendChild(actions);

		this.root.appendChild(card);
	}
}
