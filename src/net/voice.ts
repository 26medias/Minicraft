/**
 * Multiplayer voice (docs/voice.md): one audio-only WebRTC connection per pair of human players,
 * negotiated through the relay's `voice` messages. No audio goes through the server.
 *
 * - **Who offers:** for a pair, the lower player id. A joining page drives it: it offers to the
 *   higher ids it finds in `welcome` and sends `req` to the lower ones, which answer with a fresh
 *   offer. A reload (same id, no `left`/`join`) goes through the same path and replaces the pair.
 * - **Sessions:** each offer carries a fresh `sid`; `answer` and `ice` for any other sid are stale
 *   and dropped.
 * - **One transceiver, negotiated once:** the V key only swaps the microphone track in and out
 *   with `replaceTrack`, which needs no renegotiation. Listening needs no microphone.
 * - **Opt-in:** a VoiceMesh exists only while voice is turned on in the game menu. Turning it on
 *   connects to the players who have it on too (`start`); the others never get an offer.
 * - **Serial:** every signalling step runs on one promise chain, so a step never sees a pair
 *   half-built by another.
 */
import type { VoiceMsg, VstateMsg } from './protocol';

/** Used when `GET /ice` fails: direct connections only, no TURN relay. */
export const FALLBACK_ICE: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

/** After a failed connection, the offerer retries after this, doubling per failure up to RETRY_MAX_MS. */
export const RETRY_MS = 3000;
export const RETRY_MAX_MS = 60_000;

/** Kid laptops play through speakers: the browser's echo cancellation matters most. */
export const MIC_CONSTRAINTS: MediaStreamConstraints = {
	audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
	video: false,
};

export type VoiceDeps = {
	send(m: VoiceMsg | VstateMsg): void;
	iceServers(): Promise<RTCIceServer[]>;
	createPeer(config: RTCConfiguration): RTCPeerConnection;
	getMic(): Promise<MediaStream>;
	/** Plays a peer's remote audio; returns the function that stops it. */
	play(id: number, track: MediaStreamTrack): () => void;
	newSid(): string;
	setTimeout(f: () => void, ms: number): unknown;
	clearTimeout(t: unknown): void;
};

type Peer = {
	id: number;
	pc: RTCPeerConnection;
	sid: string;
	offerer: boolean;
	sender: RTCRtpSender | null;
	remoteSet: boolean;
	pendingIce: RTCIceCandidateInit[];
	stopAudio: (() => void) | null;
};

type Sdp = { sid: string; sdp: string };
type Ice = { sid: string; c: RTCIceCandidateInit };

function isSdp(d: unknown): d is Sdp {
	const o = d as Sdp | null;
	return typeof o === 'object' && o !== null && typeof o.sid === 'string' && typeof o.sdp === 'string';
}

function isIce(d: unknown): d is Ice {
	const o = d as Ice | null;
	return typeof o === 'object' && o !== null && typeof o.sid === 'string' && typeof o.c === 'object' && o.c !== null;
}

/**
 * True when the browser will show a microphone permission prompt. The game then leaves pointer lock
 * so the kid has a cursor to click "Allow". False when unknown (Firefox cannot query it).
 */
export async function micNeedsPrompt(g: typeof globalThis = globalThis): Promise<boolean> {
	try {
		const s = await g.navigator.permissions.query({ name: 'microphone' as PermissionName });
		return s.state === 'prompt';
	} catch {
		return false;
	}
}

/** True when this browser can take part: WebRTC, a microphone API, and a secure page. */
export function voiceSupported(g: typeof globalThis = globalThis): boolean {
	return (
		typeof g.RTCPeerConnection === 'function' &&
		typeof g.navigator?.mediaDevices?.getUserMedia === 'function' &&
		g.isSecureContext === true
	);
}

export type ToggleResult = 'on' | 'off' | 'denied';

export class VoiceMesh {
	private readonly peers = new Map<number, Peer>();
	private readonly retries = new Map<number, { n: number; timer: unknown }>();
	private chain: Promise<void> = Promise.resolve();
	private ice: Promise<RTCIceServer[]> | null = null;
	private mic: MediaStreamTrack | null = null;
	private on = false;
	/** Bumped by every toggle, so a slow microphone prompt that a later toggle overtook is discarded. */
	private toggles = 0;
	/** A microphone request is waiting (the permission prompt may be open). */
	private asking = false;
	private disposed = false;

	constructor(private readonly you: number, private readonly deps: VoiceDeps) {}

	/** Connects to the players who have voice turned on (from `welcome`, or the moment we turn it on). */
	start(humans: readonly number[]): void {
		for (const id of humans) {
			if (id === this.you) continue;
			if (this.you < id) this.run(() => this.offer(id));
			else this.deps.send({ t: 'voice', to: id, kind: 'req' });
		}
	}

