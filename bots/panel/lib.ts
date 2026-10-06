/**
 * The bot control panel's pure logic: validation, unit-name whitelist, the systemd-run argv, and the
 * log summary. No I/O here (server.ts does that), so every rule is unit-tested in test/panel.test.ts.
 */
import { SKIN_IDS } from '../src/skins.js';
import { PERSONALITIES } from '../src/brain2/data/personalities.data.js';
import type { Personality } from '../src/brain2/types.js';

export { SKIN_IDS };

/** Units the panel must never touch, whatever the request says. */
export const PROTECTED_UNITS: readonly string[] = ['minicraft-server', 'minicraft-tunnel'];

/** A panel-owned instance: `mcbot-<slug>`. Nothing else may be started or stopped as a panel unit. */
const PANEL_UNIT_RE = /^mcbot-[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A legacy hand-started bot unit (stop only). */
const LEGACY_UNIT_RE = /^minicraft-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isProtectedUnit(unit: string): boolean {
	const base = unit.replace(/\.service$/, '');
	return PROTECTED_UNITS.includes(base);
}

export function isPanelUnit(unit: unknown): unit is string {
	return typeof unit === 'string' && unit.length <= 64 && !isProtectedUnit(unit) && PANEL_UNIT_RE.test(unit);
}

export function isLegacyUnit(unit: unknown): unit is string {
	return typeof unit === 'string' && unit.length <= 64 && !isProtectedUnit(unit) && LEGACY_UNIT_RE.test(unit);
}

/** Stop is allowed on panel units and legacy bot units; never on the server or the tunnel. */
export function isStoppableUnit(unit: unknown): unit is string {
	return isPanelUnit(unit) || isLegacyUnit(unit);
}

/** The server's rule: letters, digits and spaces, 1–16 characters (no leading/trailing space here). */
export function isValidName(name: unknown): name is string {
	return typeof name === 'string' && /^[A-Za-z0-9 ]{1,16}$/.test(name) && name.trim() === name && name.trim().length > 0;
}

export function isValidSkin(skin: unknown): skin is string {
	return typeof skin === 'string' && (SKIN_IDS as readonly string[]).includes(skin);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isValidWorld(world: unknown): world is string {
	return typeof world === 'string' && UUID_RE.test(world);
}

export function slugOf(name: string): string {
	return name.toLowerCase().trim().split(/\s+/).join('-');
}

export function unitFor(name: string): string {
	return `mcbot-${slugOf(name)}`;
}

export type Family = 'companion' | 'builder' | 'foreman';
export type Group = 'companions' | 'builders' | 'places';
export interface BotType {
	id: string;
	family: Family;
	/** `--brain laya|jev` (+ `--compare`). */
	brain: boolean;
	/** The cap flag, if the type has one. */
	maxFlag?: '--max-builds' | '--max-decorations';
	joinPlan: boolean;
	/** What the start picker shows. */
	title: string;
	blurb: string;
	group: Group;
	/** A build bot saves a `TownFile` in `.state/<id>/…`: the panel reads its progress from there. */
	townState?: boolean;
	/** A rule the start form must say out loud. */
	note?: string;
}

export const GROUPS: ReadonlyArray<{ id: Group; title: string; hint: string }> = [
	{ id: 'places', title: 'Place builders', hint: 'Plan and build whole districts' },
	{ id: 'builders', title: 'Small builders', hint: 'One structure at a time' },
	{ id: 'companions', title: 'Companions', hint: 'Play alongside a kid' },
];

/** Every type the panel knows; server.ts hides the ones the CLI does not offer. */
export const BOT_TYPES: readonly BotType[] = [
	{ id: 'city', title: 'City', blurb: 'Avenues, skyscrapers, offices and parks, district by district.', group: 'places', family: 'foreman', brain: false, joinPlan: false, townState: true },
	{ id: 'smartcity', title: 'Smart City', blurb: 'The City bot with Jev choosing the site, look and building per block.', group: 'places', family: 'foreman', brain: true, joinPlan: false, townState: true },
	{ id: 'roman', title: 'Roman', blurb: 'A boulevard with the Colosseum, a temple, villas and a port.', group: 'places', family: 'foreman', brain: false, joinPlan: false, townState: true },
	{ id: 'mansion', title: 'Mansion', blurb: 'A boulevard of grand estates and palatial mansions.', group: 'places', family: 'foreman', brain: false, joinPlan: false, townState: true },
	{ id: 'roads', title: 'Road Builder', blurb: 'Links the open road ends of other districts: slopes, tunnels, bridges.', group: 'places', family: 'foreman', brain: false, joinPlan: false, townState: true, note: 'One road builder per world. It never enters Noah\u2019s towns, and only has work once districts exist.' },
	{ id: 'town', title: 'Village', blurb: 'Minecraft-style villages: plaza, well, streets, church, farms.', group: 'places', family: 'foreman', brain: false, joinPlan: false, townState: true },
	{ id: 'foreman', title: 'Foreman', blurb: 'Lays out a neighbourhood plan for the builders to claim lots from.', group: 'places', family: 'foreman', brain: false, joinPlan: false },
	{ id: 'landscaper', title: 'Landscaper', blurb: 'Flattens building ground with Flattening TNT.', group: 'places', family: 'builder', brain: true, joinPlan: false },
	{ id: 'builder', title: 'Builder', blurb: 'Builds templates: houses, towers, walls, statues.', group: 'builders', family: 'builder', brain: true, maxFlag: '--max-builds', joinPlan: true },
	{ id: 'architect', title: 'Architect', blurb: 'Designs its own structures: castle gates, lighthouses, rockets.', group: 'builders', family: 'builder', brain: true, maxFlag: '--max-builds', joinPlan: true },
	{ id: 'decorator', title: 'Decorator', blurb: 'Adds lights, flowers, bushes and paths around builds.', group: 'builders', family: 'builder', brain: true, maxFlag: '--max-decorations', joinPlan: false },
	{ id: 'village', title: 'Mayor', blurb: 'Plans one small themed village per hour and builds it.', group: 'builders', family: 'builder', brain: true, joinPlan: false },
	{ id: 'helper', title: 'Helper', blurb: 'Builds a small matching structure beside a kid who is building.', group: 'builders', family: 'builder', brain: true, maxFlag: '--max-builds', joinPlan: false },
	{ id: 'companion', title: 'Companion', blurb: 'The emotional Enderman: follows, mines, builds, explores.', group: 'companions', family: 'companion', brain: false, joinPlan: false },
];

// ---- personality cards ---------------------------------------------------------------------------

/** One companion personality, formatted for the start form. Every number here comes from
 * `personalities.data.ts` at call time — nothing about Pip or Rex is hardcoded here. */
export interface PersonalityCard {
	id: string;
	name: string;
	summary: string;
	oneLiner: string;
	chips: string[];
	tendency: string;
}

function signed(v: number): string {
	const s = v.toFixed(1);
	return v >= 0 ? `+${s}` : s;
}

function confidenceLabel(v: number): string {
	return v <= -0.15 ? 'timid' : v >= 0.15 ? 'bold' : 'level-headed';
}

function curiosityLabel(v: number): string {
	return v >= 0.5 ? 'very curious' : v >= 0.15 ? 'curious' : v <= -0.15 ? 'incurious' : 'mildly curious';
}

function patienceLabel(v: number): string {
	return v < 0 ? 'impatient' : 'calm';
}

function distancePhrase(d: number): string {
	return d >= 3 ? `keeps ~${d} blocks from kids` : `comes close (~${d} blocks)`;
}

function prettyBlock(id: string): string {
	return id.replace(/_/g, ' ');
}

/** A short, generic guess at play style from the baselines — thresholds, not per-personality text. */
function tendencyPhrase(p: Personality): string {
	const c = p.baselines.confidence;
	const verbs = c <= -0.15 ? ['rest', 'watch'] : c >= 0.15 ? ['explore', 'mine'] : ['wander', 'tinker'];
	const pat = p.baselines.patience;
	const tail = pat < 0 ? 'gets bored of following sooner' : pat > 0 ? 'builds quietly and sticks with it' : null;
	return `Tends to ${(tail ? [...verbs, tail] : verbs).join(', ')}.`;
}

export function personalityCard(id: string, p: Personality): PersonalityCard {
	const { confidence, curiosity, patience } = p.baselines;
	const descriptors = [`${confidenceLabel(confidence)} (confidence ${signed(confidence)})`, curiosityLabel(curiosity), patienceLabel(patience)];
	const likes = [p.favouriteTemplate ? `${p.favouriteTemplate}s` : null, p.favouriteBlock ? prettyBlock(p.favouriteBlock) : null].filter((x): x is string => Boolean(x));
	const oneLiner = `${p.name} — ${p.summary}: ${descriptors.join(', ')}; ${distancePhrase(p.preferredDistance)}${likes.length ? `; likes ${likes.join(' & ')}` : ''}. ${tendencyPhrase(p)}`;
	const chips = [
		confidenceLabel(confidence), curiosityLabel(curiosity), patienceLabel(patience), `~${p.preferredDistance} blocks`,
		...(p.favouriteTemplate ? [p.favouriteTemplate] : []), ...(p.favouriteBlock ? [prettyBlock(p.favouriteBlock)] : []),
	];
	return { id, name: p.name, summary: p.summary, oneLiner, chips, tendency: tendencyPhrase(p) };
}

/** All companion personalities the CLI knows, for the start form. Reads `PERSONALITIES` fresh each call. */
export function personalityCards(): PersonalityCard[] {
	return Object.entries(PERSONALITIES).map(([id, p]) => personalityCard(id, p));
}

/** Parses the CLI's `unknown bot "x"; expected a, b, c or d` message into the command list. */
export function parseAvailableCommands(message: string): string[] {
	const m = /expected ([a-z, -]+?)(?: or ([a-z-]+))?\s*$/m.exec(message);
	if (!m) return [];
	const list = m[1].split(',').map((s) => s.trim()).filter(Boolean);
	if (m[2]) list.push(m[2]);
	return list;
}

export interface StartSpec {
	type: string;
	name: string;
	skin: string;
	target: 'live' | 'local';
	world: string;
	brain?: 'laya' | 'jev';
	compare?: boolean;
	personality?: 'pip' | 'rex';
	jev?: boolean;
	when?: 'always' | 'players';
	max?: number;
	joinPlan?: boolean;
}

export interface StartContext {
	types: readonly string[];
	whenSupported: boolean;
}

/** Validates an untrusted start request against the whitelists. Returns the clean spec or an error. */
export function validateStart(raw: unknown, ctx: StartContext): StartSpec | { error: string } {
	if (!raw || typeof raw !== 'object') return { error: 'body must be a JSON object' };
	const r = raw as Record<string, unknown>;
	const type = BOT_TYPES.find((t) => t.id === r.type);
	if (!type || !ctx.types.includes(type.id)) return { error: `unknown or unavailable bot type: ${String(r.type)}` };
	if (!isValidName(r.name)) return { error: 'name: letters, digits and spaces, 1–16 characters' };
	if (!isValidSkin(r.skin)) return { error: `skin must be one of ${SKIN_IDS.join(', ')}` };
	if (r.target !== 'live' && r.target !== 'local') return { error: 'target must be live or local' };
	if (!isValidWorld(r.world)) return { error: 'world must be a world uuid' };
	const spec: StartSpec = { type: type.id, name: r.name, skin: r.skin, target: r.target, world: r.world };
	if (type.family === 'companion') {
		if (r.personality !== 'pip' && r.personality !== 'rex') return { error: 'personality must be pip or rex' };
		spec.personality = r.personality;
		spec.jev = r.jev === true;
	}
	if (type.brain) {
		if (r.brain !== 'laya' && r.brain !== 'jev') return { error: 'brain must be laya or jev' };
		spec.brain = r.brain;
		spec.compare = r.compare === true;
	}
	if (r.when !== undefined && r.when !== null && r.when !== '') {
		if (r.when !== 'always' && r.when !== 'players') return { error: 'when must be always or players' };
		if (!ctx.whenSupported) return { error: 'this CLI has no --when flag yet' };
		spec.when = r.when;
	}
	if (type.maxFlag && r.max !== undefined && r.max !== null && r.max !== '') {
		const n = typeof r.max === 'number' ? r.max : typeof r.max === 'string' && /^\d{1,4}$/.test(r.max) ? Number(r.max) : NaN;
		if (!Number.isInteger(n) || n < 1 || n > 9999) return { error: 'max must be a whole number 1–9999' };
		spec.max = n;
	}
	if (type.joinPlan) spec.joinPlan = r.joinPlan === true;
	return spec;
}

/** The bot CLI's arguments (after `npm --prefix bots run bot --`). */
export function botArgs(spec: StartSpec): string[] {
	const type = BOT_TYPES.find((t) => t.id === spec.type);
	if (!type) throw new Error(`unknown type ${spec.type}`);
	const a = [spec.type, '--target', spec.target, '--world', spec.world, '--name', spec.name, '--skin', spec.skin];
	if (type.family === 'companion') {
		a.push('--brain', 'v2', '--personality', spec.personality ?? 'pip');
		if (spec.jev) a.push('--jev');
	}
	if (type.brain && spec.brain) {
		a.push('--brain', spec.brain);
		if (spec.compare) a.push('--compare');
	}
	if (type.maxFlag && spec.max !== undefined) a.push(type.maxFlag, String(spec.max));
	if (spec.joinPlan) a.push('--join-plan');
	if (spec.when) a.push('--when', spec.when);
	if (spec.target === 'live') a.push('--i-deployed-the-server');
	return a;
}

export interface RunEnv {
	/** The worktree root (the directory holding bots/). */
	worktree: string;
	/** The directory of the node binary (goes first on PATH). */
	nodeDir: string;
	/** Absolute path to npm. */
	npm: string;
}

/** The full `systemd-run` argv — executed with execFile, never through a shell. */
export function systemdRunArgv(spec: StartSpec, env: RunEnv): string[] {
	return [
		'systemd-run', '--user', `--unit=${unitFor(spec.name)}`, `--working-directory=${env.worktree}`,
		'--property=Restart=on-failure', '--property=RestartSec=60',
		'--property=StartLimitIntervalSec=3600', '--property=StartLimitBurst=5',
		`--setenv=PATH=${env.nodeDir}:/usr/local/bin:/usr/bin:/bin`,
		env.npm, '--prefix', 'bots', 'run', 'bot', '--', ...botArgs(spec),
	];
}

/** Splits a systemd Description (the quoted command line systemd-run records) into words. */
export function splitCommandLine(s: string): string[] {
	const out: string[] = [];
	let cur = '';
	let has = false;
	let quote: '"' | "'" | null = null;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quote) {
			if (c === quote) quote = null;
			else if (c === '\\' && quote === '"' && i + 1 < s.length) cur += s[++i];
			else cur += c;
		} else if (c === '"' || c === "'") {
			quote = c;
			has = true;
		} else if (/\s/.test(c)) {
			if (has) out.push(cur);
			cur = '';
			has = false;
		} else {
			cur += c;
			has = true;
		}
	}
	if (has) out.push(cur);
	return out;
}

