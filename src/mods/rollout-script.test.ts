/**
 * The rollout script of the multiplayer siege (spec C section 15, plan C5.3): `server/scripts/siege-mp-rollout.sh`.
 *
 * SAFETY. This file never runs the script with `--live`, never touches `~/minicraft-mp`, never reads a token file of the real machine and never starts a
 * real `systemctl`, `journalctl`, `curl`, `sqlite3`, `go`, `npm` or `npx`. Every run happens in a temp folder:
 *   - ROLLOUT_HOME is a temp folder; the script refuses test mode unless ROLLOUT_STUBS holds a stub for each of those programs.
 *   - PATH is `<stubs>:<decoy>:<tools>`. `tools` holds symlinks to the harmless programs the script needs (bash, sed, node, git ...) and NOTHING else, so the real
 *     `systemctl` and its friends are not reachable. `decoy` holds fake programs that log to a file: if the script reached one (a mutated script with no stub
 *     check), the decoy log is not empty and every run fails.
 *   - `pkill` and `killall` stubs are in the stub folder of every run. Their log must stay empty.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, copyFileSync, utimesSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const SCRIPT = 'server/scripts/siege-mp-rollout.sh';
const UNIT = 'server/systemd/mcmod-siege.service';
const PLAYER_TOKEN = 'player-token-aaaa1111';

type StubOpts = { curlCode?: string; isActive?: number; heartbeat?: boolean; journalLines?: number; nodeOld?: boolean; health?: boolean };
type RunOpts = {
	args: string[];
	env?: Record<string, string>;
	stdin?: string;
	stubs?: StubOpts;
	removeStubs?: string[];
	/** Make the temp repo dirty after the script is committed: a tracked file changed, the same change staged, or only an untracked file (a build folder: must not count). */
	dirty?: 'unstaged' | 'staged' | 'untracked';
	/** The folder is not a git worktree at all. */
	noGit?: boolean;
	mutateScript?: (s: string) => string;
	/** Runs after the repo is prepared and just before the script starts. */
	beforeRun?: () => void;
	withRolloutHome?: boolean;
	timeoutMs?: number;
};

let tmp = '', repo = '', rolloutHome = '', stubs = '', decoy = '', tools = '', logs = '', decoyLog = '', fakeRealHome = '';

const sh = (body: string): string => `#!/bin/bash\n${body}\n`;
const put = (dir: string, name: string, body: string): void => { writeFileSync(join(dir, name), sh(body)); chmodSync(join(dir, name), 0o755); };

/** The absolute path of a harmless system program, looked up in the PATH of the test process. */
function systemPath(cmd: string): string | null {
	for (const dir of (process.env.PATH ?? '').split(':')) {
		const p = join(dir, cmd);
		if (dir !== '' && existsSync(p) && statSync(p).isFile()) return p;
	}
	return null;
}

