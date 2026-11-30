import type { Activity } from '$lib/indexdb/service';
import { svc } from '$lib/flow/flow.svelte';
import { slotDay, slotTime } from '$lib/flow/outputs';
import { live } from '$lib/lake/lake.svelte';
import { latestVotes, roleOf } from '$lib/lake/votes';
import { stakeAddressOf } from '$lib/bech32';
import { drepKey } from '$lib/names/keys';

/*
 * Cardano Wrapped: a wallet's year, computed in the browser from the published indexes and the lake. Nothing about
 * the wallet is sent anywhere: the lookups are range requests on public files.
 *
 * Every section loads on its own and fills in as it arrives:
 *  - activity: the stake key's (or address's) transactions this year, from the stake / address index (fast);
 *  - fees: each transaction's fee from the utxo index, newest first, at most FEE_CAP transactions;
 *  - dApps: the scripts that ran in its transactions, from the lake (transaction_scripts), at most DAPP_CAP;
 *  - staking: rewards, withdrawals and delegations from the reward and stake indexes;
 *  - governance: its DRep delegation, and how that DRep voted this year (summary pack).
 */

export const YEAR = 2026;
const SHELLEY = 1591566291;
export const Y0 = Math.floor(Date.UTC(YEAR, 0, 1) / 1000) - SHELLEY;
export const Y1 = Math.floor(Date.UTC(YEAR + 1, 0, 1) / 1000) - SHELLEY;
/** Activity rows read at most (newest first). */
export const TX_CAP = 5000;
export const FEE_CAP = 1000;
export const DAPP_CAP = 1000;

/** POSIX start of a Shelley-era epoch. */
export const epochStart = (e: number) => new Date((1596059091 + (e - 208) * 432000) * 1000);

export interface Stats {
	txs: number;
	failed: number;
	days: number;
	busiestDay: { day: string; txs: number } | null;
	months: number[];
	/** Per month: days with a transaction, and its busiest day. */
	monthDays: number[];
	monthTop: ({ day: string; txs: number } | null)[];
	busiestMonth: number;
	/** Net ADA in and out over the year (per transaction: received minus paid, so change cancels). */
	inflow: number;
	outflow: number;
	biggestIn: Activity | null;
	biggestOut: Activity | null;
	first: Activity | null;
	last: Activity | null;
	/** Longest run of consecutive days with a transaction. */
	streak: number;
}

export interface Fees {
	total: number;
	counted: number;
	/** Transactions it paid from (only those carry its fees). */
	of: number;
	max: { tx: string; fee: number } | null;
	capped: boolean;
	done: boolean;
}

export interface Dapps {
	/** Script hash -> transactions that ran it. */
	byScript: Map<string, number>;
	/** Transactions that ran at least one script. */
	scriptTxs: number;
	runs: number;
	checked: number;
	of: number;
	capped: boolean;
	done: boolean;
}

export interface Staking {
	rewards: number;
	byEpoch: { epoch: number; lovelace: number }[];
	withdrawn: number;
	withdrawals: number;
	/** Pool delegations this year (newest last), and the pool at the start of the year. */
	moves: { slot: number; pool: string }[];
	poolAtStart: string | null;
	pool: string | null;
	registered: boolean;
}

export interface Gov {
	/** DRep id (drep1…) or 'abstain' / 'no_confidence', null when never delegated. */
	drep: string | null;
	since: number | null;
	votes: { yes: number; no: number; abstain: number };
	changed: boolean;
}

