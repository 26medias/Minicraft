// The harness of the multiplayer scripts (spec C, plan C4a): the smoke (`npm run smoke:modhost`) now, the siege e2e (C4b) and the playtest agents later.
// It starts OUR OWN mcserver on a temp database, a test host, and a Vite server, each on a free port. It protects four things:
//   - the live server (port 8080, minicraft-server.leap-forward.ca) and its token: a server URL that is not loopback is refused, and so is port 8080;
//   - the kid's worlds: the environment of a started server never holds a bucket, a live token or a live minimum client;
//   - the dev servers of other sessions (5173-5175, 7777): never used, and never killed;
//   - other processes: a port is killed only when THIS harness started it (`fuser -k <port>/tcp`). There is no kill by process name.
// Every process effect goes through `sys`, so mp-harness.test.ts can read the arguments and the environment without starting anything.
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

const ROOT = new URL('../..', import.meta.url).pathname;
const GO = join(process.env.HOME ?? '', '.local/go/bin/go');

/** The process effects. A test replaces a member; the scripts never do. */
export const sys = {
	spawn: spawn as (cmd: string, args: readonly string[], o: SpawnOptions) => ChildProcess,
	spawnSync: spawnSync as typeof spawnSync,
};

/** The ports this harness started. `stopPort` kills only these. */
export const ownedPorts = new Set<number>();

/** Ports that are never used and never killed: the live server and the dev servers of other sessions. */
const FORBIDDEN = new Set([8080, 7777, 5173, 5174, 5175]);

/** Throws for the live and shared ports, for a port below 1024 (a system service) and for anything that is not a port. */
export function assertSafePort(port: number): void {
	if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`port ${port} is not an ordinary user port`);
	if (FORBIDDEN.has(port)) throw new Error(`port ${port} is never used by a test (live server or another session's dev server)`);
}

/** A free TCP port on 127.0.0.1 that `assertSafePort` accepts. */
export async function freePort(): Promise<number> {
	for (;;) {
		const port = await new Promise<number>((resolve, reject) => {
			const s = createServer();
			s.once('error', reject);
			s.listen(0, '127.0.0.1', () => {
				const p = (s.address() as { port: number }).port;
				s.close(() => resolve(p));
			});
		});
		try {
			assertSafePort(port);
			return port;
		} catch {
			// a port we may not use: ask again
		}
	}
}

/**
 * Throws unless `url` is http, https, ws or wss, on 127.0.0.1 or localhost, with an explicit port that is not forbidden, and with no user name.
 * Every URL a test hands to a host, a client or a browser passes this.
 */
export function assertLocalUrl(url: string): URL {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		throw new Error(`${JSON.stringify(url)} is not a URL`);
	}
	if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) throw new Error(`${url}: the scheme ${u.protocol} is not allowed`);
	if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') throw new Error(`${url}: only 127.0.0.1 and localhost are allowed`);
	if (u.username !== '' || u.password !== '') throw new Error(`${url}: a URL with a user name is not allowed`);
	if (u.port === '') throw new Error(`${url}: the URL needs an explicit port`);
	if (u.port === '8080') throw new Error(`${url}: port 8080 is the live server`);
	return u;
}

/** Variables that could point a test at a real bucket, the live server, the live tokens or systemd. */
const SCRUBBED = ['MC_GCS_BUCKET', 'MC_TOKEN', 'MC_MIN_CLIENT', 'MC_MOD_TOKEN', 'INVOCATION_ID', 'MC_TURN_KEY_ID', 'MC_TURN_KEY_TOKEN'] as const;

/** A copy of `base` without the scrubbed variables, plus `extra`. INVOCATION_ID goes so a test host never runs `systemctl show`. */
export function scrubbedEnv(base: NodeJS.ProcessEnv, extra: Record<string, string>): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...base };
	for (const k of SCRUBBED) delete env[k];
	return { ...env, ...extra };
}

/** The arguments of mcserver. The mod token is NOT here: it is an environment variable (a flag would show in `ps`). */
export function mcserverArgs(o: { port: number; dbDir: string; token: string; origins: string[] }): string[] {
	return ['-addr', `127.0.0.1:${o.port}`, '-db', join(o.dbDir, 'mc.sqlite'), '-token', o.token, '-origins', o.origins.join(','), '-gcs-bucket', ''];
}

/** `go build` of ./cmd/mcserver into `scratch`. Returns the path of the binary. */
export function buildMcserver(scratch: string): string {
	mkdirSync(scratch, { recursive: true });
	const out = join(scratch, 'mcserver-smoke');
	const env = { ...process.env, PATH: `${join(process.env.HOME ?? '', '.local/go/bin')}:${process.env.PATH}` };
	const r = sys.spawnSync(GO, ['build', '-o', out, './cmd/mcserver'], { cwd: join(ROOT, 'server'), env, stdio: 'inherit' });
	if (r.status !== 0) throw new Error('go build of mcserver failed');
	return out;
}

