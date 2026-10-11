// Spec C section 7.7 and C36 (C2a.6): the host never reads a token file it was not told to read, needs --server, checks Node, redacts what it logs.
import { afterAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type IncomingMessage } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { checkRuntime, heartbeat, makeLog, parseArgs, readRestarts, readToken, type HostArgs } from '../src/host-ops';
import { redactToken } from '../src/host-ops';
import { modhostConfig } from '../vite.modhost.config';
import { cleanup, tempDir } from './build-helpers';
import { REPO_ROOT } from '../vite.config';

afterAll(cleanup);

const ok = (argv: string[], env: Record<string, string | undefined> = {}): HostArgs => {
	const r = parseArgs(argv, env);
	if ('error' in r) throw new Error(`parseArgs refused: ${r.error}`);
	return r;
};

describe('parseArgs', () => {
	it('needs --server: there is no default', () => {
		expect(parseArgs([], {})).toMatchObject({ code: 2, error: expect.stringMatching(/--server/) });
		expect(parseArgs(['--mod', 'siege'], {})).toMatchObject({ code: 2 });
	});

	it('reads --mod (default siege), --server, --token-file, --tuning-file and --test-server', () => {
		expect(ok(['--server', 'http://127.0.0.1:18080'])).toEqual({ mod: 'siege', server: 'http://127.0.0.1:18080', testServer: false });
		const a = ok(['--mod', 'siege', '--server', 'http://127.0.0.1:18080', '--token-file', '/x/tok', '--tuning-file', 't.json', '--test-server']);
		expect(a).toEqual({ mod: 'siege', server: 'http://127.0.0.1:18080', tokenFile: '/x/tok', tuningFile: 't.json', testServer: true });
	});

	it('refuses --tuning-file on the live port 8080, and without --test-server', () => {
		expect(parseArgs(['--mod', 'siege', '--server', 'http://127.0.0.1:8080', '--tuning-file', 't.json'], {})).toMatchObject({ code: 2, error: expect.stringMatching(/test-server/) });
		expect(parseArgs(['--mod', 'siege', '--server', 'http://127.0.0.1:8080', '--tuning-file', 't.json', '--test-server'], {})).toMatchObject({ code: 2, error: expect.stringMatching(/8080/) });
		expect(parseArgs(['--server', 'http://localhost:8080/', '--tuning-file', 't.json', '--test-server'], {})).toMatchObject({ code: 2 });
		expect(parseArgs(['--server', 'http://127.0.0.1:18080', '--tuning-file', 't.json'], {})).toMatchObject({ code: 2 });
		expect(parseArgs(['--server', 'http://127.0.0.1:18080', '--tuning-file', 't.json', '--test-server'], {})).not.toHaveProperty('error');
	});

	it('refuses a server that is not an http(s) URL, an unknown flag, a flag with no value, and a bad mod name', () => {
		expect(parseArgs(['--server', 'ftp://x'], {})).toMatchObject({ code: 2 });
		expect(parseArgs(['--server', 'not a url'], {})).toMatchObject({ code: 2 });
		expect(parseArgs(['--server', 'http://127.0.0.1:1', '--frobnicate'], {})).toMatchObject({ code: 2, error: expect.stringMatching(/frobnicate/) });
		expect(parseArgs(['--server'], {})).toMatchObject({ code: 2 });
		expect(parseArgs(['--server', 'http://127.0.0.1:1', '--mod', 'Bad Name'], {})).toMatchObject({ code: 2 });
		expect(parseArgs(['--server', 'http://127.0.0.1:1', '--token-file'], {})).toMatchObject({ code: 2 });
	});
});

