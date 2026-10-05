import { describe, it, expect, vi } from 'vitest';
import { FALLBACK_ICE, RETRY_MS, VoiceMesh, micNeedsPrompt, voiceSupported, type VoiceDeps } from './voice';
import type { VoiceMsg, VstateMsg } from './protocol';

class FakeSender {
	track: unknown = null;
	replaced: unknown[] = [];
	replaceTrack(t: unknown): Promise<void> {
		this.track = t;
		this.replaced.push(t);
		return Promise.resolve();
	}
}

class FakeTransceiver {
	sender = new FakeSender();
	constructor(public direction: string) {}
}

class FakePeer {
	static all: FakePeer[] = [];
	connectionState = 'new';
	closed = false;
	local: { type: string; sdp: string } | null = null;
	remote: { type: string; sdp: string } | null = null;
	transceivers: FakeTransceiver[] = [];
	candidates: unknown[] = [];
	onicecandidate: ((e: { candidate: { toJSON(): unknown } | null }) => void) | null = null;
	ontrack: ((e: { track: unknown }) => void) | null = null;
	onconnectionstatechange: (() => void) | null = null;
	constructor(public config: RTCConfiguration) {
		FakePeer.all.push(this);
	}
	get localDescription() {
		return this.local;
	}
	addTransceiver(_kind: string, init: { direction: string }) {
		const t = new FakeTransceiver(init.direction);
		this.transceivers.push(t);
		return t;
	}
	getTransceivers() {
		return this.transceivers;
	}
	async createOffer() {
		return { type: 'offer', sdp: `offer-sdp-${FakePeer.all.indexOf(this)}` };
	}
	async createAnswer() {
		return { type: 'answer', sdp: `answer-sdp-${FakePeer.all.indexOf(this)}` };
	}
	async setLocalDescription(d: { type: string; sdp: string }) {
		this.local = d;
	}
	async setRemoteDescription(d: { type: string; sdp: string }) {
		this.remote = d;
		if (d.type === 'offer') this.transceivers.push(new FakeTransceiver('recvonly'));
	}
	async addIceCandidate(c: unknown) {
		this.candidates.push(c);
	}
	close() {
		this.closed = true;
	}
	setState(s: string) {
		this.connectionState = s;
		this.onconnectionstatechange?.();
	}
}

function harness(you: number, opts: { micFails?: boolean; iceFails?: boolean } = {}) {
	FakePeer.all = [];
	const sent: Array<VoiceMsg | VstateMsg> = [];
	const played: Array<{ id: number; track: unknown; stopped: boolean }> = [];
	const timers: Array<{ f: () => void; ms: number; cleared: boolean }> = [];
	const track = { stop: vi.fn(), kind: 'audio' };
	let sid = 0;
	const deps: VoiceDeps = {
		send: (m) => void sent.push(m),
		iceServers: () => (opts.iceFails ? Promise.reject(new Error('down')) : Promise.resolve([{ urls: 'turn:x', username: 'u', credential: 'c' }])),
		createPeer: (c) => new FakePeer(c) as unknown as RTCPeerConnection,
		getMic: () => (opts.micFails ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve({ getAudioTracks: () => [track] } as unknown as MediaStream)),
		play: (id, t) => {
			const rec = { id, track: t, stopped: false };
			played.push(rec);
			return () => void (rec.stopped = true);
		},
		newSid: () => `s${++sid}`,
		setTimeout: (f, ms) => {
			const t = { f, ms, cleared: false };
			timers.push(t);
			return t;
		},
		clearTimeout: (t) => {
			if (t) (t as { cleared: boolean }).cleared = true;
		},
	};
	const mesh = new VoiceMesh(you, deps);
	return { mesh, sent, played, timers, track, settle: () => new Promise((r) => setTimeout(r, 0)) };
}

const ofKind = (sent: Array<VoiceMsg | VstateMsg>, kind: string) => sent.filter((m) => m.t === 'voice' && m.kind === kind) as VoiceMsg[];

