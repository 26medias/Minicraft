import type { Action } from '../data/keybindings.data';
import { bindDrag, stickAxes } from '../engine/input/touch';
import type { TouchInput } from '../game/player';
import type { ControlLine } from './controls-model';

export type TouchAction = Action | 'pause' | 'place' | 'replace' | 'stats';

/** Start with the primary device. On a hybrid, a real mouse press on the world takes the mouse back. */
export function trackTouch(app: HTMLElement, canvas: HTMLElement, reset: () => void) {
	const active = () => app.classList.contains('touch');
	app.classList.toggle('touch', matchMedia('(pointer: coarse)').matches || !canvas.requestPointerLock);
	window.addEventListener('pointerdown', (e) => {
		const finger = e.pointerType === 'touch' || e.pointerType === 'pen';
		if (!finger && (e.target !== canvas || !canvas.requestPointerLock)) return;
		if (active() === finger) return;
		reset();
		app.classList.toggle('touch', finger);
		if (finger && document.pointerLockElement) document.exitPointerLock();
	}, true);
	return active;
}

export function touchRows(multiplayer: boolean): ControlLine[] {
	return [
		{ does: 'Move', keys: 'Drag the stick' },
		{ does: 'Look and aim', keys: 'Swipe the world' },
		{ does: 'Jump', keys: 'Tap Jump' },
		{ does: 'Break a block', keys: 'Hold Mine' },
		{ does: 'Build', keys: 'Tap Place' },
		{ does: 'Choose a block', keys: 'Tap a slot' },
		{ does: 'Inventory and crafting', keys: 'Bag' },
		{ does: 'World map', keys: 'Map' },
		{ does: 'Pause or quit', keys: 'Menu' },
		{ does: 'Fly or land', keys: 'Fly or Walk' },
		{ does: 'Fly or swim up', keys: 'Look up and move forward' },
		{ does: 'Flight speed', keys: 'Slower or Faster' },
		{ does: 'Swap a block', keys: 'More → Replace' },
		{ does: 'Change pickaxe', keys: 'More → Pickaxe' },
		{ does: 'Build shapes', keys: 'More → Shape or Turn' },
		{ does: 'Light TNT', keys: 'More → Light TNT' },
		{ does: 'Lamp color', keys: 'More → Color' },
		{ does: 'Stop bouncing', keys: 'More → No bounce' },
		...(multiplayer ? [{ does: 'Talk to friends', keys: 'More → Mic' }] : []),
	];
}

// Small silhouettes above the words let a beginning reader recognize the main buttons.
const icons = {
	pause: 'M6 4v16M17 4v16',
	inventory: 'M8 6V3h8v3M4 21V9l3-3h10l3 3v12ZM8 21v-8h8v8',
	toggleMap: 'M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3ZM9 3v15M15 6v15',
	toggleFly: 'M3 17L21 3l-5 16-5-4-4 5v-6L21 3',
	more: 'M3 12h2m6 0h2m6 0h2',
	jump: 'M12 18V3M5 10l7-7 7 7M5 21h14',
	mine: 'M3 21 16 8M7 4h6l7 7v6l-5-7-2-2Z',
	place: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10',
	flySpeedDown: 'M4 12h16',
	flySpeedUp: 'M4 12h16M12 4v16',
};

function button(id: string, label: string) {
	const el = document.createElement('button');
	el.id = 'touch-' + id;
	el.type = 'button';
	el.tabIndex = -1;
	const path = icons[id as keyof typeof icons];
	if (path) el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
	el.append(label);
	return el;
}

export class TouchControls {
	readonly input: TouchInput = { stick: { x: 0, y: 0 }, jump: false, jumpPressed: false, sneak: false };
	private root = document.createElement('div');
	private extras = document.createElement('div');
	private fly = button('toggleFly', 'Fly');
	private more = button('more', 'More');
	private bounce = button('sneak', 'No bounce');
	private releases: (() => void)[] = [];

