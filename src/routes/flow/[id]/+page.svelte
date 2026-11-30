<script lang="ts">
	import Waypoints from '@lucide/svelte/icons/waypoints';
	import Play from '@lucide/svelte/icons/play';
	import Pause from '@lucide/svelte/icons/pause';
	import Download from '@lucide/svelte/icons/download';
	import LinkIcon from '@lucide/svelte/icons/link';
	import Route from '@lucide/svelte/icons/route';
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import PageHeader from '$lib/ui/PageHeader.svelte';
	import Panel from '$lib/ui/Panel.svelte';
	import ErrorBox from '$lib/ui/ErrorBox.svelte';
	import Badge from '$lib/ui/Badge.svelte';
	import Gate from '$lib/indexdb/Gate.svelte';
	import Cost from '$lib/indexdb/Cost.svelte';
	import type { Activity } from '$lib/indexdb/service';
	import { Flow, decodeShare, encodeShare, svc } from '$lib/flow/flow.svelte';
	import TxView from '$lib/flow/TxView.svelte';
	import WalletView from '$lib/flow/WalletView.svelte';
	import TxPanel from '$lib/flow/TxPanel.svelte';
	import type { WNode } from '$lib/flow/wallets';
	import { findPath, parseTarget } from '$lib/flow/path';
	import { ownerOf, shortAddr, slotTime } from '$lib/flow/outputs';
	import { adaShort, ownerFlowHref, ownerHref, ownerLabel } from '$lib/flow/labels';
	import { svgToPng, download } from '$lib/flow/png';
	import { hashParam, hashWith } from '$lib/lake/links';
	import { lake } from '$lib/lake/lake.svelte';
	import { copyText, toasts } from '$lib/ui/toast.svelte';
	import { stakeAddressOf } from '$lib/bech32';
	import { isoDay } from '$lib/cardano';
	import InfoTip from '$lib/ui/InfoTip.svelte';
	import type { Held } from '$lib/flow/flow.svelte';

	/*
	 * Follow the money: start from a transaction, an address or a stake address, and follow where ADA came from and
	 * where it went, as a graph of transactions or as flows between wallets. See $lib/flow for how it is built.
	 */
	const flow = new Flow();
	const HEX64 = /^[0-9a-f]{64}$/;

	const id = $derived((page.params.id ?? '').split('?')[0]);
	const kind = $derived(HEX64.test(id.toLowerCase()) ? 'tx' : /^stake1/.test(id) ? 'stake' : /^(addr1|Ae2|DdzFF)/.test(id) ? 'address' : null);

	let view = $state<'tx' | 'wallet'>('tx');
	let hops = $state(2);
	let activity = $state<Activity[] | null>(null);
	let activityError = $state<string | null>(null);
	let picked = $state<WNode | null>(null);

	function focusKey(k: string, s: string): string {
		if (k === 'stake') return s;
		return ownerOf({ address: s, stake: stakeAddressOf(s) }).key;
	}

	/*
	 * Where an address view starts:
	 *  - move:    the transaction with the biggest net movement among its 25 most recent (default)
	 *  - latest:  its most recent transaction
	 *  - balance: its current balance: the transactions that created its unspent outputs at the snapshot. The
	 *             UTxO-set index lists an address's outputs newest first, so "newest" reads one small page whatever
	 *             the address's size; "largest" reads at most SCAN outputs and picks the biggest among those.
	 */
	type StartMode = 'move' | 'latest' | 'balance';
	const SEEDS = 12;
	const SCAN = 500;
	let startMode = $state<StartMode>('move');
	let sortLargest = $state(false);
	let bal = $state<{ cursor: string | null; scanned: number; capped: boolean; loading: boolean; empty: boolean } | null>(null);

	async function loadBalance(s: string, more = false) {
		const x = await svc();
		if (!more) bal = { cursor: null, scanned: 0, capped: false, loading: true, empty: false };
		else if (bal) bal = { ...bal, loading: true };
		try {
			let held: Held[] = [];
			if (sortLargest && !more) {
				let cursor: string | null = null;
				const all: Held[] = [];
				do {
					const r = await x.getUtxos(s, cursor, 100);
					all.push(...r.data.rows.map((u) => ({ tx: u.tx, idx: u.idx, lovelace: u.lovelace })));
					cursor = r.data.cursor;
				} while (cursor && all.length < SCAN);
				held = all.sort((a, b) => (b.lovelace ?? 0) - (a.lovelace ?? 0)).slice(0, SEEDS);
				bal = { cursor: null, scanned: all.length, capped: !!cursor, loading: false, empty: !all.length };
			} else {
				const r = await x.getUtxos(s, more ? (bal?.cursor ?? null) : null, SEEDS);
				held = r.data.rows.map((u) => ({ tx: u.tx, idx: u.idx, lovelace: u.lovelace }));
				bal = { cursor: r.data.cursor, scanned: (bal?.scanned ?? 0) + held.length, capped: false, loading: false, empty: !more && !held.length };
			}
			if (more) await flow.addBalance(held);
			else if (held.length) await flow.startBalance(held);
			else flow.reset('');
		} catch (e) {
			activityError = e instanceof Error ? e.message : String(e);
			if (bal) bal = { ...bal, loading: false };
		}
	}

	async function startAddress(k: 'address' | 'stake', s: string, rootTx: string | null, share: ReturnType<typeof decodeShare>) {
		activity = null;
		activityError = null;
		bal = null;
		flow.focus = focusKey(k, s);
		try {
			const x = await svc();
			const rowsP =
				k === 'stake'
					? (() => {
							const cred = x.stakeCredential(s);
							if (!cred) throw new Error('Not a stake address');
							return x.getStakeActivity(cred, null, 25);
						})()
					: x.getAddressActivity(s, null, 25);
			if (share) {
				activity = (await rowsP).data.rows;
				return flow.replay(share);
			}
			if (startMode === 'balance') {
				rowsP.then((r) => (activity = r.data.rows)).catch((e) => (activityError = String(e?.message ?? e)));
				return loadBalance(s);
			}
			const rows = (await rowsP).data.rows;
			activity = rows;
			const best =
				rootTx && rows.some((r) => r.tx === rootTx)
					? rootTx
					: startMode === 'latest'
						? rows[0]?.tx
						: [...rows].sort((a, b) => Math.abs(b.recv - b.sent) - Math.abs(a.recv - a.sent))[0]?.tx;
			if (best) await flow.start(best);
		} catch (e) {
			activityError = e instanceof Error ? e.message : String(e);
		}
	}

	function setStart(m: StartMode, largest = sortLargest) {
		startMode = m;
		sortLargest = largest;
		playT = null;
		replaceState(hashWith({ start: m === 'move' ? null : m, sort: m === 'balance' && largest ? 'largest' : null, tx: null, s: null }), {});
		if (kind === 'address' || kind === 'stake') startAddress(kind, id, null, null);
	}

	$effect(() => {
		const s = id;
		const k = kind;
		untrack(() => {
			picked = null;
			playT = null;
			const share = decodeShare(hashParam('s'));
			const st = hashParam('start');
			startMode = st === 'balance' || st === 'latest' ? st : 'move';
			sortLargest = hashParam('sort') === 'largest';
			view = (share?.v ?? hashParam('v')) === 'wallet' ? 'wallet' : 'tx';
			if (k === 'tx') {
				flow.focus = null;
				activity = null;
				if (share) flow.replay(share);
				else flow.start(s.toLowerCase());
			} else if (k === 'address' || k === 'stake') startAddress(k, s, hashParam('tx'), share);
		});
	});

	function setView(v: 'tx' | 'wallet') {
		view = v;
		replaceState(hashWith({ v: v === 'wallet' ? 'wallet' : null, s: null }), {});
	}
	function chooseRoot(tx: string) {
		playT = null;
		bal = null;
		if (startMode === 'balance') startMode = 'move';
		flow.start(tx);
		replaceState(hashWith({ tx, s: null, start: null, sort: null }), {});
	}

	// ---- playback ---------------------------------------------------------------------------------------------------
	let playT = $state<number | null>(null);
	let playing = $state(false);
	let timer: ReturnType<typeof setInterval> | null = null;
	const slots = $derived([...new Set([...flow.nodes.values()].map((n) => n.tx?.slot).filter((x): x is number => x != null))].sort((a, b) => a - b));
	const pi = $derived(playT == null ? slots.length - 1 : Math.max(0, slots.findIndex((x) => x >= playT!)));
	function stop() {
		playing = false;
		if (timer) clearInterval(timer);
		timer = null;
	}
	function play() {
		if (playing) return stop();
		if (slots.length < 2) return;
		playing = true;
		let i = playT == null || pi >= slots.length - 1 ? 0 : pi;
		playT = slots[i];
		timer = setInterval(
			() => {
				i++;
				if (i >= slots.length) {
					stop();
					return;
				}
				playT = slots[i];
			},
			Math.min(900, Math.max(160, 9000 / slots.length))
		);
	}
	$effect(() => () => stop());

	// ---- find a path ------------------------------------------------------------------------------------------------
	let target = $state('');
	let finding = $state(false);
	let findMsg = $state<{ ok: boolean; text: string } | null>(null);
	let progress = $state('');
	let signal = { cancelled: false };
	async function find() {
		const t = parseTarget(target);
		const from = flow.selected ?? flow.root;
		if (!t || !from) {
			findMsg = { ok: false, text: 'Enter a transaction hash, an addr1… address or a stake1… address.' };
			return;
		}
		finding = true;
		findMsg = null;
		signal = { cancelled: false };
		try {
			const chain = await findPath(flow, from, t, { signal, onProgress: (p) => (progress = `${p.lookups} lookups · depth ${p.depth}`) });
			if (chain) {
				await flow.addPath(chain);
				findMsg = { ok: true, text: `Found a path: ${chain.length - 1} hop${chain.length === 2 ? '' : 's'} from ${from.slice(0, 8)}… (highlighted).` };
			} else if (!signal.cancelled) findMsg = { ok: false, text: 'No path found among the largest flows within 8 hops. Money can still be linked through smaller flows or more hops.' };
		} catch (e) {
			findMsg = { ok: false, text: e instanceof Error ? e.message : String(e) };
		} finally {
			finding = false;
			progress = '';
		}
	}

	// ---- share and export ------------------------------------------------------------------------------------------
	let svgEl = $state<SVGSVGElement>();
	let size = $state({ width: 0, height: 0 });
	function shareLink() {
		const s = encodeShare(flow.share(view));
		const url = `${location.origin}${location.pathname}#/flow/${id}?s=${s}`;
		copyText(url, 'Link copied: it rebuilds this graph');
	}
	async function exportPng() {
		if (!svgEl || !size.width) return;
		try {
			const bg = getComputedStyle(document.body).backgroundColor || '#ffffff';
			const title = `Yaci Lens · Follow the money · ${kind === 'tx' ? `tx ${id.slice(0, 10)}…` : shortAddr(id)}${lake.tip ? ` · data to ${isoDay(lake.tip.date)}` : ''} · lens.yaci.xyz`;
			const blob = await svgToPng(svgEl, size.width, size.height, { background: bg, title });
			download(blob, `follow-the-money-${(kind === 'tx' ? id : flow.root).slice(0, 10)}.png`);
		} catch (e) {
			toasts.show(e instanceof Error ? e.message : 'Export failed', 'error');
		}
	}
	const time = (slot: number) => slotTime(slot).toISOString().slice(0, 16).replace('T', ' ');
