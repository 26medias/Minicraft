// Shared by the planet scripts: a headless page may reach only the ports this script started (its own vite and
// its own mock save API). "Any localhost" is not safe: the LIVE mcserver listens on 127.0.0.1:8080 (gate 2).
import type { Page } from 'playwright';
import net from 'node:net';

/** A port nothing listens on: the save API address for runs that need no API at all. */
export const DEAD_API = 'http://127.0.0.1:9099';

/** True when `url` is localhost/127.0.0.1 on one of `allowed` (ports as strings). */
function isAllowed(url: string, allowed: Set<string>): boolean {
	const u = new URL(url);
	const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
	const secure = u.protocol === 'https:' || u.protocol === 'wss:';
	const port = u.port || (secure ? '443' : '80');
	return local && allowed.has(port);
}

/**
 * Aborts every request that is not localhost/127.0.0.1 on one of `ports`. Returns the (live) list of aborted URLs.
 * WebSockets are guarded too: `page.route` never sees them, and the live mcserver is a WebSocket on 127.0.0.1:8080.
 */
export async function guardLocalOnly(page: Page, ports: number[]): Promise<string[]> {
	const aborted: string[] = [];
	const allowed = new Set(ports.map(String));
	await page.route('**/*', (route) => {
		const url = route.request().url();
		if (!isAllowed(url, allowed)) {
			aborted.push(url);
			return route.abort();
		}
		return route.continue();
	});
	await page.routeWebSocket(() => true, (ws) => {
		const url = ws.url();
		if (!isAllowed(url, allowed)) {
			aborted.push(url);
			return ws.close({ code: 1008, reason: 'local-only' });
		}
		ws.connectToServer();
	});
	return aborted;
}

/** True when something already accepts connections on 127.0.0.1:port (a leftover server from another run). */
export function portBusy(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const s = net.connect({ host: '127.0.0.1', port });
		s.once('connect', () => { s.destroy(); resolve(true); });
		s.once('error', () => resolve(false));
	});
}

/** A port the OS says is free right now (listen on 0, read it, close). */
export function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.once('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const port = (srv.address() as net.AddressInfo).port;
			srv.close(() => resolve(port));
		});
	});
}
