/** A thumb resting on the stick must not make the player drift. Beyond the rim, keep the direction. */
export function stickAxes(dx: number, dy: number, radius: number) {
	const length = Math.hypot(dx, dy);
	const dead = radius * 0.18;
	if (length <= dead) return { x: 0, y: 0 };
	const gain = Math.min(1, (length - dead) / (radius - dead)) / length;
	return { x: dx * gain, y: dy * gain };
}

/** Track each finger separately. A second finger cannot steal a held control or release it. */
export function bindDrag(
	el: HTMLElement,
	start: (x: number, y: number) => void,
	move: (dx: number, dy: number) => void,
	end: (cancelled: boolean) => void,
) {
	let owner: number | null = null;
	let x = 0, y = 0;
	el.addEventListener('pointerdown', (e) => {
		if (e.pointerType === 'mouse' || owner !== null) return;
		e.preventDefault();
		el.setPointerCapture(e.pointerId);
		owner = e.pointerId;
		el.classList.add('held');
		x = e.clientX;
		y = e.clientY;
		start(x, y);
	});
	el.addEventListener('pointermove', (e) => {
		if (e.pointerId !== owner) return;
		move(e.clientX - x, e.clientY - y);
		x = e.clientX;
		y = e.clientY;
	});
	const release = (e?: PointerEvent) => {
		if (owner === null || (e && e.pointerId !== owner)) return;
		owner = null;
		el.classList.remove('held');
		end(e?.type !== 'pointerup');
	};
	el.addEventListener('pointerup', release);
	el.addEventListener('pointercancel', release);
	el.addEventListener('lostpointercapture', release);
	return () => release();
}