function setup(): void {
	tmp = mkdtempSync(join(tmpdir(), 'mc-rollout-'));
	repo = join(tmp, 'repo');
	rolloutHome = join(tmp, 'home');
	stubs = join(tmp, 'stubs'); decoy = join(tmp, 'decoy'); tools = join(tmp, 'tools'); logs = join(tmp, 'logs');
	decoyLog = join(tmp, 'decoy.log');
	fakeRealHome = join(tmp, 'realhome');
	for (const d of [join(repo, 'server/scripts'), join(repo, 'server/systemd'), stubs, decoy, tools, logs, fakeRealHome, join(rolloutHome, 'minicraft-mp')]) mkdirSync(d, { recursive: true });
	copyFileSync(SCRIPT, join(repo, SCRIPT));
	chmodSync(join(repo, SCRIPT), 0o755);
	copyFileSync(UNIT, join(repo, UNIT));
	const mp = join(rolloutHome, 'minicraft-mp');
	writeFileSync(join(mp, 'mcserver'), 'OLD-BINARY');
	writeFileSync(join(mp, 'mc.sqlite'), 'DB');
	writeFileSync(join(mp, 'token'), PLAYER_TOKEN);
	writeFileSync(join(mp, 'env'), 'MC_TOKEN=x\n');

	// The temp repo is a git repository with the script and the unit committed: the script refuses to run from a dirty worktree.
	git(['init', '-q']);
	git(['add', '-A']);
	git(['commit', '-q', '-m', 'base']);

	// tools: harmless programs only. Never systemctl, journalctl, curl, sqlite3, go, npm or npx.
	for (const c of ['bash', 'sh', 'date', 'od', 'head', 'tr', 'sed', 'grep', 'cat', 'mkdir', 'cp', 'mv', 'rm', 'sleep', 'dirname', 'basename', 'seq', 'cmp', 'ls', 'touch', 'readlink', 'wc', 'git']) {
		const p = systemPath(c);
		if (p !== null) symlinkSync(p, join(tools, c));
	}
	symlinkSync(process.execPath, join(tools, 'node'));

	// stubs
	const log = (name: string): string => `echo "${name} $*" >> "$STUB_LOGDIR/all.log"; echo "$*" >> "$STUB_LOGDIR/${name}.log"`;
	put(stubs, 'systemctl', `${log('systemctl')}\nif [ "$1 $2" = "--user is-active" ]; then exit "\${STUB_IS_ACTIVE:-0}"; fi\nexit 0`);
	put(stubs, 'journalctl', `${log('journalctl')}\nif [ "\${STUB_HEARTBEAT:-1}" = 1 ]; then echo "Oct 11 host mcmod-siege[1]: heartbeat node=v22 up=1s poll=ok worlds=0 worlds=0"; fi\nn="\${STUB_JOURNAL_LINES:-0}"; if [ "$n" -gt 0 ]; then exec seq 1 "$n"; fi\nexit 0`);   // exec: a reader that closes early gives this stub the exit status 141, like the real journalctl
	put(stubs, 'sqlite3', `${log('sqlite3')}\npath="$(echo "$2" | sed -n "s/.*INTO '\\(.*\\)'.*/\\1/p")"\nif [ -n "$path" ]; then echo SQLITE > "$path"; fi\nexit 0`);
	put(stubs, 'go', `${log('go')}
if [ "$1" = build ]; then
	out=""
	while [ $# -gt 0 ]; do if [ "$1" = -o ]; then out="$2"; fi; shift; done
	n=$(cat "$STUB_LOGDIR/gocount" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$STUB_LOGDIR/gocount"
	printf 'NEW-BINARY-%s' "$n" > "$out"
fi
exit 0`);
	put(stubs, 'npm', `${log('npm')}\nif [ "$1 $2" = "run build:modhost" ]; then mkdir -p dist-modhost; printf 'MODHOST' > dist-modhost/modhost.mjs; fi\nexit 0`);
	put(stubs, 'npx', `${log('npx')}\nexit 0`);
	// curl: the arguments go to curl.log; what arrives on stdin (the token config of -K -) goes to curl-stdin.log, which is NOT part of all.log.
	put(stubs, 'curl', `${log('curl')}
for a in "$@"; do if [ "$a" = "-" ]; then cat >> "$STUB_LOGDIR/curl-stdin.log"; fi; done
url=""; for a in "$@"; do case "$a" in http*) url="$a";; esac; done
case "$url" in
	*/health) if [ "\${STUB_HEALTH:-1}" = 1 ]; then exit 0; else exit 22; fi;;
	*/mod/worlds*) printf '%s' "\${STUB_CURL_CODE:-200}"; exit 0;;
	*/worlds) echo '[{"name":"W","online":[{"name":"Noah"}]}]'; exit 0;;
esac
exit 0`);
	put(stubs, 'pkill', log('pkill') + '\nexit 0');
	put(stubs, 'killall', log('killall') + '\nexit 0');

	// decoys: the names of the programs that can reach the live machine, in a folder that is NOT the stub folder
	for (const c of ['systemctl', 'journalctl', 'curl', 'sqlite3', 'go', 'npm', 'npx']) put(decoy, c, `echo "decoy ${c} $*" >> "$DECOY_LOG"\nexit 0`);
}

/** A git command in the temp repo, with the real PATH, no global config and a fixed identity. */
function git(args: string[]): void {
	const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
		cwd: repo, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: fakeRealHome, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
	});
	expect(r.status, `git ${args.join(' ')}: ${r.stderr}`).toBe(0);
}

const stubLog = (name: string): string => (existsSync(join(logs, `${name}.log`)) ? readFileSync(join(logs, `${name}.log`), 'utf8') : '');

