import type { Flow } from './flow.svelte';
import { ownerOf, type Owner } from './outputs';

/*
 * The wallets view: the transactions in the graph, turned into ADA flows between owners (see ownerOf).
 *
 * Per transaction, every owner's net position is what it received minus what it paid in. Owners that paid in more
 * than they got back sent money; owners that got more than they paid in received it. A sender's share of each
 * receiver's gain is proportional to how much it sent (the chain doesn't say which input paid which output), and
 * the rest of what was sent is the fee. Change (money back to its own sender) disappears in the netting.
 *
 * Columns follow the transaction graph: the senders of a transaction at column g sit at column g, its receivers at
 * g + 1, so an owner that received in one hop and sent in the next is one node. The same owner can appear in other
 * columns too (money that comes back later).
 */

export interface WNode {
	id: string;
	owner: Owner;
	col: number;
	/** ADA in from the left, out to the right (lovelace). */
	inflow: number;
	outflow: number;
	/** Earliest slot it takes part in. */
	slot: number;
}

export interface WLink {
	id: string;
	from: string;
	to: string;
	lovelace: number;
	slot: number;
	/** The transactions behind the link. */
	txs: string[];
}

export interface WGraph {
	nodes: WNode[];
	links: WLink[];
	/** Transactions not shown yet: their outputs or their inputs' outputs are still loading. */
	pending: number;
	fees: number;
}

export function walletGraph(flow: Flow, minLovelace = 0): WGraph {
	const nodes = new Map<string, WNode>();
	const links = new Map<string, WLink>();
	let pending = 0;
	let fees = 0;
	const node = (owner: Owner, col: number, slot: number) => {
		const id = `${owner.key}@${col}`;
		let n = nodes.get(id);
		if (!n) nodes.set(id, (n = { id, owner, col, inflow: 0, outflow: 0, slot }));
		n.slot = Math.min(n.slot, slot);
		return n;
	};

	for (const n of flow.nodes.values()) {
		const l = n.links;
		const outs = flow.outs.get(n.hash);
		if (!l || !l.tx || !outs?.length) {
			pending++;
			continue;
		}
		const invalid = l.tx.invalid;
		const net = new Map<string, { owner: Owner; v: number }>();
		const add = (owner: Owner, v: number) => {
			const x = net.get(owner.key) ?? net.set(owner.key, { owner, v: 0 }).get(owner.key)!;
			x.v += v;
		};
		let ok = true;
		let paid = 0;
		for (const e of l.parents) {
			if (e.collateral !== invalid) continue;
			const o = flow.output(e.outTx, e.outIdx);
			if (!o) {
				ok = false;
				break;
			}
			add(ownerOf(o), -o.lovelace);
			paid += o.lovelace;
		}
		if (!ok) {
			pending++;
			continue;
		}
		let got = 0;
		for (const o of outs) {
			if (o.collateralReturn !== invalid) continue;
			add(ownerOf(o), o.lovelace);
			got += o.lovelace;
		}
		fees += Math.max(0, paid - got);
		const senders = [...net.values()].filter((x) => x.v < 0);
		const receivers = [...net.values()].filter((x) => x.v > 0);
		const sent = senders.reduce((a, x) => a - x.v, 0);
		if (!sent) continue;
		for (const s of senders) {
			for (const r of receivers) {
				const v = Math.round((-s.v / sent) * r.v);
				if (v < Math.max(1, minLovelace)) continue;
				const a = node(s.owner, n.gen, l.tx.slot);
				const b = node(r.owner, n.gen + 1, l.tx.slot);
				const id = `${a.id}>${b.id}`;
				const k = links.get(id) ?? links.set(id, { id, from: a.id, to: b.id, lovelace: 0, slot: l.tx.slot, txs: [] }).get(id)!;
				k.lovelace += v;
				k.slot = Math.min(k.slot, l.tx.slot);
				if (!k.txs.includes(n.hash)) k.txs.push(n.hash);
				a.outflow += v;
				b.inflow += v;
			}
		}
	}
	return { nodes: [...nodes.values()].filter((n) => n.inflow || n.outflow), links: [...links.values()], pending, fees };
}
