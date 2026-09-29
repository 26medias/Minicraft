import * as ff from '@google-cloud/functions-framework';
import { Storage } from '@google-cloud/storage';
import { join } from 'node:path';
import { createApp, type BucketLike } from './handlers';
import { loadGeo } from './geo';

const storage = new Storage();
const bucketName = process.env.WORLDS_BUCKET ?? 'minicraft-worlds';
const bucket = storage.bucket(bucketName) as unknown as BucketLike;
const sessionsBucket = process.env.SESSIONS_BUCKET;

ff.http(
	'minicraftApi',
	createApp(
		bucket,
		sessionsBucket
			? (() => {
					const geo = loadGeo(join(__dirname, '..', 'geo', 'dbip-country-lite.mmdb'));
					return { bucket: storage.bucket(sessionsBucket) as unknown as BucketLike, geo, geoReady: geo.ready };
				})()
			: undefined,
	),
);
