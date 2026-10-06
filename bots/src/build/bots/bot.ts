/**
 * A build bot is a named combination: a planner (where and what), a selector (who makes the choices), a style family,
 * and a few switches. The engine runs any of them; the CLI and the panel list them from BOT_DEFS (bots/index.ts).
 */
import type { Planner } from '../planners/planner.js';

export interface BotDef {
	/** The CLI command and the panel's bot type: lower-case letters only (the panel's parser takes nothing else). */
	id: string;
	/** "Smart City bot": docs and the start line. */
	title: string;
	/** Its state lives in bots/.state/<stateDir>/<target>/<world>/<name>.json. Never change it for a bot that runs live. */
	stateDir: string;
	/** The style family (library/styles.data.ts STYLE_FAMILIES). */
	family: string;
	planner: () => Planner;
	/** 'jev': Jev answers the planner's questions (--brain jev|laya), with the rules' answer as the fallback. */
	selector: 'rules' | 'jev';
	/** Flattens lots with batched blasts (needs the client's breakMany). */
	blasting: boolean;
	/** Lays its blocks in batches at super-human speed (needs the client's placeMany); else block by block. */
	fastBuild?: boolean;
	/**
	 * Where its next search starts: the nearest kid (else spawn), the middle of its last district, or (`'end'`, a road
	 * bot) the point its planner names (`Planner.anchor`: the nearest open road end). A road bot's plan is one road,
	 * so its box is a single cell and the engine reads kid cells and builds around each element instead of the box.
	 */
	anchor: 'kid' | 'last-district' | 'end';
	/** The block whose prime and boom effect shows a blast (default `flatten_tnt`; a road bot's tunnels use `tunnel_tnt`). */
	blastFx?: string;
	/**
	 * Plans its next district right beside the others: the search starts at the anchor (no minimum radius, which is
	 * otherwise half the last district's diagonal + 20), and districts keep a gap of 3 (else 8) from every other one.
	 */
	packed?: boolean;
	/** The first search radius around the anchor (default 90); the engine widens it 1.7× and 2.5× when nothing fits. */
	searchRadius?: number;
	/** Rest between two finished districts. */
	cooldownMs: number;
	/** The status line's noun: 'village', 'city'. */
	what: string;
	/** Where it rests when done, for the status line: ' in the plaza' or ''. */
	restWhere: string;
}