	/** A player left: their connection closes. */
	left(id: number): void {
		this.run(async () => this.close(id));
	}

	/** A relayed `voice` message. */
	receive(m: VoiceMsg): void {
		const by = m.by;
		if (by === undefined || by === this.you) return;
		switch (m.kind) {
			case 'req':
				this.run(() => this.offer(by));
				break;
			case 'offer':
				if (isSdp(m.data)) {
					const d = m.data;
					this.run(() => this.answer(by, d));
				}
				break;
			case 'answer':
				if (isSdp(m.data)) {
					const d = m.data;
					this.run(() => this.accept(by, d));
				}
				break;
			case 'ice':
				if (isIce(m.data)) {
					const d = m.data;
					this.run(() => this.candidate(by, d));
				}
				break;
		}
	}

	isOn(): boolean {
		return this.on;
	}

	/** The V key: starts or stops streaming the microphone to everyone. */
	async toggle(): Promise<ToggleResult> {
		if (this.disposed) return 'off';
		const t = ++this.toggles;
		if (this.asking) {
			// A second press while the prompt is open cancels the request.
			this.asking = false;
			return 'off';
		}
		if (this.on) {
			this.setMic(null);
			this.on = false;
			this.deps.send({ t: 'vstate', on: false, ready: true });
			return 'off';
		}
		let track: MediaStreamTrack | undefined;
		this.asking = true;
		try {
			const stream = await this.deps.getMic();
			track = stream.getAudioTracks()[0];
		} catch {
			track = undefined;
		}
		if (t !== this.toggles || this.disposed) {
			track?.stop();
			return this.on ? 'on' : 'off';
		}
		this.asking = false;
		if (!track) return 'denied';
		this.setMic(track);
		this.on = true;
		this.deps.send({ t: 'vstate', on: true, ready: true });
		return 'on';
	}

	/** Closes every connection and releases the microphone. */
	dispose(): void {
		this.disposed = true;
		this.setMic(null);
		this.on = false;
		for (const id of [...this.peers.keys()]) this.close(id);
		for (const r of this.retries.values()) this.deps.clearTimeout(r.timer);
		this.retries.clear();
	}

	/** Test/debug view: each pair's id, whether we offered, and its connection state. */
	peerStates(): Array<{ id: number; offerer: boolean; state: RTCPeerConnectionState }> {
		return [...this.peers.values()].map((p) => ({ id: p.id, offerer: p.offerer, state: p.pc.connectionState }));
	}

	/** Test/debug view: received audio per pair, from the inbound RTP stats. */
	async inboundAudio(): Promise<Array<{ id: number; bytes: number; energy: number }>> {
		const out: Array<{ id: number; bytes: number; energy: number }> = [];
		for (const p of this.peers.values()) {
			let bytes = 0;
			let energy = 0;
			(await p.pc.getStats()).forEach((r: { type?: string; kind?: string; bytesReceived?: number; totalAudioEnergy?: number }) => {
				if (r.type === 'inbound-rtp' && r.kind === 'audio') {
					bytes += r.bytesReceived ?? 0;
					energy += r.totalAudioEnergy ?? 0;
				}
			});
			out.push({ id: p.id, bytes, energy });
		}
		return out;
	}

	// ── internals ──

	private run(step: () => Promise<void>): void {
		this.chain = this.chain.then(() => (this.disposed ? undefined : step())).catch((e) => console.warn('voice:', e));
	}

	private iceServers(): Promise<RTCIceServer[]> {
		this.ice ??= this.deps.iceServers().then(
			(s) => (s.length > 0 ? s : FALLBACK_ICE),
			() => FALLBACK_ICE,
		);
		return this.ice;
	}

	private setMic(track: MediaStreamTrack | null): void {
		const old = this.mic;
		this.mic = track;
		for (const p of this.peers.values()) void p.sender?.replaceTrack(track).catch(() => undefined);
		if (old && old !== track) old.stop();
	}

	private close(id: number): void {
		const p = this.peers.get(id);
		if (!p) return;
		this.peers.delete(id);
		p.stopAudio?.();
		p.pc.onicecandidate = null;
		p.pc.ontrack = null;
		p.pc.onconnectionstatechange = null;
		p.pc.close();
	}

