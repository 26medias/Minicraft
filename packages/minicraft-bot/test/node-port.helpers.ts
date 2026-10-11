/** Test helpers of the Node mod host (C2a): a joined ModClient session over FakeWS, and (C2a.4) a NodePort rig over the loopback. */
import { ModClient, type ModSession } from '../src/mod-client';
import type { Op } from '../../../src/net/protocol';
import { FakeWS, snapshot, welcome } from './fixtures';

/** A joined session: the snapshot holds `cells`, the welcome holds `over`. `ws` is the server side of the socket. */
export async function joinedSession(cells: Op[] = [], over: Parameters<typeof welcome>[0] = {}): Promise<{ mc: ModClient; ws: FakeWS; session: ModSession }> {
	const mc = new ModClient({ url: 'http://127.0.0.1:18080', token: 'mod-t', mod: 'siege', bid: 'modhost:siege:test', WebSocket: FakeWS as never, settleMs: 0 });
	const p = mc.connect('world-1');
	const ws = FakeWS.last;
	ws.open();
	ws.recv(welcome({ you: 0, mods: ['siege'], hosts: [], kingdoms: [], youKey: '', ...over }));
	ws.recvBin(snapshot(cells));
	return { mc, ws, session: await p };
}
