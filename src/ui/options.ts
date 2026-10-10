import { ACTION_LABEL, DEFAULT_KEYBINDINGS, visibleActions, type Options } from '../data/keybindings.data';
import { loadOptions, saveOptions } from '../persistence/options';
import { bindingFromEvent } from '../game/input-gate';
import { hasFacingBlocks } from '../mods/registry';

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

	show(onClose: () => void) {
		this.onClose = onClose;
		this.current = loadOptions();
		this.root.classList.remove('hidden');
		this.render();
	}

	private render() {
		this.root.innerHTML = '';
		const card = document.createElement('div');
		card.className = 'menu-card';
		card.innerHTML = `<h1>Options</h1>`;

		const kb = document.createElement('div');
		kb.innerHTML = '<div class="menu-section">Keybindings</div>';
		// No facing block compiled in: the R row is hidden, as on the Controls screen (mod system spec §4).
		for (const action of visibleActions(hasFacingBlocks())) {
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
