/** Every build bot. The CLI's commands, the panel test and the bot contract tests all iterate this list. */
import type { BotDef } from './bot.js';
import { cityBot } from './city.js';
import { mansionBot } from './mansion.js';
import { roadsBot } from './roads.js';
import { romanBot } from './roman.js';
import { smartCityBot } from './smartcity.js';
import { townBot } from './town.js';

export type { BotDef } from './bot.js';
export const BOT_DEFS: readonly BotDef[] = [townBot, cityBot, smartCityBot, mansionBot, romanBot, roadsBot];
export const botDef = (id: string): BotDef | undefined => BOT_DEFS.find((d) => d.id === id);
