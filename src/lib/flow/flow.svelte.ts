import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Cost, Edge, TxInfo, TxLinks } from '$lib/indexdb/service';
import { outputsOf, ownerOf, type Out } from './outputs';

/*
 * The "Follow the money" graph: transactions as nodes, an output and the transaction that spent it as an edge.
 *
 * Links (who spent what) come from the SQLite utxo index (txLinks); who received each output comes from the lake
 * (outputs.ts). Both are loaded on demand: a transaction's links when it is clicked or traced through, the outputs
 * of every transaction the graph places, and of the parents of every loaded transaction (to know who paid into it:
 * the change detection and the wallets view need that).
 *
 * The graph is bounded (PER_SIDE links per expansion, MAX_NODES nodes) and every step is recorded as an op, so a
 * share link can rebuild the same graph from the root.
 */

type Svc = typeof import('$lib/indexdb/service');
let svcP: Promise<Svc> | null = null;
export const svc = () => (svcP ??= import('$lib/indexdb/service'));

export const PER_SIDE = 12;
export const MAX_NODES = 200;

export interface FNode {
	hash: string;
	/** Column: 0 = the root, negative = where the money came from, positive = where it went. */
	gen: number;
	/** Placement order, the initial order within a column. */
	order: number;
	tx: TxInfo | null;
	links: TxLinks | null;
	/** How many parent / child transactions are shown. */
	shownP: number;
	shownC: number;
	loading: boolean;
}

export interface FEdge extends Edge {
	key: string;
}

export type Side = 'parents' | 'children' | 'both';
export type Dir = 'forward' | 'back';
export type Op = ['e', string, Side] | ['t', string, Dir, number] | ['p', string[]] | ['r', string, string, 'parents' | 'children'];

/** An unspent output of the address the page started from (the "current balance" start). */
export interface Held {
	tx: string;
	idx: number;
	/** lovelace, when known from the UTxO-set index */
	lovelace?: number;
}

export interface ShareState {
	/** root transaction */
	r: string;
	/** current-balance start: the unspent outputs shown, as "tx#idx" */
	u?: string[];
	/** view */
	v?: 'tx' | 'wallet';
	/** hide below (ADA) */
	m?: number;
	/** hide change */
	c?: 0 | 1;
	o?: Op[];
}

const ZERO: Cost = { requests: 0, bytes: 0, ms: 0, queries: 0 };
const sum = (es: Edge[]) => es.reduce((a, e) => a + (e.lovelace ?? 0), 0);

export class Flow {
	root = $state('');
	nodes = new SvelteMap<string, FNode>();
	edges = new SvelteMap<string, FEdge>();
	/** Outputs per transaction: every placed transaction and the parents of loaded ones. */
	outs = new SvelteMap<string, Out[]>();
	/** Transactions on a found path (highlighted). */
	path = new SvelteSet<string>();
	selected = $state<string | null>(null);
	/** The owner key to highlight (the address or stake address the page started from). */
	focus = $state<string | null>(null);
	total = $state<Cost>({ ...ZERO });
	last = $state<Cost | null>(null);
	error = $state<string | null>(null);
	tracing = $state(false);
	/** Hide flows below this many ADA. */
	minAda = $state(0);
	/** Don't follow outputs that went back to the transaction's own senders. */
	hideChange = $state(true);
	ops = $state<Op[]>([]);
	/** Current-balance start: the address's unspent outputs the graph starts from (null otherwise). */
	balance = $state<Held[] | null>(null);

	private info = new Map<string, TxInfo>();
	private linkP = new Map<string, Promise<TxLinks>>();
	private order = 0;
	private epoch = 0;

	// ---- loading ------------------------------------------------------------------------------------------------

	/** A transaction's links (cached), with its cost added to the running total. */
	links(hash: string): Promise<TxLinks> {
		let p = this.linkP.get(hash);
		if (!p) {
			const epoch = this.epoch;
			p = svc()
				.then((s) => s.txLinks(hash))
				.then((r) => {
					if (epoch === this.epoch) {
						this.last = r.cost;
						this.total = {
							requests: this.total.requests + r.cost.requests,
							bytes: this.total.bytes + r.cost.bytes,
							ms: this.total.ms + r.cost.ms,
							queries: this.total.queries + r.cost.queries
						};
					}
					if (r.data.tx) this.info.set(r.data.tx.hash, r.data.tx);
					for (const t of r.data.txs.values()) this.info.set(t.hash, t);
					return r.data;
				});
			p.catch(() => this.linkP.delete(hash));
			this.linkP.set(hash, p);
		}
		return p;
	}

