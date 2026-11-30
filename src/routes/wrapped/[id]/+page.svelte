<script lang="ts">
	import Gift from '@lucide/svelte/icons/gift';
	import Download from '@lucide/svelte/icons/download';
	import LinkIcon from '@lucide/svelte/icons/link';
	import Waypoints from '@lucide/svelte/icons/waypoints';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import { page } from '$app/state';
	import PageHeader from '$lib/ui/PageHeader.svelte';
	import ErrorBox from '$lib/ui/ErrorBox.svelte';
	import InfoTip from '$lib/ui/InfoTip.svelte';
	import Gate from '$lib/indexdb/Gate.svelte';
	import PoolName from '$lib/names/PoolName.svelte';
	import { Wrapped, YEAR, FEE_CAP, DAPP_CAP, TX_CAP, epochStart } from '$lib/wrapped/wrapped.svelte';
	import ShareCard from '$lib/wrapped/ShareCard.svelte';
	import { adaShort } from '$lib/flow/labels';
	import { shortAddr, slotTime } from '$lib/flow/outputs';
	import { svgToPng, download } from '$lib/flow/png';
	import { drepName, poolName, scriptName } from '$lib/names/names.svelte';
	import { poolKey } from '$lib/names/keys';
	import { lake } from '$lib/lake/lake.svelte';
	import { isoDay, int } from '$lib/cardano';
	import { copyText, toasts } from '$lib/ui/toast.svelte';

	/*
	 * Cardano Wrapped: a stake key's (or an address's) year on Cardano, computed in the browser. See
	 * $lib/wrapped/wrapped.svelte.ts for where each number comes from and the limits on very busy wallets.
	 */
	const id = $derived((page.params.id ?? '').split('?')[0].trim());
	const valid = $derived(/^(stake1|addr1)[0-9a-z]{50,}$/.test(id));
	let w = $state<Wrapped | null>(null);
	$effect(() => {
		if (!valid) return;
		const x = new Wrapped(id);
		w = x;
		x.run();
		return () => x.stop();
	});

	const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	const through = $derived(lake.tip ? isoDay(lake.tip.date) : '…');
	const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
	const time = (slot: number) => slotTime(slot).toISOString().slice(0, 10);
	const net = (r: { recv: number; sent: number }) => r.recv - r.sent;

	// dApps, grouped by project when the registry knows the script
	const projects = $derived.by(() => {
		const d = w?.dapps.data;
		if (!d) return [];
		const m = new Map<string, { name: string; txs: number; known: boolean; script: string }>();
		for (const [hash, n] of d.byScript) {
			const s = scriptName(hash);
			const key = s?.project ?? `script:${hash}`;
			const x = m.get(key) ?? m.set(key, { name: s?.project ?? `script ${hash.slice(0, 8)}…`, txs: 0, known: !!s, script: hash }).get(key)!;
			x.txs = Math.max(x.txs, n);
		}
		return [...m.values()].sort((a, b) => Number(b.known) - Number(a.known) || b.txs - a.txs);
	});
	const topKnown = $derived(projects.filter((p) => p.known).sort((a, b) => b.txs - a.txs));

	const drepLabel = $derived.by(() => {
		const g = w?.gov.data;
		if (!g?.drep) return null;
		if (/abstain/i.test(g.drep)) return 'Always abstain';
		if (/no.?confidence/i.test(g.drep)) return 'No confidence';
		return drepName(g.drep) ?? shortAddr(g.drep);
	});
	const poolLabel = (id: string | null) => {
		const p = poolName(id);
		return p?.ticker ?? p?.name ?? (id ? shortAddr(id) : '—');
	};

	// share card
	// charts: the bar under the pointer (or tapped)
	let rewardAt = $state<number | null>(null);
	let monthAt = $state<number | null>(null);
	const barAt = (e: PointerEvent, n: number) => {
		const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
		return Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n)));
	};
	const paidOn = (epoch: number) => epochStart(epoch + 2).toISOString().slice(0, 10);

	let showWho = $state(false);
	let card = $state<SVGSVGElement>();
	const tiles = $derived.by(() => {
		const st = w?.stats;
		const t: { label: string; value: string; sub?: string }[] = [];
		if (!st) return t;
		const s = w?.staking.data;
		if (!st.txs) {
			// A quiet year: no transactions, but the stake still earned and voted.
			if (s?.rewards) {
				t.push({ label: 'Staking rewards', value: `₳${adaShort(s.rewards)}`, sub: 'without lifting a finger' });
				t.push({ label: 'Epochs rewarded', value: int(s.byEpoch.length), sub: 'paid every 5 days' });
			}
			if (s?.pool) t.push({ label: 'Staked with', value: poolLabel(s.pool) });
			if (drepLabel) t.push(govTile());
			return t;
		}
		t.push({ label: 'Transactions', value: int(st.txs), sub: `on ${st.days} day${st.days === 1 ? '' : 's'}` });
		if (st.busiestDay) t.push({ label: 'Busiest day', value: dayLabel(st.busiestDay.day), sub: `${st.busiestDay.txs} transactions` });
		const f = w?.fees.data;
		if (f?.counted) t.push({ label: 'Fees paid', value: `₳${adaShort(f.total)}`, sub: f.capped ? `newest ${int(f.counted)} transactions` : `${int(f.counted)} transactions` });
		if (s && s.rewards) t.push({ label: 'Staking rewards', value: `₳${adaShort(s.rewards)}`, sub: s.pool ? `with ${poolLabel(s.pool)}` : undefined });
		if (topKnown.length) t.push({ label: 'Favourite dApp', value: topKnown[0].name, sub: `${topKnown[0].txs} transactions` });
		if (drepLabel) t.push(govTile());
		if (t.length < 6 && st.streak > 1) t.push({ label: 'Longest streak', value: `${st.streak} days`, sub: 'in a row' });
		if (t.length < 6) t.push({ label: 'Busiest month', value: MONTHS[st.busiestMonth], sub: `${st.months[st.busiestMonth]} transactions` });
		return t;
	});
	function govTile() {
		const g = w?.gov.data;
		const label = drepLabel ?? '';
		const auto = /abstain|confidence/i.test(g?.drep ?? '');
		const n = g ? g.votes.yes + g.votes.no + g.votes.abstain : 0;
		return { label: auto ? 'Governance vote' : 'DRep', value: label.length > 18 ? label.slice(0, 17) + '…' : label, sub: auto ? 'delegated vote' : `${n} vote${n === 1 ? '' : 's'} this year` };
	}
	const headline = $derived(
		w?.stats?.txs ? `${int(w.stats.txs)} transactions on Cardano` : w?.staking.data?.rewards ? `₳${adaShort(w.staking.data.rewards)} earned staking` : 'a quiet year on Cardano'
	);

	async function savePng() {
		if (!card) return;
		try {
			const blob = await svgToPng(card, 1200, 675, { background: '#1b1030', scale: 1.5 });
			download(blob, `cardano-wrapped-${YEAR}.png`);
		} catch (e) {
			toasts.show(e instanceof Error ? e.message : 'Export failed', 'error');
		}
	}
	const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
