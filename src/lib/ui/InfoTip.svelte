<script lang="ts">
	import type { Snippet } from 'svelte';
	import Info from '@lucide/svelte/icons/info';

	/*
	 * An info icon that shows a short explanation: on hover and keyboard focus, and on tap/click (touch screens).
	 * Fixed-positioned below the icon so a card's overflow-hidden doesn't clip it; closes on Escape, an outside click
	 * or scrolling.
	 */
	let { label = 'More information', children }: { label?: string; children: Snippet } = $props();

	let btn = $state<HTMLButtonElement>();
	let open = $state(false);
	let pinned = $state(false);
	let pos = $state({ top: 0, left: 0 });
	const W = 288;
	const id = `infotip-${Math.random().toString(36).slice(2, 8)}`;

	function place() {
		if (!btn) return;
		const r = btn.getBoundingClientRect();
		const left = Math.min(Math.max(8, r.right - W), window.innerWidth - W - 8);
		pos = { top: r.bottom + 6, left };
	}
	function show() {
		place();
		open = true;
	}
	function hide() {
		if (!pinned) open = false;
	}
	function toggle() {
		pinned = !pinned;
		if (pinned) show();
		else open = false;
	}
	function close() {
		pinned = false;
		open = false;
	}
	function outside(e: PointerEvent) {
		if (open && btn && !btn.contains(e.target as Node)) close();
	}
</script>

<svelte:window onpointerdown={outside} onscroll={close} onresize={close} onkeydown={(e) => e.key === 'Escape' && close()} />

<button
	bind:this={btn}
	type="button"
	class="grid h-7 w-7 place-items-center rounded-lg text-faint transition hover:bg-surface-2 hover:text-ink focus-visible:text-ink"
	aria-label={label}
	aria-expanded={open}
	aria-describedby={open ? id : undefined}
	onmouseenter={show}
	onmouseleave={hide}
	onfocus={show}
	onblur={hide}
	onclick={toggle}
	data-testid="infotip"
>
	<Info class="h-4 w-4" />
</button>
{#if open}
	<div
		{id}
		role="tooltip"
		class="fixed z-50 rounded-xl border border-line bg-surface px-3.5 py-3 text-xs leading-relaxed text-muted shadow-lg"
		style="top: {pos.top}px; left: {pos.left}px; width: {W}px"
		data-testid="infotip-body"
	>
		{@render children()}
	</div>
{/if}
