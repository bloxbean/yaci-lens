import type { Edge, TxLinks } from '$lib/indexdb/service';
import { svc, type Flow } from './flow.svelte';
import { stakeAddressOf } from '$lib/bech32';

/*
 * Find a chain of transactions from one transaction to a target (another transaction, or any transaction that paid
 * an address or a stake address), each spending an output of the one before.
 *
 * Bidirectional breadth-first search over the utxo index: forward from the source (who spent its outputs), back from
 * the targets (where their inputs came from), a level at a time on the smaller side, following only the `width`
 * largest flows of each transaction, until the two meet or the lookup budget runs out. It is a bounded search over
 * the biggest flows, not a proof: "no path found" means none within those limits.
 */

export type Target = { kind: 'tx'; hash: string } | { kind: 'address' | 'stake'; id: string };

export interface PathOptions {
	maxDepth?: number;
	width?: number;
	budget?: number;
	signal?: { cancelled: boolean };
	onProgress?: (p: { lookups: number; depth: number; frontier: number }) => void;
}

const HEX64 = /^[0-9a-f]{64}$/;

export function parseTarget(text: string): Target | null {
	const s = text.trim();
	if (HEX64.test(s.toLowerCase())) return { kind: 'tx', hash: s.toLowerCase() };
	if (/^stake1[0-9a-z]{50,}$/.test(s)) return { kind: 'stake', id: s };
	if (/^addr1[0-9a-z]{50,}$/.test(s) || /^(Ae2|DdzFF)[1-9A-HJ-NP-Za-km-z]{40,}$/.test(s)) return { kind: 'address', id: s };
	return null;
}

const amount = (es: Edge[]) => es.reduce((a, e) => a + (e.lovelace ?? 0), 0);

function top(l: TxLinks, side: 'children' | 'parents', width: number): string[] {
	const m = new Map<string, Edge[]>();
	for (const e of side === 'children' ? l.children : l.parents) {
		if (e.collateral) continue;
		const k = side === 'children' ? e.byTx : e.outTx;
		m.set(k, [...(m.get(k) ?? []), e]);
	}
	return [...m.entries()]
		.sort((a, b) => amount(b[1]) - amount(a[1]))
		.slice(0, width)
		.map(([k]) => k);
}

/** Transactions that paid the target (newest 40 with money received). */
async function targetTxs(t: Target): Promise<string[]> {
	if (t.kind === 'tx') return [t.hash];
	const s = await svc();
	if (t.kind === 'stake') {
		const cred = s.stakeCredential(t.id);
		if (!cred) return [];
		return (await s.getStakeActivity(cred, null, 60)).data.rows.filter((r) => r.recv > 0).slice(0, 40).map((r) => r.tx);
	}
	// an address with a stake part: search the whole wallet (its other addresses too)
	const stake = stakeAddressOf(t.id);
	const cred = stake ? s.stakeCredential(stake) : null;
	const rows = cred ? (await s.getStakeActivity(cred, null, 60)).data.rows : (await s.getAddressActivity(t.id, null, 60)).data.rows;
	return rows.filter((r) => r.recv > 0).slice(0, 40).map((r) => r.tx);
}

export async function findPath(flow: Flow, from: string, target: Target, opt: PathOptions = {}): Promise<string[] | null> {
	const maxDepth = opt.maxDepth ?? 8;
	const width = opt.width ?? 6;
	const budget = opt.budget ?? 320;
	const targets = await targetTxs(target);
	if (!targets.length) return null;
	if (targets.includes(from)) return [from];

	// prev: forward tree (child -> parent toward the source); next: backward tree (parent -> child toward a target)
	const prev = new Map<string, string | null>([[from, null]]);
	const next = new Map<string, string | null>(targets.map((t) => [t, null]));
	let fwd = [from];
	let bwd = [...targets];
	let lookups = 0;
	let depth = 0;

	const chain = (meet: string) => {
		const left: string[] = [];
		for (let h: string | null = meet; h; h = prev.get(h) ?? null) left.unshift(h);
		const right: string[] = [];
		for (let h = next.get(meet) ?? null; h; h = next.get(h) ?? null) right.push(h);
		return [...left, ...right];
	};

	while (depth < maxDepth && (fwd.length || bwd.length) && lookups < budget) {
		if (opt.signal?.cancelled) return null;
		// expand the smaller frontier (forward first on ties: one source vs many targets)
		const forward = bwd.length === 0 || (fwd.length > 0 && fwd.length <= bwd.length);
		const frontier = forward ? fwd : bwd;
		const level: string[] = [];
		const batch = frontier.slice(0, Math.max(1, budget - lookups));
		const got = await Promise.all(batch.map((h) => flow.links(h).catch(() => null)));
		lookups += batch.length;
		for (let i = 0; i < batch.length; i++) {
			const l = got[i];
			if (!l) continue;
			for (const k of top(l, forward ? 'children' : 'parents', width)) {
				if (forward) {
					if (prev.has(k)) continue;
					prev.set(k, batch[i]);
					if (next.has(k)) return chain(k);
				} else {
					if (next.has(k)) continue;
					next.set(k, batch[i]);
					if (prev.has(k)) return chain(k);
				}
				level.push(k);
			}
		}
		if (forward) fwd = level;
		else bwd = level;
		depth++;
		opt.onProgress?.({ lookups, depth, frontier: level.length });
	}
	return null;
}
