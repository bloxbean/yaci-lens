<script lang="ts">
	/*
	 * The 1200×675 share card (X / social image size), drawn as SVG so it exports to PNG with $lib/flow/png. Shows only
	 * totals; the wallet is hidden unless the viewer chooses to show it.
	 */
	let {
		svg = $bindable(),
		year,
		who,
		through,
		tiles,
		headline
	}: {
		svg?: SVGSVGElement;
		year: number;
		who: string | null;
		through: string;
		headline: string;
		tiles: { label: string; value: string; sub?: string }[];
	} = $props();
	const W = 1200;
	const H = 675;
	const cols = 3;
	const tw = (W - 96 - (cols - 1) * 24) / cols;
	const th = 150;
</script>

<svg bind:this={svg} viewBox="0 0 {W} {H}" width="100%" class="block rounded-2xl border border-line" role="img" aria-label="Wrapped {year} share card" data-testid="share-card">
	<defs>
		<linearGradient id="wr-bg" x1="0" y1="0" x2="1" y2="1">
			<stop offset="0" stop-color="#1b1030" />
			<stop offset="0.55" stop-color="#2a1236" />
			<stop offset="1" stop-color="#3a1a12" />
		</linearGradient>
		<linearGradient id="wr-accent" x1="0" y1="0" x2="1" y2="0">
			<stop offset="0" stop-color="#ff7a3d" />
			<stop offset="1" stop-color="#ffb347" />
		</linearGradient>
	</defs>
	<rect width={W} height={H} fill="url(#wr-bg)" />
	<circle cx={W - 120} cy="90" r="220" fill="#ff7a3d" opacity="0.10" />
	<circle cx="80" cy={H - 40} r="180" fill="#8b5cf6" opacity="0.10" />

	<text x="48" y="78" fill="#ffb347" font-size="22" font-weight="600" letter-spacing="3" font-family="Inter, system-ui, sans-serif">CARDANO WRAPPED</text>
	<text x="48" y="150" fill="url(#wr-accent)" font-size="76" font-weight="800" font-family="'Space Grotesk', Inter, system-ui, sans-serif">{year}</text>
	<text x="250" y="148" fill="#ffffff" font-size="30" font-weight="600" font-family="Inter, system-ui, sans-serif">{headline}</text>
	{#if who}<text x="250" y="180" fill="#c9bfd9" font-size="18" font-family="'JetBrains Mono', ui-monospace, monospace">{who}</text>{/if}

	{#each tiles.slice(0, 6) as t, i (t.label)}
		{@const x = 48 + (i % cols) * (tw + 24)}
		{@const y = 222 + Math.floor(i / cols) * (th + 22)}
		<rect {x} {y} width={tw} height={th} rx="20" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.10" />
		<text x={x + 24} y={y + 42} fill="#c9bfd9" font-size="17" font-family="Inter, system-ui, sans-serif">{t.label}</text>
		<text x={x + 24} y={y + 96} fill="#ffffff" font-size={t.value.length > 12 ? 34 : 46} font-weight="700" font-family="'Space Grotesk', Inter, system-ui, sans-serif">{t.value}</text>
		{#if t.sub}<text x={x + 24} y={y + 128} fill="#ffb347" font-size="16" font-family="Inter, system-ui, sans-serif">{t.sub.length > 40 ? t.sub.slice(0, 39) + '…' : t.sub}</text>{/if}
	{/each}

	<text x="48" y={H - 30} fill="#c9bfd9" font-size="16" font-family="Inter, system-ui, sans-serif">Data through {through} (T-2) · computed in the browser, nothing sent anywhere</text>
	<text x={W - 48} y={H - 30} text-anchor="end" fill="#ffffff" font-size="20" font-weight="700" font-family="Inter, system-ui, sans-serif">lens.yaci.xyz</text>
</svg>
