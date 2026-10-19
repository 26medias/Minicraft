# Earn every block (the data)

Design: `docs/superpowers/specs/2026-10-18-earn-every-block-design.md`. Plans: `docs/superpowers/plans/`.

- These files are the source of truth. They were exported ONCE from the design source in `docs/superpowers/specs/earn-blocks-draft/` (`export-ts.mjs`, which now refuses to overwrite them). Edit them by hand. The draft folder is history: its `build.mjs` checks the OLD data and can pass while this data has drifted. The live checker is `earn-check.ts` (a port) and its tests.
- The earn lists are kept apart from `RECIPES` and `CORE_RESEARCH` until the flag `EARN_ALL` flips (`flag.ts`). `RECIPES` builds the old counted set and is read by the bots; a row added there would change the live rule.
- Recipe ids start with `e_` (a backup row ends with `_b<i>`). They can then never equal a core recipe id, a pack recipe id or a research id (`ids.test.ts`). Research ids are plain (`stone_polish`).
- The Craft tab of a branch is `earn:<branch>`. A pack tab is `<pack>:<tab>`, so no pack may be named `earn`.
- `rule.ts` is the catalog-only rule that `inventory.ts` imports. It must not name the dev test pack (`no-test-pack.test.ts`).
- Words a child reads pass `lintKidString` (`earn.data.test.ts`).