type Section<T> = { state: 'loading' | 'done' | 'error' | 'none'; data: T | null; error?: string };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class Wrapped {
	id: string;
	/** The stake address the year is about (null for an address without a stake part). */
	stake: string | null;
	address: string | null;
	error = $state<string | null>(null);
	activity = $state<Section<{ rows: Activity[]; capped: boolean }>>({ state: 'loading', data: null });
	stats = $state<Stats | null>(null);
	fees = $state<Section<Fees>>({ state: 'loading', data: null });
	dapps = $state<Section<Dapps>>({ state: 'loading', data: null });
	staking = $state<Section<Staking>>({ state: 'loading', data: null });
	gov = $state<Section<Gov>>({ state: 'loading', data: null });
	private alive = true;

	constructor(id: string) {
		this.id = id;
		this.stake = /^stake1/.test(id) ? id : /^addr1/.test(id) ? stakeAddressOf(id) : null;
		this.address = this.stake ? null : id;
	}

	stop() {
		this.alive = false;
	}

	async run() {
		try {
			const s = await svc();
			const cred = this.stake ? s.stakeCredential(this.stake) : null;
			if (this.stake && !cred) throw new Error('Not a stake address');
			if (cred) {
				void this.loadStaking(cred);
				void this.loadGov(cred);
			} else {
				this.staking = { state: 'none', data: null };
				this.gov = { state: 'none', data: null };
			}
			const rows: Activity[] = [];
			let cursor: string | null = null;
			let capped = false;
			do {
				const r: Awaited<ReturnType<typeof s.getStakeActivity>> = cred ? await s.getStakeActivity(cred, cursor, 500) : await s.getAddressActivity(this.address!, cursor, 500);
				if (!this.alive) return;
				const page = r.data.rows;
				rows.push(...page.filter((x) => x.slot >= Y0 && x.slot < Y1));
				const more = page.length > 0 && page[page.length - 1].slot >= Y0;
				cursor = more ? r.data.cursor : null;
				if (cursor && rows.length >= TX_CAP) {
					capped = true;
					break;
				}
			} while (cursor);
			this.activity = { state: 'done', data: { rows, capped } };
			this.stats = stats(rows);
			void this.loadFees(rows);
			void this.loadDapps(rows);
		} catch (e) {
			this.error = errText(e);
			this.activity = { state: 'error', data: null, error: errText(e) };
		}
	}

	private async loadFees(rows: Activity[]) {
		const paid = rows.filter((r) => r.sent > 0);
		const take = paid.slice(0, FEE_CAP);
		const f: Fees = { total: 0, counted: 0, of: paid.length, max: null, capped: paid.length > take.length, done: false };
		this.fees = { state: 'loading', data: { ...f } };
		if (!take.length) {
			this.fees = { state: 'done', data: { ...f, done: true } };
			return;
		}
		try {
			const s = await svc();
			for (let i = 0; i < take.length && this.alive; i += 60) {
				const batch = take.slice(i, i + 60);
				const got = await s.txByHash(
					batch.map((b) => b.tx),
					undefined,
					new Map(batch.map((b) => [b.tx, b.slot]))
				);
				for (const t of got.data.values()) {
					if (t.fee == null) continue;
					f.total += t.fee;
					f.counted++;
					if (!f.max || t.fee > f.max.fee) f.max = { tx: t.hash, fee: t.fee };
				}
				this.fees = { state: 'loading', data: { ...f } };
			}
			this.fees = { state: 'done', data: { ...f, done: true } };
		} catch (e) {
			this.fees = { state: 'error', data: { ...f }, error: errText(e) };
		}
	}

	private async loadDapps(rows: Activity[]) {
		const take = rows.slice(0, DAPP_CAP);
		const d: Dapps = { byScript: new Map(), scriptTxs: 0, runs: 0, checked: 0, of: rows.length, capped: rows.length > take.length, done: false };
		const snap = () => ({ ...d, byScript: new Map(d.byScript) });
		this.dapps = { state: 'loading', data: snap() };
		if (!take.length) {
			this.dapps = { state: 'done', data: { ...snap(), done: true } };
			return;
		}
		try {
			const byDay = new Map<string, Activity[]>();
			for (const r of take) {
				const day = slotDay(r.slot);
				byDay.set(day, [...(byDay.get(day) ?? []), r]);
			}
			const days = [...byDay.keys()].sort().reverse();
			// newest first, a few weeks of active days per query (each day is one partition of the table)
			for (let i = 0; i < days.length && this.alive; i += 30) {
				const chunk = days.slice(i, i + 30);
				const xs = chunk.flatMap((x) => byDay.get(x)!);
				const res = await live<{ tx_hash: string; script_hash: string }>(
					`SELECT DISTINCT tx_hash, script_hash FROM transaction_scripts
					 WHERE date IN (${chunk.map((x) => `DATE '${x}'`).join(',')})
					   AND slot IN (${[...new Set(xs.map((x) => x.slot))].join(',')})
					   AND tx_hash IN (${xs.map((x) => `'${x.tx}'`).join(',')})`,
					200_000
				);
				const txs = new Set<string>();
				for (const r of res) {
					txs.add(r.tx_hash);
					d.byScript.set(r.script_hash, (d.byScript.get(r.script_hash) ?? 0) + 1);
					d.runs++;
				}
				d.scriptTxs += txs.size;
				d.checked += xs.length;
				this.dapps = { state: 'loading', data: snap() };
			}
			this.dapps = { state: 'done', data: { ...snap(), done: true } };
		} catch (e) {
			this.dapps = { state: 'error', data: snap(), error: errText(e) };
		}
	}

	private async loadStaking(cred: string) {
		try {
			const s = await svc();
			const [ev, rw] = await Promise.all([s.getStakeEvents(cred, 300), s.getRewards(this.stake!)]);
			if (!this.alive) return;
			const inYear = (e: number) => {
				// rewards for epoch e can be withdrawn from the start of epoch e + 2: count them in the year that happens
				const t = epochStart(e + 2).getTime();
				return t >= Date.UTC(YEAR, 0, 1) && t < Date.UTC(YEAR + 1, 0, 1);
			};
			const byEpoch = rw.data.rewards
				.filter((r) => inYear(r.epoch))
				.map((r) => ({ epoch: r.epoch, lovelace: r.member + r.leader + r.other }))
				.sort((a, b) => a.epoch - b.epoch);
			const wd = rw.data.withdrawals.filter((w) => w.slot >= Y0 && w.slot < Y1);
			const pools = ev.data.filter((e) => e.kind === 'pool' && e.target).sort((a, b) => a.slot - b.slot);
			const before = pools.filter((e) => e.slot < Y0);
			const regs = ev.data.filter((e) => e.kind === 'reg' || e.kind === 'dereg').sort((a, b) => a.slot - b.slot);
			this.staking = {
				state: 'done',
				data: {
					rewards: byEpoch.reduce((a, r) => a + r.lovelace, 0),
					byEpoch,
					withdrawn: wd.reduce((a, w) => a + w.amount, 0),
					withdrawals: wd.length,
					moves: pools.filter((e) => e.slot >= Y0 && e.slot < Y1).map((e) => ({ slot: e.slot, pool: e.target! })),
					poolAtStart: before.length ? before[before.length - 1].target : null,
					pool: pools.length ? pools[pools.length - 1].target : null,
					registered: regs.length ? regs[regs.length - 1].kind === 'reg' : pools.length > 0
				}
			};
		} catch (e) {
			this.staking = { state: 'error', data: null, error: errText(e) };
		}
	}

	private async loadGov(cred: string) {
		try {
			const s = await svc();
			const ev = (await s.getStakeEvents(cred, 300)).data.filter((e) => e.kind === 'drep').sort((a, b) => a.slot - b.slot);
			const last = ev.length ? ev[ev.length - 1] : null;
			const g: Gov = { drep: last?.target ?? null, since: last?.slot ?? null, votes: { yes: 0, no: 0, abstain: 0 }, changed: ev.some((e) => e.slot >= Y0 && e.slot < Y1) };
			const hash = g.drep ? drepKey(g.drep) : null;
			if (hash) {
				const votes = await latestVotes();
				for (const v of votes) {
					if (roleOf(v.voter_type) !== 'DRep' || v.voter_hash !== hash) continue;
					if (v.slot < Y0 || v.slot >= Y1) continue;
					if (v.vote === 'YES') g.votes.yes++;
					else if (v.vote === 'NO') g.votes.no++;
					else g.votes.abstain++;
				}
			}
			if (this.alive) this.gov = { state: 'done', data: g };
		} catch (e) {
			this.gov = { state: 'error', data: null, error: errText(e) };
		}
	}
}

