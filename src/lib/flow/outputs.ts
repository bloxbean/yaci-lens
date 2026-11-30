import { live } from '$lib/lake/lake.svelte';
import { scriptKeyOfAddress } from '$lib/names/keys';

/*
 * Transaction outputs for the flow graph, from the lake (address_utxo): who received what. The SQLite utxo index
 * links outputs to the transactions that spent them but stores no addresses, so every transaction the graph shows
 * gets its outputs from here.
 *
 * Requests are batched: callers ask for one transaction at a time, and every request made within a short window is
 * served by one query per UTC day, filtered on the day partition, the slots (row-group pruning) and the hashes.
 * Results are cached for the page's lifetime (the published snapshot doesn't change under it).
 */

export interface Out {
	idx: number;
	address: string;
	stake: string | null;
	lovelace: number;
	/** Native assets: unit (policy + name hex) and quantity. */
	assets: { unit: string; qty: string }[];
	datum: boolean;
	collateralReturn: boolean;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** POSIX time of a mainnet slot (Byron: 20 s slots from 2017-09-23; Shelley on: 1 s). */
export function slotTime(slot: number): Date {
	const SHELLEY = 4492800;
	return new Date((slot < SHELLEY ? 1506203091 + slot * 20 : 1591566291 + slot) * 1000);
}
export const slotDay = (slot: number) => slotTime(slot).toISOString().slice(0, 10);

const cache = new Map<string, Promise<Out[]>>();
let pending: { hash: string; slot: number; resolve: (o: Out[]) => void; reject: (e: unknown) => void }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let chain: Promise<unknown> = Promise.resolve();

/** The outputs of a transaction (by hash and slot), sorted by index. */
export function outputsOf(hash: string, slot: number): Promise<Out[]> {
	const h = hash.toLowerCase();
	const have = cache.get(h);
	if (have) return have;
	if (!HEX64.test(h) || !Number.isFinite(slot)) return Promise.resolve([]);
	const p = new Promise<Out[]>((resolve, reject) => {
		pending.push({ hash: h, slot, resolve, reject });
		timer ??= setTimeout(flush, 40);
	});
	p.catch(() => cache.delete(h));
	cache.set(h, p);
	return p;
}

/** Cached outputs, or undefined when not (yet) loaded. Synchronous view for rendering is kept by the caller. */
export const hasOutputs = (hash: string) => cache.has(hash.toLowerCase());

interface Row {
	tx_hash: string;
	output_index: number;
	owner_addr: string;
	owner_stake_addr: string | null;
	asset_unit: string;
	quantity: string;
	has_datum: boolean;
	is_collateral_return: boolean | null;
}

function flush() {
	timer = null;
	const batch = pending;
	pending = [];
	const byDay = new Map<string, typeof batch>();
	for (const r of batch) {
		const d = slotDay(r.slot);
		byDay.set(d, [...(byDay.get(d) ?? []), r]);
	}
	// DuckDB-WASM runs one query at a time anyway; chaining keeps a long batch from starving other pages' queries
	for (const [d, reqs] of byDay) {
		chain = chain.then(async () => {
			try {
				const slots = [...new Set(reqs.map((r) => r.slot))];
				const hashes = [...new Set(reqs.map((r) => r.hash))];
				const rows = await live<Row>(
					`SELECT tx_hash, output_index, owner_addr, owner_stake_addr, asset_unit, quantity::VARCHAR AS quantity,
					        (inline_datum IS NOT NULL OR data_hash IS NOT NULL) AS has_datum, is_collateral_return
					 FROM address_utxo
					 WHERE date = DATE '${d}' AND slot IN (${slots.join(',')}) AND tx_hash IN (${hashes.map((h) => `'${h}'`).join(',')})`,
					100_000
				);
				const by = new Map<string, Map<number, Out>>();
				for (const r of rows) {
					const m = by.get(r.tx_hash) ?? by.set(r.tx_hash, new Map()).get(r.tx_hash)!;
					let o = m.get(r.output_index);
					if (!o) {
						o = {
							idx: Number(r.output_index),
							address: r.owner_addr,
							stake: r.owner_stake_addr || null,
							lovelace: 0,
							assets: [],
							datum: !!r.has_datum,
							collateralReturn: !!r.is_collateral_return
						};
						m.set(o.idx, o);
					}
					if (r.asset_unit === 'lovelace') o.lovelace += Number(r.quantity);
					else o.assets.push({ unit: r.asset_unit, qty: r.quantity });
				}
				for (const r of reqs) r.resolve([...(by.get(r.hash)?.values() ?? [])].sort((a, b) => a.idx - b.idx));
			} catch (e) {
				for (const r of reqs) r.reject(e);
			}
		});
	}
}

// ---- owners --------------------------------------------------------------------------------------------------------

export type OwnerKind = 'wallet' | 'script' | 'address';

export interface Owner {
	/** Grouping key: a script's hash, else the stake address, else the address. */
	key: string;
	kind: OwnerKind;
	/** An address to link to and to look a dApp label up with. */
	address: string;
	/** The stake address when the owner is a wallet. */
	stake: string | null;
}

/**
 * Who an output belongs to, as far as the chain says: outputs locked by a script are grouped by the script (a dApp
 * contract), outputs with a stake part by the stake address (one wallet, usually), the rest by address. This is a
 * grouping, not an identity: one person can hold many stake keys and an exchange holds many people's funds.
 */
export function ownerOf(o: Pick<Out, 'address' | 'stake'>): Owner {
	const script = scriptKeyOfAddress(o.address);
	if (script) return { key: `script:${script}`, kind: 'script', address: o.address, stake: o.stake };
	if (o.stake) return { key: o.stake, kind: 'wallet', address: o.address, stake: o.stake };
	return { key: o.address, kind: 'address', address: o.address, stake: null };
}

export function shortAddr(a: string): string {
	if (!a) return '';
	const i = a.indexOf('1');
	const head = i > 0 && i < 12 ? i + 5 : 9;
	return a.length > head + 7 ? `${a.slice(0, head)}…${a.slice(-5)}` : a;
}
