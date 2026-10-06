/**
 * The Roads bot: reads the geotags the City bots leave, finds an open road end and the nearest thing it should join
 * (another district's open end, else a door nobody linked), and builds the road between them: graded slopes, tunnels
 * blasted with Tunnel TNT, bridges over water and gaps. Strict kid rules (it never enters Noah's towns, and the stop
 * signal holds), built block by block. One roads bot per world: two could link the same end.
 */
import { roadPlanner } from '../planners/roads.js';
import { withRoadTags } from '../planners/road-tags.js';
import type { BotDef } from './bot.js';

export const roadsBot: BotDef = {
	id: 'roads', title: 'Roads bot', stateDir: 'roads', family: 'city', planner: () => withRoadTags(roadPlanner()), selector: 'rules',
	blasting: true, fastBuild: false, anchor: 'end', searchRadius: 160, cooldownMs: 3 * 60_000, what: 'road', restWhere: '', blastFx: 'tunnel_tnt',
};
