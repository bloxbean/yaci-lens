<script lang="ts">
	import { untrack } from 'svelte';
	import FlowCanvas from './FlowCanvas.svelte';
	import InfoTip from '$lib/ui/InfoTip.svelte';
	import type { Flow } from './flow.svelte';
	import { ribbonPath, sankey } from './layout';
	import { walletGraph, type WNode } from './wallets';
	import { adaShort, ownerLabel } from './labels';

	/*
	 * The wallets view: the graph's transactions as ADA flows between owners (wallets grouped by stake address,
	 * scripts by script hash), as a Sankey diagram: bar heights and ribbon widths are proportional to the ADA.
	 */
	let {
		flow,
		playT = null,
		svg = $bindable(),
		size = $bindable({ width: 0, height: 0 }),
		picked = $bindable(null)
	}: { flow: Flow; playT?: number | null; svg?: SVGSVGElement; size?: { width: number; height: number }; picked?: WNode | null } = $props();

	const NW = 14;
	const LABEL = 210;

	const g = $derived(walletGraph(flow, flow.minAda * 1e6));
	// every transaction needs its links (who paid in) for the netting: load the ones not clicked yet
	$effect(() => {
		flow.nodes.size;
		untrack(() => flow.loadAll());
	});
	const lay = $derived(
		sankey(
			g.nodes.map((n) => ({ id: n.id, col: n.col, order: n.slot, h: 0, value: Math.max(n.inflow, n.outflow) })),
			g.links.map((l) => ({ id: l.id, from: l.from, to: l.to, value: l.lovelace })),
			{ w: NW, gapX: LABEL + 60, gapY: 30, pad: 28, span: Math.max(360, Math.min(900, g.nodes.length * 26)), minH: 6 }
		)
	);
	const byId = $derived(new Map(g.nodes.map((n) => [n.id, n])));
	const lastCol = $derived(lay.cols[lay.cols.length - 1]);
	const width = $derived(lay.width + LABEL);
	$effect(() => {
		size = { width, height: lay.height };
	});

	const isFocus = (n: WNode) => !!flow.focus && (n.owner.key === flow.focus || n.owner.stake === flow.focus || n.owner.address === flow.focus);
	const linkOf = $derived(new Map(g.links.map((l) => [l.id, l])));
	const shown = (slot: number) => playT == null || slot <= playT;
	const fresh = (slot: number) => playT != null && slot <= playT && slot > playT - 3 * 3600;
	const hot = (n: WNode) => picked?.owner.key === n.owner.key;

	function tone(n: WNode | undefined) {
		if (!n) return 'fill-muted/30';
		if (isFocus(n)) return 'fill-amber/45';
		if (n.owner.kind === 'script') return 'fill-violet/35';
		return 'fill-cyan/30';
	}
	const key = (e: KeyboardEvent, f: () => void) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), f());
</script>

