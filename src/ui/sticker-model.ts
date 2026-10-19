import type { EarnAchievementRow } from '../data/earn/types';

/**
 * What the Stickers tab shows (earn-every-block plan 6, Task 5). Pure: no DOM, no player. `sticker-screen.ts` only draws this view.
 * A card holds the text a child reads: the label and the rule as one short line. A sticker never hides its rule: it is a goal, not a secret.
 */
export type StickerCard = { id: string; label: string; line: string; icon: string; group: string; earned: boolean };
export type StickerGroupView = { id: string; label: string; blurb: string; icon: string; cards: StickerCard[] };
export type StickerView = { total: number; earned: number; groups: StickerGroupView[] };

/**
 * The cards of every group, in data order. `total` and `earned` count the cards of the view (an id in `earned` that no row has, for example one
 * a newer version saved, does not count). A group with no card is left out.
 */
export function stickerView(rows: readonly EarnAchievementRow[], groups: readonly { id: string; label: string; icon: string; blurb: string }[], earned: ReadonlySet<string>): StickerView {
	const out: StickerGroupView[] = [];
	for (const g of groups) {
		const cards: StickerCard[] = rows
			.filter((r) => r.group === g.id)
			.map((r) => ({ id: r.id, label: r.label, line: r.line, icon: r.icon, group: r.group, earned: earned.has(r.id) }));
		if (cards.length > 0) out.push({ id: g.id, label: g.label, blurb: g.blurb, icon: g.icon, cards });
	}
	const flat = out.flatMap((g) => g.cards);
	return { total: flat.length, earned: flat.filter((c) => c.earned).length, groups: out };
}
