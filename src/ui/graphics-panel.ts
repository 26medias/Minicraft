import { getGraphicsSettings, setGraphicsSettings, type GraphicsSettings } from '../persistence/graphics-settings';

type Switch = Exclude<keyof GraphicsSettings, 'resolution'>;

const ROWS: { key: Switch; label: string }[] = [
	{ key: 'tufts', label: 'Grass tufts' },
	{ key: 'sway', label: 'Grass sways in the wind' },
	{ key: 'liquidMotion', label: 'Moving water and lava' },
	{ key: 'sparkle', label: 'Water sparkles in the sun' },
	{ key: 'embers', label: 'Lava sparks' },
	{ key: 'clouds', label: 'Clouds' },
	{ key: 'farLand', label: 'See far away when flying high (slower)' },
];

/**
 * The Esc menu's Graphics view: its switches.
 * Each one applies live and is saved at once. Turning things off makes the game faster.
 */
export function buildGraphicsPanel(card: HTMLElement): void {
	const s = getGraphicsSettings();
	const check = (id: string, label: string, checked: boolean, onChange: (on: boolean) => void) => {
		const row = document.createElement('label');
		row.className = 'audio-row graphics-row';
		const input = document.createElement('input');
		input.type = 'checkbox';
		input.id = id;
		input.checked = checked;
		input.onchange = () => onChange(input.checked);
		const name = document.createElement('span');
		name.textContent = label;
		row.append(input, name);
		card.appendChild(row);
	};
	for (const { key, label } of ROWS) check(`graphics-${key}`, label, s[key], (on) => setGraphicsSettings({ ...getGraphicsSettings(), [key]: on }));
	check('graphics-half', 'Half resolution (faster, blockier)', s.resolution === 'half', (on) =>
		setGraphicsSettings({ ...getGraphicsSettings(), resolution: on ? 'half' : 'full' }),
	);
}
