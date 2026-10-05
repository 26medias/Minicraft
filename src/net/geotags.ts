// The geotags the site was sent (docs/geotags.md): the visible ones, for the minimap and the M map.
// Pure and DOM-free. It exists only in multiplayer (main.ts builds it in wireMultiplayer).
import type { GeoTag, TagGoneMsg, TagMsg, TagsMsg } from './protocol';

export class GeotagStore {
	private tags = new Map<number, GeoTag>();
	private list: readonly GeoTag[] = [];
	private dirty = false;
	/** True after a join's last page: the next `tags` page belongs to a new join and replaces the list. */
	private sealed = false;

	/** True once a join's last page has arrived (and until `clear`). */
	get ready(): boolean {
		return this.sealed;
	}

	/**
	 * One page of the join. The server sends every page inside the join step (no `tag` or `tag-gone` can
	 * interleave), so the first page after a completed join starts a fresh list: a tag removed while we were
	 * away must not survive as a ghost.
	 */
	applyPage(tags: readonly GeoTag[], last: boolean): void {
		if (this.sealed) {
			this.tags.clear();
			this.sealed = false;
			this.dirty = true;
		}
		for (const t of tags) {
			if (!t.visible) continue;
			this.tags.set(t.id, t);
			this.dirty = true;
		}
		if (last) {
			this.sealed = true;
			this.dirty = true;
		}
	}

	/** A live `tag` frame. A tag that is no longer visible is removed; an older `rev` is a late duplicate. */
	upsert(tag: GeoTag): void {
		if (!tag.visible) {
			this.remove(tag.id);
			return;
		}
		const old = this.tags.get(tag.id);
		if (old && tag.rev < old.rev) return;
		this.tags.set(tag.id, tag);
		this.dirty = true;
	}

	remove(id: number): void {
		if (this.tags.delete(id)) this.dirty = true;
	}

	clear(): void {
		this.tags.clear();
		this.sealed = false;
		this.dirty = true;
	}

	/** The visible tags in arrival order; the same array until something changes. */
	all(): readonly GeoTag[] {
		if (this.dirty) {
			this.list = [...this.tags.values()];
			this.dirty = false;
		}
		return this.list;
	}

	apply(m: TagsMsg | TagMsg | TagGoneMsg): void {
		switch (m.t) {
			case 'tags':
				this.applyPage(m.tags, m.last);
				break;
			case 'tag':
				this.upsert(m.tag);
				break;
			case 'tag-gone':
				this.remove(m.id);
				break;
		}
	}
}