	/** Fetch (once) the outputs of a transaction whose slot is known. */
	wantOutputs(hash: string) {
		if (this.outs.has(hash)) return;
		const t = this.info.get(hash);
		if (!t) return;
		const epoch = this.epoch;
		this.outs.set(hash, []);
		outputsOf(hash, t.slot).then(
			(o) => epoch === this.epoch && this.outs.set(hash, o),
			(e) => {
				if (epoch !== this.epoch) return;
				this.outs.delete(hash);
				this.error = `Outputs of ${hash.slice(0, 12)}…: ${e instanceof Error ? e.message : e}`;
			}
		);
	}

	private setNode(hash: string, patch: Partial<FNode>) {
		const n = this.nodes.get(hash);
		if (n) this.nodes.set(hash, { ...n, ...patch });
	}

	private place(hash: string, gen: number): FNode | null {
		const have = this.nodes.get(hash);
		if (have) return have;
		if (this.nodes.size >= MAX_NODES) return null;
		const n: FNode = { hash, gen, order: this.order++, tx: this.info.get(hash) ?? null, links: null, shownP: 0, shownC: 0, loading: false };
		this.nodes.set(hash, n);
		this.wantOutputs(hash);
		return n;
	}

	private addEdge(e: Edge) {
		const key = `${e.outTx}#${e.outIdx}>${e.byTx}`;
		if (!this.edges.has(key)) this.edges.set(key, { ...e, key });
	}

	/** Load a placed transaction's links (and outputs, and its parents' outputs). */
	async load(hash: string): Promise<FNode | null> {
		const n = this.nodes.get(hash);
		if (!n) return null;
		if (n.links) return n;
		this.setNode(hash, { loading: true });
		try {
			const l = await this.links(hash);
			this.setNode(hash, { links: l, tx: l.tx, loading: false });
			this.wantOutputs(hash);
			for (const e of l.parents.slice(0, 60)) this.wantOutputs(e.outTx);
		} catch (e) {
			this.setNode(hash, { loading: false });
			this.error = e instanceof Error ? e.message : String(e);
		}
		return this.nodes.get(hash) ?? null;
	}