	constructor(
		app: HTMLElement, canvas: HTMLElement, multiplayer: boolean,
		press: (action: TouchAction) => void,
		mine: (held: boolean) => void,
		look: (dx: number, dy: number) => void,
	) {
		this.root.id = 'touch-controls';
		const bar = document.createElement('div');
		bar.className = 'touch-bar';
		const actions = document.createElement('div');
		actions.className = 'touch-actions';
		this.extras.className = 'touch-extras';
		this.extras.hidden = true;
		const panel = document.createElement('div');
		this.extras.append(panel);
		this.extras.onclick = (e) => {
			if (e.target === this.extras) this.showMore(false);
		};

		// Let the primary tap finish before changing screens, or its compatibility click
		// can hit the newly exposed button. Secondary touches do not generate a click.
		const tap = (el: HTMLButtonElement, run: () => void) => {
			el.addEventListener('pointerup', (e) => {
				if (e.isPrimary || e.button !== 0 || document.elementFromPoint(e.clientX, e.clientY) !== el) return;
				run();
			});
			el.onclick = run;
		};
		const action = (id: TouchAction, label: string) => {
			const el = button(id, label);
			tap(el, () => {
				this.showMore(false);
				press(id);
			});
			return el;
		};
		tap(this.fly, () => press('toggleFly'));
		tap(this.more, () => {
			this.releaseFingers();
			this.showMore(true);
		});
		bar.append(action('pause', 'Menu'), action('inventory', 'Bag'), action('toggleMap', 'Map'), this.fly, this.more);
		tap(this.bounce, () => {
			this.input.sneak = !this.input.sneak;
			this.showBounceState();
			this.showMore(false);
		});
		const done = button('done', 'Done');
		tap(done, () => this.showMore(false));
		panel.append(
			action('replace', 'Replace'), action('rotate', 'Turn'), action('cycleShape', 'Shape'),
			action('cyclePickaxe', 'Pickaxe'), action('ignite', 'Light TNT'), action('pickLightColor', 'Color'),
			this.bounce, action('stats', 'FPS'),
		);
		if (multiplayer) panel.append(action('toggleVoice', 'Mic'));
		panel.append(done);

		const jump = button('jump', 'Jump');
		const dig = button('mine', 'Mine');
		actions.append(jump, action('flySpeedDown', 'Slower'), action('flySpeedUp', 'Faster'), dig, action('place', 'Place'));
		const stick = document.createElement('div');
		stick.id = 'touch-stick';
		stick.setAttribute('aria-label', 'Move');
		const knob = document.createElement('div');
		stick.append(knob);
		this.root.append(bar, stick, actions, this.extras);
		app.append(this.root);

		let x = 0, y = 0, radius = 0;
		this.releases.push(
			bindDrag(stick, (cx, cy) => {
				const box = stick.getBoundingClientRect();
				radius = box.width * 0.34;
				x = y = 0;
				// The ring follows the landing point. The thumb can travel beyond it.
				stick.style.transform = `translate(${cx - box.left - box.width / 2}px, ${cy - box.top - box.height / 2}px)`;
			}, (dx, dy) => {
				x += dx;
				y += dy;
				this.input.stick = stickAxes(x, y, radius);
				const scale = radius / Math.max(radius, Math.hypot(x, y));
				knob.style.transform = `translate(${x * scale}px, ${y * scale}px)`;
			}, () => {
				this.input.stick = { x: 0, y: 0 };
				stick.style.transform = knob.style.transform = '';
			}),
			bindDrag(canvas, () => {}, look, () => {}),
			bindDrag(dig, () => mine(true), look, () => mine(false)),
			bindDrag(jump, () => {
				this.input.jump = this.input.jumpPressed = true;
			}, () => {}, (cancelled) => {
				this.input.jump = false;
				if (cancelled) this.input.jumpPressed = false;
			}),
		);
		const reset = () => this.reset();
		window.addEventListener('blur', reset);
		window.addEventListener('resize', reset);
		window.addEventListener('pagehide', reset);
		document.addEventListener('visibilitychange', reset);
	}

	private showMore(open: boolean) {
		this.extras.hidden = !open;
		this.more.setAttribute('aria-expanded', String(open));
	}

	setFlying(flying: boolean) {
		if (flying === this.root.classList.contains('flying')) return;
		this.root.classList.toggle('flying', flying);
		this.fly.lastChild!.textContent = flying ? 'Walk' : 'Fly';
	}

	private showBounceState() {
		this.bounce.setAttribute('aria-pressed', String(this.input.sneak));
		this.more.classList.toggle('no-bounce', this.input.sneak);
	}

	private releaseFingers() {
		for (const release of this.releases) release();
		this.input.jumpPressed = false;
	}

	reset() {
		this.releaseFingers();
		this.input.sneak = false;
		this.showBounceState();
		this.showMore(false);
	}

	setBlocked(blocked: boolean) {
		this.root.hidden = blocked;
		if (blocked) this.reset();
	}
}