</script>

<svelte:head><title>Wrapped {YEAR} · Yaci Lens</title></svelte:head>

<PageHeader kind="Your year on Cardano · computed in your browser" title="Cardano Wrapped {YEAR}">
	{#snippet icon()}<Gift class="h-5 w-5" />{/snippet}
	{#snippet actions()}
		<InfoTip label="How Wrapped is computed">
			<p class="mb-1.5">Everything is worked out in your browser from public files (the published indexes and the daily data on data.bloxbean.org). The address you entered is not sent to any server.</p>
			<p class="mb-1.5">An addr1… address with a stake key counts the whole wallet (every address of that stake key). Data runs to {through} (two days behind the chain).</p>
			<p>For very busy wallets, fees are counted on the newest {int(FEE_CAP)} transactions that paid out, dApps on the newest {int(DAPP_CAP)}, and activity on the newest {int(TX_CAP)}; each card says when that happens.</p>
		</InfoTip>
	{/snippet}
</PageHeader>

<Gate>
	{#if !valid}
		<div class="y-panel p-6 text-sm text-muted">Not a stake1… or addr1… address. <a class="y-link" href="#/wrapped">Try again</a>.</div>
	{:else if w}
		{#if w.error}<ErrorBox message={w.error} retry={() => w?.run()} />{/if}
		<section class="relative mb-6 overflow-hidden rounded-3xl p-6 text-white sm:p-10" style="background: linear-gradient(135deg, #1b1030 0%, #2a1236 55%, #3a1a12 100%)" data-testid="wrapped-hero">
			<div class="pointer-events-none absolute -right-16 -top-24 h-80 w-80 rounded-full bg-[#ff7a3d] opacity-15 blur-2xl"></div>
			<div class="text-xs font-semibold uppercase tracking-[0.25em] text-[#ffb347]">Cardano Wrapped</div>
			<h1 class="mt-2 font-display text-4xl font-bold sm:text-6xl">
				<span class="bg-gradient-to-r from-[#ff7a3d] to-[#ffb347] bg-clip-text text-transparent">{YEAR}</span>
				{#if w.stats?.txs}<span class="block text-2xl font-semibold sm:inline sm:text-4xl"> · {int(w.stats.txs)} transactions</span>{:else if w.stats && w.staking.data?.rewards}<span class="block text-2xl font-semibold sm:inline sm:text-4xl"> · ₳{adaShort(w.staking.data.rewards)} in rewards</span>{/if}
			</h1>
			<p class="mt-3 font-mono text-sm text-[#c9bfd9]">{w.stake ? shortAddr(w.stake) : shortAddr(id)}{w.stake && id.startsWith('addr') ? ' (the whole wallet)' : ''}</p>
			<p class="mt-1 text-sm text-[#c9bfd9]">Data through {through} · nothing about this wallet leaves your browser</p>
			{#if w.activity.state === 'loading'}<p class="mt-4 animate-pulse text-sm text-[#ffb347]">Reading your year…</p>{/if}
		</section>

		{#if w.stats}
			{@const st = w.stats}
			{#if !st.txs}
				<div class="y-panel mb-5 p-5 text-sm text-muted" data-testid="quiet-year">
					No transactions in {YEAR} for this wallet (through {through}).{#if w.stake}{' '}Its stake kept working all the same:{/if}
				</div>
			{/if}
			<div class="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
				{#if st.txs}
				<!-- activity -->
				<section class="y-panel animate-fade-up p-6" data-testid="card-activity">
					<div class="y-label">Transactions</div>
					<div class="mt-1 font-display text-5xl font-bold">{int(st.txs)}{#if w.activity.data?.capped}+{/if}</div>
					<p class="mt-2 text-sm text-muted">on <b class="text-ink">{st.days}</b>{w.activity.data?.capped ? ' recent' : ''} different day{st.days === 1 ? '' : 's'}{#if st.streak > 1}, with a streak of <b class="text-ink">{st.streak} days</b> in a row{/if}.</p>
					{#if st.first}<p class="mt-1 text-xs text-faint">{w.activity.data?.capped ? 'Oldest counted' : 'First of the year'}: {time(st.first.slot)} · latest: {time(st.last!.slot)}{#if st.failed} · {st.failed} failed{/if}</p>{/if}
					{#if w.activity.data?.capped}<p class="mt-1 text-xs text-amber">A very busy wallet: counted its newest {int(TX_CAP)}.</p>{/if}
				</section>

				<!-- busiest -->
				<section class="y-panel animate-fade-up p-6" data-testid="card-busiest">
					<div class="y-label">Busiest day</div>
					{#if st.busiestDay}
						<div class="mt-1 font-display text-4xl font-bold">{dayLabel(st.busiestDay.day)}</div>
						<p class="mt-2 text-sm text-muted"><b class="text-ink">{st.busiestDay.txs}</b> transactions that day. Busiest month: <b class="text-ink">{MONTHS[st.busiestMonth]}</b>.</p>
					{/if}
					<svg
						viewBox="0 0 240 64"
						class="mt-4 w-full cursor-crosshair"
						role="img"
						aria-label="Transactions per month"
						onpointermove={(e) => (monthAt = barAt(e, 12))}
						onpointerdown={(e) => (monthAt = barAt(e, 12))}
						onpointerleave={(e) => e.pointerType === 'mouse' && (monthAt = null)}
						data-testid="months-chart"
					>
						{#each st.months as n, i (i)}
							{@const h = Math.max(n ? 3 : 1, (n / Math.max(1, ...st.months)) * 48)}
							<rect x={i * 20} y="0" width="20" height="54" rx="3" class={monthAt === i ? 'fill-brand/10' : 'fill-transparent'} />
							<rect x={i * 20 + 3} y={52 - h} width="14" height={h} rx="2" class="pointer-events-none {monthAt === i ? 'fill-brand' : monthAt != null ? 'fill-brand/20' : i === st.busiestMonth ? 'fill-brand' : 'fill-brand/30'}" />
							<text x={i * 20 + 10} y="63" text-anchor="middle" class="pointer-events-none {monthAt === i ? 'fill-ink' : 'fill-faint'}" font-size="7">{MONTHS[i][0]}</text>
						{/each}
					</svg>
					<p class="mt-1 min-h-4 text-xs tabular-nums {monthAt != null ? 'text-ink' : 'text-faint'}" data-testid="months-at">
						{#if monthAt != null}
							{@const mo = monthAt}
							<b>{MONTHS[mo]}</b>: {#if st.months[mo]}<b class="text-brand">{int(st.months[mo])}</b> transaction{st.months[mo] === 1 ? '' : 's'} on {st.monthDays[mo]} day{st.monthDays[mo] === 1 ? '' : 's'}{#if st.monthTop[mo] && st.monthDays[mo] > 1} · busiest {dayLabel(st.monthTop[mo]!.day)} ({st.monthTop[mo]!.txs}){/if}{:else}no transactions{/if}
						{:else}Transactions per month · hover or tap a bar{/if}
					</p>
				</section>

				<!-- money -->
				<section class="y-panel animate-fade-up p-6" data-testid="card-money">
					<div class="y-label">ADA in and out</div>
					<div class="mt-1 flex items-baseline gap-4">
						<div><div class="font-display text-3xl font-bold text-mint">+₳{adaShort(st.inflow)}</div><div class="text-xs text-muted">came in</div></div>
						<div><div class="font-display text-3xl font-bold text-danger">−₳{adaShort(st.outflow)}</div><div class="text-xs text-muted">went out</div></div>
					</div>
					<ul class="mt-3 space-y-1.5 text-sm">
						{#if st.biggestIn}<li class="flex items-center gap-2">Biggest in: <b class="text-mint">₳{adaShort(net(st.biggestIn))}</b> <span class="text-xs text-faint">{time(st.biggestIn.slot)}</span><a class="ml-auto inline-flex items-center gap-1 text-xs text-brand hover:underline" href="#/flow/{st.biggestIn.tx}"><Waypoints class="h-3 w-3" />where from</a></li>{/if}
						{#if st.biggestOut}<li class="flex items-center gap-2">Biggest out: <b class="text-danger">₳{adaShort(-net(st.biggestOut))}</b> <span class="text-xs text-faint">{time(st.biggestOut.slot)}</span><a class="ml-auto inline-flex items-center gap-1 text-xs text-brand hover:underline" href="#/flow/{st.biggestOut.tx}"><Waypoints class="h-3 w-3" />where to</a></li>{/if}
					</ul>
					<p class="mt-2 text-xs text-faint">Per transaction, what the wallet received minus what it paid (change back to itself cancels out).</p>
				</section>

				<!-- fees -->
				<section class="y-panel animate-fade-up p-6" data-testid="card-fees">
					<div class="y-label">Fees paid</div>
					{#if w.fees.data}
						{@const f = w.fees.data}
						<div class="mt-1 font-display text-5xl font-bold">₳{adaShort(f.total)}</div>
						<p class="mt-2 text-sm text-muted">
							on {int(f.counted)} transaction{f.counted === 1 ? '' : 's'} it paid from{#if f.counted} · ₳{(f.total / f.counted / 1e6).toFixed(2)} on average{/if}.
						</p>
						{#if f.max}<p class="mt-1 text-xs text-faint">Most expensive: ₳{(f.max.fee / 1e6).toFixed(2)} · <a class="text-brand hover:underline" href="#/transactions/{f.max.tx}">{f.max.tx.slice(0, 10)}…</a></p>{/if}
						{#if !f.done}<div class="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2"><div class="h-full bg-brand transition-all" style="width: {pct(f.counted, Math.min(f.of, FEE_CAP))}%"></div></div><p class="mt-1 text-xs text-muted">Adding up… {int(f.counted)} / {int(Math.min(f.of, FEE_CAP))}</p>{/if}
						{#if f.capped && f.done}<p class="mt-1 text-xs text-amber">Counted on its newest {int(FEE_CAP)} of {int(f.of)}.</p>{/if}
					{:else if w.fees.state === 'error'}<p class="mt-2 text-sm text-danger">{w.fees.error}</p>{/if}
				</section>

				<!-- dApps -->
				<section class="y-panel animate-fade-up p-6" data-testid="card-dapps">
					<div class="y-label">dApps you used</div>
					{#if w.dapps.data}
						{@const d = w.dapps.data}
						{#if topKnown.length}
							<div class="mt-1 font-display text-3xl font-bold text-violet">{topKnown[0].name}</div>
							<ol class="mt-3 space-y-1 text-sm">
								{#each topKnown.slice(0, 5) as p, i (p.name)}
									<li class="flex items-center gap-2"><span class="w-4 text-faint">{i + 1}</span><a class="hover:text-brand" href="#/scripts/{p.script}">{p.name}</a><span class="ml-auto text-xs text-muted">{p.txs} tx</span></li>
								{/each}
							</ol>
						{:else if d.done}
							<p class="mt-2 text-sm text-muted">{d.scriptTxs ? 'Smart contracts ran, but none with a known dApp name.' : 'No smart contracts in its transactions this year.'}</p>
						{/if}
						<p class="mt-2 text-xs text-faint">{int(d.scriptTxs)} of its transactions ran smart contracts{projects.length > topKnown.length ? ` · ${projects.length - topKnown.length} unlabelled script${projects.length - topKnown.length === 1 ? '' : 's'}` : ''}.</p>
						{#if !d.done}<div class="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2"><div class="h-full bg-violet transition-all" style="width: {pct(d.checked, Math.min(d.of, DAPP_CAP))}%"></div></div><p class="mt-1 text-xs text-muted">Checking transactions… {int(d.checked)} / {int(Math.min(d.of, DAPP_CAP))}</p>{/if}
						{#if d.capped && d.done}<p class="mt-1 text-xs text-amber">Checked its newest {int(DAPP_CAP)} transactions.</p>{/if}
					{:else if w.dapps.state === 'error'}<p class="mt-2 text-sm text-danger">{w.dapps.error}</p>{/if}
				</section>

				{/if}

				<!-- staking -->
				<section class="y-panel animate-fade-up p-6" data-testid="card-staking">
					<div class="y-label">Staking</div>
					{#if w.staking.state === 'none'}
						<p class="mt-2 text-sm text-muted">This address has no stake key, so it can't stake.</p>
					{:else if w.staking.data}
						{@const s = w.staking.data}
						<div class="mt-1 font-display text-5xl font-bold">₳{adaShort(s.rewards)}</div>
						<p class="mt-2 text-sm text-muted">
							earned in rewards{#if s.pool}{' with '}<PoolName hash={poolKey(s.pool) ?? s.pool} />{:else}{s.rewards ? '' : ' — not delegated to a pool'}{/if}.
						</p>
						{#if s.moves.length}<p class="mt-1 text-xs text-faint">Changed pool {s.moves.length} time{s.moves.length === 1 ? '' : 's'} this year{#if s.poolAtStart}, starting with {poolLabel(s.poolAtStart)}{/if}.</p>{/if}
						{#if s.withdrawals}<p class="mt-1 text-xs text-faint">Withdrew ₳{adaShort(s.withdrawn)} in {s.withdrawals} withdrawal{s.withdrawals === 1 ? '' : 's'}.</p>{/if}
						{#if s.byEpoch.length > 1}
							{@const max = Math.max(...s.byEpoch.map((r) => r.lovelace))}
							{@const hit = rewardAt != null ? s.byEpoch[rewardAt] : null}
							<svg
								viewBox="0 0 {s.byEpoch.length * 6} 40"
								preserveAspectRatio="none"
								class="mt-3 h-12 w-full cursor-crosshair"
								role="img"
								aria-label="Rewards per epoch"
								onpointermove={(e) => (rewardAt = barAt(e, s.byEpoch.length))}
								onpointerdown={(e) => (rewardAt = barAt(e, s.byEpoch.length))}
								onpointerleave={(e) => e.pointerType === 'mouse' && (rewardAt = null)}
								data-testid="rewards-chart"
							>
								{#each s.byEpoch as r, i (r.epoch)}
									{@const h = Math.max(1, (r.lovelace / max) * 38)}
									<!-- a full-height strip per epoch: the hovered one is highlighted -->
									<rect x={i * 6} y="0" width="6" height="40" class={rewardAt === i ? 'fill-mint/10' : 'fill-transparent'} />
									<rect x={i * 6 + 1} y={40 - h} width="4" height={h} class="pointer-events-none {rewardAt === i ? 'fill-mint' : rewardAt == null ? 'fill-mint/70' : 'fill-mint/35'}" />
								{/each}
							</svg>
							<p class="mt-1 h-4 text-xs tabular-nums {hit ? 'text-ink' : 'text-faint'}" data-testid="rewards-at">
								{#if hit}Epoch {hit.epoch}: <b class="text-mint">₳{adaShort(hit.lovelace)}</b> · paid {paidOn(hit.epoch)}{:else}Rewards per epoch · hover or tap a bar{/if}
							</p>
						{/if}
					{:else if w.staking.state === 'error'}<p class="mt-2 text-sm text-danger">{w.staking.error}</p>{:else}<p class="mt-2 animate-pulse text-sm text-muted">Loading…</p>{/if}
				</section>

				<!-- governance -->
				<section class="y-panel animate-fade-up p-6" data-testid="card-gov">
					<div class="y-label">Your voice in governance</div>
					{#if w.gov.state === 'none'}
						<p class="mt-2 text-sm text-muted">Delegating votes needs a stake key.</p>
					{:else if w.gov.data}
						{@const g = w.gov.data}
						{#if drepLabel}
							<div class="mt-1 font-display text-3xl font-bold text-blue">{drepLabel}</div>
							<p class="mt-2 text-sm text-muted">
								{#if /abstain|confidence/i.test(g.drep ?? '')}is how this wallet's stake votes.{:else}represents this wallet{g.changed ? ' (chosen this year)' : ''}. This year they voted:{/if}
							</p>
							{#if !/abstain|confidence/i.test(g.drep ?? '')}
								{@const total = g.votes.yes + g.votes.no + g.votes.abstain}
								{#if total}
									<div class="mt-3 flex h-3 overflow-hidden rounded-full">
										<div class="bg-mint" style="width: {pct(g.votes.yes, total)}%" title="Yes"></div>
										<div class="bg-danger" style="width: {pct(g.votes.no, total)}%" title="No"></div>
										<div class="bg-faint" style="width: {pct(g.votes.abstain, total)}%" title="Abstain"></div>
									</div>
									<p class="mt-1.5 text-xs text-muted">{g.votes.yes} yes · {g.votes.no} no · {g.votes.abstain} abstain</p>
								{:else}<p class="mt-1 text-xs text-faint">No votes this year.</p>{/if}
								<a class="mt-2 inline-block text-xs text-brand hover:underline" href="#/governance/dreps/{g.drep}">DRep page →</a>
							{/if}
						{:else}
							<p class="mt-2 text-sm text-muted">No DRep chosen yet. Delegating your vote lets your ADA count in Cardano's governance.</p>
						{/if}
					{:else if w.gov.state === 'error'}<p class="mt-2 text-sm text-danger">{w.gov.error}</p>{:else}<p class="mt-2 animate-pulse text-sm text-muted">Loading…</p>{/if}
				</section>
			</div>

			<!-- share -->
			{#if tiles.length}
			<section class="mt-8" data-testid="share">
				<div class="mb-3 flex flex-wrap items-center gap-2">
					<h2 class="mr-auto text-lg font-semibold">Share your year</h2>
					<button class="y-btn h-9" onclick={() => (showWho = !showWho)} data-testid="toggle-who">
						{#if showWho}<EyeOff class="h-4 w-4" />Hide address{:else}<Eye class="h-4 w-4" />Show address{/if}
					</button>
					<button class="y-btn h-9" onclick={() => copyText(`${location.origin}${location.pathname}#/wrapped/${id}`, 'Link copied')}><LinkIcon class="h-4 w-4" />Copy link</button>
					<button class="y-btn y-btn-primary h-9" onclick={savePng} data-testid="save-png"><Download class="h-4 w-4" />Download image</button>
				</div>
				<div class="max-w-3xl">
					<ShareCard bind:svg={card} year={YEAR} who={showWho ? shortAddr(w.stake ?? id) : null} {through} {headline} {tiles} />
				</div>
				<p class="mt-2 text-xs text-faint">The image shows totals only; your address appears only if you choose to show it. A link to this page shows the same year to anyone who opens it (the data is public).</p>
			</section>
			{/if}
		{/if}
	{/if}
</Gate>