export interface UnitCommand { type: string | null; name: string | null; target: string; world: string | null; personality: string | null }

/** Reads the bot type, name, target, world and (for companions) personality from a unit's Description. */
export function parseUnitCommand(description: string): UnitCommand {
	const w = splitCommandLine(description);
	const flag = (f: string): string | null => {
		const i = w.indexOf(f);
		return i >= 0 && i + 1 < w.length ? w[i + 1] : null;
	};
	const known = BOT_TYPES.map((t) => t.id);
	let type: string | null = null;
	const dd = w.indexOf('--');
	const cli = w.findIndex((x) => x.endsWith('cli.ts'));
	const after = dd >= 0 ? w[dd + 1] : cli >= 0 ? w[cli + 1] : undefined;
	if (after && known.includes(after)) type = after;
	else if (after?.startsWith('--')) type = 'companion';
	return { type, name: flag('--name'), target: flag('--target') ?? 'local', world: flag('--world'), personality: flag('--personality') };
}

/** Parses `systemctl show` output (blank-line separated blocks of Key=Value). */
export function parseShow(text: string): Array<Record<string, string>> {
	return text.split(/\n\s*\n/).map((block) => {
		const o: Record<string, string> = {};
		for (const line of block.split('\n')) {
			const i = line.indexOf('=');
			if (i > 0) o[line.slice(0, i)] = line.slice(i + 1);
		}
		return o;
	}).filter((o) => Object.keys(o).length > 0);
}

