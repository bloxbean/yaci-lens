import { live, started } from '$lib/lake/lake.svelte';
import { tables } from '$lib/lake/catalog';
import { TABLE_NOTES } from '$lib/lake/describe';
import { sqlString } from '$lib/lake/db';
import { summaryUrl } from '$lib/lake/lake.svelte';
import { TEMPLATES } from '$lib/dashboards/templates';

/*
 * The "data guide" Ask Lens gives the model: rules, the summary pack and lake schemas (read from the data itself,
 * so it follows the publisher), and worked examples. It is the same text for every question in a session, so it is
 * sent as one cached system block (Claude API) or pasted at the top of the prompt (copy-prompt mode).
 */

/** Summary-pack files Ask Lens may use, with what each row is. */
export const SUMMARY_FILES: Record<string, string> = {
	about: 'One row: when the data was built and the tip it covers (tip_date, tip_epoch).',
	daily: 'One row per UTC day since Shelley: blocks, txs, fees, bytes, script txs, redeemers, metadata txs, mint/burn events.',
	epochs: 'One row per epoch: blocks, txs, fees, total output, ada pots (treasury, reserves, circulation), active stake, delegators, pools.',
	latest_blocks: 'The newest 100 blocks.',
	pools: 'Every pool in the newest epoch: active stake and share, delegators, pledge, cost, margin, blocks last epoch.',
	pool_epochs: 'Per pool and epoch: active stake, delegators, share, blocks made and expected, member and leader rewards, member_roa (annualised return, a fraction), joins and leaves.',
	pool_updates: 'Pool registrations, updates and retirements with pledge, cost, margin, owners, relays.',
	pool_meta: 'Pool names: pool_hash → ticker, name, description, homepage (from the pool metadata URL).',
	staking_epochs: 'Per epoch: member, leader and other rewards paid, rewarded addresses, pools with stake, top-10 and top-100 pool share of stake; `nakamoto` is the fewest pools holding over half the stake.',
	staking_daily: 'Per UTC day: stake registrations and deregistrations, delegations, vote delegations, withdrawals (count and ADA), pool and DRep registrations, updates, retirements.',
	governance: 'Every governance action: type, deposit, proposed epoch, status (ACTIVE, RATIFIED, ENACTED, EXPIRED, DROPPED), latest yes/no/abstain counts per role (DRep, SPO, committee).',
	action_meta: 'Governance action titles and texts: (tx_hash, idx) → title, abstract, motivation, rationale.',
	votes: 'Every governance vote: voter type and hash, the action (gov_action_tx_hash, gov_action_index), YES/NO/ABSTAIN, epoch, time.',
	dreps: 'Every DRep in the newest distribution: voting power (ADA), status, expiry. drep_type is also ABSTAIN / NO_CONFIDENCE for the two built-in options.',
	drep_power: 'DRep voting power per epoch (power_ada).',
	drep_epochs: 'Per epoch: total delegated voting power, power of registered DReps, Always abstain, No confidence, DReps with power.',
	drep_meta: 'DRep names: drep_hash → drep_id, given_name, objectives, motivations, qualifications.',
	script_daily: 'Per UTC day and script hash: transactions, redeemers, fees, memory and CPU steps, by purpose (spend, mint, reward, other), failed txs.',
	script_totals: 'Per script hash, all time: first and last day, transactions, redeemers, fees, active days.',
	script_names: 'dApp names: script_hash → label, project (the dApp), category, url.',
	asset_daily: 'Per UTC day and policy: transactions, outputs and distinct units moving a native token.',
	asset_policies: 'Per minting policy: units (fungible and NFT), mints, burns, first and last day.',
	asset_tokens: 'Per token (unit): policy, asset name, display name, standard, fingerprint, supply, mints, burns, first and last day, policy transactions in the last 30 days.',
	asset_mint_daily: 'Per UTC day: new units, new NFTs, new policies, mint and burn events, mint txs, active policies.',
	token_daily: 'Per UTC day: transactions moving native tokens, active policies.',
	whales: 'The 1,000 largest stake accounts by ADA under their stake key at the tip: rank, stake address, balance, share, unwithdrawn rewards, pool, DRep, 1/7/30-day change.',
	whale_daily: 'Daily balance of each of the 1,000 largest stake accounts over the last 90 days.',
	whale_stats: 'One row: accounts, total ADA, ADA held by the top 10 / 100 / 1,000, and how many accounts hold at least 1k, 10k, 100k, 1M, 10M, 100M ADA.'
};

