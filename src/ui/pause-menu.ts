import type { ControlLine } from './controls-model';
import { buildAudioPanel } from './audio-panel';
import { buildGraphicsPanel } from './graphics-panel';
import { ACTIVE_PACKS } from '../mods/registry';

export type PauseMenuButton = { id: string; text: string; disabled: boolean };
export type PauseMenuLink = { id: string; text: string; href: string };

/**
 * The name of the Esc entry (and the title of its panel) for these packs (siege spec B10): the pack's own label while exactly ONE
 * pack is compiled in ("Treasure Siege"), "Mods" for two or more. The element id stays `pause-mods` for any number.
 */
export function modsEntryName(packs: readonly { label: string }[]): string {
	return packs.length === 1 ? packs[0].label : 'Mods';
}

/**
 * The Esc menu's items for solo play, as a pure function of the packs compiled in (mod system ruling A8, spec §10). With no pack
 * it is exactly what the Playwright capture in `src/mods/nopack.golden.json` holds (no Mods entry); with packs an entry follows
 * Graphics, named by `modsEntryName`. Multiplayer's extras (Leave this kingdom, the voice switch) are placed by `PauseMenu.render`.
 */
export function pauseMenuItems(packs: readonly { label: string }[]): { buttons: PauseMenuButton[]; links: PauseMenuLink[] } {
	const buttons: PauseMenuButton[] = [
		{ id: 'pause-resume', text: 'Return to Game', disabled: false },
		{ id: 'pause-controls', text: 'Controls', disabled: false },
		{ id: 'pause-audio', text: 'Audio', disabled: false },
		{ id: 'pause-graphics', text: 'Graphics', disabled: false },
	];
	if (packs.length > 0) buttons.push({ id: 'pause-mods', text: modsEntryName(packs), disabled: false });
	buttons.push({ id: 'pause-quit', text: 'Quit to Menu', disabled: false });
	return { buttons, links: [{ id: 'pause-credits', text: 'Texture credits', href: 'CREDITS.txt' }] };
}

/**
 * The Esc menu over the running game (pause menu spec §3.3–§3.5): one .menu-card, like the main
 * menu, on a dimmed backdrop. DOM only — main.ts owns pausing, the pointer lock and quitting.
 * A click on the backdrop does nothing; Return to Game is the one way back.
 */
export class PauseMenu {
	private root: HTMLDivElement;
	private title = '';
	private view: 'card' | 'controls' | 'audio' | 'graphics' | 'mods' = 'card';
	private quitting = false;
	onResume: (() => void) | null = null;
	onQuit: (() => void) | null = null;
	/** Multiplayer only: the "Talk to friends" switch's label and state (docs/voice.md). null in solo. */
	voiceItem: (() => { label: string; disabled: boolean }) | null = null;
	onVoiceToggle: (() => void) | null = null;
	/**
	 * Multiplayer only: true while the player stands inside a kingdom that is not theirs (kingdoms spec R10), which
	 * shows "Leave this kingdom". Checked when the card renders (on open). null in solo.
	 */
	leaveKingdomItem: (() => boolean) | null = null;
	/** "Leave this kingdom": main.ts puts the player just outside the box and closes the menu. */
	onLeaveKingdom: (() => void) | null = null;
	/**
	 * Solo with a pack host: draws the Mods panel into the card (mods-panel.ts). null in multiplayer and wherever there is no host, which
	 * leaves the Mods entry out. The entry also needs a compiled pack (`pauseMenuItems(packs)`).
	 */
	modsPanel: ((card: HTMLElement) => void) | null = null;
	/**
	 * Multiplayer: the packs the Esc entry names, read each time the card or the panel draws (the world's list can change while the game runs).
	 * An empty list leaves the entry out. null (solo) means every compiled pack.
	 */
	modsPacks: (() => readonly { label: string }[]) | null = null;

	constructor(container: HTMLElement, private rows: () => ControlLine[]) {
		this.root = document.createElement('div');
		this.root.id = 'pause-root';
		this.root.classList.add('hidden');
		container.appendChild(this.root);
	}

	/** The packs the Mods entry is made for: none without a panel, else `modsPacks` (multiplayer) or every compiled pack (solo). */
	private entryPacks(): readonly { label: string }[] {
		if (this.modsPanel === null) return [];
		return this.modsPacks?.() ?? ACTIVE_PACKS;
	}

	get isOpen(): boolean {
		return !this.root.classList.contains('hidden');
	}

	/** A sub-view (Controls, Audio, Graphics or Mods) is up: Esc goes back to the card, not to the game. */
	get controlsShown(): boolean {
		return this.isOpen && this.view !== 'card';
	}