/** Parses the CLI's world list (`<uuid>  <name>  online: a, b`). */
export function parseWorlds(text: string): Array<{ uuid: string; name: string; online: string }> {
	const out: Array<{ uuid: string; name: string; online: string }> = [];
	for (const line of text.split('\n')) {
		const m = /^([0-9a-f-]{36})\s{2}(.*?)(?:\s{2}\(mustMine\))?\s{2}online: (.*)$/.exec(line.trim());
		if (m) out.push({ uuid: m[1], name: m[2], online: m[3] });
	}
	return out;
}

/** True when `file` is one of `name`'s session logs (`<name>-<ISO stamp>[-n].jsonl`). */
export function isLogOf(file: string, name: string): boolean {
	if (!file.startsWith(`${name}-`) || !file.endsWith('.jsonl')) return false;
	return /^\d{4}-\d\d-\d\dT[\d-]+Z(?:-\d+)?\.jsonl$/.test(file.slice(name.length + 1));
}

// ---- log summary -------------------------------------------------------------------------------

type Line = Record<string, unknown> & { k?: string; t?: number };

function parseLines(text: string): Line[] {
	const out: Line[] = [];
	for (const raw of text.split('\n')) {
		if (!raw.trim()) continue;
		try {
			const o = JSON.parse(raw);
			if (o && typeof o === 'object') out.push(o);
		} catch {
			// a torn first/last line: skip
		}
	}
	return out;
}