	/** Load every placed transaction not loaded yet (a few at a time). */
	async loadAll() {
		const todo = [...this.nodes.values()].filter((n) => !n.links && !n.loading).map((n) => n.hash);
		for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map((h) => this.load(h)));
	}

	reset(root: string) {
		this.epoch++;
		this.root = root;
		this.nodes.clear();
		this.edges.clear();
		this.outs.clear();
		this.path.clear();
		this.info.clear();
		this.linkP.clear();
		this.order = 0;
		this.total = { ...ZERO };
		this.last = null;
		this.error = null;
		this.selected = root;
		this.ops = [];
		this.balance = null;
		if (root) this.place(root, 0);
	}

	/**
	 * Start from an address's current balance: the transactions that created the given unspent outputs, side by side,
	 * each with the few largest inputs that paid into it (where the money came from).
	 */
	async startBalance(held: Held[]) {
		if (!held.length) return;
		this.reset(held[0].tx);
		await this.addBalance(held);
	}

	/** Add more unspent outputs (older ones) to a current-balance start. */
	async addBalance(held: Held[]) {
		const seen = new Set((this.balance ?? []).map((h) => `${h.tx}#${h.idx}`));
		const fresh = held.filter((h) => !seen.has(`${h.tx}#${h.idx}`));
		this.balance = [...(this.balance ?? []), ...fresh];
		const txs = [...new Set(fresh.map((h) => h.tx))].filter((t) => this.place(t, 0));
		// each one shows its inputs as soon as it is loaded (six lookups in flight at a time)
		const epoch = this.epoch;
		let next = 0;
		const worker = async () => {
			while (next < txs.length && epoch === this.epoch) {
				const t = txs[next++];
				await this.load(t);
				if (epoch === this.epoch) this.expand(t, 'parents', false, 3);
			}
		};
		await Promise.all(Array.from({ length: Math.min(6, txs.length) }, worker));
	}

	/** Start from a transaction: load it and show its first PER_SIDE parents and children. */
	async start(root: string) {
		this.reset(root);
		await this.load(root);
		this.expand(root, 'both', false);
	}

	// ---- who owns what ------------------------------------------------------------------------------------------

	output(tx: string, idx: number): Out | undefined {
		return this.outs.get(tx)?.find((o) => o.idx === idx);
	}

	/** Owner keys that paid into a transaction, or null while unknown. */
	senders(hash: string): Set<string> | null {
		const l = this.nodes.get(hash)?.links;
		if (!l) return null;
		const keys = new Set<string>();
		for (const e of l.parents) {
			if (e.collateral && !l.tx?.invalid) continue;
			const o = this.output(e.outTx, e.outIdx);
			if (!o) return null;
			keys.add(ownerOf(o).key);
		}
		return keys;
	}

	/** An output that went back to one of its transaction's senders (change), when known. */
	isChange(e: Edge): boolean {
		const o = this.output(e.outTx, e.outIdx);
		if (!o) return false;
		return this.senders(e.outTx)?.has(ownerOf(o).key) ?? false;
	}

	/** Linked transactions on one side, grouped, filtered (small flows, change) and largest first. */
	groups(hash: string, side: 'parents' | 'children'): [string, Edge[]][] {
		const l = this.nodes.get(hash)?.links;
		if (!l) return [];
		const m = new Map<string, Edge[]>();
		for (const e of side === 'parents' ? l.parents : l.children) {
			const k = side === 'parents' ? e.outTx : e.byTx;
			m.set(k, [...(m.get(k) ?? []), e]);
		}
		return [...m.entries()]
			.filter(([, es]) => sum(es) >= this.minAda * 1e6)
			.filter(([, es]) => !(this.hideChange && side === 'children' && es.every((e) => this.isChange(e))))
			.sort((a, b) => sum(b[1]) - sum(a[1]));
	}

	hidden(hash: string, side: 'parents' | 'children'): number {
		const n = this.nodes.get(hash);
		if (!n?.links) return 0;
		return Math.max(0, this.groups(hash, side).length - (side === 'parents' ? n.shownP : n.shownC));
	}

	// ---- growing the graph --------------------------------------------------------------------------------------

	/** Show the next PER_SIDE parents and/or children of a loaded transaction. */
	expand(hash: string, side: Side, record = true, per = PER_SIDE) {
		const n = this.nodes.get(hash);
		if (!n?.links) return;
		let { shownP, shownC } = n;
		if (side !== 'children') {
			const next = this.groups(hash, 'parents').slice(shownP, shownP + per);
			for (const [tx, es] of next) if (this.place(tx, n.gen - 1)) es.forEach((e) => this.addEdge(e));
			shownP += next.length;
		}
		if (side !== 'parents') {
			const next = this.groups(hash, 'children').slice(shownC, shownC + per);
			for (const [tx, es] of next) if (this.place(tx, n.gen + 1)) es.forEach((e) => this.addEdge(e));
			shownC += next.length;
		}
		this.setNode(hash, { shownP, shownC });
		if (record) this.ops = [...this.ops, ['e', hash, side]];
	}

	/** Show one particular parent or spender of a loaded transaction (from the details panel), and select it. */
	reveal(from: string, to: string, side: 'parents' | 'children', record = true) {
		const n = this.nodes.get(from);
		if (!n?.links) return;
		const es = side === 'children' ? n.links.children.filter((e) => e.byTx === to) : n.links.parents.filter((e) => e.outTx === to);
		if (!es.length || !this.place(to, n.gen + (side === 'children' ? 1 : -1))) return;
		es.forEach((e) => this.addEdge(e));
		this.selected = to;
		if (record) this.ops = [...this.ops, ['r', from, to, side]];
	}

	/** Click: select a transaction, load it, and show its neighbours the first time. */
	async open(hash: string) {
		this.selected = hash;
		const n = this.nodes.get(hash);
		if (!n || n.links) return;
		await this.load(hash);
		this.expand(hash, 'both');
	}

	/**
	 * Follow the money from a transaction, `hops` levels forward (who spent its outputs, and so on) or back (where its
	 * inputs came from): the largest flows first, at most PER_SIDE per transaction, each level loaded in parallel.
	 */
	async trace(from: string, dir: Dir, hops: number, record = true) {
		if (this.tracing) return;
		this.tracing = true;
		const epoch = this.epoch;
		if (record) this.ops = [...this.ops, ['t', from, dir, hops]];
		let frontier = [from];
		try {
			for (let d = 0; d < hops && frontier.length && this.nodes.size < MAX_NODES; d++) {
				await Promise.all(frontier.map((h) => this.load(h)));
				if (epoch !== this.epoch) return;
				// the change filter needs the parents' outputs: wait for them (bounded) before choosing
				await this.settle(frontier);
				const next: string[] = [];
				for (const h of frontier) {
					const n = this.nodes.get(h);
					if (!n?.links) continue;
					const groups = this.groups(h, dir === 'forward' ? 'children' : 'parents').slice(0, PER_SIDE);
					for (const [tx, es] of groups) {
						if (this.place(tx, n.gen + (dir === 'forward' ? 1 : -1))) {
							es.forEach((e) => this.addEdge(e));
							next.push(tx);
						}
					}
					this.setNode(h, dir === 'forward' ? { shownC: Math.max(n.shownC, groups.length) } : { shownP: Math.max(n.shownP, groups.length) });
				}
				frontier = next;
			}
		} finally {
			this.tracing = false;
		}
	}

	/** Wait (up to a few seconds) for the outputs the change filter of these transactions needs. */
	private async settle(hashes: string[], ms = 8000) {
		const ready = () =>
			hashes.every((h) => {
				const l = this.nodes.get(h)?.links;
				return !l || l.parents.slice(0, 60).every((e) => (this.outs.get(e.outTx)?.length ?? 0) > 0 || !this.info.has(e.outTx));
			});
		const t0 = Date.now();
		while (!ready() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 150));
	}

	/** Add a found path (a chain of transactions, each spending an output of the one before). */
	async addPath(chain: string[], record = true) {
		if (!chain.length) return;
		if (record) this.ops = [...this.ops, ['p', chain]];
		const start = this.nodes.get(chain[0]);
		let gen = start?.gen ?? 0;
		if (!start) this.place(chain[0], 0);
		this.path.clear();
		chain.forEach((h) => this.path.add(h));
		for (let i = 0; i < chain.length; i++) {
			const h = chain[i];
			const n = this.place(h, gen);
			if (!n) break;
			gen = n.gen + 1;
			await this.load(h);
			if (i > 0) {
				const l = this.nodes.get(h)?.links;
				for (const e of l?.parents ?? []) if (e.outTx === chain[i - 1]) this.addEdge(e);
			}
		}
	}

	// ---- share ----------------------------------------------------------------------------------------------------

	share(view: 'tx' | 'wallet'): ShareState {
		const s: ShareState = { r: this.root };
		if (this.balance?.length) s.u = this.balance.slice(0, 60).map((h) => `${h.tx}#${h.idx}`);
		if (view !== 'tx') s.v = view;
		if (this.minAda) s.m = this.minAda;
		if (!this.hideChange) s.c = 0;
		if (this.ops.length) s.o = this.ops.slice(0, 40);
		return s;
	}

	/** Rebuild a shared graph: the root, then every recorded step in order. */
	async replay(s: ShareState) {
		this.minAda = s.m ?? 0;
		this.hideChange = s.c !== 0;
		if (s.u?.length) await this.startBalance(s.u.map((x) => ({ tx: x.split('#')[0], idx: Number(x.split('#')[1]) })));
		else await this.start(s.r);
		for (const op of s.o ?? []) {
			if (op[0] === 'e') {
				await this.load(op[1]);
				await this.settle([op[1]], 4000);
				this.expand(op[1], op[2]);
			} else if (op[0] === 't') await this.trace(op[1], op[2], op[3]);
			else if (op[0] === 'p') await this.addPath(op[1]);
			else if (op[0] === 'r') {
				await this.load(op[1]);
				this.reveal(op[1], op[2], op[3]);
			}
		}
	}
}

