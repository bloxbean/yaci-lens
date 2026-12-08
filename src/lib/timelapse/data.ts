import { lake, started, summaryQuery } from '$lib/lake/lake.svelte';

/*
 * "Cardano in 60 seconds": the data behind each animated story, read from the summary pack only (a few small
 * Parquet reads; DuckDB fetches just the columns it needs). Nothing here is precomputed for the animation: the
 * frames are built in the browser from the same files the rest of Lens reads.
 */

export type ValueFormat = 'count' | 'ada' | 'percent';

export interface Entity {
	id: string;
	name: string;
	/** A short second label (e.g. a pool's ticker under its name), or a tag such as "built-in option". */
	tag?: string;
	color: string;
}

/** A bar-chart race: entities ranked by value at each frame; the animation interpolates between frames. */
export interface RaceStory {
	kind: 'race';
	id: StoryId;
	kicker: string;
	title: string;
	subtitle: string;
	/** Source and method, drawn small at the bottom. */
	note: string;
	frames: string[];
	/** A second label per frame (e.g. the month of an epoch). */
	sublabels: string[];
	entities: Entity[];
	/** values[entity][frame]; 0 when the entity has no value (not ranked) in that frame. */
	values: Float64Array[];
	format: ValueFormat;
	/** Running figures shown beside the race, one value per frame (interpolated too). */
	stats: { label: string; values: number[]; format: ValueFormat }[];
}

/** A line drawn left to right through time, with running totals and era markers. */
export interface LineStory {
	kind: 'line';
	id: StoryId;
	kicker: string;
	title: string;
	subtitle: string;
	note: string;
	/** Day timestamps (ms, UTC midnight). */
	days: number[];
	/** The plotted value per day (7-day average of transactions). */
	values: Float64Array;
	valueLabel: string;
	counters: { label: string; cum: Float64Array; format: ValueFormat }[];
	markers: { t: number; label: string; sub: string }[];
}

export type Story = RaceStory | LineStory;
export type StoryId = 'chain' | 'dapps' | 'pools' | 'dreps';

export const STORIES: { id: StoryId; label: string }[] = [
	{ id: 'chain', label: 'The chain grows' },
	{ id: 'dapps', label: 'dApps' },
	{ id: 'pools', label: 'Stake pools' },
	{ id: 'dreps', label: 'DReps' }
];

// Distinct, readable on dark: one colour per entity, kept for the whole story.
const PALETTE = ['#ff7a3d', '#4f9dff', '#2fd3a6', '#c084fc', '#facc15', '#f472b6', '#38bdf8', '#a3e635', '#fb7185', '#f59e0b', '#22d3ee', '#818cf8', '#34d399', '#e879f9', '#fbbf24', '#60a5fa'];

const n = (v: unknown) => (v == null ? 0 : Number(v));
const monthLabel = (d: Date) => d.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const asDate = (v: unknown) => (v instanceof Date ? v : typeof v === 'number' || typeof v === 'bigint' ? new Date(Number(v)) : new Date(String(v)));

async function tipEpoch(): Promise<number> {
	await started();
	for (let i = 0; i < 100 && !lake.tip; i++) await new Promise((r) => setTimeout(r, 100));
	return lake.tip?.epoch ?? 10_000;
}

/** Builds frames × entities from long rows (frame key, entity id, value), entities in order of first appearance at the top. */
function race(rows: { frame: number; id: string; value: number }[], frameCount: number, meta: Map<string, { name: string; tag?: string }>): { entities: Entity[]; values: Float64Array[] } {
	const order: string[] = [];
	const byId = new Map<string, Float64Array>();
	for (const r of rows) {
		let a = byId.get(r.id);
		if (!a) {
			a = new Float64Array(frameCount);
			byId.set(r.id, a);
			order.push(r.id);
		}
		a[r.frame] = r.value;
	}
	// Colours by peak value, so the biggest entities get the clearest colours.
	const peak = (id: string) => Math.max(...byId.get(id)!);
	const ranked = [...order].sort((a, b) => peak(b) - peak(a));
	const colour = new Map(ranked.map((id, i) => [id, PALETTE[i % PALETTE.length]]));
	return {
		entities: order.map((id) => ({ id, name: meta.get(id)?.name ?? id.slice(0, 10), tag: meta.get(id)?.tag, color: colour.get(id)! })),
		values: order.map((id) => byId.get(id)!)
	};
}

