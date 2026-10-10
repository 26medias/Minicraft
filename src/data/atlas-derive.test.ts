import { describe, it, expect, vi } from 'vitest';
import sharp from 'sharp';
import { existsSync, readFileSync } from 'node:fs';
import {
	CROWN_ICON, DERIVED_TEXTURES, ICON_SIZE, TOY_ICONS, toySide, PICKAXE_HEAD, PICKAXE_TIERS, averageRgb, greyTint, iconOver, pickaxeIcon,
	pickaxeIconName,
	type Rgb,
} from './atlas-derive';
import { BLOCKS } from './blocks.data';
import { textureNames } from './catalog-rules';
import { ACTIVE_PACKS, isDevPackBlock } from '../mods/registry';
import { fixturePack } from '../mods/pack-fixture';

async function tile(name: string): Promise<Uint8Array> {
	const { data } = await sharp(`src/assets/blocks/${name}.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	return new Uint8Array(data);
}
/** Hue in degrees, 0..360. */
function hue([r, g, b]: Rgb): number {
	const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
	if (d === 0) return 0;
	const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return (h * 60 + 360) % 360;
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

describe('derived TNT textures (spec §6)', () => {
	it('every block texture that is not a file is a derived texture with an existing source', () => {
		// Catches a Big/Mega texture name with no DERIVED_TEXTURES row: build-atlas would try to
		// read big_tnt_side.png and fail, and the bundle would fail with "Atlas missing tile".
		for (const b of BLOCKS) {
			if (!b.textures) continue;
			for (const t of textureNames(b.textures)) {
				if (existsSync(`src/assets/blocks/${t}.png`)) continue;
				expect(DERIVED_TEXTURES[t], t).toBeDefined();
				expect(existsSync(`src/assets/blocks/${DERIVED_TEXTURES[t].source}.png`)).toBe(true);
			}
		}
	});

	it('greyscale-then-tint: the output hue comes from the tint, not the source', () => {
		// Catches a plain multiply of the source (applyTint): red TNT × orange stays red-dominant
		// with blue > 0 in every pixel; after greyscale, a zero-blue tint gives zero blue.
		const red = new Uint8Array([200, 40, 40, 255, 0, 0, 0, 0]);
		const out = greyTint(red, [255, 128, 0]);
		expect(out[2]).toBe(0);
		expect(out[0]).toBeGreaterThan(out[1]);
		expect(out[1]).toBeGreaterThan(0);
		expect(out.slice(4)).toEqual(new Uint8Array([0, 0, 0, 0])); // transparent pixel keeps alpha 0
		// Gain comes from the source's own brightness (spec §5.6): a dark and a bright source give
		// the same mean output luminance. Catches a constant gain, which scaled TNT and shroomlight alike.
		const dark = new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : 40 + (i % 7)));
		const bright = new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : 160 + (i % 7)));
		const lum = (t: Uint8Array) => { let s = 0; for (let i = 0; i < t.length; i += 4) s += 0.299 * t[i] + 0.587 * t[i + 1] + 0.114 * t[i + 2]; return s / (t.length / 4); };
		const a = greyTint(dark, [255, 255, 255], 120), b = greyTint(bright, [255, 255, 255], 120);
		expect(Math.abs(lum(a) - lum(b))).toBeLessThan(2);
		expect(Math.abs(lum(a) - 120)).toBeLessThan(3);
	});

	it('Big is orange, Mega is purple, both far from plain TNT and from each other (per face)', async () => {
		// Catches a tint that is not applied (Big == plain), the same tint for both tiers, and a
		// tint so dark every face averages to near-black (all three would then sit close together).
		for (const face of ['top', 'bottom', 'side']) {
			const plain = averageRgb(await tile(`tnt_${face}`));
			const bigDef = DERIVED_TEXTURES[`big_tnt_${face}`];
			const megaDef = DERIVED_TEXTURES[`mega_tnt_${face}`];
			const big = averageRgb(greyTint(await tile(bigDef.source), bigDef.tint));
			const mega = averageRgb(greyTint(await tile(megaDef.source), megaDef.tint));
			// orange: r > g > b; purple: b > r > g
			expect(big[0]).toBeGreaterThan(big[1]);
			expect(big[1]).toBeGreaterThan(big[2]);
			expect(mega[2]).toBeGreaterThan(mega[0]);
			expect(mega[0]).toBeGreaterThan(mega[1]);
			expect(hueGap(hue(big), hue(plain))).toBeGreaterThanOrEqual(20);
			expect(hueGap(hue(mega), hue(plain))).toBeGreaterThanOrEqual(60);
			expect(hueGap(hue(big), hue(mega))).toBeGreaterThanOrEqual(90);
			// bright enough to read in a dim cave (mean channel sum)
			expect(big[0] + big[1] + big[2]).toBeGreaterThan(200);
			expect(mega[0] + mega[1] + mega[2]).toBeGreaterThan(200);
		}
	});
});

describe('blast toy tints (toys spec §2)', () => {
	const TOYS = ['tunnel_tnt', 'flatten_tnt', 'lake_tnt', 'fireworks'] as const;
	const avg = async (name: string): Promise<Rgb> => {
		const d = DERIVED_TEXTURES[name];
		expect(d, name).toBeDefined();
		return averageRgb(greyTint(await tile(d.source), d.tint));
	};

	it('every toy face is derived from the matching tnt_* face (catches a toy tinted from the wrong source or a missing face row)', () => {
		for (const toy of [...TOYS, 'block_bomb']) for (const face of ['top', 'bottom', 'side'])
			expect(DERIVED_TEXTURES[`${toy}_${face}`]?.source, `${toy}_${face}`).toBe(`tnt_${face}`);
	});

	it('Tunnel, Flatten, Lake and Fireworks are ≥ 20° of hue from each other and from plain, Big and Mega TNT, per face (catches two toys sharing a tint, or a toy the kid cannot tell from Big or Mega)', async () => {
		for (const face of ['top', 'bottom', 'side']) {
			const named: Array<[string, number]> = [['tnt', hue(averageRgb(await tile(`tnt_${face}`)))]];
			for (const n of ['big_tnt', 'mega_tnt', ...TOYS]) named.push([n, hue(await avg(`${n}_${face}`))]);
			for (let i = 0; i < named.length; i++) for (let j = i + 1; j < named.length; j++)
				expect(hueGap(named[i][1], named[j][1]), `${face}: ${named[i][0]} vs ${named[j][0]}`).toBeGreaterThanOrEqual(20);
			for (const n of TOYS) {
				const c = await avg(`${n}_${face}`);
				expect(c[0] + c[1] + c[2], `${n}_${face} bright enough`).toBeGreaterThan(200);
			}
		}
	});

	it('Block Bomb is the white one: no hue at all, and brighter than every tinted toy (catches a Block Bomb left red like plain TNT)', async () => {
		// White has no hue, so the ≥ 20° rule cannot apply to it; it is told apart by being achromatic instead.
		for (const face of ['top', 'bottom', 'side']) {
			const w = await avg(`block_bomb_${face}`);
			expect(Math.max(...w) - Math.min(...w), face).toBeLessThan(2);
			const plain = averageRgb(await tile(`tnt_${face}`));
			expect(Math.max(...plain) - Math.min(...plain), `plain tnt_${face} is chromatic`).toBeGreaterThan(20);
			for (const n of TOYS) {
				const c = await avg(`${n}_${face}`);
				expect(w[0] + w[1] + w[2], `${face}: block_bomb vs ${n}`).toBeGreaterThan(c[0] + c[1] + c[2]);
			}
		}
	});
});
describe('pickaxe icons (spec §5)', () => {
	it('one 16×16 RGBA icon per tier 0..7, transparent corners, named pickaxe_<tier>', () => {
		// Catches a missing tier (the HUD would show no icon for it) and an opaque background.
		expect([...PICKAXE_TIERS]).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		for (const t of PICKAXE_TIERS) {
			const px = pickaxeIcon(t);
			expect(px.length).toBe(ICON_SIZE * ICON_SIZE * 4);
			expect(px[3]).toBe(0);
			expect(px[(ICON_SIZE * ICON_SIZE - 1) * 4 + 3]).toBe(0);
			expect(pickaxeIconName(t)).toBe(`pickaxe_${t}`);
		}
	});

	it('each pickaxe tier shows its own head colour, and every icon differs', () => {
		// Catches every tier drawn with the same colour (the kid could not tell Iron from Stone).
		const keys = new Set<string>();
		for (const t of PICKAXE_TIERS) {
			const px = pickaxeIcon(t);
			keys.add(Buffer.from(px).toString('base64'));
			if (t === 0) continue;
			const head = PICKAXE_HEAD[t];
			let found = 0;
			for (let i = 0; i < px.length; i += 4) if (px[i] === head[0] && px[i + 1] === head[1] && px[i + 2] === head[2]) found++;
			expect(found).toBeGreaterThanOrEqual(15);
		}
		expect(keys.size).toBe(8);
	});
});

describe('built atlas (npm run build-atlas)', () => {
	if (!existsSync('public/atlas.json')) throw new Error('public/atlas.json missing: run npm run build-atlas (it is gitignored)');
	const tiles = (JSON.parse(readFileSync('public/atlas.json', 'utf8')) as { tiles: Record<string, unknown> }).tiles;
	/** The (block, tile) pairs the atlas on disk lacks. A dev pack's blocks are skipped: that atlas is built without the dev flag (mod system spec §3.1). */
	const missing = (blocks: readonly { id: number; name: string; textures: Parameters<typeof textureNames>[0] | null }[], isDev: (id: number) => boolean): string[] =>
		blocks.filter((b) => b.textures && !isDev(b.id)).flatMap((b) => textureNames(b.textures!).filter((t) => !tiles[t]).map((t) => `${b.name}:${t}`));

	it('holds every block face texture and every pickaxe icon', () => {
		// Catches build-atlas collecting names from BLOCKS only (no icons: blank HUD pickaxe) and a
		// stale public/atlas.json from before the TNT tiers (the bundle would throw "Atlas missing tile").
		expect(missing(BLOCKS, isDevPackBlock)).toEqual([]);
		for (const t of PICKAXE_TIERS) expect(tiles[pickaxeIconName(t)], pickaxeIconName(t)).toBeDefined();
	});

	it('a SHIPPED pack\'s missing tile still fails; only the dev pack is skipped', async () => {
		// Catches the dev-pack skip turned into "skip every pack": a shipped pack that forgot to rebuild the atlas would pass.
		vi.resetModules();
		vi.doMock('../mods/shipped', () => ({ SHIPPED_PACKS: [fixturePack()] }));
		try {
			const blocks = await import('./blocks.data');
			const registry = await import('../mods/registry');
			const lacking = missing(blocks.BLOCKS, registry.isDevPackBlock);
			expect(lacking).toContain('fix_gun:fix_gun_front');
			expect(lacking.some((m) => m.startsWith('probe_'))).toBe(false);   // the dev pack is still skipped
		} finally {
			vi.doUnmock('../mods/shipped');
			vi.resetModules();
		}
	});
});

describe('pack rows in DERIVED_TEXTURES (mod system spec §3.3)', () => {
	it('the compiled packs\' rows are merged in, and a pack row named like a core tile cannot shadow it', async () => {
		// Catches the merge order flipped: a pack that named a tile `big_tnt_top` would repaint the core block in every world.
		expect(DERIVED_TEXTURES['probe_shooter_front']).toBeDefined();
		for (const p of ACTIVE_PACKS) for (const t of Object.keys(p.derivedTextures)) expect(DERIVED_TEXTURES[t], `${p.name}: ${t}`).toBeDefined();
		vi.resetModules();
		const base = fixturePack();
		vi.doMock('../mods/shipped', () => ({ SHIPPED_PACKS: [fixturePack({ derivedTextures: { ...base.derivedTextures, big_tnt_top: { source: 'dirt', tint: [1, 2, 3] } } })] }));
		try {
			const merged = (await import('./atlas-derive')).DERIVED_TEXTURES;
			expect(merged['fix_gun_front']).toBeDefined();
			expect(merged['big_tnt_top'].source).toBe('tnt_top');
		} finally {
			vi.doUnmock('../mods/shipped');
			vi.resetModules();
		}
	});
});

describe('launch pad texture (toys spec §2)', () => {
	it('launch_pad is slime_block turned red; slime_pad keeps the real slime file', async () => {
		// Catches a launch pad with no derived row (build-atlas would look for launch_pad.png and fail),
		// one derived from TNT instead of slime, and a tint too close to slime green to tell apart.
		expect(DERIVED_TEXTURES['launch_pad']?.source).toBe('slime_block');
		expect(DERIVED_TEXTURES['slime_block']).toBeUndefined();
		const slime = averageRgb(await tile('slime_block'));
		const launch = averageRgb(greyTint(await tile('slime_block'), DERIVED_TEXTURES['launch_pad'].tint));
		expect(launch[0]).toBeGreaterThan(launch[1]);
		expect(launch[0]).toBeGreaterThan(launch[2]);
		expect(hueGap(hue(launch), hue(slime))).toBeGreaterThanOrEqual(90);
		expect(launch[0] + launch[1] + launch[2]).toBeGreaterThan(200);
	});
});

describe('toy TNT sides show what the toy does (user review 2026-09-26)', () => {
	const lum = (t: Uint8Array, i: number) => 0.299 * t[i] + 0.587 * t[i + 1] + 0.114 * t[i + 2];
	/** Bright-pixel mask of a side tile: which pixels are brighter than the tile's mean. */
	const mask = (t: Uint8Array) => {
		let m = 0; for (let i = 0; i < t.length; i += 4) m += lum(t, i); m /= t.length / 4;
		return Array.from({ length: t.length / 4 }, (_, k) => (lum(t, k * 4) > m + 60 ? 1 : 0)).join('');
	};
	it('every toy side carries its own icon; plain, Big and Mega keep the bomb', async () => {
		// Catches an icon that is not drawn (toy == plain TNT side), two toys sharing an icon, and Big/Mega losing the bomb.
		const plain = await tile('tnt_side');
		const toys = ['tunnel_tnt', 'flatten_tnt', 'lake_tnt', 'block_bomb', 'fireworks'];
		const masks = new Set<string>([mask(plain)]);
		for (const t of toys) {
			const d = DERIVED_TEXTURES[`${t}_side`];
			expect(d.icon, t).toBeDefined();
			masks.add(mask(toySide(plain, d.icon!)));
		}
		expect(masks.size).toBe(toys.length + 1);
		expect(DERIVED_TEXTURES.big_tnt_side.icon).toBeUndefined();
		expect(DERIVED_TEXTURES.mega_tnt_side.icon).toBeUndefined();
		for (const t of toys) for (const f of ['top', 'bottom']) expect(DERIVED_TEXTURES[`${t}_${f}`].icon, `${t}_${f}`).toBeUndefined();
	});
	it('icons are 7 rows of 8 cells, drawn only with "#" and "."', () => {
		for (const [n, art] of Object.entries(TOY_ICONS)) {
			expect(art, n).toHaveLength(7);
			for (const row of art) expect(row, n).toMatch(/^[#.]{8}$/);
		}
	});
});


describe('treasure block texture (kingdoms spec §3, R2)', () => {
	/** The (x, y) tile cells the centred 8 × 7 crown covers with '#'. */
	const crownCells = () => {
		const cells = new Set<number>();
		for (let r = 0; r < 7; r++) for (let c = 0; c < 8; c++) if (CROWN_ICON[r][c] === '#') cells.add((r + 4) * 16 + (c + 4));
		return cells;
	};

	it('the crown is 7 rows of 8 cells in "#" and "." with a real shape (catches an empty or malformed icon)', () => {
		expect(CROWN_ICON).toHaveLength(7);
		for (const row of CROWN_ICON) expect(row).toMatch(/^[#.]{8}$/);
		expect(crownCells().size).toBeGreaterThan(20);
	});

	it('iconOver: crown cells are the crown colour, every other pixel equals the tinted source, and the input is not changed', () => {
		// Catches an icon drawn off-centre or flipped (the cell sets differ), a crown that leaks onto the
		// tile around it, an icon that is not drawn at all, and a helper that paints into its input.
		const src = new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37) % 251));
		const before = new Uint8Array(src);
		const colour: Rgb = [0xd0, 0x20, 0x30];
		const out = iconOver(src, CROWN_ICON, colour);
		expect(src).toEqual(before);
		expect(out.length).toBe(src.length);
		const crown = crownCells();
		for (let p = 0; p < 256; p++) {
			const px = [...out.slice(p * 4, p * 4 + 4)];
			if (crown.has(p)) expect(px, `crown pixel ${p}`).toEqual([...colour, 255]);
			else expect(px, `tile pixel ${p}`).toEqual([...src.slice(p * 4, p * 4 + 4)]);
		}
	});

	it('treasure_block is gold_block tinted gold with the crown over it, and the crown stands out (catches a plain gold block the kid cannot tell apart)', async () => {
		const d = DERIVED_TEXTURES['treasure_block'];
		expect(d?.source).toBe('gold_block');
		expect(d.over?.icon).toBe(CROWN_ICON);
		expect(d.icon).toBeUndefined();
		const base = greyTint(await tile('gold_block'), d.tint, d.targetLum);
		const gold = averageRgb(base);
		// Gold: red ≥ green > blue, and bright.
		expect(gold[0]).toBeGreaterThanOrEqual(gold[1]);
		expect(gold[1]).toBeGreaterThan(gold[2]);
		expect(gold[0] + gold[1] + gold[2]).toBeGreaterThan(300);
		const crown = d.over!.colour;
		expect(hueGap(hue(crown), hue(gold))).toBeGreaterThanOrEqual(30);
	});
});
