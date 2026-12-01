<script lang="ts">
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Square from '@lucide/svelte/icons/square';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import Clipboard from '@lucide/svelte/icons/clipboard-copy';
	import Play from '@lucide/svelte/icons/play';
	import Link2 from '@lucide/svelte/icons/link-2';
	import TerminalSquare from '@lucide/svelte/icons/square-terminal';
	import ChartColumn from '@lucide/svelte/icons/chart-column';
	import TableIcon from '@lucide/svelte/icons/table';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { onMount, tick } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import PageHeader from '$lib/ui/PageHeader.svelte';
	import InfoTip from '$lib/ui/InfoTip.svelte';
	import ResultTable from '$lib/sql/ResultTable.svelte';
	import WidgetView from '$lib/dashboards/WidgetView.svelte';
	import SaveToDashboard from '$lib/dashboards/SaveToDashboard.svelte';
	import { expandNow, runSql } from '$lib/dashboards/run';
	import { cancel, type QueryResult } from '$lib/lake/db';
	import { lake, started } from '$lib/lake/lake.svelte';
	import { hashParam, sqlHref } from '$lib/lake/links';
	import { copyText } from '$lib/ui/toast.svelte';
	import { dataGuide } from '$lib/ask/guide';
	import { refuse } from '$lib/ask/guard';
	import { parsePasted, toAnswer, type Answer } from '$lib/ask/answer';
	import { copyPrompt, firstTurn, followUpTurn, repairTurn, resultBrief, type TipInfo } from '$lib/ask/prompt';
	import { Conversation, MODELS, canRemember, errorText, forgetKey, loadKey, loadPrefs, saveKey, savePrefs, type Effort, type Usage } from '$lib/ask/claude';

	/*
	 * Ask Lens: a question in plain English becomes one DuckDB query, run in this browser, drawn as a chart.
	 * Two ways to get the query: Claude with the user's own API key (the browser calls the Claude API directly), or
	 * "copy prompt": paste a ready-made prompt into any chatbot and paste its reply back. Either way the query runs
	 * here, against the public data, and nothing goes to a BloxBean server (there is none).
	 */

	interface Turn {
		id: number;
		question: string;
		answer: Answer | null;
		status: 'asking' | 'running' | 'done' | 'error';
		apiError: string | null;
		error: string | null;
		usage: Usage | null;
		ms: number;
		chars: number;
		fixed: boolean;
		shared: boolean;
		view: 'chart' | 'table';
		source: 'claude' | 'pasted' | 'link';
	}

	type Mode = 'key' | 'copy';
	const MODE = 'lens:ask-mode';

	let mode = $state<Mode>('key');
	let key = $state('');
	let keyDraft = $state('');
	let remember = $state(false);
	let editingKey = $state(false);
	const prefs = loadPrefs();
	let model = $state(prefs.model);
	let effort = $state<Effort>(prefs.effort);

	let question = $state('');
	let pasted = $state('');
	let pasteError = $state<string | null>(null);
	let copied = $state(false);
	/** The last prompt built in copy mode, shown for manual copying when the clipboard refuses. */
	let promptText = $state<string | null>(null);
	let preparing = $state(false);
	let turns = $state<Turn[]>([]);
	const results = new SvelteMap<number, QueryResult>();
	let conv: Conversation | null = null;
	let abort: AbortController | null = null;
	let guideTokens = $state(0);
	let guideError = $state<string | null>(null);
	let nextId = 1;

	const busy = $derived(turns.some((t) => t.status === 'asking' || t.status === 'running'));
	const last = $derived(turns.at(-1) ?? null);
	const spent = $derived(turns.reduce((s, t) => s + (t.usage?.usd ?? 0), 0));

	const EXAMPLES = [
		'Transactions per day over the last 90 days',
		'Which dApps had the most transactions in the last 30 days?',
		'Treasury balance per epoch over the last two years',
		'Top 15 DReps by voting power, with their names',
		'Which pools made the most blocks in the last epoch?',
		'New NFTs minted per day this month'
	];

	onMount(() => {
		void loadKey().then((k) => {
			key = k.key;
			remember = k.remembered;
		});
		try {
			const m = localStorage.getItem(MODE);
			if (m === 'key' || m === 'copy') mode = m;
		} catch {
			/* storage unavailable */
		}
		dataGuide()
			.then((g) => (guideTokens = Math.round(g.length / 4)))
			.catch((e) => (guideError = e instanceof Error ? e.message : String(e)));
		const shared = hashParam('a');
		if (shared) openShared(shared);
	});

	function setMode(m: Mode) {
		mode = m;
		try {
			localStorage.setItem(MODE, m);
		} catch {
			/* storage unavailable */
		}
	}

	function setModel(m: string) {
		model = m;
		conv = null; // a conversation stays on one model (its thinking blocks belong to it)
		savePrefs({ model, effort });
	}

	function storeKey() {
		key = keyDraft.trim();
		void saveKey(key, remember).then((ok) => (remember = ok));
		keyDraft = '';
		editingKey = false;
	}

	function dropKey() {
		void forgetKey();
		key = '';
		remember = false;
		editingKey = true;
	}

	function tipInfo(): TipInfo {
		const t = lake.tip;
		return { date: t ? t.date.toISOString().slice(0, 10) : 'unknown', epoch: t?.epoch ?? 0 };
	}

	function push(q: string, source: Turn['source']): Turn {
		turns.push({ id: nextId++, question: q, answer: null, status: 'asking', apiError: null, error: null, usage: null, ms: 0, chars: 0, fixed: false, shared: source === 'link', view: 'chart', source });
		const t = turns[turns.length - 1];
		void tick().then(() => document.getElementById(`turn-${t.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
		return t;
	}

	const addUsage = (a: Usage | null, b: Usage): Usage =>
		a ? { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, usd: a.usd + b.usd } : b;

	async function ask(e?: SubmitEvent) {
		e?.preventDefault();
		const q = question.trim();
		if (!q || busy) return;
		if (mode === 'copy') return copyForChatbot();
		if (!key) {
			editingKey = true;
			return;
		}
		await started();
		let guide: string;
		try {
			guide = await dataGuide();
		} catch (err) {
			guideError = err instanceof Error ? err.message : String(err);
			return;
		}
		const prev = conv && last?.answer ? last : null;
		if (!prev) conv = new Conversation(model, guide);
		const text = prev ? followUpTurn(q, prev.answer!, resultBrief(results.get(prev.id) ?? null, prev.error)) : firstTurn(q, tipInfo());
		question = '';
		const t = push(q, 'claude');
		abort = new AbortController();
		try {
			const r = await conv!.send(key, text, effort, abort.signal, (n) => (t.chars = n));
			t.answer = r.answer;
			t.usage = r.usage;
			await runTurn(t, true);
		} catch (err) {
			t.apiError = await errorText(err);
			t.status = 'error';
			// The failed turn is not in the conversation; the next question starts from the last good one.
		}
	}

	/** Runs a turn's SQL; with Claude, one failed run is sent back once for a fix. */
	async function runTurn(t: Turn, repair: boolean) {
		const a = t.answer;
		if (!a) return;
		results.delete(t.id);
		t.error = null;
		if (!a.sql) {
			t.status = 'done';
			return;
		}
		const why = refuse(a.sql);
		if (why) t.error = why;
		else {
			t.status = 'running';
			const t0 = performance.now();
			try {
				results.set(t.id, await runSql(a.sql));
			} catch (err) {
				t.error = err instanceof Error ? err.message : String(err);
			}
			t.ms = performance.now() - t0;
		}
		if (t.error && repair && t.source === 'claude' && conv && key && t.error !== 'Interrupted') {
			t.status = 'asking';
			t.chars = 0;
			try {
				abort = new AbortController();
				const r = await conv.send(key, repairTurn(placeholders(t.error)), effort, abort.signal, (n) => (t.chars = n));
				t.answer = r.answer;
				t.usage = addUsage(t.usage, r.usage);
				t.fixed = true;
				return runTurn(t, false);
			} catch (err) {
				t.apiError = await errorText(err);
			}
		}
		t.status = t.error ? 'error' : 'done';
		if (!results.get(t.id) || !(results.get(t.id)!.rows.length > 1)) t.view = 'table';
	}

	/** Summary-file URLs in a DuckDB error, written back as the {name} placeholders the model uses. */
	const placeholders = (text: string) =>
		text
			.replace(/\n?LINE \d+:.*(\n\s*\^)?/g, '') // DuckDB's excerpt of the expanded SQL: Claude has the query already
			.replace(/read_parquet\('[^']*\/([a-z_]+)\.parquet(?:\?[^']*)?'\)/g, '{$1}').replace(/'https?:\/\/[^']*\/([a-z_]+)\.parquet(?:\?[^']*)?'/g, '{$1}');

	function stop() {
		abort?.abort();
		void cancel();
	}

	function newThread() {
		conv = null;
		turns = [];
		results.clear();
		question = '';
	}

	// ---- copy-prompt mode ----------------------------------------------------------------------------------------

	async function copyForChatbot() {
		const q = question.trim();
		if (!q) return;
		preparing = true;
		try {
			await started();
			const guide = await dataGuide();
			const prev = last?.answer ? { answer: last.answer, brief: resultBrief(results.get(last.id) ?? null, last.error) } : undefined;
			const text = copyPrompt(guide, q, tipInfo(), prev);
			copied = await copyText(text, 'Prompt copied: paste it into your chatbot');
			promptText = copied ? null : text;
		} catch (err) {
			guideError = err instanceof Error ? err.message : String(err);
		} finally {
			preparing = false;
		}
	}

	async function runPasted() {
		pasteError = null;
		const a = parsePasted(pasted);
		if (!a) {
			pasteError = 'No query found. Paste the whole reply: a ```json block or a ```sql block.';
			return;
		}
		const t = push(question.trim() || a.title, 'pasted');
		t.answer = a;
		pasted = '';
		copied = false;
		question = '';
		await started();
		await runTurn(t, false);
	}

	// ---- share ---------------------------------------------------------------------------------------------------

	const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
	const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

	function share(t: Turn) {
		if (!t.answer) return;
		const a = t.answer;
		const body = b64(JSON.stringify({ q: t.question, title: a.title, sql: a.sql, explanation: a.explanation, note: a.note, viz: a.viz }));
		copyText(`${location.origin}${location.pathname}#/ask?a=${body}`, 'Link copied: it opens this answer and runs its query');
	}

	async function openShared(s: string) {
		try {
			const o = JSON.parse(unb64(s));
			const t = push(typeof o.q === 'string' ? o.q : 'Shared question', 'link');
			t.answer = toAnswer(o);
			await started();
			await runTurn(t, false);
		} catch {
			/* a broken link: show the empty page */
		}
	}

	const fmtUsd = (v: number) => (v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(3)}`);
	const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
</script>

<svelte:head><title>Ask Lens · Yaci Lens</title></svelte:head>

<PageHeader kind="Analytics · plain English to SQL" title="Ask Lens">
	{#snippet icon()}<Sparkles class="h-5 w-5" />{/snippet}
	{#snippet actions()}
		<InfoTip label="How Ask Lens works">
			<p class="mb-1.5">Your question becomes one DuckDB query over the published Parquet data. The query runs in this browser, like everything in Lens, and the result is drawn as a chart.</p>
			<p class="mb-1.5"><b class="text-ink">With your Claude API key</b>, this browser sends the question and a data guide (table and column descriptions, rules, examples) straight to Anthropic's API, billed to your account. A follow-up also sends the previous query and its first rows. Lens has no server: nobody else sees your key or questions. A remembered key is stored encrypted, with an encryption key this page can use but never read; browser extensions allowed on this site could still use it, so give the key a spending limit.</p>
			<p class="mb-1.5"><b class="text-ink">Copy prompt</b> needs no key: paste the prompt into Claude.ai or any chatbot, then paste its reply back.</p>
			<p>Always check the SQL: an answer can look right and still count the wrong thing. Generated queries can only read; anything else is refused.</p>
		</InfoTip>
		{#if turns.length}<button class="y-btn h-9" onclick={newThread}><RotateCcw class="h-4 w-4" />New question</button>{/if}
	{/snippet}
	Ask about Cardano's history in plain English. Get the SQL, the numbers and a chart. Data is a daily snapshot, two days behind the chain.
</PageHeader>

<div class="mx-auto flex max-w-4xl flex-col gap-5">
	<!-- How to get the query -->
	<div class="flex flex-wrap items-center gap-2">
		<div class="grid w-full grid-cols-2 rounded-xl border border-line p-0.5 sm:flex sm:w-auto" role="tablist">
			<button role="tab" aria-selected={mode === 'key'} class="flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm sm:h-8 {mode === 'key' ? 'bg-surface-2 text-ink' : 'text-muted'}" onclick={() => setMode('key')} data-testid="mode-key"><KeyRound class="h-4 w-4 shrink-0" /><span class="hidden sm:inline">Your Claude API key</span><span class="sm:hidden">Claude API key</span></button>
			<button role="tab" aria-selected={mode === 'copy'} class="flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm sm:h-8 {mode === 'copy' ? 'bg-surface-2 text-ink' : 'text-muted'}" onclick={() => setMode('copy')} data-testid="mode-copy"><Clipboard class="h-4 w-4 shrink-0" /><span>Copy prompt<span class="hidden sm:inline"> (any chatbot, no key)</span></span></button>
		</div>
		{#if mode === 'key' && key && !editingKey}
			<span class="flex w-full flex-wrap items-center gap-2 text-xs text-muted sm:ml-auto sm:w-auto">
				<span class="flex w-full gap-2 sm:w-auto">
					<select class="y-input h-9 min-w-0 flex-1 py-0 text-base sm:h-8 sm:w-auto sm:flex-none sm:text-xs" value={model} onchange={(e) => setModel(e.currentTarget.value)} aria-label="Model">
					{#each MODELS as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
				</select>
				<select class="y-input h-9 w-32 shrink-0 py-0 text-base sm:h-8 sm:w-auto sm:text-xs" bind:value={effort} onchange={() => savePrefs({ model, effort })} aria-label="Effort">
					<option value="low">Quick</option>
					<option value="medium">Normal</option>
					<option value="high">Thorough</option>
				</select>
				</span>
				<span class="font-mono">key ····{key.slice(-4)}</span>
				<button class="y-link" onclick={() => (editingKey = true)}>change</button>
				<button class="y-link" onclick={dropKey} data-testid="forget-key">forget</button>
			</span>
		{/if}
	</div>

	<!-- The thread -->
	{#each turns as t (t.id)}
		{@const r = results.get(t.id)}
		<article id="turn-{t.id}" class="flex scroll-mt-20 flex-col gap-3" data-testid="turn">
			<div class="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand/10 px-4 py-2.5 text-sm text-ink">{t.question}</div>
			<div class="y-panel min-w-0 overflow-hidden">
				{#if t.status === 'asking'}
					<div class="flex items-center gap-3 p-5 text-sm text-muted">
						<span class="h-2.5 w-2.5 animate-pulse rounded-full bg-brand"></span>
						{t.fixed || t.error ? 'The query failed; asking Claude to fix it…' : t.chars ? `Writing the query… ${t.chars} characters` : 'Claude is thinking about the data…'}
						<button class="y-btn ml-auto h-8" onclick={stop}><Square class="h-3.5 w-3.5" />Stop</button>
					</div>
				{/if}
				{#if t.apiError}<div class="m-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">{t.apiError}</div>{/if}
				{#if t.answer && t.status !== 'asking'}
					{@const a = t.answer}
					<div class="border-b border-line px-4 py-4 sm:px-5">
						<div class="flex flex-wrap items-start gap-2">
							<h3 class="min-w-0 flex-1 font-display text-lg font-semibold" data-testid="answer-title">{a.title}</h3>
							{#if t.source === 'pasted'}<span class="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">from your chatbot</span>{:else if t.source === 'link'}<span class="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">shared link</span>{/if}
							{#if t.fixed}<span class="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">fixed after an error</span>{/if}
						</div>
						{#if a.explanation}<p class="mt-1 text-sm text-muted">{a.explanation}</p>{/if}
						{#if a.note}<p class="mt-2 flex items-start gap-1.5 text-sm text-amber"><TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />{a.note}</p>{/if}
					</div>
					{#if t.status === 'running'}
						<div class="flex items-center gap-3 p-5 text-sm text-muted">
							<span class="h-2.5 w-2.5 animate-pulse rounded-full bg-cyan"></span>Running the query in your browser…
							<button class="y-btn ml-auto h-8" onclick={stop}><Square class="h-3.5 w-3.5" />Cancel</button>
						</div>
					{:else if t.error}
						<div class="m-4 whitespace-pre-wrap rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 font-mono text-xs text-danger" data-testid="answer-error">{t.error}</div>
					{:else if r}
						<div class="flex items-center gap-2 px-4 pt-3 text-xs text-muted sm:px-5">
							<div class="flex rounded-lg border border-line p-0.5">
								<button class="flex h-7 items-center gap-1.5 rounded-md px-2.5 {t.view === 'chart' ? 'bg-surface-2 text-ink' : ''}" onclick={() => (t.view = 'chart')}><ChartColumn class="h-3.5 w-3.5" />Chart</button>
								<button class="flex h-7 items-center gap-1.5 rounded-md px-2.5 {t.view === 'table' ? 'bg-surface-2 text-ink' : ''}" onclick={() => (t.view = 'table')}><TableIcon class="h-3.5 w-3.5" />Table</button>
							</div>
							<span class="ml-auto tabular-nums">{r.rows.length.toLocaleString('en-US')} rows{r.truncated ? ' (cut)' : ''} · {(t.ms / 1000).toFixed(2)} s</span>
						</div>
						<div class="p-3 sm:p-5" data-testid="answer-result">
							{#if t.view === 'chart'}<WidgetView result={r} viz={a.viz} height={260} />{:else}<ResultTable columns={r.columns} rows={r.rows} />{/if}
						</div>
					{/if}
					<details class="border-t border-line px-4 py-3 sm:px-5" open={!!t.error}>
						<summary class="cursor-pointer text-xs font-medium text-muted">SQL (edit and run again)</summary>
						<textarea class="y-input mt-2 min-h-[140px] w-full font-mono text-xs leading-relaxed" spellcheck="false" bind:value={a.sql} data-testid="answer-sql"></textarea>
						<button class="y-btn mt-2 h-8" onclick={() => runTurn(t, false)} disabled={busy}><Play class="h-3.5 w-3.5" />Run</button>
					</details>
					<div class="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-5">
						<SaveToDashboard sql={a.sql} name={a.title} viz={a.viz} />
						<a class="y-btn h-9" href={sqlHref(expandNow(a.sql))}><TerminalSquare class="h-4 w-4" />Open in SQL lab</a>
						<button class="y-btn h-9" onclick={() => share(t)} data-testid="share-answer"><Link2 class="h-4 w-4" />Share</button>
						{#if t.usage}
							<span class="ml-auto text-xs text-faint tabular-nums" title="{t.usage.input} input, {t.usage.cacheRead} cached, {t.usage.cacheWrite} cache write, {t.usage.output} output tokens">≈ {fmtUsd(t.usage.usd)} · {k(t.usage.cacheRead + t.usage.cacheWrite + t.usage.input)} in, {k(t.usage.output)} out</span>
						{/if}
					</div>
				{/if}
			</div>
		</article>
	{/each}

	{#if mode === 'key' && (!key || editingKey)}
		<section class="y-panel p-4 sm:p-5" data-testid="key-panel">
			<h2 class="mb-1 font-semibold">Use your own Claude API key</h2>
			<p class="mb-3 text-sm text-muted">
				Get one on <a class="y-link" href="https://console.anthropic.com/" target="_blank" rel="noreferrer">console.anthropic.com</a>. This browser calls Anthropic's API directly with it and you pay Anthropic for what you use, typically a few cents per question with Opus (less with Haiku). Lens has no server, so the key never reaches BloxBean.
			</p>
			<form class="flex flex-col gap-2 sm:flex-row" onsubmit={(e) => (e.preventDefault(), storeKey())}>
				<input class="y-input h-10 min-w-0 font-mono text-base sm:flex-1 sm:text-sm" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" bind:value={keyDraft} data-testid="key-input" />
				<button class="y-btn y-btn-primary h-10 px-4" disabled={!keyDraft.trim()}>Use key</button>
			</form>
			<label class="mt-2 flex items-start gap-2 text-xs text-muted"><input class="mt-0.5 shrink-0" type="checkbox" bind:checked={remember} disabled={!canRemember()} />Remember on this device (stored encrypted in this browser; off: forgotten when you close the tab)</label>
			<p class="mt-2 flex items-start gap-1.5 text-xs text-amber"><TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>Only paste a key on a device you trust, and set a spending limit on it in the Anthropic console. No key? Use <button class="y-link" onclick={() => setMode('copy')}>Copy prompt</button> instead.</span></p>
		</section>
	{/if}

	<!-- Ask -->
	<section class="y-panel p-4 sm:p-5">
		<form onsubmit={ask}>
			<label class="mb-2 block text-sm font-medium" for="ask-q">{turns.length && last?.answer ? 'Ask a follow-up, or a new question' : 'Ask a question about Cardano history'}</label>
			<div class="flex items-end gap-2">
				<textarea
					id="ask-q"
					class="y-input h-auto min-h-[52px] min-w-0 flex-1 resize-y py-3 text-base sm:h-10 sm:text-sm"
					rows="3"
					placeholder={turns.length ? 'e.g. only the top 10, or per epoch instead' : 'e.g. Which dApps had the most transactions in the last 30 days?'}
					enterkeyhint={mode === 'copy' ? 'done' : 'send'}
					bind:value={question}
					onkeydown={(e) => {
						if (e.key === 'Enter' && !e.shiftKey) {
							e.preventDefault();
							void ask();
						}
					}}
					data-testid="ask-input"
				></textarea>
				{#if busy && mode === 'key'}
					<button type="button" class="y-btn h-[52px] shrink-0 px-4" onclick={stop} aria-label="Stop"><Square class="h-4 w-4" /><span class="hidden sm:inline">Stop</span></button>
				{:else}
					<button class="y-btn y-btn-primary h-[52px] shrink-0 px-4" disabled={!question.trim()} aria-label={mode === 'copy' ? 'Copy prompt' : 'Ask'} data-testid="ask-go">
						{#if mode === 'copy'}<Clipboard class="h-4 w-4" /><span class="hidden sm:inline">Copy prompt</span>{:else}<ArrowUp class="h-4 w-4" /><span class="hidden sm:inline">Ask</span>{/if}
					</button>
				{/if}
			</div>
		</form>
		{#if !turns.length}
			<div class="mt-3 flex flex-wrap gap-2">
				{#each EXAMPLES as x (x)}
					<button class="rounded-full border border-line px-3 py-1.5 text-left text-xs text-muted hover:border-brand/40 hover:text-ink" onclick={() => (question = x)}>{x}</button>
				{/each}
			</div>
		{/if}

		{#if mode === 'copy'}
			<ol class="mt-4 space-y-3 border-t border-line pt-4 text-sm">
				<li class="flex gap-3"><span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand/10 text-xs font-semibold text-brand">1</span><span class="text-muted">Type the question and press <b class="text-ink">Copy prompt</b>. It copies the question with a guide to the data{guideTokens ? ` (about ${k(guideTokens)} tokens)` : ''}{last?.answer ? ', plus your last query so the chatbot can refine it' : ''}.{#if preparing}<span class="ml-1">Preparing…</span>{:else if copied}<span class="ml-1 text-cyan" data-testid="copied">Copied.</span>{/if}</span></li>
				{#if promptText}
					<li class="ml-9">
						<p class="mb-1 text-xs text-amber">The browser blocked the clipboard. Select the prompt below and copy it yourself.</p>
						<textarea class="y-input h-28 w-full font-mono text-[11px]" readonly value={promptText} onfocus={(e) => e.currentTarget.select()} data-testid="prompt-text"></textarea>
					</li>
				{/if}
				<li class="flex gap-3"><span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand/10 text-xs font-semibold text-brand">2</span><span class="text-muted">Paste it into <a class="y-link" href="https://claude.ai/new" target="_blank" rel="noreferrer">Claude.ai</a> or any chatbot you like.</span></li>
				<li class="flex gap-3">
					<span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand/10 text-xs font-semibold text-brand">3</span>
					<div class="min-w-0 flex-1">
						<span class="text-muted">Paste its whole reply here and run it.</span>
						<textarea class="y-input mt-2 min-h-[90px] w-full font-mono text-base sm:text-xs" placeholder={'```json\n{ "title": …, "sql": …, … }\n```'} bind:value={pasted} oninput={() => (pasteError = null)} data-testid="paste-input"></textarea>
						{#if pasteError}<p class="mt-1 text-xs text-danger">{pasteError}</p>{/if}
						<button class="y-btn y-btn-primary mt-2 h-9" onclick={runPasted} disabled={!pasted.trim() || busy} data-testid="paste-run"><Play class="h-4 w-4" />Run the answer</button>
					</div>
				</li>
			</ol>
		{/if}
		{#if guideError}<p class="mt-3 text-xs text-danger">Could not read the data catalog: {guideError}</p>{/if}
		{#if spent > 0}<p class="mt-3 text-right text-xs text-faint tabular-nums">This session: ≈ {fmtUsd(spent)} on your Claude account</p>{/if}
	</section>
</div>
