/**
 * The Jev selector: asks through the builder's makeAsk (it logs a `decision` line per question, rests a failing engine,
 * and stays quiet while the bot is paused), and falls back to the code's answer on any failure or unknown answer.
 */
import type { ChoiceEngine } from '../../builder/engines.js';
import { makeAsk } from '../../builder/builder.js';
import { fitState, offered, type Selector } from './selector.js';

export interface JevSelectorOpts {
	primary: ChoiceEngine | null; secondary?: ChoiceEngine | null;
	clock: () => number; log: (o: Record<string, unknown>) => void;
	stats: { asks: number; fallbacks: number };
	paused?: () => boolean;
}

export function jevSelector(o: JevSelectorOpts): Selector {
	const ask = makeAsk(o);
	return {
		name: 'jev',
		async choose(what, state, question, all, fallback) {
			const { options, fallback: fb } = offered(all, fallback);
			if (options.length < 2) return options[fb].value;
			const fit = fitState(state, question, options.map((c) => c.label));
			if (fit.trimmed) o.log({ k: 'question-trimmed', t: o.clock(), what });
			const keys = options.map((_, i) => String.fromCharCode(97 + i));   // 'a', 'b', 'c'
			const picked = await ask(what, fit.state, question, Object.fromEntries(options.map((c, i) => [keys[i], c.label])));
			const i = picked === null ? -1 : keys.indexOf(picked);
			return options[i >= 0 ? i : fb].value;
		},
	};
}
