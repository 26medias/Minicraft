// C4a: the test harness of the multiplayer scripts (scripts/lib/mp-harness.ts). Every rule here protects the live server, the kid's worlds or
// another session's dev server. The harness hands its process effects to a seam (`sys`), so these tests spawn and kill nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChildProcess } from 'node:child_process';
import {
	assertLocalUrl, assertSafePort, freePort, mcserverArgs, ownedPorts, scrubbedEnv, startMcserver, startModhost, startVite, stopChild, stopPort, sys,
} from '../../scripts/lib/mp-harness';

const real = { ...sys };
afterEach(() => {
	Object.assign(sys, real);
	ownedPorts.clear();
	vi.unstubAllEnvs();
});

/** A child process that the test can read: it records the call and never starts anything. */
function fakeSpawn() {
	const calls: Array<{ cmd: string; args: readonly string[]; env: NodeJS.ProcessEnv | undefined }> = [];
	sys.spawn = ((cmd: string, args: readonly string[], o: { env?: NodeJS.ProcessEnv }) => {
		calls.push({ cmd, args, env: o?.env });
		return { pid: 4242, kill: () => true, once: () => undefined, exitCode: null, signalCode: null } as unknown as ChildProcess;
	}) as typeof sys.spawn;
	return calls;
}

describe('assertSafePort', () => {
	it.each([8080, 7777, 5173, 5174, 5175, 80, 1023, 0, -1, 70000, 3.5])('refuses %s', (p) => {
		expect(() => assertSafePort(p)).toThrow();
	});
	it('accepts an ordinary high port', () => {
		expect(() => assertSafePort(41001)).not.toThrow();
		expect(() => assertSafePort(18081)).not.toThrow();
	});
});

describe('freePort', () => {
	it('never answers a port that assertSafePort refuses', async () => {
		for (let i = 0; i < 8; i++) {
			const p = await freePort();
			expect(() => assertSafePort(p)).not.toThrow();
		}
	});
});

describe('stopPort', () => {
	it('refuses a port that the harness did not start, and never calls fuser', () => {
		const kill = vi.fn(() => 0);
		sys.spawnSync = kill as unknown as typeof sys.spawnSync;
		expect(() => stopPort(41999)).toThrow(/not started by this harness/);
		expect(kill).not.toHaveBeenCalled();
	});
	it('calls fuser -k for a port the harness started, and only for that port', () => {
		const calls: Array<[string, readonly string[]]> = [];
		sys.spawnSync = ((cmd: string, args: readonly string[]) => { calls.push([cmd, args]); return { status: 0 }; }) as unknown as typeof sys.spawnSync;
		const spawned = fakeSpawn();
		startMcserver({ bin: '/x/mcserver', port: 41002, dbDir: '/tmp/claude-1000/c4a-probe/db1', token: 'e2e', modToken: 'e2e-mod', origins: ['http://127.0.0.1:41003'] });
		expect(spawned).toHaveLength(1);
		stopPort(41002);
		expect(calls).toEqual([['fuser', ['-k', '41002/tcp']]]);
		expect(() => stopPort(41003)).toThrow(/not started by this harness/);
		expect(calls).toHaveLength(1);
	});
	it('refuses a forbidden port even when it is somehow in the owned set', () => {
		const kill = vi.fn(() => ({ status: 0 }));
		sys.spawnSync = kill as unknown as typeof sys.spawnSync;
		ownedPorts.add(8080);
		expect(() => stopPort(8080)).toThrow();
		expect(kill).not.toHaveBeenCalled();
	});
});

describe('scrubbedEnv', () => {
	it('deletes the variables that could reach a real bucket, the live server or systemd', () => {
		const env = scrubbedEnv({ MC_GCS_BUCKET: 'real-bucket', MC_TOKEN: 'live', MC_MIN_CLIENT: '9', MC_MOD_TOKEN: 'live-mod', INVOCATION_ID: 'abc', PATH: '/bin' }, { MC_MOD_TOKEN: 'e2e-mod' });
		expect(env).toEqual({ PATH: '/bin', MC_MOD_TOKEN: 'e2e-mod' });
	});
	it('also deletes the TURN keys, and keeps a variable that is not on the list', () => {
		const env = scrubbedEnv({ MC_TURN_KEY_ID: 'k', MC_TURN_KEY_TOKEN: 't', HOME: '/h' }, {});
		expect(env).toEqual({ HOME: '/h' });
	});
	it('does not change the base object', () => {
		const base = { MC_TOKEN: 'live', PATH: '/bin' };
		scrubbedEnv(base, {});
		expect(base).toEqual({ MC_TOKEN: 'live', PATH: '/bin' });
	});
});