// ---- the stories --------------------------------------------------------------------------------------------------

async function chain(): Promise<LineStory> {
	// The daily summary counts transactions from Shelley on (Byron days are zero), so the story starts there.
	const rows = await summaryQuery<{ date: Date; txs: number; fees_ada: number; script_txs: number }>(
		`SELECT date, txs, fees_ada, script_txs FROM {daily} WHERE date >= (SELECT min(date) FROM {daily} WHERE txs > 0) ORDER BY date`
	);
	const days = rows.map((r) => asDate(r.date).getTime());
	const txs = rows.map((r) => n(r.txs));
	const values = new Float64Array(rows.length);
	for (let i = 0; i < rows.length; i++) {
		let s = 0;
		let c = 0;
		for (let j = Math.max(0, i - 6); j <= i; j++) (s += txs[j]), c++;
		values[i] = s / c;
	}
	const cum = (pick: (r: (typeof rows)[number]) => number) => {
		const a = new Float64Array(rows.length);
		let s = 0;
		rows.forEach((r, i) => (a[i] = s += pick(r)));
		return a;
	};
	// Hard-fork dates (UTC epoch boundaries) of the eras that changed what the chain could do.
	const era = (d: string, label: string, sub: string) => ({ t: Date.parse(`${d}T00:00:00Z`), label, sub });
	return {
		kind: 'line',
		id: 'chain',
		kicker: 'Cardano in 60 seconds',
		title: 'The chain grows',
		subtitle: 'Transactions per day (7-day average), since Shelley',
		note: 'Daily totals since the Shelley hard fork (July 2020), from the Yaci Lens summary pack (data.bloxbean.org).',
		days,
		values,
		valueLabel: 'transactions a day',
		counters: [
			{ label: 'Transactions', cum: cum((r) => n(r.txs)), format: 'count' },
			{ label: 'Smart-contract transactions', cum: cum((r) => n(r.script_txs)), format: 'count' },
			{ label: 'Fees paid', cum: cum((r) => n(r.fees_ada)), format: 'ada' }
		],
		markers: [
			era('2021-03-01', 'Mary', 'native tokens'),
			era('2021-09-12', 'Alonzo', 'smart contracts'),
			era('2022-09-22', 'Vasil', 'cheaper, faster scripts'),
			era('2024-09-01', 'Chang', 'on-chain governance'),
			era('2025-01-29', 'Plomin', 'DReps vote')
		].filter((m) => m.t >= days[0] && m.t <= days[days.length - 1])
	};
}

async function dapps(): Promise<RaceStory> {
	const rows = await summaryQuery<{ e: Date; project: string; txs: number; script_txs: number }>(`
		WITH d AS (
			SELECT s.date, n.project, sum(s.txs) AS txs
			FROM {script_daily} s JOIN (SELECT script_hash, any_value(project) AS project FROM {script_names} WHERE project IS NOT NULL GROUP BY 1) n USING (script_hash)
			GROUP BY ALL),
		ends AS (SELECT DISTINCT least(last_day(date), (SELECT max(date) FROM d)) AS e FROM d WHERE date >= DATE '2021-09-01'),
		totals AS (SELECT e, sum(script_txs) AS script_txs FROM ends JOIN {daily} y ON y.date > e - 30 AND y.date <= e GROUP BY 1)
		SELECT e, project, sum(txs) AS txs, any_value(t.script_txs) AS script_txs
		FROM ends JOIN d ON d.date > e - 30 AND d.date <= e JOIN totals t USING (e)
		GROUP BY e, project
		ORDER BY e`);
	const ends = [...new Set(rows.map((r) => asDate(r.e).getTime()))].sort((a, b) => a - b);
	const fi = new Map(ends.map((t, i) => [t, i]));
	const { entities, values } = race(
		rows.map((r) => ({ frame: fi.get(asDate(r.e).getTime())!, id: r.project, value: n(r.txs) })),
		ends.length,
		new Map(rows.map((r) => [r.project, { name: r.project }]))
	);
	const script = new Array(ends.length).fill(0);
	for (const r of rows) script[fi.get(asDate(r.e).getTime())!] = n(r.script_txs);
	const last = new Date(ends[ends.length - 1]);
	return {
		kind: 'race',
		id: 'dapps',
		kicker: 'Cardano in 60 seconds',
		title: 'The dApp race',
		subtitle: 'Transactions in the last 30 days, by dApp, since smart contracts arrived',
		note: 'Script transactions per dApp (known dApps only, via the Strica and CRFA registries); 30 days to each month end.',
		frames: ends.map((t) => monthLabel(new Date(t))),
		sublabels: ends.map((_, i) => (i === ends.length - 1 ? `30 days to ${last.toISOString().slice(0, 10)}` : '30 days to month end')),
		entities,
		values,
		format: 'count',
		stats: [{ label: 'Smart-contract transactions, 30 days', values: script, format: 'count' }]
	};
}

