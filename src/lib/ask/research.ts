import type Anthropic from '@anthropic-ai/sdk';
import type { QueryResult } from '$lib/lake/db';
import { label, isNumeric, num, runSql } from '$lib/dashboards/run';
import type { Viz, VizType, Format } from '$lib/dashboards/store.svelte';
import { refuse } from './guard';
import { cost, type Effort, type Usage } from './claude';
import { errorForModel } from './prompt';

/*
 * Research mode: Claude investigates a question with several queries before answering. It is given one tool,
 * run_sql, which this browser carries out (DuckDB-WASM over the public data, the same read-only guard as one-chart
 * answers), and sees each result before deciding the next query. It ends by calling `report` with a short write-up
 * whose charts point at queries it ran, so every chart shows data Claude actually saw. Nothing goes to BloxBean:
 * the loop runs here, against the Claude API with the user's own key.
 */

/** One query Claude ran (numbered across the session, so a follow-up report can point at earlier ones). */
export interface Step {
	n: number;
	purpose: string;
	sql: string;
	status: 'running' | 'done' | 'error';
	error: string | null;
	rows: number;
	ms: number;
}

export interface Section {
	heading: string;
	finding: string;
	/** The step whose result the chart shows. */
	query: number;
	chart_title: string;
	viz: Viz;
}

export interface Report {
	title: string;
	summary: string;
	sections: Section[];
	caveats: string[];
}

/** Hard limits per question: queries Claude may run, and API calls (a call can hold several queries). */
export const DEPTHS = { quick: 5, deep: 10 } as const;
export type Depth = keyof typeof DEPTHS;

const TYPES: VizType[] = ['table', 'stat', 'line', 'area', 'bar', 'stacked', 'barlist', 'split'];
const FORMATS: Format[] = ['number', 'ada', 'percent'];

const VIZ_SCHEMA = {
	type: 'object',
	additionalProperties: false,
	required: ['type', 'x', 'y', 'format'],
	properties: {
		type: { type: 'string', enum: TYPES },
		x: { type: 'string', description: 'The x/label column, or "" for the first column.' },
		y: { type: 'array', items: { type: 'string' }, description: 'Value columns, or [] for every numeric column.' },
		format: { type: 'string', enum: FORMATS }
	}
};

const TOOLS: Anthropic.Tool[] = [
	{
		name: 'run_sql',
		description:
			"Runs one read-only DuckDB query in the user's browser over the published data (summary-pack placeholders and lake tables, as in the data guide) and returns the columns, the row count, numeric ranges and the rows (long results are shortened to their first and last rows). Use it to explore and to produce the result each chart in the report will show. A failed query returns the DuckDB error: fix it and try again.",
		input_schema: {
			type: 'object',
			additionalProperties: false,
			required: ['purpose', 'sql'],
			properties: {
				purpose: { type: 'string', description: 'What this query checks, in a few words the user will see (e.g. "Daily DEX transactions since Conway").' },
				sql: { type: 'string', description: 'One read-only DuckDB statement using the {name} placeholders.' }
			}
		},
		strict: true,
		eager_input_streaming: true
	},
	{
		name: 'report',
		description:
			"Shows the finished research to the user. Call it once, after the queries, as the last step. Every section's chart is the result of a query you ran (by its number), so run the exact query a chart needs before you report it.",
		input_schema: {
			type: 'object',
			additionalProperties: false,
			required: ['title', 'summary', 'sections', 'caveats'],
			properties: {
				title: { type: 'string', description: 'A short headline answer (not the question).' },
				summary: { type: 'string', description: 'The answer in 2–4 plain sentences with the key numbers from the results.' },
				sections: {
					type: 'array',
					description: '2 to 6 findings, most important first.',
					items: {
						type: 'object',
						additionalProperties: false,
						required: ['heading', 'finding', 'query', 'chart_title', 'viz'],
						properties: {
							heading: { type: 'string', description: 'The finding as a short headline.' },
							finding: { type: 'string', description: '1–3 sentences with concrete numbers taken from the query result.' },
							query: { type: 'integer', description: 'The number of the query (run_sql call) whose result the chart shows.' },
							chart_title: { type: 'string' },
							viz: VIZ_SCHEMA
						}
					}
				},
				caveats: { type: 'array', items: { type: 'string' }, description: 'What the numbers do not cover or approximate; [] if nothing notable.' }
			}
		},
		strict: true,
		eager_input_streaming: true
	}
];

