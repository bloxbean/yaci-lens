<script lang="ts">
	import Gift from '@lucide/svelte/icons/gift';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import { goto } from '$app/navigation';
	import PageHeader from '$lib/ui/PageHeader.svelte';
	import { INDEX_URL, indexEnabled } from '$lib/indexdb/config';
	import { YEAR } from '$lib/wrapped/wrapped.svelte';

	/* Cardano Wrapped: the start page (enter a stake address or an address). */
	let text = $state('');
	let bad = $state(false);
	function go(e: SubmitEvent) {
		e.preventDefault();
		const s = text.trim();
		if (!/^(stake1|addr1)[0-9a-z]{50,}$/.test(s)) {
			bad = true;
			return;
		}
		goto(`#/wrapped/${s}`);
	}
</script>

<svelte:head><title>Wrapped {YEAR} · Yaci Lens</title></svelte:head>

<PageHeader kind="Your year on Cardano" title="Cardano Wrapped {YEAR}">
	{#snippet icon()}<Gift class="h-5 w-5" />{/snippet}
</PageHeader>

<section class="relative overflow-hidden rounded-3xl p-6 text-white sm:p-10" style="background: linear-gradient(135deg, #1b1030 0%, #2a1236 55%, #3a1a12 100%)">
	<div class="pointer-events-none absolute -right-16 -top-24 h-80 w-80 rounded-full bg-[#ff7a3d] opacity-15 blur-2xl"></div>
	<div class="text-xs font-semibold uppercase tracking-[0.25em] text-[#ffb347]">Cardano Wrapped</div>
	<h1 class="mt-2 font-display text-4xl font-bold sm:text-6xl"><span class="bg-gradient-to-r from-[#ff7a3d] to-[#ffb347] bg-clip-text text-transparent">{YEAR}</span>, your year on chain</h1>
	<p class="mt-3 max-w-2xl text-[#c9bfd9]">
		Transactions, busiest day, fees, staking rewards, favourite dApps and your DRep's votes, with a card to share. Worked out in your
		browser from public data: your address is not sent anywhere.
	</p>
	<form class="mt-6 flex max-w-2xl flex-col gap-2 sm:flex-row" onsubmit={go}>
		<input
			class="min-w-0 flex-1 rounded-xl border bg-white/10 px-3 py-2.5 font-mono text-sm text-white placeholder:text-white/50 {bad ? 'border-danger' : 'border-white/20'}"
			placeholder="stake1… or addr1…"
			bind:value={text}
			oninput={() => (bad = false)}
			data-testid="wrapped-start"
		/>
		<button class="y-btn y-btn-primary h-11 px-5">Show my year <ArrowRight class="h-4 w-4" /></button>
	</form>
	{#if bad}<p class="mt-2 text-xs text-[#ff9a8a]">Enter a stake1… stake address or an addr1… address.</p>{/if}
	{#if !INDEX_URL || !indexEnabled()}<p class="mt-3 text-xs text-[#ffb347]">Wrapped needs the indexed lookups, which are off in this browser. <a class="underline" href="#/x">Turn them on</a>.</p>{/if}
	<p class="mt-4 text-xs text-[#c9bfd9]">Tip: an addr1… address with a stake key shows the whole wallet. Data is two days behind the chain.</p>
</section>