async function pools(): Promise<RaceStory> {
	const tip = await tipEpoch();
	const [rows, stats, starts] = await Promise.all([
		// Delegators, not stake: the largest pools all sit at the saturation cap, so a stake race would hardly move.
		summaryQuery<{ epoch: number; pool_hash: string; delegators: number; ticker: string | null; name: string | null }>(`
			WITH r AS (
				SELECT epoch, pool_hash, delegators, row_number() OVER (PARTITION BY epoch ORDER BY delegators DESC, pool_hash) AS rk
				FROM {pool_epochs} WHERE delegators > 0 AND epoch <= ${tip})
			SELECT r.epoch, r.pool_hash, r.delegators, m.ticker, m.name
			FROM r LEFT JOIN (SELECT pool_hash, any_value(ticker) AS ticker, any_value(name) AS name FROM {pool_meta} GROUP BY 1) m USING (pool_hash)
			WHERE rk <= 16 ORDER BY epoch`),
		summaryQuery<{ epoch: number; pools_for_majority: number; top10_share: number; pools_with_stake: number }>(`SELECT epoch, nakamoto AS pools_for_majority, top10_share, pools_with_stake FROM {staking_epochs} WHERE epoch <= ${tip} ORDER BY epoch`),
		summaryQuery<{ epoch: number; start_time: Date }>(`SELECT epoch, start_time FROM {epochs}`)
	]);
	const epochs = [...new Set(rows.map((r) => n(r.epoch)))].sort((a, b) => a - b);
	const fi = new Map(epochs.map((e, i) => [e, i]));
	const meta = new Map<string, { name: string; tag?: string }>();
	for (const r of rows) {
		if (meta.has(r.pool_hash)) continue;
		const ticker = r.ticker?.trim();
		meta.set(r.pool_hash, { name: ticker || r.name?.trim() || `pool ${r.pool_hash.slice(0, 8)}…`, tag: ticker && r.name ? r.name.trim().slice(0, 40) : undefined });
	}
	const { entities, values } = race(
		rows.map((r) => ({ frame: fi.get(n(r.epoch))!, id: r.pool_hash, value: n(r.delegators) })),
		epochs.length,
		meta
	);
	const by = new Map(stats.map((s) => [n(s.epoch), s]));
	const start = new Map(starts.map((s) => [n(s.epoch), asDate(s.start_time)]));
	const pick = (f: (s: (typeof stats)[number]) => number) => {
		let prev = 0;
		return epochs.map((e) => (by.has(e) ? (prev = f(by.get(e)!)) : prev));
	};
	return {
		kind: 'race',
		id: 'pools',
		kicker: 'Cardano in 60 seconds',
		title: 'The stake pool race',
		subtitle: 'Delegators per pool, every epoch since Shelley',
		note: 'Delegators per pool and epoch (each pool counted on its own, not by operator).',
		frames: epochs.map((e) => `Epoch ${e}`),
		sublabels: epochs.map((e) => (start.get(e) ? monthLabel(start.get(e)!) : '')),
		entities,
		values,
		format: 'count',
		stats: [
			{ label: 'Pools holding >50% of stake', values: pick((s) => n(s.pools_for_majority)), format: 'count' },
			{ label: 'Stake held by the top 10 pools', values: pick((s) => n(s.top10_share)), format: 'percent' },
			{ label: 'Pools with stake', values: pick((s) => n(s.pools_with_stake)), format: 'count' }
		]
	};
}