</script>

<svelte:head><title>Follow the money · Yaci Lens</title></svelte:head>

<PageHeader kind="Indexed lookups · T-2 snapshot" title="Follow the money">
	{#snippet icon()}<Waypoints class="h-5 w-5" />{/snippet}
	{#snippet actions()}
		<div class="flex rounded-xl border border-line p-0.5 text-sm" role="tablist" aria-label="View">
			<button role="tab" aria-selected={view === 'tx'} class="rounded-lg px-3 py-1.5 {view === 'tx' ? 'bg-brand/10 font-semibold text-brand' : 'text-muted'}" onclick={() => setView('tx')} data-testid="view-tx">Transactions</button>
			<button role="tab" aria-selected={view === 'wallet'} class="rounded-lg px-3 py-1.5 {view === 'wallet' ? 'bg-brand/10 font-semibold text-brand' : 'text-muted'}" onclick={() => setView('wallet')} data-testid="view-wallet">Wallets</button>
		</div>
		<InfoTip label="How this page works">
			<p class="mb-1.5">Everything runs in your browser: who spent which output comes from the published SQLite index, who received each output from the daily Parquet data (T-2 snapshot). No server builds the graph.</p>
			<p class="mb-1.5"><b class="text-ink">Transactions</b> shows each transaction and the outputs linking them; <b class="text-ink">Wallets</b> shows the same ADA moving between owners.</p>
			<p>It grows a few transactions at a time (the largest flows first), so a busy address or dApp never loads everything at once.</p>
		</InfoTip>
		<button class="y-btn h-9" onclick={shareLink} title="Copy a link that rebuilds this graph" data-testid="share"><LinkIcon class="h-4 w-4" />Share</button>
		<button class="y-btn h-9" onclick={exportPng} title="Download the graph as an image" data-testid="png"><Download class="h-4 w-4" />PNG</button>
	{/snippet}
</PageHeader>

<Gate>
	{#if !kind}
		<div class="y-panel p-6 text-sm text-muted">Not a transaction hash, address or stake address. <a class="y-link" href="#/flow">Start again</a>.</div>
	{:else}
		{#if kind !== 'tx'}
			<div class="mb-2 flex flex-wrap items-center gap-2 text-sm">
				<Badge tone="warn">focus</Badge>
				<a class="font-mono text-xs hover:text-brand" href="#/x/address/{id}" title={id}>{shortAddr(id)}</a>
				<span class="text-muted">— outlined in amber wherever it pays or receives.</span>
			</div>
			<div class="mb-3 flex flex-wrap items-center gap-2 text-xs" data-testid="start-mode">
				<span class="text-muted">Start from:</span>
				<div class="flex rounded-lg border border-line p-0.5">
					{#each [['move', 'Biggest recent move'], ['latest', 'Latest transaction'], ['balance', 'Current balance']] as [m, label] (m)}
						<button class="rounded-md px-2.5 py-1 {startMode === m ? 'bg-brand/10 font-semibold text-brand' : 'text-muted hover:text-ink'}" onclick={() => setStart(m as StartMode)} data-testid="start-{m}">{label}</button>
					{/each}
				</div>
				{#if startMode === 'balance'}
					<div class="flex rounded-lg border border-line p-0.5">
						<button class="rounded-md px-2.5 py-1 {!sortLargest ? 'bg-surface-2 font-semibold text-ink' : 'text-muted hover:text-ink'}" onclick={() => setStart('balance', false)}>newest first</button>
						<button class="rounded-md px-2.5 py-1 {sortLargest ? 'bg-surface-2 font-semibold text-ink' : 'text-muted hover:text-ink'}" onclick={() => setStart('balance', true)} data-testid="sort-largest">largest first</button>
					</div>
				{/if}
				<InfoTip label="How the starting point is chosen">
					<p class="mb-1.5"><b class="text-ink">Biggest recent move</b>: of the address's 25 most recent transactions, the one where the most ADA came in or went out.</p>
					<p class="mb-1.5"><b class="text-ink">Latest transaction</b>: its most recent one.</p>
					<p class="mb-1.5"><b class="text-ink">Current balance</b>: the ADA it still holds at the snapshot (its unspent outputs), and where that came from. Outputs are read newest first, {SEEDS} at a time, so this stays fast even for addresses with many thousands of outputs.</p>
					<p><b class="text-ink">Largest first</b> looks at up to the newest {SCAN} outputs and shows the {SEEDS} biggest of those; on very busy addresses, older outputs are not included.</p>
				</InfoTip>
			</div>
			{#if startMode === 'balance' && bal}
				<div class="mb-3 rounded-xl border border-amber/30 bg-amber/5 px-3 py-2 text-xs text-muted" data-testid="balance-status">
					{#if bal.loading && !flow.balance}
						Reading its unspent outputs…
					{:else if bal.empty}
						No unspent outputs at the snapshot: this address holds no ADA now.
					{:else if sortLargest}
						The {flow.balance?.length ?? 0} largest unspent outputs among the {bal.capped ? `newest ${bal.scanned}` : `${bal.scanned} it holds`}{bal.capped ? ' (it has more; older ones are not included)' : ''}, and where they came from.
					{:else}
						The {flow.balance?.length ?? 0} newest unspent outputs and where they came from.
						{#if bal.cursor}
							<button class="ml-1 text-brand hover:underline disabled:text-faint" disabled={bal.loading} onclick={() => loadBalance(id, true)} data-testid="balance-more">{bal.loading ? 'loading…' : `+ ${SEEDS} older`}</button>
						{:else}
							That's all of them.
						{/if}
					{/if}
				</div>
			{/if}
		{/if}
		{#if activityError}<ErrorBox message={activityError} />{/if}
		{#if flow.error}<ErrorBox message={flow.error} retry={() => flow.start(flow.root)} />{/if}

		<div class="mb-3 flex flex-wrap items-center gap-2 text-xs" data-testid="flow-controls">
			<span class="text-muted">From the selected transaction:</span>
			<button class="y-btn h-8 text-xs" disabled={flow.tracing || !flow.selected} onclick={() => flow.trace(flow.selected!, 'back', hops)} data-testid="trace-back">← Where it came from</button>
			<button class="y-btn h-8 text-xs" disabled={flow.tracing || !flow.selected} onclick={() => flow.trace(flow.selected!, 'forward', hops)} data-testid="trace-forward">Where it went →</button>
			<label class="flex items-center gap-1 text-muted">hops <select class="rounded-md border border-line bg-surface px-1 py-0.5" bind:value={hops}>{#each [1, 2, 3, 4] as h (h)}<option value={h}>{h}</option>{/each}</select></label>
			<label class="flex items-center gap-1 text-muted">hide below <input type="number" min="0" step="10" class="w-20 rounded-md border border-line bg-surface px-1.5 py-0.5" bind:value={flow.minAda} /> ADA</label>
			<label class="flex items-center gap-1 text-muted" title="Don't follow outputs that went back to the transaction's own senders"><input type="checkbox" bind:checked={flow.hideChange} /> hide change</label>
			<InfoTip label="How tracing works">
				<p class="mb-1.5">Each step follows outputs to the transactions that spent them (<b class="text-ink">where it went</b>) or inputs back to the transactions that created them (<b class="text-ink">where it came from</b>), from the published index, in your browser.</p>
				<p class="mb-1.5">To stay readable and fast, every step takes the <b class="text-ink">12 largest</b> flows of each transaction; "+N" boxes stand for the rest (click to show more). The graph stops at 200 transactions.</p>
				<p><b class="text-ink">Change</b> is money going back to the transaction's own senders. With "hide change" on, it is drawn dashed and not followed. For a DEX pool, the pool's own output counts as change: turn it off to follow the pool.</p>
			</InfoTip>
			{#if flow.tracing}<span class="text-brand">tracing…</span>{/if}
			<span class="ml-auto flex items-center gap-2 text-muted">{flow.nodes.size} transactions · <Cost cost={flow.total} /></span>
		</div>

		{#if view === 'tx'}
			<TxView {flow} {playT} bind:svg={svgEl} bind:size />
		{:else}
			<WalletView {flow} {playT} bind:svg={svgEl} bind:size bind:picked />
		{/if}

		<div class="mb-6 mt-3 flex flex-wrap items-center gap-3 text-xs" data-testid="playback">
			<button class="y-btn h-8 text-xs" onclick={play} disabled={slots.length < 2} data-testid="play">
				{#if playing}<Pause class="h-3.5 w-3.5" />Pause{:else}<Play class="h-3.5 w-3.5" />Play the flow{/if}
			</button>
			<input
				type="range"
				min="0"
				max={Math.max(0, slots.length - 1)}
				value={pi}
				class="w-64 accent-[rgb(var(--c-brand))]"
				aria-label="Time"
				oninput={(e) => {
					stop();
					playT = slots[Number((e.currentTarget as HTMLInputElement).value)] ?? null;
				}}
			/>
			<span class="tabular-nums text-muted">{playT != null ? `${time(playT)} UTC` : slots.length ? `${time(slots[0])} → ${time(slots[slots.length - 1])} UTC` : ''}</span>
			{#if playT != null}<button class="text-brand hover:underline" onclick={() => (stop(), (playT = null))}>show all</button>{/if}
			<InfoTip label="About playback">Replays the transactions in this graph in time order: each one appears (and its arrows light up) when it was made on chain. Only what is in the graph is replayed.</InfoTip>
		</div>

		<div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
			<div class="min-w-0 space-y-6">
				{#if view === 'wallet' && picked}
					{@const lb = ownerLabel(picked.owner)}
					<Panel title={lb.text} sub={picked.owner.kind === 'script' ? 'script (dApp contract)' : picked.owner.kind === 'wallet' ? 'wallet: all addresses of one stake key' : 'address'}>
						{#snippet actions()}
							<a class="y-btn h-8 text-xs" href={ownerHref(picked!.owner)}>Address page</a>
							<a class="y-btn h-8 text-xs" href={ownerFlowHref(picked!.owner)}>Follow this wallet</a>
						{/snippet}
						<p class="text-sm text-muted">
							In this graph: received ₳{adaShort(picked.inflow)}, sent ₳{adaShort(picked.outflow)}. {lb.title}
						</p>
					</Panel>
				{/if}
				<TxPanel {flow} />
			</div>
			<div class="space-y-6">
				<Panel title="Find a path" sub="Does money from the selected transaction reach…">
					{#snippet icon()}<Route class="h-4 w-4" />{/snippet}
					{#snippet actions()}
						<InfoTip label="How path finding works">
							<p class="mb-1.5">Searches forward from the selected transaction (who spent its outputs) and backward from the target (a transaction, or the newest 40 transactions that paid the address) until the two meet.</p>
							<p class="mb-1.5">It follows only the <b class="text-ink">6 largest flows</b> of each transaction, up to <b class="text-ink">8 hops</b> and about 300 lookups, so it is quick but not exhaustive.</p>
							<p>"No path found" means none within those limits, not that the money never got there.</p>
						</InfoTip>
					{/snippet}
					<form
						class="flex gap-2"
						onsubmit={(e) => {
							e.preventDefault();
							find();
						}}
					>
						<input class="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs" placeholder="tx hash, addr1… or stake1…" bind:value={target} data-testid="path-target" />
						{#if finding}
							<button type="button" class="y-btn h-8 text-xs" onclick={() => (signal.cancelled = true)}>Stop</button>
						{:else}
							<button class="y-btn y-btn-primary h-8 text-xs" data-testid="path-find">Find</button>
						{/if}
					</form>
					<p class="mt-2 text-xs text-muted">
						{#if finding}Searching the largest flows… {progress}{:else if findMsg}<span class={findMsg.ok ? 'text-mint' : 'text-amber'} data-testid="path-result">{findMsg.text}</span>{:else}Searches from both ends at once.{/if}
					</p>
				</Panel>

				{#if kind !== 'tx'}
					<Panel title="Recent transactions" sub="of {shortAddr(id)} — newest first" flush>
						{#if !activity}
							<div class="p-4 text-sm text-muted">{activityError ? '' : 'Loading…'}</div>
						{:else if !activity.length}
							<div class="p-4 text-sm text-muted">No transactions found.</div>
						{:else}
							<ul class="max-h-[420px] divide-y divide-line overflow-y-auto text-xs" data-testid="activity">
								{#each activity as a (a.tx)}
									<li class="flex items-center gap-2 px-4 py-2 {a.tx === flow.root ? 'bg-brand/5' : ''}">
										<span class="w-28 shrink-0 tabular-nums text-muted">{time(a.slot)}</span>
										<span class="font-mono">{a.tx.slice(0, 8)}…</span>
										<span class="ml-auto shrink-0 tabular-nums">{#if a.recv}<span class="text-mint">+₳{adaShort(a.recv)}</span>{/if} {#if a.sent}<span class="text-danger">−₳{adaShort(a.sent)}</span>{/if}</span>
										<button class="shrink-0 {a.tx === flow.root ? 'text-faint' : 'text-brand hover:underline'}" disabled={a.tx === flow.root} onclick={() => chooseRoot(a.tx)}>{a.tx === flow.root ? 'shown' : 'start'}</button>
									</li>
								{/each}
							</ul>
						{/if}
					</Panel>
				{/if}

				<Panel title="How to read it">
					<ul class="list-disc space-y-1.5 pl-4 text-xs text-muted">
						<li><b class="text-ink">Transactions</b>: each box is a transaction; an arrow is an output and the transaction that spent it, thicker for more ADA. Click a box to load and expand it; "+N" shows more.</li>
						<li><b class="text-ink">Wallets</b>: the same transactions as ADA flows between owners: wallets grouped by stake key, dApp contracts by script. Within a transaction, senders' ADA is split over receivers in proportion; change cancels out.</li>
						<li>Dashed thin arrows are <b class="text-ink">change</b> (back to a sender); amber dashed ones are collateral of failed transactions.</li>
						<li>On-chain links only: they don't say who owns what. One transaction can combine several people's funds, and exchanges hold many people's ADA under one script or key.</li>
					</ul>
				</Panel>
			</div>
		</div>
	{/if}
</Gate>