	private async newPeer(id: number, sid: string, offerer: boolean): Promise<Peer> {
		const iceServers = await this.iceServers();
		this.close(id);
		const pc = this.deps.createPeer({ iceServers });
		const peer: Peer = { id, pc, sid, offerer, sender: null, remoteSet: false, pendingIce: [], stopAudio: null };
		this.peers.set(id, peer);
		pc.onicecandidate = (e) => {
			if (e.candidate && this.peers.get(id) === peer) {
				this.deps.send({ t: 'voice', to: id, kind: 'ice', data: { sid, c: e.candidate.toJSON() } });
			}
		};
		pc.ontrack = (e) => {
			if (this.peers.get(id) !== peer) return;
			peer.stopAudio?.();
			peer.stopAudio = this.deps.play(id, e.track);
		};
		pc.onconnectionstatechange = () => {
			if (this.peers.get(id) !== peer) return;
			if (pc.connectionState === 'connected') {
				const r = this.retries.get(id);
				if (r) this.deps.clearTimeout(r.timer);
				this.retries.delete(id);
			} else if (pc.connectionState === 'failed' && offerer) {
				this.scheduleRetry(id, peer);
			}
		};
		return peer;
	}

	private scheduleRetry(id: number, peer: Peer): void {
		const r = this.retries.get(id) ?? { n: 0, timer: undefined };
		this.deps.clearTimeout(r.timer);
		const ms = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** r.n);
		r.n++;
		r.timer = this.deps.setTimeout(() => {
			if (this.peers.get(id) === peer) this.run(() => this.offer(id));
		}, ms);
		this.retries.set(id, r);
	}

	private async offer(id: number): Promise<void> {
		const peer = await this.newPeer(id, this.deps.newSid(), true);
		const tr = peer.pc.addTransceiver('audio', { direction: 'sendrecv' });
		peer.sender = tr.sender;
		if (this.mic) await tr.sender.replaceTrack(this.mic);
		const offer = await peer.pc.createOffer();
		await peer.pc.setLocalDescription(offer);
		if (this.peers.get(id) !== peer) return;
		this.deps.send({ t: 'voice', to: id, kind: 'offer', data: { sid: peer.sid, sdp: peer.pc.localDescription?.sdp ?? offer.sdp ?? '' } });
	}

	private async answer(id: number, d: Sdp): Promise<void> {
		const peer = await this.newPeer(id, d.sid, false);
		await peer.pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
		const tr = peer.pc.getTransceivers()[0];
		if (tr) {
			tr.direction = 'sendrecv';
			peer.sender = tr.sender;
			if (this.mic) await tr.sender.replaceTrack(this.mic);
		}
		const answer = await peer.pc.createAnswer();
		await peer.pc.setLocalDescription(answer);
		if (this.peers.get(id) !== peer) return;
		this.deps.send({ t: 'voice', to: id, kind: 'answer', data: { sid: peer.sid, sdp: peer.pc.localDescription?.sdp ?? answer.sdp ?? '' } });
		await this.remoteReady(peer);
	}

	private async accept(id: number, d: Sdp): Promise<void> {
		const peer = this.peers.get(id);
		if (!peer || !peer.offerer || peer.sid !== d.sid || peer.remoteSet) return;
		await peer.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
		await this.remoteReady(peer);
	}

	private async candidate(id: number, d: Ice): Promise<void> {
		const peer = this.peers.get(id);
		if (!peer || peer.sid !== d.sid) return;
		if (!peer.remoteSet) {
			peer.pendingIce.push(d.c);
			return;
		}
		await peer.pc.addIceCandidate(d.c).catch(() => undefined);
	}

	private async remoteReady(peer: Peer): Promise<void> {
		peer.remoteSet = true;
		const queued = peer.pendingIce.splice(0);
		for (const c of queued) await peer.pc.addIceCandidate(c).catch(() => undefined);
	}
}

/** The browser implementations of the deps that are not the socket or the server. */
export function browserVoiceDeps(send: VoiceDeps['send'], iceServers: VoiceDeps['iceServers']): VoiceDeps {
	return {
		send,
		iceServers,
		createPeer: (config) => new RTCPeerConnection(config),
		getMic: () => navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS),
		play: playRemoteAudio,
		newSid: () => Math.random().toString(36).slice(2, 10),
		setTimeout: (f, ms) => setTimeout(f, ms),
		clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
	};
}

/**
 * A hidden `<audio>` per friend. Chrome and Safari allow the sound once the page has had a click,
 * which a game in pointer lock always has; if `play()` is still refused, the next click retries.
 */
function playRemoteAudio(id: number, track: MediaStreamTrack): () => void {
	const el = document.createElement('audio');
	el.autoplay = true;
	el.dataset.voicePeer = String(id);
	el.srcObject = new MediaStream([track]);
	el.style.display = 'none';
	document.body.appendChild(el);
	let stopped = false;
	const tryPlay = () => {
		if (stopped) return;
		el.play().catch(() => document.addEventListener('pointerdown', tryPlay, { once: true }));
	};
	tryPlay();
	return () => {
		stopped = true;
		document.removeEventListener('pointerdown', tryPlay);
		el.pause();
		el.srcObject = null;
		el.remove();
	};
}
