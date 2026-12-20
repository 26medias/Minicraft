import { defineConfig } from 'vite';

// Relative base so the bundle works at any subpath (e.g. /minecraft/)
// without re-building. Pages load assets relative to the HTML file's URL.
export default defineConfig({
	base: './',
	cacheDir: process.env.VITE_CACHE_DIR || 'node_modules/.vite',
	// Watching nested worktrees can exhaust the host's file watcher limit before the game loads.
	server: { port: 5173, strictPort: true, watch: { ignored: ['**/.*/worktrees/**'] } },
	build: { target: 'es2022', sourcemap: true },
	// Mod system spec §3.1: the test pack exists only in a dev build (`npm run dev:devpack`). Production never sets MC_DEVPACK.
	// MC_NO_SHIPPED=1 builds or serves the game as it was before any pack shipped (src/mods/shipped.ts); only the golden capture sets it.
	define: { __MC_DEVPACK__: JSON.stringify(process.env.MC_DEVPACK === 'test'), __MC_NO_SHIPPED__: JSON.stringify(process.env.MC_NO_SHIPPED === '1') },
});
