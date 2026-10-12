export type Action =
	| 'forward'
	| 'back'
	| 'left'
	| 'right'
	| 'jump'
	| 'slot1'
	| 'slot2'
	| 'slot3'
	| 'slot4'
	| 'slot5'
	| 'slot6'
	| 'slot7'
	| 'slot8'
	| 'slot9'
	| 'toggleFly'
	| 'flySpeedUp'
	| 'flySpeedDown'
	| 'ignite'
	| 'pickLightColor'
	| 'inventory'
	| 'cyclePickaxe'
	| 'toggleVoice'
	| 'toggleMap'
	| 'rotate'
	| 'cycleShape';

export const ACTIONS: Action[] = [
	'forward',
	'back',
	'left',
	'right',
	'jump',
	'slot1',
	'slot2',
	'slot3',
	'slot4',
	'slot5',
	'slot6',
	'slot7',
	'slot8',
	'slot9',
	'toggleFly',
	'flySpeedUp',
	'flySpeedDown',
	'ignite',
	'pickLightColor',
	'inventory',
	'cyclePickaxe',
	'toggleVoice',
	'toggleMap',
	'cycleShape',
	'rotate',
];

/**
 * True in every build: R has a job with no facing block compiled in (it turns the placing shape). Pass it where the code asked
 * `hasFacingBlocks()` for the R key (the key map, the Controls screen and the Options list).
 */
export const ROTATE_KEY_LIVE = true;

/**
 * The actions a screen lists. `rotate` (R turns a facing block, mod system spec §4) stays in `Action`, `ACTIONS` and the
 * stored options, but a build with no facing block compiled in neither shows it nor acts on it: pass `hasFacingBlocks()`.
 */
export function visibleActions(hasFacing: boolean): Action[] {
	return hasFacing ? ACTIONS : ACTIONS.filter((a) => a !== 'rotate');
}

export const ACTION_LABEL: Record<Action, string> = {
	forward: 'Move Forward',
	back: 'Move Back',
	left: 'Strafe Left',
	right: 'Strafe Right',
	jump: 'Jump',
	slot1: 'Hotbar 1',
	slot2: 'Hotbar 2',
	slot3: 'Hotbar 3',
	slot4: 'Hotbar 4',
	slot5: 'Hotbar 5',
	slot6: 'Hotbar 6',
	slot7: 'Hotbar 7',
	slot8: 'Hotbar 8',
	slot9: 'Hotbar 9',
	toggleFly: 'Toggle Fly',
	flySpeedUp: 'Fly Faster',
	flySpeedDown: 'Fly Slower',
	ignite: 'Ignite TNT',
	pickLightColor: 'Pick Light Color',
	inventory: 'Open Inventory',
	cyclePickaxe: 'Switch Pickaxe',
	toggleVoice: 'Talk (multiplayer)',
	toggleMap: 'Map',
	rotate: 'Turn a Block',
	cycleShape: 'Switch Placing Shape',
};

export const DEFAULT_KEYBINDINGS: Record<Action, string> = {
	forward: 'KeyW',
	back: 'KeyS',
	left: 'KeyA',
	right: 'KeyD',
	jump: 'Space',
	slot1: 'Digit1',
	slot2: 'Digit2',
	slot3: 'Digit3',
	slot4: 'Digit4',
	slot5: 'Digit5',
	slot6: 'Digit6',
	slot7: 'Digit7',
	slot8: 'Digit8',
	slot9: 'Digit9',
	toggleFly: 'KeyF',
	flySpeedUp: 'Equal',
	flySpeedDown: 'Minus',
	ignite: 'KeyE',
	pickLightColor: 'KeyC',
	inventory: 'KeyI',
	cyclePickaxe: 'KeyP',
	toggleVoice: 'KeyV',
	toggleMap: 'KeyM',
	rotate: 'KeyR',
	cycleShape: 'KeyT',
};

export type Options = {
	keybindings: Record<Action, string>;
	currentLightColor: string;
	/** The parent's maximum play duration in minutes, from DURATION_CHOICES_MIN; null = No limit. */
	maxDurationMin: number | null;
};