async function dreps(): Promise<RaceStory> {
	const tip = await tipEpoch();
	const [rows, totals, starts] = await Promise.all([
		summaryQuery<{ epoch: number; drep_hash: string; power_ada: number; given_name: string | null; drep_id: string | null }>(`
			WITH r AS (
				SELECT epoch, drep_hash, power_ada, row_number() OVER (PARTITION BY epoch ORDER BY power_ada DESC) AS rk
				FROM {drep_power} WHERE power_ada > 0 AND epoch <= ${tip})
			SELECT r.epoch, r.drep_hash, r.power_ada, m.given_name, m.drep_id
			FROM r LEFT JOIN (SELECT drep_hash, any_value(given_name) AS given_name, any_value(drep_id) AS drep_id FROM {drep_meta} GROUP BY 1) m USING (drep_hash)
			WHERE rk <= 16 ORDER BY epoch`),
		summaryQuery<{ epoch: number; drep_power_ada: number; abstain_ada: number; no_confidence_ada: number; dreps_with_power: number }>(`SELECT epoch, drep_power_ada, abstain_ada, no_confidence_ada, dreps_with_power FROM {drep_epochs} WHERE epoch <= ${tip} ORDER BY epoch`),
		summaryQuery<{ epoch: number; start_time: Date }>(`SELECT epoch, start_time FROM {epochs}`)
	]);
	const epochs = [...new Set(rows.map((r) => n(r.epoch)))].sort((a, b) => a - b);
	const fi = new Map(epochs.map((e, i) => [e, i]));
	const meta = new Map<string, { name: string; tag?: string }>();
	for (const r of rows) {
		if (meta.has(r.drep_hash)) continue;
		const id = r.drep_id ? `${r.drep_id.slice(0, 12)}…${r.drep_id.slice(-4)}` : `${r.drep_hash.slice(0, 10)}…`;
		meta.set(r.drep_hash, { name: r.given_name?.trim().slice(0, 40) || id, tag: r.given_name?.trim() ? id : undefined });
	}
	// The built-in options (Always abstain is larger than every DRep together) go beside the race, not in it.
	const { entities, values } = race(
		rows.map((r) => ({ frame: fi.get(n(r.epoch))!, id: r.drep_hash, value: n(r.power_ada) })),
		epochs.length,
		meta
	);
	const by = new Map(totals.map((t) => [n(t.epoch), t]));
	const start = new Map(starts.map((s) => [n(s.epoch), asDate(s.start_time)]));
	const pick = (f: (s: (typeof totals)[number]) => number) => {
		let prev = 0;
		return epochs.map((e) => (by.has(e) ? (prev = f(by.get(e)!)) : prev));
	};
	return {
		kind: 'race',
		id: 'dreps',
		kicker: 'Cardano in 60 seconds',
		title: 'The DRep race',
		subtitle: 'Voting power per DRep, every epoch since on-chain governance began',
		note: 'Delegated voting power per registered DRep and epoch; the built-in options are shown beside the race.',
		frames: epochs.map((e) => `Epoch ${e}`),
		sublabels: epochs.map((e) => (start.get(e) ? monthLabel(start.get(e)!) : '')),
		entities,
		values,
		format: 'ada',
		stats: [
			{ label: 'Delegated to DReps', values: pick((t) => n(t.drep_power_ada)), format: 'ada' },
			{ label: 'DReps with voting power', values: pick((t) => n(t.dreps_with_power)), format: 'count' },
			{ label: 'Always abstain (built-in)', values: pick((t) => n(t.abstain_ada)), format: 'ada' },
			{ label: 'No confidence (built-in)', values: pick((t) => n(t.no_confidence_ada)), format: 'ada' }
		]
	};
}

const LOADERS: Record<StoryId, () => Promise<Story>> = { chain, dapps, pools, dreps };
const cache = new Map<StoryId, Promise<Story>>();

/** A story's data (cached for the session). */
export function loadStory(id: StoryId): Promise<Story> {
	let p = cache.get(id);
	if (!p) {
		p = LOADERS[id]();
		p.catch(() => cache.delete(id));
		cache.set(id, p);
	}
	return p;
}
