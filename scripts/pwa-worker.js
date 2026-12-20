// build-pwa.ts prefixes this classic worker with the release revision and relative file list.
const scope = self.registration.scope;
const prefix = 'minicraft-offline:' + scope + ':';
const cacheName = prefix + release.revision;
const urls = new Set(release.files.map((file) => new URL(file, scope).href));
const page = new URL('index.html', scope).href;

self.addEventListener('install', (event) => {
	// addAll commits as a batch. An incomplete download never takes over from a playable release.
	event.waitUntil((async () => {
		const cache = await caches.open(cacheName);
		const assets = new URL('assets/', scope).href;
		await cache.addAll([...urls].map((url) => new Request(url, {
			cache: url.startsWith(assets) ? 'force-cache' : 'reload',
		})));
	})());
});

self.addEventListener('activate', (event) => {
	// Let open games finish on their own version. Never force a reload in the middle of a world.
	event.waitUntil((async () => {
		for (const name of await caches.keys()) {
			if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
		}
		await self.clients.claim();
	})());
});

// WebKit streams music with byte ranges, including a two-byte probe before it starts playback.
async function audioRange(response, range) {
	const match = /^bytes=(\d*)-(\d*)$/.exec(range);
	if (!match || (!match[1] && !match[2])) return response;
	const blob = await response.blob();
	const start = match[1] ? Number(match[1]) : Math.max(0, blob.size - Number(match[2]));
	const end = match[1] && match[2] ? Math.min(Number(match[2]), blob.size - 1) : blob.size - 1;
	if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + blob.size } });
	return new Response(blob.slice(start, end + 1), {
		status: 206,
		headers: {
			'Accept-Ranges': 'bytes',
			'Content-Type': blob.type || 'audio/mpeg',
			'Content-Range': 'bytes ' + start + '-' + end + '/' + blob.size,
			'Content-Length': String(end - start + 1),
		},
	});
}

self.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (request.mode === 'navigate') url.search = '';
	const key = url.href === scope ? page : url.href;
	if (!urls.has(key)) return;
	event.respondWith((async () => {
		const cached = await caches.match(key, { cacheName, ignoreVary: true });
		if (!cached) return fetch(request);
		const range = request.headers.get('Range');
		return range && key.endsWith('.mp3') ? audioRange(cached, range) : cached;
	})());
});