const RULES = `## Research mode
The user wants a short research report, not a single chart. Work like an analyst:
1. Think about what would answer the question well, then run queries with run_sql. Look at each result before the next query: check that numbers are plausible, notice what is surprising, and follow it up.
2. Start broad and cheap (summary pack), then narrow down. Lake queries stay narrow: filter on the partition column to about a month of days or a few epochs.
3. You have a budget of {budget} queries for this question. Several queries in one turn are fine when they do not depend on each other.
4. Finish by calling report once. Each section's chart points at one query you ran by its number; run the exact query a chart needs (ordered, aliased and limited for the chart) before you report. Prefer 3–5 sections.
5. Every number in the report must come from a query result you saw. Do not guess figures. If the data cannot answer part of the question, say so in caveats.
6. A follow-up question continues the research: query numbers carry on, earlier results can be reused, and you end with a new report about the follow-up.
Chart and column rules are the same as in the data guide (viz.type, viz.x, viz.y, viz.format).`;

/** A result as Claude sees it: columns, ranges and rows, kept to a few KB. */
export function describeResult(r: QueryResult): string {
	const cols = r.columns.map((c) => `${c.name} (${c.kind})`).join(', ');
	const cell = (v: unknown, i: number) => label(v, r.columns[i]).replace(/\s+/g, ' ').slice(0, 60);
	const line = (row: unknown[]) => row.map(cell).join('\t');
	const n = r.rows.length;
	const out = [`${n} row${n === 1 ? '' : 's'}${r.truncated ? ' (cut at the row limit)' : ''}. Columns: ${cols}`];
	const ranges = r.columns
		.map((c, i) => {
			if (!isNumeric(c) || n < 3) return null;
			const vs = r.rows.map((row) => num(row[i])).filter((v) => Number.isFinite(v));
			if (!vs.length) return null;
			const fmt = (v: number) => (Math.abs(v) >= 1e4 ? Math.round(v).toLocaleString('en-US') : String(Math.round(v * 1e4) / 1e4));
			return `${c.name}: min ${fmt(Math.min(...vs))}, max ${fmt(Math.max(...vs))}, first ${fmt(vs[0])}, last ${fmt(vs[vs.length - 1])}`;
		})
		.filter(Boolean);
	if (ranges.length) out.push(`Ranges: ${ranges.join('; ')}`);
	out.push(r.columns.map((c) => c.name).join('\t'));
	if (n <= 40) out.push(...r.rows.map(line));
	else out.push(...r.rows.slice(0, 25).map(line), `… ${n - 35} rows not shown …`, ...r.rows.slice(-10).map(line));
	return out.join('\n');
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** A report from the tool input, checked (eager streaming can leave a partial object if a stream is cut). */
export function toReport(o: unknown, steps: Map<number, Step>): Report | null {
	const r = (o ?? {}) as Record<string, unknown>;
	if (!str(r.title) || !Array.isArray(r.sections)) return null;
	const sections: Section[] = [];
	for (const s of r.sections.slice(0, 8)) {
		const x = (s ?? {}) as Record<string, unknown>;
		const v = (x.viz ?? {}) as Record<string, unknown>;
		const q = Number(x.query);
		if (steps.get(q)?.status !== 'done') continue;
		sections.push({
			heading: str(x.heading) || 'Finding',
			finding: str(x.finding),
			query: q,
			chart_title: str(x.chart_title) || str(x.heading),
			viz: {
				type: TYPES.includes(v.type as VizType) ? (v.type as VizType) : 'auto',
				x: str(v.x) || null,
				y: Array.isArray(v.y) && v.y.length ? v.y.filter((c): c is string => typeof c === 'string') : null,
				format: FORMATS.includes(v.format as Format) ? (v.format as Format) : 'number'
			}
		});
	}
	return { title: str(r.title), summary: str(r.summary), sections, caveats: Array.isArray(r.caveats) ? r.caveats.filter((c): c is string => typeof c === 'string' && !!c.trim()) : [] };
}

export interface Progress {
	/** What Claude is doing now, for the status line. */
	phase: 'thinking' | 'writing' | 'running' | 'reporting';
	chars: number;
}

export interface Hooks {
	onStep(step: Step): void;
	onStepDone(step: Step, result: QueryResult | null): void;
	onProgress(p: Progress): void;
	onUsage(u: Usage): void;
}

/**
 * A research conversation: the cached data guide plus research rules, and the turns so far (assistant turns kept
 * as returned, thinking included, so the reasoning carries over between tool calls and follow-ups).
 */
export class Research {
	messages: Anthropic.MessageParam[] = [];
	steps = new Map<number, Step>();
	results = new Map<number, QueryResult>();
	/** tool_result blocks still owed to Claude (the last report call), sent with the next question. */
	#pending: Anthropic.ToolResultBlockParam[] = [];

	/** `offset`: query numbers start after it (the page may already show queries from a shared report). */
	constructor(
		readonly model: string,
		readonly guide: string,
		readonly offset = 0
	) {}

	/** Investigates one question (or follow-up) and returns the report. */
	async ask(key: string, text: string, effort: Effort, depth: Depth, hooks: Hooks, signal: AbortSignal): Promise<Report> {
		const { default: Client } = await import('@anthropic-ai/sdk');
		// The user's own key, used from their own browser (see claude.ts).
		const client = new Client({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1 });
		const budget = DEPTHS[depth];
		const system: Anthropic.TextBlockParam[] = [
			{ type: 'text', text: this.guide, cache_control: { type: 'ephemeral' } },
			{ type: 'text', text: RULES.replace('{budget}', String(budget)) }
		];
		// On failure this.messages and #pending stay as they were, so the next question continues from the last report.
		let messages: Anthropic.MessageParam[] = [...this.messages, { role: 'user', content: [...this.#pending, { type: 'text', text }] }];
		let used = 0;
		let nudged = false;

		for (let call = 0; call < budget + 4; call++) {
			hooks.onProgress({ phase: 'thinking', chars: 0 });
			const stream = client.messages.stream(
				{
					model: this.model,
					max_tokens: 16000,
					cache_control: { type: 'ephemeral' },
					system,
					tools: TOOLS,
					thinking: { type: 'adaptive' },
					messages,
					output_config: { effort }
				},
				{ signal }
			);
			let chars = 0;
			stream.on('streamEvent', (e) => {
				if (e.type !== 'content_block_delta') return;
				const d = e.delta;
				const n = d.type === 'text_delta' ? d.text.length : d.type === 'input_json_delta' ? d.partial_json.length : d.type === 'thinking_delta' ? d.thinking.length : 0;
				if (n) hooks.onProgress({ phase: d.type === 'input_json_delta' ? 'writing' : 'thinking', chars: (chars += n) });
			});
			const msg = await stream.finalMessage();
			hooks.onUsage(cost(this.model, msg.usage));
			if (msg.stop_reason === 'refusal') throw new Error('Claude declined to research this question.');
			if (msg.stop_reason === 'max_tokens') throw new Error('Claude ran out of room while writing. Try a narrower question.');
			messages = [...messages, { role: 'assistant', content: msg.content }];

			const calls = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
			if (!calls.length) {
				// Ended with text instead of a report: ask once for the report, else show the text as the answer.
				const said = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
				if (nudged || !this.steps.size) throw new Error(said || 'Claude stopped without a report.');
				nudged = true;
				messages = [...messages, { role: 'user', content: 'Call the report tool now with what you found.' }];
				continue;
			}

			const results: Anthropic.ToolResultBlockParam[] = [];
			let report: Report | null = null;
			for (const c of calls) {
				const input = (c.input ?? {}) as Record<string, unknown>;
				if (c.name === 'report') {
					hooks.onProgress({ phase: 'reporting', chars: 0 });
					report = toReport(input, this.steps);
					if (report?.sections.length) results.push({ type: 'tool_result', tool_use_id: c.id, content: 'The report is shown to the user.' });
					else {
						report = null;
						results.push({ type: 'tool_result', tool_use_id: c.id, is_error: true, content: `The report was incomplete or pointed at queries that were not run (run so far: ${[...this.steps.keys()].join(', ') || 'none'}). Send it again.` });
					}
					continue;
				}
				if (c.name !== 'run_sql' || typeof input.sql !== 'string' || !input.sql.trim()) {
					results.push({ type: 'tool_result', tool_use_id: c.id, is_error: true, content: 'Unknown tool or missing sql: call run_sql with { purpose, sql }.' });
					continue;
				}
				if (used >= budget) {
					results.push({ type: 'tool_result', tool_use_id: c.id, is_error: true, content: `The query budget (${budget}) is used up. Call report now with what you have.` });
					continue;
				}
				used++;
				results.push(await this.#run(c.id, str(input.purpose), input.sql, used, budget, hooks, signal));
			}

			if (report) {
				// Every tool call of this turn (the report and any queries beside it) is owed a result: sent with the
				// next question, which keeps the conversation valid for follow-ups.
				this.#pending = results;
				this.messages = messages;
				return report;
			}
			messages = [...messages, { role: 'user', content: results }];
		}
		throw new Error('The research took too many steps without a report. Try a narrower question.');
	}

	async #run(id: string, purpose: string, sql: string, used: number, budget: number, hooks: Hooks, signal: AbortSignal): Promise<Anthropic.ToolResultBlockParam> {
		const n = this.offset + this.steps.size + 1;
		const step: Step = { n, purpose: purpose || 'Query', sql: sql.trim().replace(/;\s*$/, ''), status: 'running', error: null, rows: 0, ms: 0 };
		this.steps.set(n, step);
		hooks.onStep(step);
		hooks.onProgress({ phase: 'running', chars: 0 });
		const left = `(${budget - used} of ${budget} queries left)`;
		const why = refuse(step.sql);
		if (why) {
			step.status = 'error';
			step.error = why;
			hooks.onStepDone(step, null);
			return { type: 'tool_result', tool_use_id: id, is_error: true, content: `Query ${n} was refused: ${why} ${left}` };
		}
		const t0 = performance.now();
		try {
			const r = await runSql(step.sql);
			if (signal.aborted) throw new Error('Stopped.');
			step.ms = performance.now() - t0;
			step.rows = r.rows.length;
			step.status = 'done';
			this.results.set(n, r);
			hooks.onStepDone(step, r);
			return { type: 'tool_result', tool_use_id: id, content: `Query ${n} ${left}, ${(step.ms / 1000).toFixed(1)} s: ${describeResult(r)}` };
		} catch (e) {
			step.ms = performance.now() - t0;
			step.status = 'error';
			step.error = e instanceof Error ? e.message : String(e);
			hooks.onStepDone(step, null);
			if (signal.aborted || step.error === 'Interrupted') throw new Error('Stopped.');
			return { type: 'tool_result', tool_use_id: id, is_error: true, content: `Query ${n} failed ${left}: ${errorForModel(step.error).slice(0, 1500)}` };
		}
	}
}

// ---- sharing and saving -------------------------------------------------------------------------------------------

/** A report with the SQL behind each chart: what a share link and a saved dashboard carry. */
export interface SharedReport {
	q: string;
	title: string;
	summary: string;
	caveats: string[];
	sections: { heading: string; finding: string; chart_title: string; sql: string; viz: Viz }[];
}

export function shareable(question: string, r: Report, steps: Map<number, Step>): SharedReport {
	return {
		q: question,
		title: r.title,
		summary: r.summary,
		caveats: r.caveats,
		sections: r.sections.flatMap((s) => {
			const st = steps.get(s.query);
			return st ? [{ heading: s.heading, finding: s.finding, chart_title: s.chart_title, sql: st.sql, viz: s.viz }] : [];
		})
	};
}

/** A shared report from an untrusted link, checked and bounded; null if it isn't one. */
export function sanitizeShared(o: unknown): SharedReport | null {
	const r = (o ?? {}) as Record<string, unknown>;
	if (!str(r.title) || !Array.isArray(r.sections)) return null;
	const cut = (v: unknown, n: number) => str(v).slice(0, n);
	const sections = r.sections.slice(0, 8).flatMap((s) => {
		const x = (s ?? {}) as Record<string, unknown>;
		const v = (x.viz ?? {}) as Record<string, unknown>;
		const sql = cut(x.sql, 20_000).trim();
		if (!sql) return [];
		return [
			{
				heading: cut(x.heading, 200),
				finding: cut(x.finding, 1200),
				chart_title: cut(x.chart_title, 200),
				sql,
				viz: {
					type: TYPES.includes(v.type as VizType) ? (v.type as VizType) : ('auto' as VizType),
					x: cut(v.x, 80) || null,
					y: Array.isArray(v.y) ? v.y.filter((c): c is string => typeof c === 'string').slice(0, 7).map((c) => c.slice(0, 80)) : null,
					format: FORMATS.includes(v.format as Format) ? (v.format as Format) : ('number' as Format)
				}
			}
		];
	});
	if (!sections.length) return null;
	return {
		q: cut(r.q, 1000),
		title: cut(r.title, 200),
		summary: cut(r.summary, 2000),
		caveats: Array.isArray(r.caveats) ? r.caveats.filter((c): c is string => typeof c === 'string').slice(0, 8).map((c) => c.slice(0, 400)) : [],
		sections
	};
}

/** The report as plain text (for pasting into a post or a doc). */
export function reportText(r: SharedReport, link?: string): string {
	const parts = [r.title, '', r.summary, ''];
	for (const s of r.sections) parts.push(`• ${s.heading}: ${s.finding}`);
	if (r.caveats.length) parts.push('', `Caveats: ${r.caveats.join(' ')}`);
	if (link) parts.push('', link);
	return parts.join('\n');
}
