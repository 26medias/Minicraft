import { createHash } from 'node:crypto';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { SHIPPED_ALL } from '../src/mods/shipped';
import { checkDist, checkShipped } from './check-dist';
import { buildNormalAtlas } from './lib/atlas';

// Single-player saves stay local. Only accept multiplayer settings passed to this build,
// never values picked up from a developer's .env files by Vite.
const outDir = 'dist-pwa';
process.env.VITE_MINICRAFT_MP_URL ??= '';
process.env.VITE_MINICRAFT_MP_TOKEN ??= '';
if (Boolean(process.env.VITE_MINICRAFT_MP_URL) !== Boolean(process.env.VITE_MINICRAFT_MP_TOKEN)) {
	throw new Error('Pass both the multiplayer URL and player token, or neither.');
}
for (const name of ['VITE_MINICRAFT_API_URL', 'MC_DEVPACK', 'MC_NO_SHIPPED']) {
	process.env[name] = '';
}
buildNormalAtlas();
await build({
	mode: 'pwa',
	build: { outDir, sourcemap: false, emptyOutDir: true },
	plugins: [{
		name: 'minicraft-standalone',
		transformIndexHtml(html) {
			return {
				html: html.replaceAll('https://noah.leap-forward.ca/minicraft/', 'https://minicraft.leap-forward.ca/'),
				tags: [
					{ tag: 'meta', attrs: { name: 'mobile-web-app-capable', content: 'yes' } },
					{ tag: 'meta', attrs: { name: 'apple-mobile-web-app-capable', content: 'yes' } },
					{ tag: 'meta', attrs: { name: 'apple-mobile-web-app-title', content: "Noah's Worlds" } },
				],
			};
		},
	}],
});

// Include lazy assets too (workers, sounds, fonts, crafting art). Never cache save data or API calls.
copyFileSync('scripts/pwa-404.html', join(outDir, '404.html'));
const worker = readFileSync('scripts/pwa-worker.js', 'utf8');
const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
	.filter((f) => f.isFile())
	.map((f) => join(f.parentPath, f.name).slice(outDir.length + 1).replaceAll('\\', '/'))
	.filter((path) => !['share.jpg', '404.html'].includes(path))
	.sort();
const hash = createHash('sha256').update(worker);
for (const file of files) hash.update(file).update(readFileSync(join(outDir, file)));
const revision = hash.digest('hex').slice(0, 20);
const release = JSON.stringify({ revision, files });
writeFileSync(join(outDir, 'sw.js'), `const release = ${release};\n${worker}`);
const errors = [...checkDist([outDir]), ...checkShipped(SHIPPED_ALL, outDir, null)];
if (errors.length) throw new Error(errors.join('\n'));
console.log(`Offline build ${revision} · ${files.length} files for offline play`);
