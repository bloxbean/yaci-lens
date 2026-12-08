<script lang="ts">
	import Square from '@lucide/svelte/icons/square';
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import Loader from '@lucide/svelte/icons/loader-circle';
	import Link2 from '@lucide/svelte/icons/link-2';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import Copy from '@lucide/svelte/icons/copy';
	import TerminalSquare from '@lucide/svelte/icons/square-terminal';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Microscope from '@lucide/svelte/icons/microscope';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { onDestroy } from 'svelte';
	import type { SvelteMap } from 'svelte/reactivity';
	import WidgetView from '$lib/dashboards/WidgetView.svelte';
	import ResultTable from '$lib/sql/ResultTable.svelte';
	import { expandNow } from '$lib/dashboards/run';
	import { sqlHref } from '$lib/lake/links';
	import type { QueryResult } from '$lib/lake/db';
	import type { Usage } from './claude';
	import type { Progress, Report, Step } from './research';

	/*
	 * One Research-mode turn: the queries Claude runs (a live trail while it works, folded away once the report is
	 * in) and the report itself, each finding with the chart of the query it points at.
	 */

	let {
		status,
		report,
		stepIds,
		steps,
		results,
		progress,
		started,
		ended,
		usage,
		error,
		source,
		onstop,
		onshare,
		onsave,
		oncopy
	}: {
		status: 'asking' | 'running' | 'done' | 'error';
		report: Report | null;
		stepIds: number[];
		steps: SvelteMap<number, Step>;
		results: SvelteMap<number, QueryResult>;
		progress: Progress | null;
		started: number;
		ended: number;
		usage: Usage | null;
		error: string | null;
		source: 'claude' | 'pasted' | 'link';
		onstop: () => void;
		onshare: () => void;
		onsave: () => void;
		oncopy: () => void;
	} = $props();

	const working = $derived(status === 'asking' || status === 'running');
	let now = $state(Date.now());
	const timer = setInterval(() => (now = Date.now()), 500);
	onDestroy(() => clearInterval(timer));
	const seconds = $derived(Math.max(0, Math.round(((working ? now : ended || now) - started) / 1000)));

	const mine = $derived(stepIds.map((n) => steps.get(n)).filter((s): s is Step => !!s));
	const failed = $derived(mine.filter((s) => s.status === 'error').length);
	const running = $derived(mine.find((s) => s.status === 'running'));
	let trailOpen = $state(false);
	let openSql = $state<Record<number, 'sql' | 'table' | null>>({});

	const statusLine = $derived.by(() => {
		if (running) return `Running query ${running.n} in your browser: ${running.purpose}`;
		switch (progress?.phase) {
			case 'writing':
				return `Writing query ${(mine.at(-1)?.n ?? 0) + 1}…`;
			case 'reporting':
				return 'Writing the report…';
			default:
				return mine.length ? `Reading the results, deciding what to check next…${progress?.chars ? ` (${progress.chars} chars)` : ''}` : 'Planning the research…';
		}
	});

	const fmtUsd = (v: number) => (v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(3)}`);
	const toggle = (n: number, what: 'sql' | 'table') => (openSql = { ...openSql, [n]: openSql[n] === what ? null : what });
</script>

{#snippet stepRow(s: Step)}
	<li class="flex flex-col gap-1" data-testid="research-step">
		<button class="flex w-full items-start gap-2 text-left" onclick={() => toggle(s.n, 'sql')}>
			<span class="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold {s.status === 'error' ? 'bg-danger/15 text-danger' : s.status === 'running' ? 'bg-cyan/15 text-cyan' : 'bg-brand/10 text-brand'}">{s.n}</span>
			<span class="min-w-0 flex-1 text-sm {s.status === 'error' ? 'text-muted' : 'text-ink'}">{s.purpose}</span>
			<span class="flex shrink-0 items-center gap-1 text-xs tabular-nums text-faint">
				{#if s.status === 'running'}<Loader class="h-3.5 w-3.5 animate-spin text-cyan" />{:else if s.status === 'error'}<X class="h-3.5 w-3.5 text-danger" />failed{:else}<Check class="h-3.5 w-3.5 text-cyan" />{s.rows.toLocaleString('en-US')} rows · {(s.ms / 1000).toFixed(1)} s{/if}
			</span>
		</button>
		{#if openSql[s.n] === 'sql'}
			<pre class="ml-7 overflow-x-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2.5 font-mono text-[11px] leading-relaxed text-muted">{s.sql}</pre>
			{#if s.error}<p class="ml-7 whitespace-pre-wrap font-mono text-[11px] text-danger">{s.error.slice(0, 500)}</p>{/if}
		{/if}
	</li>
{/snippet}

<div class="flex flex-col" data-testid="research">
	{#if working}
		<div class="border-b border-line p-4 sm:p-5">
			<div class="flex items-center gap-3 text-sm text-muted">
				<span class="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-brand"></span>
				<span class="min-w-0 flex-1" data-testid="research-status">{statusLine}</span>
				<span class="shrink-0 text-xs tabular-nums text-faint">{seconds} s</span>
				<button class="y-btn h-8 shrink-0" onclick={onstop}><Square class="h-3.5 w-3.5" />Stop</button>
			</div>
			{#if mine.length}
				<ol class="mt-4 flex flex-col gap-2.5">
					{#each mine as s (s.n)}{@render stepRow(s)}{/each}
				</ol>
			{/if}
		</div>
	{/if}

	{#if error}<div class="m-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">{error}</div>{/if}

	{#if report}
		<div class="border-b border-line px-4 py-5 sm:px-6">
			<div class="mb-2 flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-wide text-faint">
				<Microscope class="h-3.5 w-3.5 text-brand" />Research report
				{#if source === 'link'}<span class="rounded-full border border-line px-2 py-0.5 normal-case tracking-normal text-muted">shared link</span>{/if}
			</div>
			<h3 class="font-display text-xl font-semibold leading-snug sm:text-2xl" data-testid="report-title">{report.title}</h3>
			{#if report.summary}<p class="mt-2 text-[15px] leading-relaxed text-ink/90">{report.summary}</p>{/if}
		</div>

		{#each report.sections as s, i (i)}
			{@const r = results.get(s.query)}
			{@const st = steps.get(s.query)}
			<section class="border-b border-line px-4 py-5 sm:px-6" data-testid="report-section">
				<h4 class="font-display text-base font-semibold">{s.heading}</h4>
				{#if s.finding}<p class="mt-1 text-sm leading-relaxed text-muted">{s.finding}</p>{/if}
				<div class="mt-3 rounded-xl border border-line p-3 sm:p-4">
					<div class="mb-2 flex flex-wrap items-center gap-2">
						<span class="min-w-0 flex-1 text-xs font-medium text-muted">{s.chart_title}</span>
						<button class="text-[11px] text-faint hover:text-ink" onclick={() => toggle(s.query, 'table')}>table</button>
						<button class="text-[11px] text-faint hover:text-ink" onclick={() => toggle(s.query, 'sql')}>query {s.query}</button>
					</div>
					{#if r}
						{#if openSql[s.query] === 'table'}<ResultTable columns={r.columns} rows={r.rows} />{:else}<WidgetView result={r} viz={s.viz} height={240} />{/if}
					{:else if st?.status === 'error'}
						<p class="whitespace-pre-wrap font-mono text-xs text-danger">{st.error}</p>
					{:else}
						<div class="flex h-[240px] items-center justify-center gap-2 text-sm text-muted"><Loader class="h-4 w-4 animate-spin" />Running the query in your browser…</div>
					{/if}
					{#if openSql[s.query] === 'sql' && st}
						<pre class="mt-3 overflow-x-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2.5 font-mono text-[11px] leading-relaxed text-muted">{st.sql}</pre>
						<a class="y-link mt-1 inline-flex items-center gap-1 text-xs" href={sqlHref(expandNow(st.sql))}><TerminalSquare class="h-3.5 w-3.5" />Open in SQL lab</a>
					{/if}
				</div>
			</section>
		{/each}

		{#if report.caveats.length}
			<div class="border-b border-line px-4 py-4 sm:px-6">
				<p class="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber"><TriangleAlert class="h-3.5 w-3.5" />Caveats</p>
				<ul class="list-disc space-y-0.5 pl-5 text-xs text-muted">
					{#each report.caveats as c, i (i)}<li>{c}</li>{/each}
				</ul>
			</div>
		{/if}

		{#if !working && mine.length && source === 'claude'}
			<div class="border-b border-line px-4 py-3 sm:px-6">
				<button class="flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink" onclick={() => (trailOpen = !trailOpen)} data-testid="research-trail">
					<ChevronRight class="h-3.5 w-3.5 transition-transform {trailOpen ? 'rotate-90' : ''}" />How Claude got here: {mine.length} {mine.length === 1 ? 'query' : 'queries'}{failed ? ` (${failed} failed and retried)` : ''} in {seconds} s
				</button>
				{#if trailOpen}
					<ol class="mt-3 flex flex-col gap-2.5">
						{#each mine as s (s.n)}{@render stepRow(s)}{/each}
					</ol>
				{/if}
			</div>
		{/if}

		<div class="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
			<button class="y-btn h-9" onclick={onsave} disabled={working}><LayoutGrid class="h-4 w-4" />Save as dashboard</button>
			<button class="y-btn h-9" onclick={onshare} disabled={working} data-testid="share-report"><Link2 class="h-4 w-4" />Share</button>
			<button class="y-btn h-9" onclick={oncopy} disabled={working}><Copy class="h-4 w-4" />Copy text</button>
			{#if usage}
				<span class="ml-auto text-xs text-faint tabular-nums" title="{usage.input} input, {usage.cacheRead} cached, {usage.cacheWrite} cache write, {usage.output} output tokens">≈ {fmtUsd(usage.usd)} · {mine.length} queries</span>
			{/if}
		</div>
	{/if}
</div>