describe('VoiceMesh', () => {
	it('the lower id offers; the higher id asks with req', async () => {
		const h = harness(2);
		h.mesh.start([1, 3, 2]);
		await h.settle();
		expect(ofKind(h.sent, 'req')).toEqual([{ t: 'voice', to: 1, kind: 'req' }]);
		const offers = ofKind(h.sent, 'offer');
		expect(offers).toHaveLength(1);
		expect(offers[0].to).toBe(3);
		expect(offers[0].data).toEqual({ sid: 's1', sdp: 'offer-sdp-0' });
		expect(FakePeer.all[0].transceivers[0].direction).toBe('sendrecv');
		expect(FakePeer.all[0].config.iceServers).toEqual([{ urls: 'turn:x', username: 'u', credential: 'c' }]);
	});

	it('falls back to STUN when GET /ice fails', async () => {
		const h = harness(1, { iceFails: true });
		h.mesh.start([2]);
		await h.settle();
		expect(FakePeer.all[0].config.iceServers).toEqual(FALLBACK_ICE);
	});

	it('a req starts a fresh offer; only the answer with the current sid is applied', async () => {
		const h = harness(1);
		h.mesh.receive({ t: 'voice', by: 2, kind: 'req' });
		await h.settle();
		h.mesh.receive({ t: 'voice', by: 2, kind: 'req' });
		await h.settle();
		const [first, second] = FakePeer.all;
		expect(first.closed).toBe(true);
		expect(ofKind(h.sent, 'offer').map((m) => (m.data as { sid: string }).sid)).toEqual(['s1', 's2']);
		h.mesh.receive({ t: 'voice', by: 2, kind: 'answer', data: { sid: 's1', sdp: 'stale' } });
		await h.settle();
		expect(second.remote).toBeNull();
		h.mesh.receive({ t: 'voice', by: 2, kind: 'answer', data: { sid: 's2', sdp: 'ans' } });
		await h.settle();
		expect(second.remote).toEqual({ type: 'answer', sdp: 'ans' });
	});

	it('answers an offer with its sid, sendrecv, and takes that sid’s ICE only', async () => {
		const h = harness(2);
		h.mesh.receive({ t: 'voice', by: 1, kind: 'offer', data: { sid: 'x9', sdp: 'o' } });
		h.mesh.receive({ t: 'voice', by: 1, kind: 'ice', data: { sid: 'x9', c: { candidate: 'a' } } });
		h.mesh.receive({ t: 'voice', by: 1, kind: 'ice', data: { sid: 'old', c: { candidate: 'b' } } });
		await h.settle();
		const pc = FakePeer.all[0];
		expect(pc.remote).toEqual({ type: 'offer', sdp: 'o' });
		expect(pc.transceivers[0].direction).toBe('sendrecv');
		expect(ofKind(h.sent, 'answer')).toEqual([{ t: 'voice', to: 1, kind: 'answer', data: { sid: 'x9', sdp: 'answer-sdp-0' } }]);
		expect(pc.candidates).toEqual([{ candidate: 'a' }]);
	});

	it('queues ICE that arrives before the answer', async () => {
		const h = harness(1);
		h.mesh.start([2]);
		await h.settle();
		h.mesh.receive({ t: 'voice', by: 2, kind: 'ice', data: { sid: 's1', c: { candidate: 'early' } } });
		await h.settle();
		const pc = FakePeer.all[0];
		expect(pc.candidates).toEqual([]);
		h.mesh.receive({ t: 'voice', by: 2, kind: 'answer', data: { sid: 's1', sdp: 'a' } });
		await h.settle();
		expect(pc.candidates).toEqual([{ candidate: 'early' }]);
	});

	it('sends its own ICE candidates tagged with the sid', async () => {
		const h = harness(1);
		h.mesh.start([2]);
		await h.settle();
		FakePeer.all[0].onicecandidate?.({ candidate: { toJSON: () => ({ candidate: 'mine' }) } });
		expect(ofKind(h.sent, 'ice')).toEqual([{ t: 'voice', to: 2, kind: 'ice', data: { sid: 's1', c: { candidate: 'mine' } } }]);
	});

	it('M streams the microphone to every pair and tells the others; M again stops it', async () => {
		const h = harness(2);
		h.mesh.start([1, 3]);
		await h.settle();
		h.mesh.receive({ t: 'voice', by: 1, kind: 'offer', data: { sid: 'z', sdp: 'o' } });
		await h.settle();
		expect(await h.mesh.toggle()).toBe('on');
		const senders = FakePeer.all.map((p) => p.transceivers[0].sender);
		expect(senders.map((s) => s.track)).toEqual([h.track, h.track]);
		expect(h.sent.filter((m) => m.t === 'vstate')).toEqual([{ t: 'vstate', on: true, ready: true }]);
		// A pair made while streaming gets the track at once.
		h.mesh.receive({ t: 'voice', by: 1, kind: 'req' });
		await h.settle();
		expect(FakePeer.all.at(-1)!.transceivers[0].sender.track).toBe(h.track);

		expect(await h.mesh.toggle()).toBe('off');
		expect(h.track.stop).toHaveBeenCalled();
		for (const p of FakePeer.all.filter((p) => !p.closed)) expect(p.transceivers[0].sender.track).toBeNull();
		expect(h.sent.filter((m) => m.t === 'vstate').at(-1)).toEqual({ t: 'vstate', on: false, ready: true });
		expect(h.mesh.isOn()).toBe(false);
	});

	it('an offer that arrives while streaming is answered with the microphone in it', async () => {
		const h = harness(2);
		expect(await h.mesh.toggle()).toBe('on');
		h.mesh.receive({ t: 'voice', by: 1, kind: 'offer', data: { sid: 'k', sdp: 'o' } });
		await h.settle();
		expect(FakePeer.all[0].transceivers[0].sender.track).toBe(h.track);
	});

	it('dispose hangs up, releases the microphone, and ignores everything after', async () => {
		const h = harness(1);
		h.mesh.start([2]);
		await h.settle();
		await h.mesh.toggle();
		FakePeer.all[0].ontrack?.({ track: 'T' });
		FakePeer.all[0].setState('failed');
		h.mesh.dispose();
		expect(h.track.stop).toHaveBeenCalled();
		expect(FakePeer.all[0].closed).toBe(true);
		expect(h.played[0].stopped).toBe(true);
		expect(h.timers[0].cleared).toBe(true);
		expect(h.mesh.isOn()).toBe(false);
		expect(await h.mesh.toggle()).toBe('off');
		h.mesh.receive({ t: 'voice', by: 2, kind: 'req' });
		await h.settle();
		expect(FakePeer.all).toHaveLength(1);
	});

	it('a refused microphone stays off and tells nobody', async () => {
		const h = harness(1, { micFails: true });
		expect(await h.mesh.toggle()).toBe('denied');
		expect(h.mesh.isOn()).toBe(false);
		expect(h.sent).toEqual([]);
	});

	it('a second M while the prompt is open cancels it', async () => {
		const h = harness(1);
		const first = h.mesh.toggle();
		expect(await h.mesh.toggle()).toBe('off');
		expect(await first).toBe('off');
		expect(h.track.stop).toHaveBeenCalled();
		expect(h.mesh.isOn()).toBe(false);
		expect(h.sent).toEqual([]);
	});

	it('plays remote audio, and stops it when the pair is replaced or the player leaves', async () => {
		const h = harness(2);
		h.mesh.receive({ t: 'voice', by: 1, kind: 'offer', data: { sid: 'a', sdp: 'o' } });
		await h.settle();
		FakePeer.all[0].ontrack?.({ track: 'T1' });
		expect(h.played).toEqual([{ id: 1, track: 'T1', stopped: false }]);
		h.mesh.receive({ t: 'voice', by: 1, kind: 'offer', data: { sid: 'b', sdp: 'o2' } });
		await h.settle();
		expect(h.played[0].stopped).toBe(true);
		expect(FakePeer.all[0].closed).toBe(true);
		FakePeer.all[1].ontrack?.({ track: 'T2' });
		h.mesh.left(1);
		await h.settle();
		expect(h.played[1].stopped).toBe(true);
		expect(FakePeer.all[1].closed).toBe(true);
		expect(h.mesh.peerStates()).toEqual([]);
	});

	it('a failed connection is retried by the offerer only, with backoff', async () => {
		const h = harness(1);
		h.mesh.start([2]);
		h.mesh.receive({ t: 'voice', by: 3, kind: 'offer', data: { sid: 'q', sdp: 'o' } });
		await h.settle();
		const [asOfferer, asAnswerer] = FakePeer.all;
		asAnswerer.setState('failed');
		expect(h.timers).toHaveLength(0);
		asOfferer.setState('failed');
		expect(h.timers.map((t) => t.ms)).toEqual([RETRY_MS]);
		h.timers[0].f();
		await h.settle();
		expect(ofKind(h.sent, 'offer').filter((m) => m.to === 2)).toHaveLength(2);
		FakePeer.all.at(-1)!.setState('failed');
		expect(h.timers.map((t) => t.ms)).toEqual([RETRY_MS, RETRY_MS * 2]);
		FakePeer.all.at(-1)!.setState('connected');
		expect(h.timers[1].cleared).toBe(true);
	});

	it('ignores malformed signalling', async () => {
		const h = harness(1);
		h.mesh.receive({ t: 'voice', by: 2, kind: 'offer', data: { sdp: 'no sid' } });
		h.mesh.receive({ t: 'voice', kind: 'req' });
		h.mesh.receive({ t: 'voice', by: 1, kind: 'req' });
		await h.settle();
		expect(FakePeer.all).toHaveLength(0);
	});
});

describe('micNeedsPrompt', () => {
	const g = (query: () => Promise<{ state: string }>) => ({ navigator: { permissions: { query } } }) as unknown as typeof globalThis;
	it('is true only for a "prompt" state, and false when the browser cannot say', async () => {
		expect(await micNeedsPrompt(g(async () => ({ state: 'prompt' })))).toBe(true);
		expect(await micNeedsPrompt(g(async () => ({ state: 'granted' })))).toBe(false);
		expect(await micNeedsPrompt(g(async () => Promise.reject(new TypeError('microphone'))))).toBe(false);
	});
});

describe('voiceSupported', () => {
	const g = (o: object) => o as unknown as typeof globalThis;
	it('needs WebRTC, getUserMedia and a secure page', () => {
		const ok = { RTCPeerConnection: function () {}, navigator: { mediaDevices: { getUserMedia() {} } }, isSecureContext: true };
		expect(voiceSupported(g(ok))).toBe(true);
		expect(voiceSupported(g({ ...ok, RTCPeerConnection: undefined }))).toBe(false);
		expect(voiceSupported(g({ ...ok, navigator: {} }))).toBe(false);
		expect(voiceSupported(g({ ...ok, isSecureContext: false }))).toBe(false);
	});
});
