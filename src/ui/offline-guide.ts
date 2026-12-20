// Only the PWA build installs a worker. Multiplayer requests always go to the server.
let setup: Promise<void> | undefined;

async function prepareOffline(): Promise<void> {
	const workers = navigator.serviceWorker;
	const url = new URL('./sw.js', location.href).href;
	if (workers.controller?.scriptURL === url) return;
	const registration = await workers.register(url, { updateViaCache: 'none' });
	if (registration.active?.state === 'activated') return;
	const worker = registration.installing ?? registration.waiting ?? registration.active;
	if (!worker) throw new Error('Offline download did not start');
	// ready alone would wait forever if the download failed.
	await new Promise<void>((resolve, reject) => {
		const check = () => {
			if (worker.state !== 'activated' && worker.state !== 'redundant') return;
			worker.removeEventListener('statechange', check);
			if (worker.state === 'activated') resolve();
			else reject(new Error('Offline download interrupted'));
		};
		worker.addEventListener('statechange', check);
		check();
	});
}

export function offlineGuide(multiplayer: boolean): HTMLElement {
	const details = document.createElement('details');
	details.className = 'offline-guide';
	const summary = document.createElement('summary');
	const status = document.createElement('span');
	status.id = 'offline-status';
	status.setAttribute('role', 'status');
	summary.appendChild(status);
	details.appendChild(summary);
	const text = (message: string) => {
		const p = document.createElement('p');
		p.textContent = message;
		details.appendChild(p);
	};
	if (!('serviceWorker' in navigator)) {
		status.textContent = 'Online play only';
		text('Open this site in Safari or Chrome using HTTPS to set up offline play.');
		return details;
	}
	const installed = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches ||
		(navigator as Navigator & { standalone?: boolean }).standalone;
	if (!installed) {
		text('On iPhone or iPad, open in Safari and tap Share → Add to Home Screen. On Android, open the Chrome menu and choose Add to Home screen or Install app.');
		text('Open the new icon once while online. Wait for “Ready for offline play” before disconnecting.');
	}
	if (multiplayer) text('Multiplayer needs an internet connection. Shared worlds are saved on the server.');
	text('Single Player worlds are saved on this device. A Home Screen app may have separate worlds from your browser. Clearing app data erases local saves.');

	function start() {
		details.dataset.state = 'loading';
		status.textContent = 'Preparing offline play…';
		setup ??= prepareOffline();
		setup.then(() => {
			details.dataset.state = 'ready';
			status.textContent = 'Ready for offline play';
		}, () => {
			setup = undefined;
			details.dataset.state = 'failed';
			status.textContent = 'Offline setup incomplete';
			const retry = document.createElement('button');
			retry.type = 'button';
			retry.textContent = 'Retry offline download';
			retry.onclick = () => {
				retry.remove();
				start();
			};
			details.insertBefore(retry, summary.nextSibling);
		});
	}
	start();
	return details;
}
