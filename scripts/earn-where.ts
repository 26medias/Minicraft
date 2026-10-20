/**
 * Writes src/data/earn/where.data.ts: where each counted block is found, measured on the real worldgen (the info bubble reads it).
 * Run by hand after a worldgen change: `npm run earn-where`. It prints the numbers it measured, one line per block.
 *
 * The sample is the one of the coverage test (`src/data/earn/earn-world.test-util.ts`): 3 seeds, 24 x 24 chunks each.
 * For each column the surface is the highest cell that is not air and not water; a cell's depth is surfaceY - y
 * (`addChunkDepths` in src/data/earn/where-measure.ts). The rule that makes `surface`, `under` and `deep` out of
 * the numbers is `classifyWhere` in src/data/earn/where.ts.
 */
import { writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { SAMPLE_CHUNKS, SAMPLE_SEEDS } from '../src/data/earn/earn-world.test-util';
import { earnCountedNames } from '../src/data/earn/rule';
import { classifyWhere } from '../src/data/earn/where';
import { measureWhere } from '../src/data/earn/where-measure';

const OUT = 'src/data/earn/where.data.ts';

async function main(): Promise<void> {
	const { chunks, stats } = measureWhere(SAMPLE_SEEDS, SAMPLE_CHUNKS);
	const rows: string[] = [];
	for (const name of [...earnCountedNames()].sort()) {
		const s = stats.get(name);
		if (s === undefined) continue; // worldgen never writes it
		const row = classifyWhere(s);
		console.log(`${name.padEnd(28)} cells ${String(s.cells).padStart(9)}  per chunk ${(s.cells / chunks).toFixed(2).padStart(8)}  near ${(s.near / s.cells * 100).toFixed(0).padStart(3)}%  median ${String(s.median).padStart(3)}  -> ${row.where}${row.rare ? ' rare' : ''}${row.common ? ' common' : ''}`);
		rows.push(`\t${name}: { where: '${row.where}', rare: ${row.rare}, common: ${row.common} },`);
	}

	const src = [
		'// Written by `npm run earn-where` (scripts/earn-where.ts) from the real worldgen. Do not edit by hand: run the script again after a worldgen change.',
		`// Sample: seeds ${SAMPLE_SEEDS.join(', ')}, ${SAMPLE_CHUNKS} x ${SAMPLE_CHUNKS} chunks each. The rule is \`classifyWhere\` in where.ts. Only the counted blocks that worldgen writes have a row.`,
		"import type { WhereRow } from './where';",
		'',
		'export const WHERE: Readonly<Record<string, WhereRow>> = Object.freeze({',
		...rows,
		'});',
		'',
	].join('\n');
	const cfg = await resolveConfig(OUT);
	writeFileSync(OUT, await format(src, { ...cfg, parser: 'typescript' }));
	console.log(`wrote ${OUT}: ${rows.length} rows from ${chunks} chunks`);
}

void main();