function setPath(root: Record<string, unknown>, path: string, value: unknown, deleted: boolean): void {
	const parts = path.split('.');
	let o: Record<string, unknown> = root;
	for (let i = 0; i < parts.length - 1; i++) {
		const next = o[parts[i]];
		if (!next || typeof next !== 'object' || Array.isArray(next)) o[parts[i]] = {};
		o = o[parts[i]] as Record<string, unknown>;
	}
	const last = parts[parts.length - 1];
	if (deleted) delete o[last];
	else o[last] = value;
}

function short(v: unknown, n = 160): string {
	const s = typeof v === 'string' ? v : JSON.stringify(v) ?? '';
	return s.length > n ? `${s.slice(0, n)}…` : s;
}

function axes(o: unknown): Record<string, { value: number | null; band: string | null }> {
	const out: Record<string, { value: number | null; band: string | null }> = {};
	if (!o || typeof o !== 'object') return out;
	for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
		const a = v as { value?: unknown; band?: unknown } | null;
		out[k] = { value: typeof a?.value === 'number' ? a.value : null, band: typeof a?.band === 'string' ? a.band : null };
	}
	return out;
}

export interface Brain2Summary {
	kind: 'brain2';
	behaviour: { kind: string | null; params: unknown; step: unknown; progress: unknown; failures: unknown; startedT: unknown } | null;
	emotions: Record<string, { value: number | null; band: string | null }>;
	relations: Record<string, Record<string, { value: number | null; band: string | null }>>;
	inventory: Record<string, unknown>;
	selections: Array<{ t: unknown; trigger: unknown; winner: unknown; player: unknown; urgent: unknown }>;
	events: Array<{ t: unknown; kind: unknown; data: string }>;
}

