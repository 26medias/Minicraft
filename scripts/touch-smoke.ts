// npm run smoke:touch — isolated, local-only worlds. Only the timer is fast-forwarded.
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import type { GameLoop } from '../src/game/loop';
import type { Player, Keys } from '../src/game/player';
import type { FpCamera } from '../src/engine/render/camera';
import { buildNormalAtlas } from './lib/atlas';

declare const __mc: { loop: GameLoop; player: Player; keys: Keys; cam: FpCamera; apiUrl: string; playtime: { setRemaining: (ms: number) => void } };
const portrait = { width: 390, height: 844 };
const landscape = { width: 740, height: 340 };
type Finger = { x: number; y: number; id: number };

async function centre(p: Page, selector: string, id = 1): Promise<Finger> {
	const box = await p.locator(selector).boundingBox();
	assert(box, selector);
	return { x: box.x + box.width / 2, y: box.y + box.height / 2, id };
}

async function createWorld(p: Page, url: string, touch: boolean, earn = false) {
	await p.goto(url);
	if (touch && !earn) {
		await p.tap('#home-options');
		await p.waitForSelector('.controls-row');
		await p.tap('#menu-root:not(.hidden) .menu-back');
	}
	for (const selector of ['#home-single', '#single-new']) {
		if (touch) await p.tap(selector);
		else await p.click(selector);
	}
	// Pin only the random default seed for a repeatable hill and view.
	await p.locator('#w-seed').evaluate((el: HTMLInputElement) => { el.value = '3'; });
	if (earn) await p.tap('#w-must-mine');
	for (const selector of ['#w-create', '#single-play']) {
		if (touch) await p.tap(selector);
		else await p.click(selector);
		if (earn && selector === '#w-create') await p.tap('#duration-minus');
	}
	await p.waitForFunction(() => typeof __mc !== 'undefined' && __mc.player.grounded, null, { timeout: 60_000 });
	assert.equal(await p.evaluate(() => __mc.apiUrl), '');
}

async function play(p: Page, url: string) {
	const session = await p.context().newCDPSession(p);
	const gesture = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...touchPoints: Finger[]) =>
		session.send('Input.dispatchTouchEvent', { type, touchPoints });
	const tap = (id: string) => p.tap('#touch-' + id);
	await p.addInitScript(() => {
		// A touch-only browser with no pointer lock API.
		Object.defineProperty(HTMLElement.prototype, 'requestPointerLock', { value: undefined });
	});
	await createWorld(p, url, true);
	await tap('inventory');
	assert(await p.isVisible('.inventory-grid'));
	assert(!await p.evaluate(() => document.activeElement instanceof HTMLInputElement));
	await p.tap('.inventory-tile[data-block="red_wool"]');
	await p.tap('.inventory-close');
	assert.equal(await p.evaluate(() => __mc.player.hotbar[0]), 10);
	await p.locator('#hud-hotbar .hotbar-slot').nth(1).tap();
	assert.equal(await p.evaluate(() => __mc.player.selected), 1);

	const pitch = await p.evaluate(() => __mc.cam.pitch);
	const aim = { id: 1, x: 194, y: 330 };
	await gesture('touchStart', aim);
	await gesture('touchMove', { ...aim, y: aim.y + (pitch + 0.68) / 0.0075 });
	await gesture('touchEnd');
	await p.waitForFunction(() => __mc.cam.pitch < -0.55 && !!__mc.loop.aimedCell());
	await tap('place');
	await p.waitForFunction(() => __mc.loop.aimedCell()?.id === 2);
	await p.locator('#hud-hotbar .hotbar-slot').first().tap();
	await tap('more');
	await tap('replace');
	await p.waitForFunction(() => __mc.loop.aimedCell()?.id === 10);
	await gesture('touchStart', await centre(p, '#touch-mine'));
	await p.waitForFunction(() => !!__mc.loop.miningInfo());
	await p.waitForFunction(() => __mc.loop.aimedCell()?.id !== 10);
	await gesture('touchEnd');
	assert.equal(await p.evaluate(() => __mc.loop.miningInfo()), null);
	console.log('Passed bag, hotbar, drag to aim, place, replace and hold to mine');

	for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 1024, height: 768 }, landscape]) {
		await p.setViewportSize(size);
		const hidden = await p.evaluate(() =>
			[...document.querySelectorAll<HTMLElement>('#touch-controls button, #touch-stick, #hud-hotbar .hotbar-slot')]
				.filter((el) => {
					const r = el.getBoundingClientRect();
					if (!r.width) return false;
					return r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight ||
						!el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
				})
				.map((el) => el.id || el.title)
		);
		assert.deepEqual(hidden, [], `Unreachable controls at ${size.width}×${size.height}: ${hidden}`);
	}
	console.log('Passed phone and tablet control bounds and hit tests');

	await tap('jump');
	await p.waitForFunction(() => !__mc.player.grounded);
	await p.waitForFunction(() => __mc.player.grounded);
	await tap('toggleFly');
	await tap('flySpeedUp');
	assert.equal(await p.evaluate(() => __mc.player.flySpeedTier), 3);
	await tap('flySpeedDown');
	const stick = await centre(p, '#touch-stick');
	const look = { x: 395, y: 180, id: 2 };
	const before = await p.evaluate(() => ({ yaw: __mc.cam.yaw, x: __mc.player.position[0], z: __mc.player.position[2] }));
	await gesture('touchStart', stick);
	await gesture('touchStart', stick, look);
	await gesture('touchMove', { ...stick, x: stick.x + 45 }, { ...look, x: 450 });
	await p.waitForFunction((b) =>
		Math.abs(b.yaw - __mc.cam.yaw) > 0.2 && Math.hypot(b.x - __mc.player.position[0], b.z - __mc.player.position[2]) > 0.1, before);
	await gesture('touchCancel');
	assert.deepEqual(await p.evaluate(() => __mc.keys.touch?.stick), { x: 0, y: 0 });
	await gesture('touchStart', stick);
	const moved = { ...stick, y: stick.y - 45 };
	await gesture('touchMove', moved);
	const pause = await centre(p, '#touch-pause', 2);
	await gesture('touchStart', moved, pause);
	await gesture('touchEnd');
	await p.waitForSelector('#pause-resume');
	assert.deepEqual(await p.evaluate(() => __mc.keys.touch?.stick), { x: 0, y: 0 });
	assert(await p.isHidden('#touch-stick'));
	await p.tap('#pause-controls');
	assert.match(await p.innerText('#pause-root'), /Swipe the world/);
	await p.tap('#pause-back');
	await p.tap('#pause-resume');
	assert(!await p.evaluate(() => __mc.loop.paused));
	console.log('Passed jump, flight, concurrent movement and look, cancellation, pause and resume');

	await tap('toggleMap');
	await p.tap('#world-map-in');
	await p.tap('#world-map-close');
	await tap('more');
	await tap('pickLightColor');
	await p.locator('.color-picker-tile').first().tap();
	await tap('inventory');
	await p.tap('[data-tab="craft"]');
	assert(await p.isHidden('.inventory-grid'));
	assert(await p.isVisible('.craft-grid'));
	await p.tap('.inventory-close');
	await tap('pause');
	await p.tap('#pause-quit');
	await p.waitForSelector('#home-single');
	await p.tap('#home-single');
	await p.waitForSelector('#single-worlds .world-row');
	console.log('Passed map, color picker, landscape inventory and quit with a saved world');
}

