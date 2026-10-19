/**
 * The art of the earn layer (earn-every-block plan 7): 58 sticker badges and 58 research emblems, 128 px WebP files in `src/assets/earn/`, loaded
 * by Vite as hashed assets. This is the ONLY place with the glob. It lives in `src/ui/` on purpose: `src/game/inventory.ts` and `src/game/research.ts`
 * are on the mod-host and bot SDK allow-list, and the SDK guard throws on `import.meta.glob` (`packages/minicraft-bot/src/guard-plugin.ts`).
 * Data files hold art NAMES only (the sticker id or the research id). A screen asks for a URL and falls back to the block icon when it gets none.
 */

const stickerGlob = import.meta.glob('../assets/earn/stickers/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const researchGlob = import.meta.glob('../assets/earn/research/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

/** The URL by art name (the file name without `.webp`). */
const byName = (g: Record<string, string>): Map<string, string> =>
	new Map(Object.entries(g).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -'.webp'.length), url]));

const STICKERS = byName(stickerGlob);
const RESEARCH = byName(researchGlob);

export type ArtLookup = { sticker: (id: string) => string | undefined; research: (id: string) => string | undefined };
let override: ArtLookup | null = null;

/** Tests only: replaces the lookups (for example with ones that find nothing, to check the fallback). `null` puts the real ones back. */
export function setArtLookupForTests(lookup: ArtLookup | null): void {
	override = lookup;
}

/** Hashed URL of a sticker badge, or undefined when the image does not exist. */
export function stickerArtUrl(id: string): string | undefined {
	return override !== null ? override.sticker(id) : STICKERS.get(id);
}

/** Hashed URL of a research-card emblem, or undefined. Works for the 54 earn cards and the 4 Wide Placing cards. */
export function researchArtUrl(id: string): string | undefined {
	return override !== null ? override.research(id) : RESEARCH.get(id);
}

/** The art names the loader found (for tests). */
export function artNames(): { stickers: string[]; research: string[] } {
	return { stickers: [...STICKERS.keys()], research: [...RESEARCH.keys()] };
}

/** What a picture element draws: the art when there is a URL, else the block icon as before. */
export function artOrIcon(url: string | undefined): { kind: 'art'; url: string } | { kind: 'icon' } {
	return url === undefined || url === '' ? { kind: 'icon' } : { kind: 'art', url };
}

/**
 * Paints `url` on `el` as a smooth picture (`background-size: contain`, centred, no repeat) and gives it the class `earn-art`
 * (`ui.css`: `image-rendering: auto`, because the block-icon classes are `pixelated`).
 */
export function paintArt(el: HTMLElement, url: string): void {
	el.classList.add('earn-art');
	el.style.backgroundImage = `url(${url})`;
	el.style.backgroundSize = 'contain';
	el.style.backgroundRepeat = 'no-repeat';
	el.style.backgroundPosition = 'center';
}