export interface BuilderSummary {
	kind: 'builder';
	start: Line | null;
	project: Line | null;
	placed: number;
	buildEnds: { done: number; abandoned: number; last: Line | null };
	cap: Line | null;
	stop: Line | null;
	decisions: Array<{ t: unknown; what: unknown; question: string; choice: unknown; option: string; engine: unknown; ms: unknown; fallback: unknown; agree: unknown; other: unknown }>;
	movement: Array<{ t: unknown; k: unknown; detail: string }>;
	/** Place-builder extras from the log tail (road plans, the walk check, blasts, the smart planner's choice). */
	roadPlans: Array<{ t: unknown; kind: unknown; length: unknown; runs: string }>;
	roadChecks: Array<{ t: unknown; ok: unknown; why: unknown }>;
	smartPlan: { t: unknown; style: unknown; n: unknown; buildings: string[] } | null;
	blasts: number;
	refused: number;
}

export type LogSummary = Brain2Summary | BuilderSummary;

/**
 * Summarises a log tail. `firstLine` is the file's first line (the meta/start line, possibly outside
 * the tail); `persisted` is brain2's saved state file (the base the change lines fold onto).
 */
export function summarizeLog(tail: string, firstLine: string | null, persisted: unknown): LogSummary {
	const lines = parseLines(tail);
	const head = firstLine ? parseLines(firstLine)[0] ?? null : null;
	const brain2 = head?.k === 'meta' || lines.some((l) => l.k === 'change' || l.k === 'select');
	if (brain2) return summarizeBrain2(lines, persisted);
	return summarizeBuilder(lines, head?.k === 'start' ? head : null);
}