/**
 * Starts our mcserver. The environment is scrubbed; `MC_MOD_TOKEN` is set for this one process. The port becomes owned. The caller waits for the
 * server (`waitHttp`). The two tokens must differ: the server refuses to start with equal tokens.
 */
export function startMcserver(o: { bin: string; port: number; dbDir: string; token: string; modToken: string; origins: string[]; minClient?: number }): ChildProcess {
	assertSafePort(o.port);
	if (o.modToken === '' || o.modToken === o.token) throw new Error('the mod token must be set and differ from the player token');
	mkdirSync(o.dbDir, { recursive: true });
	const env = scrubbedEnv(process.env, { MC_MOD_TOKEN: o.modToken, ...(o.minClient !== undefined ? { MC_MIN_CLIENT: String(o.minClient) } : {}) });
	const child = sys.spawn(o.bin, mcserverArgs(o), { env, stdio: ['ignore', 'pipe', 'pipe'] });
	ownedPorts.add(o.port);
	return child;
}

/**
 * Starts the built host (`dist-modhost/modhost.mjs`) against OUR server. `server` must be a loopback URL (not port 8080). The token goes in the
 * environment only. `--tuning-file` needs `testServer`, as the host itself demands.
 */
export function startModhost(o: { bundle: string; server: string; modToken: string; tuningFile?: string; testServer?: boolean; mod?: string }): ChildProcess {
	if (!/^https?:$/.test(assertLocalUrl(o.server).protocol)) throw new Error('the host takes an http or https server URL');
	if (o.tuningFile !== undefined && o.testServer !== true) throw new Error('--tuning-file needs --test-server');
	const args = [o.bundle, '--mod', o.mod ?? 'siege', '--server', o.server, ...(o.testServer === true ? ['--test-server'] : []), ...(o.tuningFile !== undefined ? ['--tuning-file', o.tuningFile] : [])];
	return sys.spawn(process.execPath, args, { env: scrubbedEnv(process.env, { MC_MOD_TOKEN: o.modToken }), stdio: ['ignore', 'pipe', 'pipe'] });
}

/** `fuser -k <port>/tcp`, ONLY for a port this harness started. Anything else throws and runs nothing. */
export function stopPort(port: number): void {
	assertSafePort(port);
	if (!ownedPorts.has(port)) throw new Error(`port ${port} was not started by this harness: refusing to kill it`);
	sys.spawnSync('fuser', ['-k', `${port}/tcp`], { stdio: 'ignore' });
}

/** Kills every port this harness started. Never throws. */
export function stopAllPorts(): void {
	for (const p of [...ownedPorts]) {
		try {
			stopPort(p);
		} catch {
			// nothing to stop
		}
	}
}

/** Polls `url` until it answers with a status under 500. */
export async function waitHttp(url: string, headers: Record<string, string> = {}, tries = 120): Promise<void> {
	assertLocalUrl(url);
	for (let i = 0; i < tries; i++) {
		try {
			const r = await fetch(url, { headers });
			if (r.status < 500) return;
		} catch {
			// not up yet
		}
		await new Promise((r) => setTimeout(r, 250));
	}
	throw new Error(`${url} never came up`);
}

/**
 * Starts our own Vite dev server: `--strictPort`, its own cache directory, and the three network variables in `env` (blank by default: the page
 * reaches no API and no multiplayer server unless the caller gives one). The port becomes owned.
 */
export async function startVite(port: number, env: Record<string, string>, scratch: string): Promise<void> {
	assertSafePort(port);
	if (sys.spawnSync('fuser', [`${port}/tcp`], { stdio: 'ignore' }).status === 0) throw new Error(`port ${port} is busy`);
	const child = sys.spawn('npx', ['vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
		cwd: ROOT,
		env: {
			...process.env, MC_DEVPACK: '', MC_NO_SHIPPED: '', VITE_MINICRAFT_API_URL: '', VITE_MINICRAFT_MP_URL: '', VITE_MINICRAFT_MP_TOKEN: '',
			...env, VITE_CACHE_DIR: join(scratch, `vite-cache-${port}`),
		},
		stdio: 'ignore',
	});
	ownedPorts.add(port);
	child.once('error', () => undefined);
	await waitHttp(`http://127.0.0.1:${port}/`);
}

/** Signals the child by its handle (SIGTERM unless told) and waits for it to exit (SIGKILL after 15 s). A child that has exited is left alone. */
export async function stopChild(c: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
	if (c.exitCode !== null || c.signalCode !== null) return;
	const exited = new Promise<void>((resolve) => { c.once('exit', () => resolve()); });
	c.kill(signal);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<void>((resolve) => { timer = setTimeout(() => { c.kill('SIGKILL'); resolve(); }, 15_000); });
	await Promise.race([exited, late]);
	clearTimeout(timer);
}
