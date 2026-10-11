/**
 * A dev runner for the Treasure Siege host: `npx tsx scripts/modhost.ts --server http://127.0.0.1:<port> ...`. It runs the same `main` as the built
 * bundle (`npm run build:modhost`), without a build. It is never the unit's entry: the unit runs `dist-modhost/modhost.mjs`. Same flags, same exit codes
 * (SIGTERM stops it with 0; a stopped pack is 3; another host is 4; a start-up error is 2).
 */
import { main } from '../packages/minicraft-bot/src/modhost';

void main(process.argv.slice(2)).then((code) => process.exit(code));