export function encodeShare(s: ShareState): string {
	const bytes = new TextEncoder().encode(JSON.stringify(s));
	return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Parse a share parameter; anything malformed is dropped (it comes from a URL). */
export function decodeShare(param: string | null): ShareState | null {
	if (!param) return null;
	try {
		const bin = atob(param.replaceAll('-', '+').replaceAll('_', '/'));
		const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
		const s = JSON.parse(json) as ShareState;
		if (!s || typeof s.r !== 'string' || !HEX64.test(s.r)) return null;
		const ops: Op[] = [];
		for (const op of Array.isArray(s.o) ? s.o.slice(0, 40) : []) {
			if (!Array.isArray(op)) continue;
			if (op[0] === 'e' && HEX64.test(String(op[1])) && ['parents', 'children', 'both'].includes(String(op[2]))) ops.push(['e', op[1], op[2]]);
			else if (op[0] === 't' && HEX64.test(String(op[1])) && (op[2] === 'forward' || op[2] === 'back')) ops.push(['t', op[1], op[2], Math.min(4, Math.max(1, Number(op[3]) || 1))]);
			else if (op[0] === 'p' && Array.isArray(op[1]) && op[1].length <= 12 && op[1].every((h) => HEX64.test(String(h)))) ops.push(['p', op[1].map(String)]);
			else if (op[0] === 'r' && HEX64.test(String(op[1])) && HEX64.test(String(op[2])) && (op[3] === 'parents' || op[3] === 'children')) ops.push(['r', op[1], op[2], op[3]]);
		}
		const u = Array.isArray(s.u) ? s.u.slice(0, 60).map(String).filter((x) => /^[0-9a-f]{64}#\d{1,5}$/.test(x)) : [];
		return {
			r: s.r,
			u: u.length ? u : undefined,
			v: s.v === 'wallet' ? 'wallet' : 'tx',
			m: Math.max(0, Number(s.m) || 0),
			c: s.c === 0 ? 0 : 1,
			o: ops
		};
	} catch {
		return null;
	}
}