function summarizeBrain2(lines: Line[], persisted: unknown): Brain2Summary {
	const state: Record<string, unknown> = persisted && typeof persisted === 'object' ? structuredClone(persisted) as Record<string, unknown> : {};
	const selections: Brain2Summary['selections'] = [];
	const events: Brain2Summary['events'] = [];
	for (const l of lines) {
		if (l.k === 'change' && typeof l.path === 'string') setPath(state, l.path, l.new, l.deleted === true);
		else if (l.k === 'select') selections.push({ t: l.t, trigger: l.trigger, winner: l.winner, player: l.player, urgent: l.urgent });
		else if (l.k === 'event') events.push({ t: l.t, kind: l.kind, data: short(l.data) });
	}
	const b = state.behaviour as Record<string, unknown> | null | undefined;
	const relations: Brain2Summary['relations'] = {};
	const rel = state.relations as Record<string, { axes?: unknown }> | undefined;
	for (const [who, r] of Object.entries(rel ?? {})) relations[who] = axes(r?.axes);
	return {
		kind: 'brain2',
		behaviour: b && typeof b === 'object' ? { kind: typeof b.kind === 'string' ? b.kind : null, params: b.params ?? null, step: b.step ?? null, progress: b.progress ?? null, failures: b.failures ?? null, startedT: b.startedT ?? null } : null,
		emotions: axes(state.emotions),
		relations,
		inventory: (state.inventory && typeof state.inventory === 'object' ? state.inventory : {}) as Record<string, unknown>,
		selections: selections.slice(-8).reverse(),
		events: events.slice(-10).reverse(),
	};
}

const MOVEMENT_RE = /fly|stuck|unstick|unreachable/;

