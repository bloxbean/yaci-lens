<script lang="ts">
	import type { Snippet } from 'svelte';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import Maximize from '@lucide/svelte/icons/maximize';

	/*
	 * A pannable, zoomable SVG drawing with a minimap. Drag the background (or scroll) to pan, Ctrl/⌘ + scroll or the
	 * buttons to zoom. The view fits the drawing until the viewer moves it, then stays where they put it.
	 * `children` draws in content coordinates (width × height); `mini` draws a simplified copy for the minimap.
	 */
	let {
		width,
		height,
		children,
		mini = undefined,
		svg = $bindable(),
		viewH = 620,
		testid = 'flow-canvas'
	}: { width: number; height: number; children: Snippet; mini?: Snippet; svg?: SVGSVGElement; viewH?: number; testid?: string } = $props();

	let box = $state<HTMLDivElement>();
	let vw = $state(800);
	let k = $state(1);
	let tx = $state(0);
	let ty = $state(0);
	let moved = $state(false);
	/** The canvas height: up to viewH, less when the drawing is short (no big empty band). */
	const boxH = $derived(width && height ? Math.round(Math.min(viewH, Math.max(340, height * Math.min(vw / width, 1.15) + 56))) : viewH);

	function fit() {
		if (!width || !height) return;
		const s = Math.min(vw / width, (boxH - 40) / height, 1.15);
		k = Math.max(0.08, s);
		tx = (vw - width * k) / 2;
		ty = (boxH - height * k) / 2;
	}
	export function reset() {
		moved = false;
		fit();
	}
	$effect(() => {
		width;
		height;
		vw;
		boxH;
		if (!moved) fit();
	});
	$effect(() => {
		if (!box) return;
		const ro = new ResizeObserver(() => (vw = box!.clientWidth));
		ro.observe(box);
		return () => ro.disconnect();
	});

	function zoomAt(f: number, cx = vw / 2, cy = boxH / 2) {
		const nk = Math.min(3, Math.max(0.08, k * f));
		tx = cx - ((cx - tx) * nk) / k;
		ty = cy - ((cy - ty) * nk) / k;
		k = nk;
		moved = true;
	}
	// Ctrl/⌘ + wheel (and trackpad pinch, which arrives as one) zooms; a plain wheel scrolls the page as usual
	function wheel(e: WheelEvent) {
		if (!(e.ctrlKey || e.metaKey)) return;
		e.preventDefault();
		const r = box!.getBoundingClientRect();
		zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
	}
	$effect(() => {
		const el = svg;
		if (!el) return;
		el.addEventListener('wheel', wheel, { passive: false });
		return () => el.removeEventListener('wheel', wheel);
	});
	let drag = $state<{ x: number; y: number; tx: number; ty: number; id: number; far: boolean } | null>(null);
	function down(e: PointerEvent) {
		if (e.button !== 0) return;
		drag = { x: e.clientX, y: e.clientY, tx, ty, id: e.pointerId, far: false };
	}
	function move(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.id) return;
		const dx = e.clientX - drag.x;
		const dy = e.clientY - drag.y;
		if (!drag.far && Math.hypot(dx, dy) > 4) {
			drag.far = true;
			(e.currentTarget as Element).setPointerCapture(e.pointerId);
		}
		if (drag.far) {
			tx = drag.tx + dx;
			ty = drag.ty + dy;
			moved = true;
		}
	}
	function up(e: PointerEvent) {
		if (drag?.far) (e.currentTarget as Element).releasePointerCapture(e.pointerId);
		drag = null;
	}

	// minimap
	const MW = 180;
	const ms = $derived(width && height ? Math.min(MW / width, 120 / height) : 1);
	const mh = $derived(height * ms);
	function jump(e: MouseEvent) {
		const r = (e.currentTarget as Element).getBoundingClientRect();
		const cx = (e.clientX - r.left) / ms;
		const cy = (e.clientY - r.top) / ms;
		tx = vw / 2 - cx * k;
		ty = boxH / 2 - cy * k;
		moved = true;
	}
</script>

<div bind:this={box} class="relative overflow-hidden rounded-2xl border border-line bg-bg-2" style="height: {boxH}px" data-testid={testid}>
	<svg
		bind:this={svg}
		width="100%"
		height={boxH}
		class="block touch-none select-none {drag?.far ? 'cursor-grabbing' : 'cursor-grab'}"
		role="application"
		aria-label="Flow graph: drag to pan, Ctrl or Command and scroll to zoom"
		onpointerdown={down}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={up}
	>
		<g data-viewport transform="translate({tx},{ty}) scale({k})">
			{@render children()}
		</g>
	</svg>

	<div class="absolute left-3 top-3 flex gap-1" data-noexport>
		<button class="y-icon-btn h-8 w-8 bg-surface" title="Zoom in" aria-label="Zoom in" onclick={() => zoomAt(1.25)}><ZoomIn class="h-4 w-4" /></button>
		<button class="y-icon-btn h-8 w-8 bg-surface" title="Zoom out" aria-label="Zoom out" onclick={() => zoomAt(0.8)}><ZoomOut class="h-4 w-4" /></button>
		<button class="y-icon-btn h-8 w-8 bg-surface" title="Fit to view" aria-label="Fit to view" onclick={reset}><Maximize class="h-4 w-4" /></button>
	</div>
	<div class="pointer-events-none absolute bottom-2 left-3 hidden text-[11px] text-faint sm:block">Drag to pan · pinch or Ctrl/⌘ + scroll to zoom</div>

	{#if mini && width > 0}
		<div class="absolute bottom-3 right-3 hidden rounded-lg border border-line bg-surface/90 p-1 shadow-sm sm:block" data-testid="minimap">
			<svg width={MW} height={mh} class="block cursor-pointer" role="presentation" onclick={jump}>
				<g transform="scale({ms})">{@render mini()}</g>
				<rect x={-tx / k * ms} y={-ty / k * ms} width={(vw / k) * ms} height={(boxH / k) * ms} class="fill-brand/10 stroke-brand" stroke-width="1" />
			</svg>
		</div>
	{/if}
</div>
