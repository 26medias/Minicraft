/**
 * The Treasure Siege rules host as a process (spec C section 7.7). `npm run build:modhost` bundles this file into `dist-modhost/modhost.mjs`; the
 * systemd unit `mcmod-siege` runs it. It is NOT exported from the SDK `index.ts`.
 *
 *   node modhost.mjs --mod siege --server http://127.0.0.1:8080 --token-file ~/minicraft-mp/mod-token
 *
 * `main` parses the flags, checks Node, reads the token (only from `MC_MOD_TOKEN` or the file named by `--token-file`), builds the runner and logs the
 * heartbeat: once at the start and then every 60 s. SIGTERM and SIGINT stop it cleanly (exit 0). A pack that stops makes it exit 3, and another host
 * running makes it exit 4 (the runner decides; systemd starts it again after 5 s). Exit 2 is a start-up error (flags, Node, token, mod).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ACTIVE_PACKS } from '../../../src/mods/registry';
import { HostRunner } from './host-runner';
import { checkRuntime, heartbeat, makeLog, parseArgs, readRestarts, readToken } from './host-ops';
import { ModClient } from './mod-client';
import { createNodeHost } from './node-host';

const HEARTBEAT_MS = 60_000;

/** What `main` needs of its process: swapped by a test, real by default. */
export type HostIo = {
	env: Record<string, string | undefined>;
	nodeVersion: string;
	hasWebSocket: boolean;
	readFile(path: string): string;
	exec(cmd: string, args: string[]): string;
	out(line: string): void;
	err(line: string): void;
	onSignal(signal: 'SIGTERM' | 'SIGINT', cb: () => void): void;
	rssMb(): number;
	hostname(): string;
};

export function realIo(): HostIo {
	return {
		env: process.env,
		nodeVersion: process.versions.node,
		hasWebSocket: typeof (globalThis as { WebSocket?: unknown }).WebSocket === 'function',
		readFile: (p) => readFileSync(p, 'utf8'),
		exec: (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000 }),
		out: (l) => { process.stdout.write(`${l}\n`); },
		err: (l) => { process.stderr.write(`${l}\n`); },
		onSignal: (s, cb) => { process.on(s, cb); },
		rssMb: () => process.memoryUsage().rss / 1048576,
		hostname: () => hostname(),
	};
}

/** Runs the host. Resolves with the exit code when it ends (0 after a signal, 2 for a start-up error, 3 or 4 from the runner). */
export async function main(argv: readonly string[], io: HostIo = realIo()): Promise<number> {
	const log = makeLog(io.out);
	const fail = (what: string): number => { makeLog(io.err)(what); return 2; };
	const args = parseArgs(argv, io.env);
	if ('error' in args) return fail(args.error);
	const rt = checkRuntime(io.nodeVersion, io.hasWebSocket);
	if (!rt.ok) return fail(rt.message);
	let token: string;
	try {
		token = readToken(args, io.env, io.readFile);
	} catch (e) {
		return fail((e as Error).message);
	}
	const packs = ACTIVE_PACKS.filter((p) => p.name === args.mod && p.multiplayer === true);
	if (packs.length === 0) return fail(`this build has no multiplayer pack named "${args.mod}" (it has: ${ACTIVE_PACKS.filter((p) => p.multiplayer === true).map((p) => p.name).join(', ') || 'none'})`);
	let tuning: unknown;
	if (args.tuningFile !== undefined) {
		try {
			tuning = JSON.parse(io.readFile(args.tuningFile));
		} catch (e) {
			return fail(`cannot read the tuning file ${args.tuningFile}: ${(e as Error).message}`);
		}
		log(`TUNING FILE in use: ${args.tuningFile} (a test server only)`);
	}

	let finish!: (code: number) => void;
	const done = new Promise<number>((resolve) => { finish = resolve; });
	const bid = `modhost:${args.mod}:${io.hostname()}`;
	let current = token;
	const runner = new HostRunner({
		mod: args.mod, server: args.server, packs,
		readToken: () => {
			// A 4007 or a 401: the token file may have been rotated. Only a host started with --token-file can read it again.
			current = readToken(args, io.env, io.readFile);
			return current;
		},
		makeClient: (t) => new ModClient({ url: args.server, token: t, mod: args.mod, bid, log }),
		makeHost: createNodeHost,
		nowMs: () => performance.now(),
		setTimeout, clearTimeout,
		log,
		exit: (code) => finish(code),
		...(tuning !== undefined ? { tuning } : {}),
	});
	const started = performance.now();
	const beat = (): void => {
		const s = runner.status();
		log(heartbeat({ node: `v${io.nodeVersion}`, uptimeS: (performance.now() - started) / 1000, poll: s.poll, worlds: s.worlds, roster: s.roster, waves: s.waves, mobs: s.mobs, tickP95: s.tickP95Ms, rssMb: io.rssMb(), restarts: readRestarts(io.env, io.exec) }));
	};
	log(`modhost starting: mod=${args.mod} server=${args.server} node=v${io.nodeVersion}`);
	beat();
	const timer = setInterval(beat, HEARTBEAT_MS);
	const stop = (signal: string) => (): void => { log(`${signal}: stopping`); void runner.stop().then(() => finish(0)); };
	io.onSignal('SIGTERM', stop('SIGTERM'));
	io.onSignal('SIGINT', stop('SIGINT'));
	runner.start();
	const code = await done;
	clearInterval(timer);
	return code;
}

/** True when this module is the one node was started with (the bundle), false when it is imported (a test, `scripts/modhost.ts`). */
function isEntry(): boolean {
	const argv1 = process.argv[1];
	if (argv1 === undefined) return false;
	try {
		return import.meta.url === pathToFileURL(argv1).href;
	} catch {
		return false;
	}
}

if (isEntry()) {
	void main(process.argv.slice(2)).then((code) => process.exit(code));
}
