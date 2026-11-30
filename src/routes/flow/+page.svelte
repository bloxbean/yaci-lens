<script lang="ts">
	import Waypoints from '@lucide/svelte/icons/waypoints';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import { goto } from '$app/navigation';
	import PageHeader from '$lib/ui/PageHeader.svelte';
	import Panel from '$lib/ui/Panel.svelte';
	import { INDEX_URL, indexEnabled } from '$lib/indexdb/config';
	import { parseTarget } from '$lib/flow/path';

	/* Follow the money: the start page (pick a transaction, an address or a stake address). */
	let text = $state('');
	let bad = $state(false);
	function go(e: SubmitEvent) {
		e.preventDefault();
		const t = parseTarget(text);
		if (!t) {
			bad = true;
			return;
		}
		goto(`#/flow/${t.kind === 'tx' ? t.hash : t.id}`);
	}
	const examples = [
		{ label: 'A Minswap V2 swap', sub: 'transaction · 2026-11-24', id: '184acae1899b18159d11713afeb3d3fe88a69b1f0f2eb7b74123d11409efbbde' },
		{ label: 'Minswap V2 pool address', sub: 'a busy dApp script address', id: 'addr1z84q0denmyep98ph3tmzwsmw0j7zau9ljmsqx6a4rvaau66j2c79gy9l76sdg0xwhd7r0c0kna0tycz4y5s6mlenh8pq777e2a' }
	];
</script>

<svelte:head><title>Follow the money · Yaci Lens</title></svelte:head>

<PageHeader kind="Indexed lookups · T-2 snapshot" title="Follow the money">
	{#snippet icon()}<Waypoints class="h-5 w-5" />{/snippet}
</PageHeader>

<div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
	<div class="space-y-6">
		<section class="y-panel p-6">
			<h2 class="mb-1 text-lg font-semibold">Where did the ADA come from, and where did it go?</h2>
			<p class="mb-4 text-sm text-muted">
				Start from a transaction, an address or a stake address. Lens follows every output to the transaction that spent it, hop by hop,
				in your browser, from the published indexes: no backend.
			</p>
			<form class="flex flex-col gap-2 sm:flex-row" onsubmit={go}>
				<input
					class="min-w-0 flex-1 rounded-xl border bg-surface px-3 py-2.5 font-mono text-sm {bad ? 'border-danger' : 'border-line'}"
					placeholder="Transaction hash, addr1… or stake1…"
					bind:value={text}
					oninput={() => (bad = false)}
					data-testid="flow-start"
				/>
				<button class="y-btn y-btn-primary h-11 px-5">Follow <ArrowRight class="h-4 w-4" /></button>
			</form>
			{#if bad}<p class="mt-2 text-xs text-danger">That isn't a transaction hash (64 hex), an addr1… address or a stake1… address.</p>{/if}
			{#if !INDEX_URL || !indexEnabled()}
				<p class="mt-3 text-xs text-amber">Follow the money needs the indexed lookups, which are off or not configured in this build. <a class="y-link" href="#/x">Turn them on</a>.</p>
			{/if}
		</section>
		<section class="grid gap-4 sm:grid-cols-2">
			{#each examples as x (x.id)}
				<a class="y-panel block p-5 transition hover:border-brand/40" href="#/flow/{x.id}">
					<div class="font-semibold">{x.label}</div>
					<div class="text-xs text-muted">{x.sub}</div>
					<div class="mt-2 truncate font-mono text-xs text-faint">{x.id}</div>
				</a>
			{/each}
		</section>
	</div>
	<Panel title="What you can do">
		<ul class="list-disc space-y-2 pl-4 text-sm text-muted">
			<li><b class="text-ink">Trace</b> where money came from and where it went, a few hops at a time, the largest flows first.</li>
			<li><b class="text-ink">Switch to Wallets</b> to see the same transactions as flows between wallets and dApp contracts.</li>
			<li><b class="text-ink">Play the flow</b> to watch the money move in time order.</li>
			<li><b class="text-ink">Find a path</b> between a transaction and another transaction or address.</li>
			<li><b class="text-ink">Share</b> a link that rebuilds the same graph, or download it as an image.</li>
		</ul>
		<p class="mt-3 text-xs text-faint">On-chain links only: a transaction can combine several people's funds, so the graph shows how money moved, not who owns it.</p>
	</Panel>
</div>