function summarizeBuilder(lines: Line[], start: Line | null): BuilderSummary {
	let project: Line | null = null;
	let cap: Line | null = null;
	let stop: Line | null = null;
	let lastEnd: Line | null = null;
	let done = 0;
	let abandoned = 0;
	const decisions: BuilderSummary['decisions'] = [];
	const movement: BuilderSummary['movement'] = [];
	const placedBy = new Map<string, number>();
	const roadPlans: BuilderSummary['roadPlans'] = [];
	const roadChecks: BuilderSummary['roadChecks'] = [];
	let smartPlan: BuilderSummary['smartPlan'] = null;
	let blasts = 0;
	let refused = 0;
	for (const l of lines) {
		const k = l.k;
		if (k === 'start') start = l;
		else if (k === 'project' || k === 'lot' || k === 'village' || k === 'plan' || k === 'decoration') project = l;
		else if (k === 'cap-reached') cap = l;
		else if (k === 'stop') stop = l;
		else if (k === 'build-end' || k === 'decoration-end') {
			lastEnd = l;
			if (l.status === 'done') done++;
			else abandoned++;
		} else if (k === 'place' && l.ok === true) {
			const id = typeof l.id === 'string' ? l.id : typeof l.what === 'string' ? l.what : '';
			placedBy.set(id, (placedBy.get(id) ?? 0) + 1);
		} else if (k === 'decision') {
			const p = (l.primary ?? {}) as Record<string, unknown>;
			const s = (l.secondary ?? null) as Record<string, unknown> | null;
			const options = (l.options ?? {}) as Record<string, unknown>;
			const choice = p.choice ?? null;
			decisions.push({
				t: l.t, what: l.what, question: short(l.instructions, 120), choice,
				option: typeof choice === 'string' ? short(options[choice], 100) : '',
				engine: p.engine ?? null, ms: p.ms ?? null, fallback: l.fallback ?? null, agree: l.agree ?? null,
				other: s ? `${String(s.engine)}: ${String(s.choice)}` : null,
			});
		} else if (k === 'road-plan') {
			const runs = Array.isArray(l.runs) ? (l.runs as unknown[]).map((r) => (Array.isArray(r) ? `${String(r[0])} ${String(r[1])}` : '')).filter(Boolean).join(' · ') : '';
			roadPlans.push({ t: l.t, kind: l.kind, length: l.length, runs });
		} else if (k === 'road-verified') roadChecks.push({ t: l.t, ok: l.ok, why: l.why ?? null });
		else if (k === 'smart-plan') smartPlan = { t: l.t, style: l.style, n: l.n, buildings: Array.isArray(l.buildings) ? (l.buildings as unknown[]).map(String) : [] };
		else if (k === 'blast') blasts++;
		else if (k === 'refused') refused++;
		else if (typeof k === 'string' && MOVEMENT_RE.test(k)) {
			const rest: Record<string, unknown> = { ...l };
			delete rest.k;
			delete rest.t;
			movement.push({ t: l.t, k, detail: short(rest, 140) });
		}
	}
	const pid = project && typeof project.id === 'string' ? project.id : null;
	return {
		kind: 'builder', start, project, placed: pid ? placedBy.get(pid) ?? 0 : [...placedBy.values()].reduce((a, b) => a + b, 0),
		buildEnds: { done, abandoned, last: lastEnd }, cap, stop,
		decisions: decisions.slice(-10).reverse(), movement: movement.slice(-10).reverse(),
		roadPlans: roadPlans.slice(-5).reverse(), roadChecks: roadChecks.slice(-5).reverse(), smartPlan, blasts, refused,
	};
}

// ---- place-builder state (the TownFile a build bot saves) ------------------------------------------

export type ElementStatus = 'todo' | 'building' | 'done' | 'abandoned';

export interface BuildSummary {
	district: null | {
		id: string; style: string; status: string; since: number | null; doneAt: number | null;
		buildings: number; grid: number | null;
		counts: Record<ElementStatus, number>; total: number;
		elements: Array<{ id: string; kind: string; label: string; status: ElementStatus; why: string | null; progress: number | null }>;
		/** A road bot's plan: the two districts it joins and whether the built road passed its walk check. */
		link: { districts: string[] | null; verified: boolean | null; why: string | null } | null;
	};
	pastDistricts: number;
	kinds: Record<string, number>;
	ownedCells: number;
	/** Road ends (or other targets) given up on: attempts so far and when they are tried again (null: for good). */
	backoff: Array<{ ref: string; n: number; until: number | null }>;
}

