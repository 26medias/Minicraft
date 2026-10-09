/**
 * The test pack's rules (mod system spec §3.1, §7). TypeScript on the Mod API only: it imports types from
 * `src/mods/types` and nothing else. It records every call so a host test can assert what was delivered, and it
 * gives 8 `probe_ingredient` when the research is learned, so an end-to-end run can then craft the shooter.
 */
import type { ModApi, ModInstance, ModRules } from '../../../src/mods/types';

export type ProbeCall = { hook: string; args: unknown[] };

/** Every hook call since the last reset, in order. Module state: one pack, one world per test. */
export const probeCalls: ProbeCall[] = [];
export function resetProbeCalls(): void {
	probeCalls.length = 0;
}

export function probeRules(): ModRules {
	return {
		init(api: ModApi): ModInstance {
			probeCalls.push({ hook: 'init', args: [] });
			return {
				tick: (dtMs) => { probeCalls.push({ hook: 'tick', args: [dtMs] }); },
				onBlockEdit: (e) => { probeCalls.push({ hook: 'onBlockEdit', args: [e] }); },
				onTracked: (e) => { probeCalls.push({ hook: 'onTracked', args: [e] }); },
				onCraft: (e) => {
					probeCalls.push({ hook: 'onCraft', args: [e] });
					if (e.kind === 'research' && e.recipeId === 'probe_research') api.give(e.playerId, 'probe_ingredient', 8, { hotbar: false });
				},
				onJoin: (p) => { probeCalls.push({ hook: 'onJoin', args: [p] }); },
				onLeave: (p) => { probeCalls.push({ hook: 'onLeave', args: [p] }); },
				dispose: () => { probeCalls.push({ hook: 'dispose', args: [] }); },
			};
		},
	};
}
