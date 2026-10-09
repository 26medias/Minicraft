import { defineConfig } from 'vite';

// Relative base so the bundle works at any subpath (e.g. /minecraft/)
// without re-building. Pages load assets relative to the HTML file's URL.
export default defineConfig({
	base: './',
	cacheDir: process.env.VITE_CACHE_DIR || 'node_modules/.vite',
	server: { port: 5173, strictPort: true },
	build: { target: 'es2022', sourcemap: true },
	// Mod system spec §3.1: the test pack exists only in a dev build (`npm run dev:devpack`). Production never sets MC_DEVPACK.
	define: { __MC_DEVPACK__: JSON.stringify(process.env.MC_DEVPACK === 'test') },
});