const STATUSES: readonly ElementStatus[] = ['todo', 'building', 'done', 'abandoned'];

/** Folds a build bot's saved state into what the panel shows. Never returns the ops (they are huge). */
export function summarizeBuildState(raw: unknown, now: number): BuildSummary | null {
	if (!raw || typeof raw !== 'object') return null;
	const f = raw as Record<string, unknown>;
	if (f.v !== 1) return null;
	const town = f.town as Record<string, unknown> | null | undefined;
	const past = Array.isArray(f.past) ? f.past.length : 0;
	const pastTowns = Array.isArray(f.pastTowns) ? f.pastTowns.length : 0;
	const kinds: Record<string, number> = {};
	let district: BuildSummary['district'] = null;
	if (town && typeof town === 'object') {
		const els = Array.isArray(town.elements) ? (town.elements as Array<Record<string, unknown>>) : [];
		const counts: Record<ElementStatus, number> = { todo: 0, building: 0, done: 0, abandoned: 0 };
		const elements: NonNullable<BuildSummary['district']>['elements'] = els.map((e) => {
			const status = STATUSES.includes(e.status as ElementStatus) ? (e.status as ElementStatus) : 'todo';
			counts[status]++;
			const ops = Array.isArray(e.ops) ? e.ops.length : 0;
			const next = typeof e.next === 'number' ? e.next : 0;
			const kind = typeof e.kind === 'string' ? e.kind : '?';
			const b = e.building as { kind?: unknown } | undefined;
			const label = typeof e.label === 'string' ? e.label : typeof b?.kind === 'string' ? b.kind : kind;
			return { id: String(e.id ?? ''), kind, label, status, why: typeof e.why === 'string' ? e.why : null, progress: status === 'done' ? 1 : status === 'building' && ops > 0 ? Math.min(1, next / ops) : status === 'todo' ? 0 : null };
		});
		const plan = (town.plan ?? {}) as Record<string, unknown>;
		const linkRaw = plan.link as Record<string, unknown> | undefined;
		district = {
			id: String(town.id ?? ''), style: String(town.style ?? plan.style ?? ''), status: String(town.status ?? ''),
			since: typeof town.t === 'number' ? town.t : null, doneAt: typeof town.doneAt === 'number' ? town.doneAt : null,
			buildings: Array.isArray(plan.buildings) ? plan.buildings.length : 0,
			grid: plan.grid && typeof (plan.grid as { n?: unknown }).n === 'number' ? (plan.grid as { n: number }).n : null,
			counts, total: els.length, elements,
			link: linkRaw ? {
				districts: Array.isArray(linkRaw.districts) ? (linkRaw.districts as unknown[]).map(String) : null,
				verified: typeof linkRaw.verified === 'boolean' ? linkRaw.verified : null,
				why: typeof linkRaw.why === 'string' ? linkRaw.why : null,
			} : null,
		};
	}
	for (const k of Array.isArray(f.pastKinds) ? (f.pastKinds as unknown[]) : []) kinds[String(k)] = (kinds[String(k)] ?? 0) + 1;
	const backoff: BuildSummary['backoff'] = [];
	for (const [ref, v] of Object.entries((f.endBackoff ?? {}) as Record<string, { n?: unknown; until?: unknown }>)) {
		const until = typeof v?.until === 'number' ? v.until : 0;
		if (until <= now) continue;
		backoff.push({ ref, n: typeof v.n === 'number' ? v.n : 1, until: until >= Number.MAX_SAFE_INTEGER ? null : until });
	}
	return {
		district, pastDistricts: Math.max(past, pastTowns), kinds,
		ownedCells: f.owned && typeof f.owned === 'object' ? Object.keys(f.owned).length : 0, backoff,
	};
}
