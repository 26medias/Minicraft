/**
 * The geotag parity leg: our own mcserver on a free port, two real bots ("Robo" and "Intruder") through `realPort`, and
 * the one script (test/geotag-script.ts) that the fake port also runs in vitest. Every line it prints must equal
 * `TAG_TRANSCRIPT`: that is what keeps `FakeTagServer` (and so every producer test) honest about the real server and SDK.
 *
 *   BOTS_E2E_SCRATCH=<scratch> npm --prefix bots run e2e -- --only geotags
 */
import { BotClient } from 'minicraft-bot';
import { realPort } from '../src/port.js';
import { startServer, TOKEN } from './mcserver.js';
import { runTagScript, TAG_TRANSCRIPT } from './geotag-script.js';

export interface GeotagLegCtx { check(ok: boolean, what: string): boolean; info(what: string): void }

export async function geotagsLeg(c: GeotagLegCtx): Promise<void> {
	const server = await startServer();
	if (server.port === 8080) throw new Error('refusing port 8080');
	c.info(`mcserver pid ${server.pid} on ${server.url}`);
	const clients: BotClient[] = [];
	try {
		const world = await server.createWorld('e2e-geotags');
		const join = async (name: string) => {
			const client = new BotClient({ url: server.url, token: TOKEN });
			clients.push(client);
			const listing = (await client.listWorlds()).find((w) => w.uuid === world)!;
			await client.connect({ world, name, skin: 'enderman' });
			return realPort(client, listing);
		};
		const robo = await join('Robo');
		const intruder = await join('Intruder');
		c.check(robo.world.geotags !== undefined, 'the real port has a geotag view');
		const lines = await runTagScript(robo, intruder);
		for (let i = 0; i < TAG_TRANSCRIPT.length; i++) c.check(lines[i] === TAG_TRANSCRIPT[i], `line ${i + 1}: ${lines[i] ?? '(missing)'}${lines[i] === TAG_TRANSCRIPT[i] ? '' : `   EXPECTED   ${TAG_TRANSCRIPT[i]}`}`);
		c.check(lines.length === TAG_TRANSCRIPT.length, `the script printed ${lines.length} lines, expected ${TAG_TRANSCRIPT.length}`);
	} finally {
		for (const cl of clients) cl.close();
		await server.stop();
	}
}
