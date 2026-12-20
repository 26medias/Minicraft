export type PointerState = {
	locked: boolean;
	request: () => void;
	onChange: (locked: boolean) => void;
};

export function setupPointerLock(
	canvas: HTMLElement,
	onMouseMove: (dx: number, dy: number) => void,
	usingTouch: () => boolean,
): PointerState {
	const state: PointerState = { locked: false, onChange: () => {}, request };

	function request() {
		// Touch taps can produce a compatibility click. Never try to lock for one.
		if (usingTouch() || state.locked) return;
		const result = canvas.requestPointerLock?.() as unknown;
		if (result instanceof Promise) result.catch(() => {}); // e.g. Chrome's Esc cooldown
	}
	canvas.addEventListener('click', request);

	document.addEventListener('pointerlockchange', () => {
		state.locked = document.pointerLockElement === canvas;
		state.onChange(state.locked);
	});

	document.addEventListener('mousemove', (e) => {
		if (!state.locked) return;
		onMouseMove(e.movementX, e.movementY);
	});

	return state;
}