export function stats(rows: Activity[]): Stats {
	const byDay = new Map<string, number>();
	const months = Array.from({ length: 12 }, () => 0);
	let inflow = 0;
	let outflow = 0;
	let biggestIn: Activity | null = null;
	let biggestOut: Activity | null = null;
	let failed = 0;
	for (const r of rows) {
		const day = slotDay(r.slot);
		byDay.set(day, (byDay.get(day) ?? 0) + 1);
		months[slotTime(r.slot).getUTCMonth()]++;
		const net = r.recv - r.sent;
		if (net > 0) inflow += net;
		else outflow -= net;
		if (net > 0 && (!biggestIn || net > biggestIn.recv - biggestIn.sent)) biggestIn = r;
		if (net < 0 && (!biggestOut || net < biggestOut.recv - biggestOut.sent)) biggestOut = r;
		if (r.invalid) failed++;
	}
	let busiestDay: Stats['busiestDay'] = null;
	for (const [day, n] of byDay) if (!busiestDay || n > busiestDay.txs) busiestDay = { day, txs: n };
	const monthDays = Array.from({ length: 12 }, () => 0);
	const monthTop: Stats['monthTop'] = Array.from({ length: 12 }, () => null);
	for (const [day, n] of byDay) {
		const m = Number(day.slice(5, 7)) - 1;
		monthDays[m]++;
		if (!monthTop[m] || n > monthTop[m]!.txs) monthTop[m] = { day, txs: n };
	}
	const days = [...byDay.keys()].sort();
	let streak = 0;
	let run = 0;
	let prev = 0;
	for (const d of days) {
		const t = Date.parse(`${d}T00:00:00Z`);
		run = prev && t - prev === 86_400_000 ? run + 1 : 1;
		streak = Math.max(streak, run);
		prev = t;
	}
	return {
		txs: rows.length,
		failed,
		days: byDay.size,
		busiestDay,
		months,
		monthDays,
		monthTop,
		busiestMonth: months.indexOf(Math.max(...months)),
		inflow,
		outflow,
		biggestIn,
		biggestOut,
		first: rows.length ? rows[rows.length - 1] : null,
		last: rows.length ? rows[0] : null,
		streak
	};
}