async function main() {
	buildNormalAtlas();
	process.env.VITE_MINICRAFT_API_URL = process.env.VITE_MINICRAFT_MP_URL = process.env.VITE_MINICRAFT_MP_TOKEN = '';
	const server = await createServer({ server: { host: '127.0.0.1', port: 5283, strictPort: true } });
	await server.listen();
	try {
		const url = server.resolvedUrls!.local[0];
		const browser = await chromium.launch({ args: ['--mute-audio', '--enable-unsafe-swiftshader'] });
		try {
			const errors: string[] = [];
			const page = async (touch: boolean) => {
				const p = await browser.newPage({ hasTouch: touch, isMobile: touch, viewport: touch ? portrait : { width: 1280, height: 720 } });
				p.on('pageerror', (e) => errors.push(e.message));
				await p.route('**/*', (route) => {
					if (route.request().url().startsWith(url)) return route.continue();
					errors.push('Unexpected network request');
					return route.abort();
				});
				return p;
			};
			const phone = await page(true);
			await play(phone, url);
			await phone.close();

			const earn = await page(true);
			await createWorld(earn, url, true, true);
			await earn.tap('#touch-inventory');
			await earn.tap('[data-tab="craft"]');
			await earn.locator('.craft-card.ready .craft-button').first().tap();
			await earn.waitForFunction(() => __mc.player.inventory.oak_planks > 0);
			await earn.tap('[data-tab="research"]');
			await earn.locator('.rt-card').first().tap();
			await earn.tap('[data-tab="quests"]');
			await earn.tap('.inventory-close');
			await earn.tap('#touch-inventory');
			await earn.evaluate(() => __mc.playtime.setRemaining(0));
			await earn.waitForSelector('#playtime-freeze:not(.hidden)');
			assert(await earn.isHidden('#touch-controls'));
			assert(await earn.isHidden('#inventory-root'));
			await earn.tap('.playtime-button');
			await earn.waitForSelector('#home-single');
			await earn.close();
			console.log('Passed earn-world crafting, research, quests and time limit');

			const desktop = await page(false);
			await createWorld(desktop, url, false);
			assert(await desktop.isHidden('#touch-controls'));
			await desktop.keyboard.press('Digit3');
			assert.equal(await desktop.evaluate(() => __mc.player.selected), 2);
			await desktop.mouse.click(640, 360);
			await desktop.waitForFunction(() => !!document.pointerLockElement);
			await desktop.keyboard.press('i');
			await desktop.waitForSelector('.inventory-search:focus');
			await desktop.keyboard.press('Escape');
			await desktop.waitForSelector('#inventory-root.hidden', { state: 'attached' });
			assert.deepEqual(errors, []);
			console.log('Passed desktop pointer lock, number keys, inventory focus and Escape');
		} finally {
			await browser.close();
		}
	} finally {
		await server.close();
	}
}

await main();
