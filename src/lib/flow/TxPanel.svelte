<script lang="ts">
	import Panel from '$lib/ui/Panel.svelte';
	import Badge from '$lib/ui/Badge.svelte';
	import type { Flow } from './flow.svelte';
	import { ownerOf, slotTime } from './outputs';
	import { adaShort, ownerHref, ownerLabel } from './labels';
	import { int } from '$lib/cardano';

	/*
	 * The selected transaction: who paid in (its inputs, by owner) and who received (its outputs), and for each output
	 * the transaction that spent it, with a button to add that one to the graph.
	 */
	let { flow }: { flow: Flow } = $props();

	const n = $derived(flow.selected ? flow.nodes.get(flow.selected) : null);
	const outs = $derived(n ? (flow.outs.get(n.hash) ?? []) : []);
	const spentBy = $derived(new Map((n?.links?.children ?? []).map((e) => [e.outIdx, e])));
	const inputs = $derived(
		(n?.links?.parents ?? [])
			.filter((e) => e.collateral === !!n?.tx?.invalid)
			.map((e) => ({ e, o: flow.output(e.outTx, e.outIdx) }))
			.sort((a, b) => (b.e.lovelace ?? 0) - (a.e.lovelace ?? 0))
	);
	const shownIn = (h: string) => flow.nodes.has(h);
	let showAllIn = $state(false);
	let showAllOut = $state(false);
</script>

{#if n}
	<Panel title="Selected transaction" sub={n.hash}>
		{#snippet actions()}
			<a class="y-btn h-8 text-xs" href="#/transactions/{n.hash}">Details</a>
			{#if n.hash !== flow.root}<a class="y-btn h-8 text-xs" href="#/flow/{n.hash}">Start from here</a>{/if}
		{/snippet}
		{#if !n.links}
			<div class="text-sm text-muted">{n.loading ? 'Loading…' : 'Click the transaction in the graph to load it.'}</div>
		{:else}
			<div class="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm" data-testid="selected">
				<span>{n.tx ? `${slotTime(n.tx.slot).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}</span>
				<span class="text-muted">block {n.tx?.block != null ? int(n.tx.block) : '—'}</span>
				<span class="text-muted">fee ₳{adaShort(n.tx?.fee)}</span>
				{#if n.tx?.invalid}<Badge tone="bad">failed (collateral taken)</Badge>{/if}
				{#if n.links.ambiguous}<Badge tone="warn">hash prefix collision</Badge>{/if}
			</div>
			<div class="grid gap-6 lg:grid-cols-2">
				<div>
					<div class="y-label mb-2">Paid in by ({inputs.length})</div>
					<ul class="space-y-1 text-sm" data-testid="panel-inputs">
						{#each showAllIn ? inputs : inputs.slice(0, 8) as { e, o } (`${e.outTx}#${e.outIdx}`)}
							{@const ow = o ? ownerOf(o) : null}
							<li class="flex items-center gap-2">
								<span class="w-20 shrink-0 text-right font-mono text-xs">₳{adaShort(e.lovelace)}</span>
								{#if ow}
									{@const lb = ownerLabel(ow)}
									<a class="min-w-0 truncate {lb.known ? 'text-violet' : 'font-mono text-xs'} hover:text-brand" href={ownerHref(ow)} title={lb.title}>{lb.text}</a>
								{:else}<span class="text-xs text-faint">resolving…</span>{/if}
								<button
									class="ml-auto shrink-0 text-xs {shownIn(e.outTx) ? 'text-faint' : 'text-brand hover:underline'}"
									disabled={shownIn(e.outTx)}
									onclick={() => flow.reveal(n.hash, e.outTx, 'parents')}
									title="From {e.outTx}#{e.outIdx}">{shownIn(e.outTx) ? 'shown' : '← show'}</button
								>
							</li>
						{/each}
					</ul>
					{#if inputs.length > 8}<button class="mt-1 text-xs text-brand" onclick={() => (showAllIn = !showAllIn)}>{showAllIn ? 'fewer' : `all ${inputs.length}`}</button>{/if}
				</div>
				<div>
					<div class="y-label mb-2">Received by ({outs.length})</div>
					<ul class="space-y-1 text-sm" data-testid="panel-outputs">
						{#each showAllOut ? outs : outs.slice(0, 10) as o (o.idx)}
							{@const ow = ownerOf(o)}
							{@const lb = ownerLabel(ow)}
							{@const sp = spentBy.get(o.idx)}
							<li class="flex items-center gap-2">
								<span class="w-8 shrink-0 font-mono text-xs text-faint">#{o.idx}</span>
								<span class="w-20 shrink-0 text-right font-mono text-xs">₳{adaShort(o.lovelace)}</span>
								<a class="min-w-0 truncate {lb.known ? 'text-violet' : 'font-mono text-xs'} hover:text-brand" href={ownerHref(ow)} title={lb.title}>{lb.text}</a>
								{#if o.assets.length}<span class="shrink-0 text-xs text-faint">+{o.assets.length} token{o.assets.length === 1 ? '' : 's'}</span>{/if}
								{#if flow.isChange({ outTx: n.hash, outIdx: o.idx, byTx: '', slot: 0, lovelace: o.lovelace, collateral: false })}<Badge tone="neutral">change</Badge>{/if}
								{#if sp}
									<button
										class="ml-auto shrink-0 text-xs {shownIn(sp.byTx) ? 'text-faint' : 'text-brand hover:underline'}"
										disabled={shownIn(sp.byTx)}
										onclick={() => flow.reveal(n.hash, sp.byTx, 'children')}
										title="Spent by {sp.byTx}">{shownIn(sp.byTx) ? 'shown' : 'show →'}</button
									>
								{:else}
									<span class="ml-auto shrink-0 text-xs text-mint">unspent</span>
								{/if}
							</li>
						{:else}
							<li class="text-xs text-faint">Loading outputs…</li>
						{/each}
					</ul>
					{#if outs.length > 10}<button class="mt-1 text-xs text-brand" onclick={() => (showAllOut = !showAllOut)}>{showAllOut ? 'fewer' : `all ${outs.length}`}</button>{/if}
				</div>
			</div>
		{/if}
	</Panel>
{/if}