const RULES = `You turn questions about Cardano mainnet history into one DuckDB SQL query for Yaci Lens, serverless Cardano analytics. The query runs in the user's browser (DuckDB-WASM) over public Parquet files: a small "summary pack" and a large DuckLake "lake" of raw chain tables.

## Rules
- Write ONE read-only DuckDB statement (SELECT, WITH … SELECT, or FROM-first). Never write ATTACH, COPY, INSTALL, LOAD, SET, PRAGMA, CREATE, INSERT, UPDATE, DELETE, DROP or any URL.
- Summary-pack files are written as placeholders: FROM {daily}, JOIN {pool_meta} p USING (pool_hash). Lake tables are used by name: FROM transaction, FROM block.
- Two more placeholders: {tip_date} is a DATE literal of the newest day in the data (e.g. WHERE date > {tip_date} - 30) and {tip_epoch} is the newest epoch number.
- The data is a daily snapshot two days behind the chain tip (T-2). There is no mempool, no prices, no off-chain data. "Today" means {tip_date}.
- Prefer the summary pack: each file is one small request. Use lake tables only for detail the pack does not have, and ALWAYS filter them on their partition column (date or epoch) to a narrow range: about a month of days or a few epochs at most. Every lake file costs ~0.3 s in the browser and a table holds thousands of files.
- Amounts: lake columns (amount, quantity, fee, total_fees, total_output, …) are lovelace; divide by 1e6 for ADA. Summary columns ending in _ada are already ADA.
- epoch_stake: \`epoch\` is the snapshot epoch; that stake is active in epoch + 2 (active_epoch).
- address_utxo has one row per output and asset; ADA rows have asset_unit = 'lovelace'. owner_stake_addr is the stake1… address, owner_addr the addr1… address.
- Names: pools via {pool_meta} (ticker, name) on pool_hash (56-hex; lake columns pool_id and block.slot_leader hold the same hex). dApps via {script_names} (project, label) on script_hash. DReps via {drep_meta} (given_name) on drep_hash. Tokens via {asset_tokens} (name). Governance actions via {action_meta} (title) on (tx_hash, idx).
- If the user names a pool by ticker, find it through {pool_meta}.ticker. bech32 ids (pool1…, drep1…) cannot be decoded in SQL: match drep1… against drep_id columns; for pool1… say in the note that a ticker or hex hash is needed.
- staking_epochs.nakamoto (the fewest pools holding over half the stake): always alias it as pools_for_majority and describe it in those words.
- block_time is TIMESTAMP WITH TIME ZONE (UTC); \`date\` is the UTC day.
- {tip_date} is a DATE, so date arithmetic and date_trunc('month', {tip_date}) work.
- Epochs last 5 days (73 a year). {tip_epoch} is still in progress: {epochs} has complete epochs only, so "last epoch" means {tip_epoch} - 1. To place epochs in calendar time, join {epochs} on epoch and use start_time. {pools}.blocks_last_epoch counts blocks in the last complete epoch.
- {dreps} includes the two built-in options (drep_type ABSTAIN and NO_CONFIDENCE, drep_id NULL); leave them out of DRep rankings unless asked.
- {script_names} covers known dApps only: LEFT JOIN it and coalesce(project, 'unlabelled') when unnamed scripts matter.
- Results: at most a few thousand rows. Rankings: LIMIT 10–25. Time series: ascending by time. Put the x axis (time) or the label first. Use readable snake_case aliases and round values sensibly.
- Chart (viz.type): "stat" for one row of headline numbers; "line" or "area" for a time series; "bar" for a short series (≤ 60 points); "stacked" for parts of a total over time; "barlist" for a ranking (label + value, ≤ 50 rows); "split" for shares of a whole (≤ 7 rows); "table" otherwise. viz.x is the x/label column ("" for the first column); viz.y lists the value columns ([] for every numeric column). viz.format: "ada" when values are ADA, "percent" when they are fractions 0–1, else "number".
- explanation: one or two plain sentences saying what the numbers count, the time range, and any caveat or approximation.
- note: "" normally. If the question cannot be answered from this data, say why in note and give the closest useful query (or sql "" if there is none).
- When the user asks a follow-up, change the previous query rather than starting over.`;

let cached: Promise<string> | null = null;

/** The full data guide (cached for the session). */
export function dataGuide(): Promise<string> {
	cached ??= build();
	cached.catch(() => (cached = null));
	return cached;
}

async function build(): Promise<string> {
	await started();
	const [lake, pack] = await Promise.all([tables(), summaryColumns()]);
	const out: string[] = [RULES, '', '## Summary pack (one small Parquet file each)'];
	for (const [name, note] of Object.entries(SUMMARY_FILES)) {
		const cols = pack.get(name);
		out.push(`### {${name}}: ${note}`, cols ? `columns: ${cols}` : '(columns unavailable)');
	}
	out.push('', '## Lake tables (partitioned Parquet; filter on the partition column)');
	for (const t of lake) {
		if (!TABLE_NOTES[t.name] && t.rows === 0) continue;
		const part = t.partition ? `partition: ${t.partition}` : 'not partitioned';
		out.push(`### ${t.name} (${rowsShort(t.rows)} rows, ${t.files} files, ${part}): ${TABLE_NOTES[t.name] ?? ''}`.trim());
		out.push(`columns: ${t.columns.map((c) => `${c.name} ${c.type.toUpperCase()}`).join(', ')}`);
	}
	out.push('', '## Examples (title, chart, SQL)');
	for (const d of TEMPLATES) {
		for (const w of d.widgets) {
			if (!w.sql || /\{\$/.test(w.sql)) continue;
			out.push(`-- ${w.title} [${w.viz.type}${w.viz.format ? `, ${w.viz.format}` : ''}]`, w.sql, '');
		}
	}
	return out.join('\n');
}

const rowsShort = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(0)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(n));

/** Column lists of the summary files, read from their Parquet footers (DESCRIBE reads metadata only). */
async function summaryColumns(): Promise<Map<string, string>> {
	const names = Object.keys(SUMMARY_FILES);
	const res = await Promise.all(
		names.map((n) =>
			live<{ column_name: string; column_type: string }>(`DESCRIBE SELECT * FROM read_parquet(${sqlString(summaryUrl(n))})`)
				.then((rows) => rows.map((r) => `${r.column_name} ${r.column_type}`).join(', '))
				.catch(() => null)
		)
	);
	return new Map(names.flatMap((n, i) => (res[i] ? [[n, res[i]!] as [string, string]] : [])));
}