describe('readToken: never a default path', () => {
	const args = ok(['--mod', 'siege', '--server', 'http://127.0.0.1:18080']);
	it('with no env and no --token-file it throws and reads no file', () => {
		let reads = 0;
		expect(() => readToken(args, {}, () => { reads++; return 'mod-canary-7f3a'; })).toThrow(/MC_MOD_TOKEN|--token-file/);
		expect(reads).toBe(0);
		expect(() => readToken(args, { MC_MOD_TOKEN: '', HOME: '/home/x' }, () => { reads++; return 'x'; })).toThrow();
		expect(reads).toBe(0);
	});

	it('MC_MOD_TOKEN wins and reads no file; --token-file reads exactly that file and trims it', () => {
		const paths: string[] = [];
		expect(readToken(args, { MC_MOD_TOKEN: 'from-env' }, (p) => { paths.push(p); return 'x'; })).toBe('from-env');
		expect(paths).toEqual([]);
		const withFile = ok(['--server', 'http://127.0.0.1:18080', '--token-file', '/tmp/some/tok']);
		expect(readToken(withFile, {}, (p) => { paths.push(p); return '  from-file\n'; })).toBe('from-file');
		expect(paths).toEqual(['/tmp/some/tok']);
	});

	it('an empty or unreadable token file is an error, and the message does not hold the token', () => {
		const withFile = ok(['--server', 'http://127.0.0.1:18080', '--token-file', '/tmp/some/tok']);
		expect(() => readToken(withFile, {}, () => ' \n')).toThrow(/empty/);
		expect(() => readToken(withFile, {}, () => { throw new Error('ENOENT: no such file'); })).toThrow(/token file/);
	});
});

describe('checkRuntime', () => {
	it('Node below 22, or no WebSocket, is code 2 with a message that says why', () => {
		expect(checkRuntime('20.11.0', true)).toMatchObject({ ok: false, code: 2, message: expect.stringContaining('20.11.0') });
		expect(checkRuntime('21.9.9', true)).toMatchObject({ ok: false, code: 2 });
		expect(checkRuntime('22.1.0', false)).toMatchObject({ ok: false, code: 2, message: expect.stringMatching(/WebSocket/) });
		expect(checkRuntime('22.0.0', true)).toEqual({ ok: true });
		expect(checkRuntime('24.10.0', true)).toEqual({ ok: true });
		expect(checkRuntime('garbage', true)).toMatchObject({ ok: false, code: 2 });
	});
});

describe('the heartbeat and the log', () => {
	const base = { node: 'v22.1.0', uptimeS: 61, poll: 'ok worlds=2', worlds: 2, roster: 3, waves: ['noah=Wave 2', 'ben=-'], mobs: 7, tickP95: 2.34, rssMb: 120, restarts: null };
	it('starts with the word heartbeat, shows the poll status and the restart count, and has no token field', () => {
		const line = heartbeat({ ...base, poll: 'error 401', restarts: 2 });
		expect(line).toMatch(/^heartbeat /);
		expect(line).toContain('poll=error 401');
		expect(line).toContain('restarts=2');
		expect(line).toContain('node=v22.1.0');
		expect(line.split('\n')).toHaveLength(1);
		expect(line).toMatch(/rss=120/);
		expect(line).toMatch(/mobs=7/);
		expect(line).toMatch(/roster=3/);
		expect(line).toContain('noah=Wave 2');
		expect(line.toLowerCase()).not.toContain('token');
	});

	it('restarts is a dash when it is not known (not under systemd)', () => {
		expect(heartbeat(base)).toContain('restarts=-');
	});

	it('a line cut by newlines in a wave text stays one line', () => {
		expect(heartbeat({ ...base, waves: ['noah=Wave\n2'] }).split('\n')).toHaveLength(1);
	});

	it('readRestarts: null and no call when not under systemd; the number from `systemctl --user show` when INVOCATION_ID is set; null on any failure', () => {
		let calls = 0;
		expect(readRestarts({}, () => { calls++; return '3'; })).toBeNull();
		expect(calls).toBe(0);
		const seen: Array<[string, string[]]> = [];
		expect(readRestarts({ INVOCATION_ID: 'abc' }, (cmd, args) => { seen.push([cmd, args]); return '3\n'; })).toBe(3);
		expect(seen).toEqual([['systemctl', ['--user', 'show', '-p', 'NRestarts', '--value', 'mcmod-siege']]]);
		expect(readRestarts({ INVOCATION_ID: 'abc' }, () => { throw new Error('no systemctl'); })).toBeNull();
		expect(readRestarts({ INVOCATION_ID: 'abc' }, () => 'not a number')).toBeNull();
	});

	it('an error text with /ws?token=SECRET is logged redacted, whatever the shape of the thing logged', () => {
		const out: string[] = [];
		const log = makeLog((s) => out.push(s));
		log(new Error('WebSocket failed: ws://127.0.0.1:8080/ws?token=mod-canary-7f3a'));
		log('close text: ws://x/ws?token=mod-canary-7f3a&y=1');
		log('Authorization: Bearer mod-canary-7f3a');
		expect(out.join('\n')).not.toContain('mod-canary-7f3a');
		expect(out).toHaveLength(3);
		expect(out[0]).toMatch(/WebSocket failed/);
		expect(out.every((l) => !l.includes('\n'))).toBe(true);
	});

	it('redactToken is the SDK\'s', () => {
		expect(redactToken('?token=abc')).toBe('?token=***');
	});
});