	open(title: string): void {
		this.title = title;
		this.view = 'card';
		this.render();
		this.root.classList.remove('hidden');
		this.root.querySelector<HTMLButtonElement>('#pause-resume')?.focus();
	}

	close(): void {
		this.root.classList.add('hidden');
		this.view = 'card';
		this.root.innerHTML = '';
	}

	showCard(): void {
		this.view = 'card';
		this.render();
		// Back to Return to Game, so Space/Enter on the card always mean "back to the game".
		this.root.querySelector<HTMLButtonElement>('#pause-resume')?.focus();
	}

	showControls(): void {
		this.view = 'controls';
		this.render();
		this.root.querySelector<HTMLButtonElement>('#pause-back')?.focus();
	}

	showAudio(): void {
		this.view = 'audio';
		this.render();
		this.root.querySelector<HTMLInputElement>('#audio-music')?.focus();
	}

	showGraphics(): void {
		this.view = 'graphics';
		this.render();
		this.root.querySelector<HTMLInputElement>('#graphics-tufts')?.focus();
	}

	showMods(): void {
		this.view = 'mods';
		this.render();
		this.root.querySelector<HTMLButtonElement>('#pause-back')?.focus();
	}

	setQuitting(): void {
		this.quitting = true;
		this.view = 'card';
		this.render();
	}

	private button(parent: HTMLElement, id: string, text: string, onClick: () => void, className?: string): void {
		const b = document.createElement('button');
		b.id = id;
		b.textContent = text;
		if (className) b.className = className;
		b.disabled = this.quitting;
		b.onclick = onClick;
		parent.appendChild(b);
	}

	/** Multiplayer only: the "Talk to friends" switch, just above Quit to Menu. */
	private voiceButton(card: HTMLElement): void {
		const voice = this.voiceItem?.();
		if (!voice) return;
		this.button(card, 'pause-voice', voice.label, () => {
			this.onVoiceToggle?.();
			this.render();
			this.root.querySelector<HTMLButtonElement>('#pause-voice')?.focus();
		});
		if (voice.disabled) card.querySelector<HTMLButtonElement>('#pause-voice')!.disabled = true;
	}

	private render(): void {
		this.root.innerHTML = '';
		const card = document.createElement('div');
		card.className = 'menu-card';
		const h = document.createElement('h1');
		h.id = 'pause-title';
		card.appendChild(h);
		if (this.view === 'controls') {
			h.textContent = 'Controls';
			for (const r of this.rows()) {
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
			this.button(card, 'pause-back', 'Back', () => this.showCard(), 'menu-back');
		} else if (this.view === 'audio') {
			h.textContent = 'Audio';
			buildAudioPanel(card);
			this.button(card, 'pause-back', 'Back', () => this.showCard(), 'menu-back');
		} else if (this.view === 'graphics') {
			h.textContent = 'Graphics';
			buildGraphicsPanel(card);
			this.button(card, 'pause-back', 'Back', () => this.showCard(), 'menu-back');
		} else if (this.view === 'mods') {
			h.textContent = modsEntryName(this.entryPacks());
			this.modsPanel?.(card);
			this.button(card, 'pause-back', 'Back', () => this.showCard(), 'menu-back');
		} else {
			h.textContent = this.title;
			const actions: Record<string, () => void> = {
				'pause-resume': () => this.onResume?.(),
				'pause-controls': () => this.showControls(),
				'pause-audio': () => this.showAudio(),
				'pause-graphics': () => this.showGraphics(),
				'pause-mods': () => this.showMods(),
				'pause-quit': () => this.onQuit?.(),
			};
			for (const item of pauseMenuItems(this.entryPacks()).buttons) {
				if (item.id === 'pause-quit') this.voiceButton(card);
				const text = item.id === 'pause-quit' && this.quitting ? 'Saving…' : item.text;
				const className = item.id === 'pause-resume' ? 'home-button' : item.id === 'pause-quit' ? 'pause-quit' : undefined;
				this.button(card, item.id, text, actions[item.id], className);
				if (item.id === 'pause-resume' && this.leaveKingdomItem?.()) this.button(card, 'pause-leave-kingdom', 'Leave this kingdom', () => this.onLeaveKingdom?.());
			}
			if (!this.quitting) {
				const credits = document.createElement('a');
				credits.id = 'pause-credits';
				credits.className = 'menu-credits';
				credits.href = 'CREDITS.txt'; // relative: next to index.html at any subpath (vite base './')
				credits.target = '_blank';
				credits.rel = 'noopener';
				credits.textContent = 'Texture credits';
				card.appendChild(credits);
			}
		}
		this.root.appendChild(card);
	}
}