function treeHash(dir: string, skip: string[] = []): string {
	const h = createHash('sha256');
	const walk = (d: string): void => {
		for (const name of readdirSync(d).sort()) {
			if (d === dir && skip.includes(name)) continue;
			const p = join(d, name);
			const st = lstatSync(p);
			h.update(`${relative(dir, p)} ${st.mode & 0o7777} `);
			if (st.isDirectory()) walk(p);
			else if (st.isFile()) h.update(readFileSync(p));
			else h.update('special');   // a FIFO is never read
		}
	};
	walk(dir);
	return h.digest('hex');
}

function sleepSeconds(s: number): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
}

/** Where a program name resolves with the PATH that the script gets. */
function resolves(cmd: string, path: string): string {
	return spawnSync('bash', ['-c', 'command -v "$1" || true', '_', cmd], { env: { PATH: path }, encoding: 'utf8' }).stdout.trim();
}

type Result = { status: number | null; stdout: string; stderr: string };

function runScript(o: RunOpts): Result {
	const withHome = o.withRolloutHome ?? true;
	const path = `${stubs}:${decoy}:${tools}`;
	for (const name of o.removeStubs ?? []) rmSync(join(stubs, name));
	if (o.stubs?.nodeOld === true) put(stubs, 'node', 'exit 1');
	// The safety checks of the helper itself: before every run the programs that reach the machine resolve to a stub (or, in the one case where a stub is removed on purpose, to the decoy).
	expect(rolloutHome.startsWith(tmpdir())).toBe(true);
	for (const c of ['systemctl', 'journalctl', 'curl', 'sqlite3', 'go', 'npm', 'npx']) {
		const want = (o.removeStubs ?? []).includes(c) ? join(decoy, c) : join(stubs, c);
		expect(resolves(c, path), `${c} must resolve to ${want}`).toBe(want);
	}
	for (const c of ['pkill', 'killall']) expect(resolves(c, path)).toBe(join(stubs, c));
	// The script under test is a fresh copy, so a mutation never touches the real file.
	const scriptPath = join(repo, SCRIPT);
	const src = readFileSync(SCRIPT, 'utf8');
	writeFileSync(scriptPath, o.mutateScript !== undefined ? o.mutateScript(src) : src);
	if (o.mutateScript !== undefined) expect(readFileSync(scriptPath, 'utf8')).not.toBe(src);   // a mutation that changes nothing proves nothing
	// The copy under test (mutated or not) and anything an earlier run left (a build folder) are the committed state; only `dirty` makes the tree dirty.
	git(['add', '-A']);
	git(['commit', '-q', '--allow-empty', '-m', 'run']);
	if (o.dirty === 'untracked') writeFileSync(join(repo, 'untracked-build-output.txt'), 'x');
	if (o.dirty === 'unstaged' || o.dirty === 'staged') {
		appendFileSync(join(repo, UNIT), '# changed after the commit\n');
		if (o.dirty === 'staged') git(['add', UNIT]);
	}
	const env: Record<string, string> = {
		PATH: path,
		HOME: fakeRealHome,
		STUB_LOGDIR: logs,
		DECOY_LOG: decoyLog,
		ROLLOUT_SKIP_CHECKS: '1',
		ROLLOUT_HEARTBEAT_WAIT: '3',
		ROLLOUT_HEALTH_WAIT: '3',
		...(withHome ? { ROLLOUT_HOME: rolloutHome, ROLLOUT_STUBS: stubs } : {}),
		...(o.stubs?.curlCode !== undefined ? { STUB_CURL_CODE: o.stubs.curlCode } : {}),
		...(o.stubs?.isActive !== undefined ? { STUB_IS_ACTIVE: String(o.stubs.isActive) } : {}),
		...(o.stubs?.heartbeat === false ? { STUB_HEARTBEAT: '0' } : {}),
		...(o.stubs?.journalLines !== undefined ? { STUB_JOURNAL_LINES: String(o.stubs.journalLines) } : {}),
		...(o.stubs?.health === false ? { STUB_HEALTH: '0' } : {}),
		...o.env,
	};
	if (o.noGit === true) rmSync(join(repo, '.git'), { recursive: true, force: true });
	o.beforeRun?.();
	const r = spawnSync('bash', [scriptPath, ...o.args], { env, cwd: tmp, input: o.stdin ?? '', encoding: 'utf8', timeout: o.timeoutMs ?? 60_000, maxBuffer: 64 << 20 });
	const result = { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
	afterEveryRun(result);
	return result;
}

/** What must hold after EVERY run, whatever the test is about. */
function afterEveryRun(r: Result): void {
	expect(stubLog('pkill') + stubLog('killall'), 'pkill and killall must never be called').toBe('');
	expect(existsSync(decoyLog) ? readFileSync(decoyLog, 'utf8') : '', 'a decoy program was reached').toBe('');
	// No secret in the output or in the arguments of any stub (the tokens reach curl on stdin).
	const tokens = [PLAYER_TOKEN];
	const modTokenFile = join(rolloutHome, 'minicraft-mp', 'mod-token');
	if (existsSync(modTokenFile) && lstatSync(modTokenFile).isFile()) {
		const t = readFileSync(modTokenFile, 'utf8').trim();
		if (t !== '') tokens.push(t);
	}
	const seen = r.stdout + r.stderr + stubLog('all');
	for (const t of tokens) expect(seen, 'a token is in the output or in a stub argument list').not.toContain(t);
	// Only the user manager, and only the two exact unit names.
	for (const line of stubLog('systemctl').split('\n').filter(Boolean)) {
		expect(line, line).toMatch(/^--user /);
		for (const m of line.matchAll(/\b(?:minicraft|mcmod)[-\w]*/g)) expect(['minicraft-server', 'mcmod-siege'], line).toContain(m[0]);
	}
	for (const line of stubLog('journalctl').split('\n').filter(Boolean)) expect(line, line).toMatch(/^--user -u (mcmod-siege|minicraft-server) /);
}

beforeEach(setup);
afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

const mp = (name: string): string => join(rolloutHome, 'minicraft-mp', name);
const text = (path: string): string => readFileSync(path, 'utf8');

// Each test starts a few bash processes; a loaded machine (a gate runs beside this) must not turn that into a time-out.
describe('siege-mp-rollout.sh (against stubs only; never --live)', { timeout: 60_000 }, () => {
	it('a bare run (no --live, no ROLLOUT_HOME) exits 2 and touches nothing', () => {
		const r = runScript({ env: { HOME: fakeRealHome }, args: [], withRolloutHome: false });
		expect(r.status).toBe(2);
		expect(r.stderr).toContain('pass --live');
		expect(existsSync(join(fakeRealHome, 'minicraft-mp'))).toBe(false);
		expect(stubLog('all')).toBe('');
	});

	it('an unknown option exits 2 before anything runs', () => {
		const r = runScript({ args: ['--bogus'] });
		expect(r.status).toBe(2);
		expect(stubLog('all')).toBe('');
	});

	it('a missing stub stops the script before any program runs (it must never reach the real systemctl)', () => {
		const r = runScript({ args: ['--yes'], removeStubs: ['systemctl'] });          // a decoy folder, not the real one, is next in PATH
		expect(r.status).toBe(2);
		expect(r.stderr).toMatch(/systemctl resolves to .* not into/);
		expect(stubLog('all')).toBe('');                                                 // nothing ran
		expect(text(mp('mcserver'))).toBe('OLD-BINARY');
		expect(existsSync(join(rolloutHome, 'minicraft-mp-backups'))).toBe(false);
	});

	it('every program that reaches the machine is checked, not only systemctl', () => {
		for (const name of ['journalctl', 'curl', 'sqlite3', 'go', 'npm', 'npx']) {
			setupAgain();
			const r = runScript({ args: ['--yes'], removeStubs: [name] });
			expect(r.status, name).toBe(2);
			expect(r.stderr, name).toMatch(new RegExp(`${name} resolves to .* not into`));
			expect(stubLog('all'), name).toBe('');
		}
	});

	it('a stub folder that is not given (no ROLLOUT_STUBS) exits 2; --live with ROLLOUT_HOME exits 2', () => {
		const a = runScript({ args: ['--yes'], env: { ROLLOUT_STUBS: '' } });
		expect(a.status).toBe(2);
		expect(a.stderr).toContain('needs ROLLOUT_STUBS');
		const b = runScript({ args: ['--live'] });
		expect(b.status).toBe(2);
		expect(b.stderr).toContain('exclude each other');
		expect(stubLog('all')).toBe('');
		expect(text(mp('mcserver'))).toBe('OLD-BINARY');
	});

	it('a dry run changes nothing, reads nothing live (no token file is opened) and calls neither curl nor systemctl', () => {
		// The token files are FIFOs: a script that opens one blocks until the test kills it, so the run times out and the test goes red.
		for (const f of ['token', 'mod-token']) {
			rmSync(mp(f), { force: true });
			expect(spawnSync('mkfifo', [mp(f)]).status).toBe(0);
		}
		const before = treeHash(rolloutHome), repoBefore = treeHash(repo, ['.git']);
		const r = runScript({ args: ['--dry-run'], timeoutMs: 20_000 });
		expect(r.status).toBe(0);
		expect(r.stdout).toContain('DRY write');
		expect(treeHash(rolloutHome)).toBe(before);
		expect(treeHash(repo, ['.git'])).toBe(repoBefore);                               // the npm stub made no dist-modhost
		expect(stubLog('curl') + stubLog('systemctl') + stubLog('journalctl')).toBe('');
		expect(stubLog('go') + stubLog('npm') + stubLog('sqlite3')).toBe('');            // a dry run starts no program that changes something
	});

	it('a full run: backups, token files equal and mode 600, the unit filled in and restarted, exact unit names', () => {
		const r = runScript({ args: ['--yes'] });
		expect(r.status).toBe(0);
		expect(r.stdout).toContain('Online now: Noah');
		expect(readdirSync(join(rolloutHome, 'minicraft-mp-backups')).some((f) => f.startsWith('mc-preswitch-'))).toBe(true);
		expect(text(mp('mcserver.bak-premods'))).toBe('OLD-BINARY');
		expect(readdirSync(join(rolloutHome, 'minicraft-mp')).some((f) => /^mcserver\.bak-premods-\d{8}-\d{6}$/.test(f))).toBe(true);
		expect(text(mp('mcserver'))).toMatch(/^NEW-BINARY/);
		expect(existsSync(mp('mcserver.new'))).toBe(false);                              // renamed into place
		expect(statSync(mp('mod-token')).mode & 0o777).toBe(0o600);
		expect(statSync(mp('env')).mode & 0o777).toBe(0o600);
		const token = text(mp('mod-token'));
		expect(token).toMatch(/^[0-9a-f]{48}$/);
		const env = text(mp('env'));
		expect(env).toContain(`MC_MOD_TOKEN=${token}`);
		expect(env).toContain('MC_TOKEN=x');
		expect(env.match(/^MC_MOD_TOKEN=/gm)).toHaveLength(1);
		expect(text(mp('modhost.mjs'))).toBe('MODHOST');
		const unit = text(join(rolloutHome, '.config/systemd/user/mcmod-siege.service'));
		expect(unit).not.toContain('@NODE@');
		expect(unit).toMatch(/ExecStart=\/\S*node /);
		expect(unit).toContain('%h/minicraft-mp/modhost.mjs --mod siege --server http://127.0.0.1:8080 --token-file %h/minicraft-mp/mod-token');
		const sc = stubLog('systemctl').split('\n').filter(Boolean);
		const at = (needle: string): number => sc.findIndex((l) => l.includes(needle));
		expect(at('restart minicraft-server')).toBeGreaterThanOrEqual(0);
		expect(at('restart minicraft-server')).toBeLessThan(at('daemon-reload'));
		expect(at('daemon-reload')).toBeLessThan(at('enable mcmod-siege'));
		expect(at('enable mcmod-siege')).toBeLessThan(at('restart mcmod-siege'));       // restarted, not only enabled
		// The tokens went to curl on stdin (a positive control for the "no token in the arguments" rule).
		const stdin = existsSync(join(logs, 'curl-stdin.log')) ? text(join(logs, 'curl-stdin.log')) : '';
		expect(stdin).toContain(`Authorization: Bearer ${PLAYER_TOKEN}`);
		expect(stdin).toContain(`Authorization: Bearer ${token}`);
		expect(stubLog('curl')).toContain('-K -');
		expect(stubLog('curl')).toContain('/mod/worlds?mod=siege');
		expect(stubLog('curl')).toContain('http://127.0.0.1:1/');                        // test mode never aims at the live port
		expect(stubLog('curl')).not.toContain('8080');
	});

	it('an existing env line for the mod token is replaced, never doubled; an existing token is kept; --rotate-token makes a new one', () => {
		writeFileSync(mp('env'), 'MC_TOKEN=x\nMC_MOD_TOKEN=old\nMC_MIN_CLIENT=3\n');
		writeFileSync(mp('mod-token'), 'kept-token-1234');
		expect(runScript({ args: ['--yes'] }).status).toBe(0);
		expect(text(mp('mod-token'))).toBe('kept-token-1234');
		expect(text(mp('env'))).toBe('MC_TOKEN=x\nMC_MIN_CLIENT=3\nMC_MOD_TOKEN=kept-token-1234\n');
		expect(runScript({ args: ['--yes', '--rotate-token'] }).status).toBe(0);
		const fresh = text(mp('mod-token'));
		expect(fresh).not.toBe('kept-token-1234');
		expect(fresh).toMatch(/^[0-9a-f]{48}$/);
		expect(text(mp('env'))).toContain(`MC_MOD_TOKEN=${fresh}`);
		expect(text(mp('env'))).toContain('MC_MIN_CLIENT=3');                           // MC_MIN_CLIENT is never touched
	});

	it('two runs then --rollback put back the content of the binary from before the first run', () => {
		expect(runScript({ args: ['--yes'] }).status).toBe(0);
		const token1 = text(mp('mod-token'));
		sleepSeconds(1.1);                                                              // a second run gets another timestamp
		expect(runScript({ args: ['--yes'] }).status).toBe(0);
		expect(text(mp('mod-token'))).toBe(token1);                                     // no rotation without --rotate-token
		expect(text(mp('mcserver.bak-premods'))).toBe('OLD-BINARY');                    // the first backup is kept
		expect(text(mp('mcserver'))).toMatch(/^NEW-BINARY/);
		writeFileSync(join(logs, 'systemctl.log'), '');                                // look at the rollback calls alone
		expect(runScript({ args: ['--rollback', '--yes'] }).status).toBe(0);
		expect(text(mp('mcserver'))).toBe('OLD-BINARY');                                // not the NEW binary that the first run backed up in the second run
		const sc = stubLog('systemctl');
		expect(sc).toMatch(/stop mcmod-siege/);
		expect(sc).toMatch(/disable mcmod-siege/);
		expect(sc.trimEnd().split('\n').pop()).toMatch(/restart minicraft-server/);     // the server restarts last
		expect(sc.indexOf('stop mcmod-siege')).toBeLessThan(sc.indexOf('restart minicraft-server'));
	});

	it('--rollback with no first backup stops before it touches a unit', () => {
		const r = runScript({ args: ['--rollback', '--yes'] });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('FAIL the first backup');
		expect(stubLog('systemctl')).toBe('');
		expect(text(mp('mcserver'))).toBe('OLD-BINARY');
	});

	it('--rollback --dry-run changes nothing', () => {
		expect(runScript({ args: ['--yes'] }).status).toBe(0);
		const before = treeHash(rolloutHome);
		writeFileSync(join(logs, 'systemctl.log'), '');
		const r = runScript({ args: ['--rollback', '--dry-run'] });
		expect(r.status).toBe(0);
		expect(treeHash(rolloutHome)).toBe(before);
		expect(stubLog('systemctl')).toBe('');
	});

	it('the final checks can fail: curl 401, is-active 3, no heartbeat, even with a huge journal', () => {
		const a = runScript({ args: ['--yes'], stubs: { curlCode: '401' } });
		expect(a.status).toBe(1);
		expect(a.stderr).toContain('GET /mod/worlds answered 401');
		setupAgain();
		const b = runScript({ args: ['--yes'], stubs: { isActive: 3 } });
		expect(b.status).toBe(1);
		expect(b.stderr).toContain('mcmod-siege is not active');
		setupAgain();
		const c = runScript({ args: ['--yes'], stubs: { heartbeat: false } });
		expect(c.status).toBe(1);
		expect(c.stderr).toContain('journalctl --user -u mcmod-siege -n 20 --no-pager');
		setupAgain();
		expect(runScript({ args: ['--yes'], stubs: { journalLines: 3_000_000 } }).status).toBe(0);   // the heartbeat line comes first, then 3 million lines: no SIGPIPE failure
	}, 120_000);

	it('the server must answer /health after the restart, or the script stops before the host is built', () => {
		const r = runScript({ args: ['--yes'], stubs: { health: false } });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('journalctl --user -u minicraft-server -n 20 --no-pager');
		expect(existsSync(mp('modhost.mjs'))).toBe(false);
		expect(existsSync(join(rolloutHome, '.config'))).toBe(false);
	});

	it('without --yes and with stdin at EOF the script prints a FAIL line, and a no leaves only the backups', () => {
		const r = runScript({ args: [], stdin: '' });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('FAIL no answer on stdin');
		expect(text(mp('mcserver'))).toBe('OLD-BINARY');
		expect(existsSync(mp('mcserver.new'))).toBe(false);
		expect(existsSync(mp('mod-token'))).toBe(false);
		expect(existsSync(join(rolloutHome, '.config'))).toBe(false);
		expect(readdirSync(join(rolloutHome, 'minicraft-mp-backups')).length).toBeGreaterThan(0);   // the backups of step 2 are there
		expect(stubLog('systemctl')).toBe('');
		setupAgain();
		const no = runScript({ args: [], stdin: 'n\n' });
		expect(no.status).toBe(1);
		expect(no.stderr).toContain('cancelled');
		expect(text(mp('mcserver'))).toBe('OLD-BINARY');
		expect(existsSync(mp('mcserver.new'))).toBe(false);
		expect(stubLog('go')).not.toContain('build');                                   // the prompt comes BEFORE the build
		expect(existsSync(join(rolloutHome, '.config'))).toBe(false);
		setupAgain();
		expect(runScript({ args: [], stdin: 'y\n' }).status).toBe(0);                   // a yes goes on
	}, 60_000);

	it('a dirty git worktree (changed or staged) stops the script before any program runs; an untracked file does not', () => {
		for (const dirty of ['unstaged', 'staged'] as const) {
			setupAgain();
			const r = runScript({ args: ['--yes'], dirty });
			expect(r.status, dirty).toBe(1);
			expect(r.stderr, dirty).toContain('FAIL the git worktree is not clean');
			expect(stubLog('all'), dirty).toBe('');                                       // nothing ran: no backup, no build, no restart
			expect(text(mp('mcserver')), dirty).toBe('OLD-BINARY');
			expect(existsSync(join(rolloutHome, 'minicraft-mp-backups')), dirty).toBe(false);
		}
		setupAgain();
		const dry = runScript({ args: ['--dry-run'], dirty: 'unstaged' });                // a dry run reads the tree too
		expect(dry.status).toBe(1);
		expect(dry.stderr).toContain('not clean');
		setupAgain();
		expect(runScript({ args: ['--yes'], dirty: 'untracked' }).status).toBe(0);      // the build folder and other new files are no reason to stop
	});

	it('a folder that is not a git worktree stops the script too (it cannot prove the tree is clean)', () => {
		const r = runScript({ args: ['--yes'], noGit: true });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('FAIL this is not a git worktree');
		expect(stubLog('all')).toBe('');
	});

	it('the clean check reads the worktree and writes nothing: a stale index (a touched file) is not refreshed on disk', () => {
		let indexBefore = '';
		const index = (): string => createHash('sha256').update(readFileSync(join(repo, '.git/index'))).digest('hex');
		const r = runScript({
			args: ['--dry-run'],
			beforeRun: () => { const future = new Date(Date.now() + 5000); utimesSync(join(repo, UNIT), future, future); indexBefore = index(); },
		});
		expect(r.status).toBe(0);
		expect(index()).toBe(indexBefore);
	});

	it('Node older than 22 stops the script before the unit is written (and before the binary is replaced)', () => {
		const r = runScript({ args: ['--yes'], stubs: { nodeOld: true } });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('is not Node 22 or newer');
		expect(existsSync(join(rolloutHome, '.config/systemd/user/mcmod-siege.service'))).toBe(false);
		expect(text(mp('mcserver'))).toBe('OLD-BINARY');
		expect(stubLog('systemctl')).toBe('');
	});

	it('two different tokens in the two files stop the script', () => {
		const r = runScript({ args: ['--yes'], mutateScript: (s) => s.replace("printf 'MC_MOD_TOKEN=%s\\n' \"$TOKEN\"", "printf 'MC_MOD_TOKEN=%s\\n' \"x$TOKEN\"") });
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('the token files differ');
	});

	it('the script names only the two live units, by exact name, and uses no pkill or killall', () => {
		const s = readFileSync(SCRIPT, 'utf8');
		expect(s).not.toMatch(/\b(pkill|killall)\b/);
		expect(s).not.toMatch(/minicraft-[*?[]/);
		for (const m of s.matchAll(/systemctl --user \w[\w-]*(?: --\w+)* ([\w-]+)/g)) expect(['minicraft-server', 'mcmod-siege'], m[0]).toContain(m[1]);
	});
});

/** A fresh world for the next run inside one test (a test that runs the script on several broken stubs). */
function setupAgain(): void {
	rmSync(tmp, { recursive: true, force: true });
	setup();
}