describe('the unit template (server/systemd/mcmod-siege.service)', () => {
	const unit = readFileSync(join(REPO_ROOT, 'server/systemd/mcmod-siege.service'), 'utf8');
	it('has the placeholder for Node, %h paths, the token only by flag, restart on failure, no ordering on another unit', () => {
		expect(unit).toContain('ExecStart=@NODE@ %h/minicraft-mp/modhost.mjs --mod siege --server http://127.0.0.1:8080 --token-file %h/minicraft-mp/mod-token');
		expect(unit).toMatch(/^Restart=on-failure$/m);
		expect(unit).toMatch(/^RestartSec=5$/m);
		expect(unit).toMatch(/^TimeoutStopSec=10$/m);
		expect(unit).toMatch(/^WantedBy=default\.target$/m);
		expect(unit).not.toMatch(/^\s*(After|Requires|BindsTo|PartOf|Wants)=/m);
		expect(unit).not.toMatch(/\/usr\/bin\/node|v\d+\.\d+\.\d+/);        // the template never holds a real Node path or version
		expect(unit).not.toMatch(/Environment=|EnvironmentFile=/);          // no token in the unit
		expect(unit).not.toMatch(/pkill|killall|SIGKILL|systemctl/);
		expect(unit).not.toMatch(/--tuning-file|--test-server/);
	});
});

// ---- a real process: the built bundle, a stub home folder with a marker token file, and a local server that sees every request ----

type Seen = { url: string; auth: string | undefined };