{#if !g.nodes.length}
	<div class="grid h-[420px] place-items-center rounded-2xl border border-line bg-bg-2 text-sm text-muted" data-testid="wallet-view">
		{g.pending ? `Resolving who paid and who received (${g.pending} transaction${g.pending === 1 ? '' : 's'})…` : 'No ADA moved between different owners in these transactions.'}
	</div>
{:else}
	<FlowCanvas {width} height={lay.height} bind:svg testid="wallet-view">
		{#each lay.ribbons as r (r.id)}
			{@const l = linkOf.get(r.id)}
			{#if l}
				{@const src = byId.get(l.from)}
				<path
					d={ribbonPath(r)}
					class="{tone(src)} {fresh(l.slot) ? 'animate-pulse' : ''} cursor-pointer transition-opacity duration-300 hover:opacity-100"
					opacity={!shown(l.slot) ? 0.06 : picked && !(hot(byId.get(l.from)!) || hot(byId.get(l.to)!)) ? 0.25 : 0.85}
					role="button"
					tabindex="0"
					aria-label="Flow of {adaShort(l.lovelace)} ADA"
					onclick={() => (flow.selected = l.txs[0])}
					onkeydown={(e) => key(e, () => (flow.selected = l.txs[0]))}
					data-testid="ribbon"
				>
					<title>₳{adaShort(l.lovelace)} from {src ? ownerLabel(src.owner).text : '?'} to {byId.get(l.to) ? ownerLabel(byId.get(l.to)!.owner).text : '?'} in {l.txs.length} transaction{l.txs.length === 1 ? '' : 's'}</title>
				</path>
			{/if}
		{/each}
		{#each g.nodes as n (n.id)}
			{@const p = lay.pos.get(n.id)}
			{#if p}
				{@const lb = ownerLabel(n.owner)}
				{@const right = n.col !== lastCol}
				<g
					class="cursor-pointer"
					role="button"
					tabindex="0"
					aria-label={lb.text}
					onclick={() => (picked = hot(n) ? null : n)}
					onkeydown={(e) => key(e, () => (picked = hot(n) ? null : n))}
					opacity={shown(n.slot) ? 1 : 0.15}
					data-testid="owner"
				>
					<rect x={p.x} y={p.y} width={NW} height={p.h} rx="3" class={isFocus(n) ? 'fill-amber' : n.owner.kind === 'script' ? 'fill-violet' : 'fill-cyan'} stroke-width={hot(n) ? 2 : 0} class:stroke-ink={hot(n)} />
					<text x={right ? p.x + NW + 8 : p.x - 8} y={p.y + p.h / 2 - 2} text-anchor={right ? 'start' : 'end'} class="{lb.known ? 'fill-violet' : 'fill-ink'} {n.owner.kind === 'script' ? '' : 'font-mono'}" font-size="11.5" font-weight={isFocus(n) ? 700 : 500}>
						{lb.text.length > 30 ? lb.text.slice(0, 29) + '…' : lb.text}<title>{lb.title}</title>
					</text>
					<text x={right ? p.x + NW + 8 : p.x - 8} y={p.y + p.h / 2 + 12} text-anchor={right ? 'start' : 'end'} class="fill-muted" font-size="10.5">
						{#if n.inflow}in ₳{adaShort(n.inflow)}{/if}{#if n.inflow && n.outflow} · {/if}{#if n.outflow}out ₳{adaShort(n.outflow)}{/if}
					</text>
				</g>
			{/if}
		{/each}
		{#snippet mini()}
			{#each lay.ribbons as r (r.id)}<path d={ribbonPath(r)} class="fill-faint/50" />{/each}
			{#each g.nodes as n (n.id)}
				{@const p = lay.pos.get(n.id)}
				{#if p}<rect x={p.x} y={p.y} width={NW * 3} height={p.h} class={isFocus(n) ? 'fill-amber' : 'fill-cyan'} />{/if}
			{/each}
		{/snippet}
	</FlowCanvas>
	<div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
		<span><span class="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-cyan"></span>wallet (stake address) or address</span>
		<span><span class="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-violet"></span>script (dApp contract)</span>
		{#if flow.focus}<span><span class="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber"></span>the address you started from</span>{/if}
		<span>ADA only (tokens are in the Transactions view) · fees ₳{adaShort(g.fees)}</span>
		{#if g.pending}<span class="text-brand">resolving {g.pending} more…</span>{/if}
		<InfoTip label="How the wallets view is built">
			<p class="mb-1.5">The same transactions as the Transactions view, drawn as ADA moving between owners. Wallets are grouped by stake key (all addresses of one key together); dApp contracts by their script.</p>
			<p class="mb-1.5">Within each transaction, an owner that paid in more than it got back is a sender; the rest are receivers. The chain doesn't say which input paid which output, so each sender's ADA is split over the receivers in proportion. Change cancels out; the remainder is the fee.</p>
			<p>A stake key is not a person: one person can have several, and an exchange or dApp holds many people's ADA.</p>
		</InfoTip>
	</div>
{/if}
