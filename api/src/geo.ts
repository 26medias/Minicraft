import { existsSync, readFileSync } from 'node:fs';
import { Reader, type CountryResponse } from 'maxmind';
import type { GeoLookup } from './sessions';

/**
 * IP → ISO country code from the DB-IP Lite country database (CC BY 4.0,
 * https://db-ip.com), which `deploy.sh` downloads next to the build. Without the
 * file every lookup is null: the play log still records the IP.
 */
export function loadGeo(path: string): GeoLookup & { ready: boolean } {
	if (!existsSync(path)) {
		console.warn(`play log: no country database at ${path}`);
		return Object.assign(() => null, { ready: false });
	}
	// A damaged file must not take the save API down with it: no countries, that is all.
	let reader: Reader<CountryResponse>;
	try {
		reader = new Reader<CountryResponse>(readFileSync(path));
	} catch (err) {
		console.warn(`play log: unreadable country database at ${path}: ${(err as Error).message}`);
		return Object.assign(() => null, { ready: false });
	}
	const lookup: GeoLookup = (ip) => {
		try {
			return reader.get(ip)?.country?.iso_code ?? null;
		} catch {
			return null;
		}
	};
	return Object.assign(lookup, { ready: true });
}