describe('mcserverArgs', () => {
	it('passes the Vite origin, an empty gcs bucket and a loopback address', () => {
		const a = mcserverArgs({ port: 41001, dbDir: '/tmp/x', token: 'e2e', origins: ['http://127.0.0.1:41002'] });
		expect(a).toContain('-origins');
		expect(a[a.indexOf('-origins') + 1]).toBe('http://127.0.0.1:41002');
		expect(a[a.indexOf('-gcs-bucket') + 1]).toBe('');
		expect(a[a.indexOf('-addr') + 1]).toBe('127.0.0.1:41001');
		expect(a[a.indexOf('-token') + 1]).toBe('e2e');
		expect(a[a.indexOf('-db') + 1]).toBe('/tmp/x/mc.sqlite');
	});
	it('joins several origins with a comma', () => {
		const a = mcserverArgs({ port: 41001, dbDir: '/tmp/x', token: 'e2e', origins: ['http://127.0.0.1:41002', 'http://localhost:41002'] });
		expect(a[a.indexOf('-origins') + 1]).toBe('http://127.0.0.1:41002,http://localhost:41002');
	});
	it('puts the mod token in no argument (ps would show it)', () => {
		const a = mcserverArgs({ port: 41001, dbDir: '/tmp/x', token: 'e2e', origins: [] });
		expect(a.join(' ')).not.toMatch(/mod/i);
	});
});

describe('startMcserver', () => {
	const base = { bin: '/x/mcserver', port: 41010, dbDir: '/tmp/claude-1000/c4a-probe/db2', token: 'e2e', modToken: 'e2e-mod', origins: ['http://127.0.0.1:41011'] };
	it('starts the server with the origins, the empty bucket and the scrubbed environment', () => {
		vi.stubEnv('MC_GCS_BUCKET', 'real-bucket');
		vi.stubEnv('MC_TOKEN', 'live');
		vi.stubEnv('MC_MIN_CLIENT', '9');
		vi.stubEnv('MC_MOD_TOKEN', 'live-mod');
		vi.stubEnv('INVOCATION_ID', 'abc');
		const calls = fakeSpawn();
		startMcserver(base);
		expect(calls).toHaveLength(1);
		const { cmd, args, env } = calls[0];
		expect(cmd).toBe('/x/mcserver');
		expect(args).toEqual(mcserverArgs(base));
		expect(args).toContain('-origins');
		expect(args[args.indexOf('-gcs-bucket') + 1]).toBe('');
		expect(env!.MC_GCS_BUCKET).toBeUndefined();
		expect(env!.MC_TOKEN).toBeUndefined();
		expect(env!.MC_MIN_CLIENT).toBeUndefined();
		expect(env!.INVOCATION_ID).toBeUndefined();
		expect(env!.MC_MOD_TOKEN).toBe('e2e-mod');
	});
	it('sets MC_MIN_CLIENT only when asked', () => {
		const calls = fakeSpawn();
		startMcserver({ ...base, minClient: 4 });
		expect(calls[0].env!.MC_MIN_CLIENT).toBe('4');
	});
	it('registers the port as owned', () => {
		fakeSpawn();
		expect(ownedPorts.has(41010)).toBe(false);
		startMcserver(base);
		expect(ownedPorts.has(41010)).toBe(true);
	});
	it.each([8080, 7777, 5173])('refuses port %s and starts nothing', (port) => {
		const calls = fakeSpawn();
		expect(() => startMcserver({ ...base, port })).toThrow();
		expect(calls).toHaveLength(0);
		expect(ownedPorts.has(port)).toBe(false);
	});
	it('refuses an empty mod token or one equal to the player token (the server would refuse to start)', () => {
		const calls = fakeSpawn();
		expect(() => startMcserver({ ...base, modToken: '' })).toThrow();
		expect(() => startMcserver({ ...base, modToken: 'e2e' })).toThrow();
		expect(calls).toHaveLength(0);
	});
});

