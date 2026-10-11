/**
 * The operations half of the mod host (spec C section 7.7, C36). Everything here is pure or takes its effects as arguments, so a test can run it
 * without a process, a file or a clock.
 *
 * - `--server` is required. There is no default server, no default token path and no default mod secret. The token comes from `MC_MOD_TOKEN`, or from
 *   the file named by `--token-file`. The host NEVER reads a token file it was not told to read: only the systemd unit passes the flag.
 * - `--tuning-file` (a dev knob) needs `--test-server` and a server port other than 8080 (the live one).
 * - Node 22 or newer with a global `WebSocket`, else exit code 2.
 * - The heartbeat line never holds a token. Every text the host logs passes through `redactToken`.
 */
import { PACK_NAME_PATTERN } from '../../../src/mods/types';
import { redactToken } from './mod-client';

export { redactToken } from './mod-client';

export type HostArgs = { mod: string; server: string; tokenFile?: string; tuningFile?: string; testServer: boolean };

type ArgsError = { error: string; code: 2 };

const USAGE = 'usage: modhost.mjs --server <url> [--mod siege] [--token-file <path>]   (the token: MC_MOD_TOKEN, or --token-file)';
const LIVE_PORT = '8080';

export function parseArgs(argv: readonly string[], _env: Record<string, string | undefined>): HostArgs | ArgsError {
	let mod = 'siege';
	let server: string | undefined, tokenFile: string | undefined, tuningFile: string | undefined;
	let testServer = false;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const value = (): string | undefined => {
			const v = argv[i + 1];
			if (v === undefined || v.startsWith('--')) return undefined;
			i++;
			return v;
		};
		switch (a) {
			case '--mod': { const v = value(); if (v === undefined) return { error: `--mod needs a name. ${USAGE}`, code: 2 }; mod = v; break; }
			case '--server': { const v = value(); if (v === undefined) return { error: `--server needs a URL. ${USAGE}`, code: 2 }; server = v; break; }
			case '--token-file': { const v = value(); if (v === undefined) return { error: `--token-file needs a path. ${USAGE}`, code: 2 }; tokenFile = v; break; }
			case '--tuning-file': { const v = value(); if (v === undefined) return { error: `--tuning-file needs a path. ${USAGE}`, code: 2 }; tuningFile = v; break; }
			case '--test-server': testServer = true; break;
			default: return { error: `unknown option ${a}. ${USAGE}`, code: 2 };
		}
	}
	if (server === undefined) return { error: `--server is required (there is no default). ${USAGE}`, code: 2 };
	if (!PACK_NAME_PATTERN.test(mod)) return { error: `--mod ${JSON.stringify(mod)} is not a mod name`, code: 2 };
	let url: URL;
	try {
		url = new URL(server);
	} catch {
		return { error: `--server ${JSON.stringify(server)} is not a URL. ${USAGE}`, code: 2 };
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return { error: `--server must be an http or https URL, got ${url.protocol}`, code: 2 };
	if (tuningFile !== undefined) {
		if (!testServer) return { error: '--tuning-file needs --test-server (it starts fast waves: never on the live world)', code: 2 };
		if (url.port === LIVE_PORT) return { error: `--tuning-file is refused for a server on port ${LIVE_PORT} (the live server)`, code: 2 };
	}
	return { mod, server, ...(tokenFile !== undefined ? { tokenFile } : {}), ...(tuningFile !== undefined ? { tuningFile } : {}), testServer };
}

/** MC_MOD_TOKEN, else the file named by --token-file. Throws when neither is given: there is no default path. */
export function readToken(args: HostArgs, env: Record<string, string | undefined>, readFile: (path: string) => string): string {
	const fromEnv = env.MC_MOD_TOKEN;
	if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
	if (args.tokenFile === undefined) throw new Error('no token: set MC_MOD_TOKEN, or pass --token-file <path> (the host never reads a default path)');
	let text: string;
	try {
		text = readFile(args.tokenFile);
	} catch (e) {
		throw new Error(`cannot read the token file ${args.tokenFile}: ${redactToken((e as Error).message)}`);
	}
	const token = text.trim();
	if (token === '') throw new Error(`the token file ${args.tokenFile} is empty`);
	return token;
}

export function checkRuntime(nodeVersion: string, hasWebSocket: boolean): { ok: true } | { ok: false; message: string; code: 2 } {
	const major = Number(/^v?(\d+)\./.exec(nodeVersion)?.[1] ?? NaN);
	if (!(major >= 22)) return { ok: false, message: `the mod host needs Node 22 or newer, this is ${nodeVersion}`, code: 2 };
	if (!hasWebSocket) return { ok: false, message: `the mod host needs a global WebSocket (Node 22 or newer has one), this is ${nodeVersion}`, code: 2 };
	return { ok: true };
}

/** One line, no token. `restarts` is null when the host does not run under systemd. */
export function heartbeat(s: { node: string; uptimeS: number; poll: string; worlds: number; roster: number; waves: string[]; mobs: number; tickP95: number; rssMb: number; restarts: number | null }): string {
	const one = (t: string) => t.replace(/\s+/g, ' ');
	return one(`heartbeat node=${s.node} up=${Math.round(s.uptimeS)}s poll=${s.poll} worlds=${s.worlds} roster=${s.roster} waves=[${s.waves.join(', ')}] mobs=${s.mobs} tick_p95=${s.tickP95.toFixed(1)}ms rss=${Math.round(s.rssMb)}MB restarts=${s.restarts === null ? '-' : s.restarts}`);
}

/** `systemctl --user show -p NRestarts --value mcmod-siege`, only under systemd (INVOCATION_ID is set). null on any failure. */
export function readRestarts(env: Record<string, string | undefined>, exec: (cmd: string, args: string[]) => string): number | null {
	if (env.INVOCATION_ID === undefined || env.INVOCATION_ID === '') return null;
	try {
		const n = Number.parseInt(exec('systemctl', ['--user', 'show', '-p', 'NRestarts', '--value', 'mcmod-siege']).trim(), 10);
		return Number.isFinite(n) ? n : null;
	} catch {
		return null;
	}
}

/** The host's logger: one line per call, a timestamp from the sink's caller, an Error as its message, and the token redacted. */
export function makeLog(write: (line: string) => void): (what: string | Error) => void {
	return (what) => {
		const text = what instanceof Error ? `${what.name}: ${what.message}` : String(what);
		write(redactToken(text).replace(/\s*\r?\n\s*/g, ' | '));
	};
}