async function withServer<T>(fn: (port: number, seen: Seen[]) => Promise<T>): Promise<T> {
	const seen: Seen[] = [];
	const server = createServer((req: IncomingMessage, res) => {
		seen.push({ url: req.url ?? '', auth: req.headers.authorization });
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end('[]');
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const port = (server.address() as { port: number }).port;
	try {
		return await fn(port, seen);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

const children: ChildProcess[] = [];
afterAll(() => { for (const c of children) if (c.exitCode === null) c.kill('SIGKILL'); });    // a test process that is still up when the file ends

function run(bundle: string, args: string[], home: string, env: Record<string, string> = {}): { child: ChildProcess; out: () => string; exited: Promise<number | null> } {
	// The environment is scrubbed: no MC_* of this machine reaches the host, and HOME is the stub folder.
	const child = spawn(process.execPath, [bundle, ...args], { env: { PATH: process.env.PATH ?? '', HOME: home, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
	children.push(child);
	let text = '';
	child.stdout?.on('data', (d) => { text += String(d); });
	child.stderr?.on('data', (d) => { text += String(d); });
	// A host that does not end in 15 s is a failure that reads as one (-1), not a test that hangs until its time-out.
	const exited = Promise.race([
		new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code))),
		new Promise<number | null>((resolve) => setTimeout(() => resolve(-1), 15_000)),
	]);
	return { child, out: () => text, exited };
}

describe('the built host as a process', () => {
	const CANARY = 'mod-canary-7f3a';
	let bundle = '';
	let home = '';
	const prepare = async (): Promise<void> => {
		if (bundle !== '') return;
		const out = tempDir('modhost');
		await build({ configFile: false, logLevel: 'silent', ...modhostConfig({ outDir: out }) });
		bundle = join(out, 'modhost.mjs');
		home = tempDir('home');
		mkdirSync(join(home, 'minicraft-mp'), { recursive: true });
		writeFileSync(join(home, 'minicraft-mp', 'mod-token'), `${CANARY}\n`);          // the marker: a host that reads a default path finds this
	};

	it('without MC_MOD_TOKEN and without --token-file it exits 2, makes no request, and never touches the token file in HOME', async () => {
		await prepare();
		await withServer(async (port, seen) => {
			const p = run(bundle, ['--mod', 'siege', '--server', `http://127.0.0.1:${port}`], home);
			expect(await p.exited).toBe(2);
			expect(p.out()).toMatch(/token/i);
			expect(p.out()).not.toContain(CANARY);
			expect(seen).toEqual([]);
		});
	}, 120_000);

	it('with MC_MOD_TOKEN it polls with that token as a bearer, logs a heartbeat, leaves on SIGTERM with 0, and prints no token', async () => {
		await prepare();
		await withServer(async (port, seen) => {
			const p = run(bundle, ['--mod', 'siege', '--server', `http://127.0.0.1:${port}`], home, { MC_MOD_TOKEN: 'run-token-9' });
			for (let i = 0; i < 100 && seen.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
			expect(seen[0]).toEqual({ url: '/mod/worlds?mod=siege', auth: 'Bearer run-token-9' });
			expect(p.out()).toMatch(/^heartbeat /m);
			expect(p.out()).toMatch(/node=v\d+/);
			p.child.kill('SIGTERM');
			expect(await p.exited).toBe(0);
			expect(p.out()).not.toContain('run-token-9');
			expect(p.out()).not.toContain(CANARY);
		});
	}, 120_000);

	it('with --token-file it reads exactly that file (the marker proves a file read happens only on the flag)', async () => {
		await prepare();
		await withServer(async (port, seen) => {
			const p = run(bundle, ['--mod', 'siege', '--server', `http://127.0.0.1:${port}`, '--token-file', join(home, 'minicraft-mp', 'mod-token')], home);
			for (let i = 0; i < 100 && seen.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
			expect(seen[0].auth).toBe(`Bearer ${CANARY}`);
			p.child.kill('SIGTERM');
			expect(await p.exited).toBe(0);
			expect(p.out()).not.toContain(CANARY);
		});
	}, 120_000);

	it('a missing --server exits 2 with a usage line; a mod this build lacks exits 2', async () => {
		await prepare();
		const a = run(bundle, [], home);
		expect(await a.exited).toBe(2);
		expect(a.out()).toMatch(/--server/);
		await withServer(async (port) => {
			const b = run(bundle, ['--mod', 'nope', '--server', `http://127.0.0.1:${port}`], home, { MC_MOD_TOKEN: 'x' });
			expect(await b.exited).toBe(2);
			expect(b.out()).toMatch(/nope/);
		});
	}, 120_000);

	it('is built from the guarded allow-list: the bundle holds the label and no test pack', async () => {
		await prepare();
		const code = readFileSync(bundle, 'utf8');
		expect(code).toContain('Treasure Siege');
		expect(code).not.toContain('probe_');
	}, 120_000);
});