describe('startModhost', () => {
	it('runs the bundle with the mod token in the environment, never in an argument', () => {
		vi.stubEnv('MC_TOKEN', 'live');
		vi.stubEnv('MC_MOD_TOKEN', 'live-mod');
		const calls = fakeSpawn();
		startModhost({ bundle: '/x/modhost.mjs', server: 'http://127.0.0.1:41010', modToken: 'e2e-mod', testServer: true });
		const { cmd, args, env } = calls[0];
		expect(cmd).toBe(process.execPath);
		expect(args).toEqual(['/x/modhost.mjs', '--mod', 'siege', '--server', 'http://127.0.0.1:41010', '--test-server']);
		expect(args.join(' ')).not.toContain('e2e-mod');
		expect(env!.MC_MOD_TOKEN).toBe('e2e-mod');
		expect(env!.MC_TOKEN).toBeUndefined();
	});
	it('passes --tuning-file only with the test server flag', () => {
		const calls = fakeSpawn();
		startModhost({ bundle: '/x/modhost.mjs', server: 'http://127.0.0.1:41010', modToken: 'm', tuningFile: '/t.json', testServer: true });
		expect(calls[0].args).toContain('--tuning-file');
		expect(() => startModhost({ bundle: '/x/modhost.mjs', server: 'http://127.0.0.1:41010', modToken: 'm', tuningFile: '/t.json' })).toThrow(/test-server/);
	});
	it.each(['https://minicraft-server.leap-forward.ca', 'http://192.168.1.5:41010', 'http://example.com', 'ws://127.0.0.1:41010', 'not a url', 'http://127.0.0.1.evil.com:41010', 'http://user@evil.com:80@127.0.0.1'])('refuses the server URL %s and starts nothing', (server) => {
		const calls = fakeSpawn();
		expect(() => startModhost({ bundle: '/x/modhost.mjs', server, modToken: 'm' })).toThrow();
		expect(calls).toHaveLength(0);
	});
	it('refuses a local server on port 8080 (the live one)', () => {
		const calls = fakeSpawn();
		expect(() => startModhost({ bundle: '/x/modhost.mjs', server: 'http://127.0.0.1:8080', modToken: 'm' })).toThrow();
		expect(calls).toHaveLength(0);
	});
});

describe('assertLocalUrl', () => {
	it('accepts loopback hosts on an ordinary port', () => {
		for (const u of ['http://127.0.0.1:41010', 'http://localhost:41010/x', 'ws://127.0.0.1:41010/ws']) expect(() => assertLocalUrl(u)).not.toThrow();
	});
	it('refuses every other host and the live port', () => {
		for (const u of ['https://noah.leap-forward.ca', 'http://minicraft-server.leap-forward.ca', 'http://0.0.0.0:41010', 'http://[::1]:41010x', 'http://127.0.0.1:8080', 'http://localhost']) expect(() => assertLocalUrl(u)).toThrow();
	});
});

describe('startVite', () => {
	it.each([5173, 5174, 5175, 7777, 8080])('refuses port %s before it starts anything', async (port) => {
		const calls = fakeSpawn();
		await expect(startVite(port, {}, '/tmp/claude-1000/c4a-probe')).rejects.toThrow();
		expect(calls).toHaveLength(0);
	});
});

describe('stopChild', () => {
	it('signals the handle it was given (SIGTERM by default) and waits for the exit', async () => {
		const signals: Array<NodeJS.Signals | number | undefined> = [];
		let onExit: (() => void) | undefined;
		const child = {
			exitCode: null, signalCode: null,
			kill: (s?: NodeJS.Signals) => { signals.push(s); setTimeout(() => onExit?.(), 5); return true; },
			once: (_e: string, cb: () => void) => { onExit = cb; },
		} as unknown as ChildProcess;
		await stopChild(child);
		expect(signals).toEqual(['SIGTERM']);
	});
	it('does nothing to a child that has already exited', async () => {
		const kill = vi.fn();
		await stopChild({ exitCode: 0, signalCode: null, kill, once: () => undefined } as unknown as ChildProcess);
		expect(kill).not.toHaveBeenCalled();
	});
});

beforeEach(() => {
	ownedPorts.clear();
});
