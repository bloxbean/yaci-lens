import type { Viz, VizType, Format } from '$lib/dashboards/store.svelte';

/* What Ask Lens gets back for a question, from Claude (structured output) or pasted from any chatbot. */

export interface Answer {
	title: string;
	sql: string;
	explanation: string;
	note: string;
	viz: Viz;
}

const TYPES: VizType[] = ['auto', 'table', 'stat', 'line', 'area', 'bar', 'stacked', 'barlist', 'split'];
const FORMATS: Format[] = ['number', 'ada', 'percent'];

/** JSON schema for structured output (every property required, no extras: what strict schemas need). */
export const ANSWER_SCHEMA = {
	type: 'object',
	additionalProperties: false,
	required: ['title', 'sql', 'explanation', 'note', 'viz'],
	properties: {
		title: { type: 'string', description: 'A short chart title.' },
		sql: { type: 'string', description: 'One read-only DuckDB statement using the placeholders, or "" if none fits.' },
		explanation: { type: 'string', description: 'What the numbers count, the range, caveats. One or two sentences.' },
		note: { type: 'string', description: '"" normally; otherwise why the question cannot be fully answered from this data.' },
		viz: {
			type: 'object',
			additionalProperties: false,
			required: ['type', 'x', 'y', 'format'],
			properties: {
				type: { type: 'string', enum: TYPES.filter((t) => t !== 'auto') },
				x: { type: 'string' },
				y: { type: 'array', items: { type: 'string' } },
				format: { type: 'string', enum: FORMATS }
			}
		}
	}
} as const;

/** Normalises a parsed object into an Answer (tolerant: pasted answers may miss fields). */
export function toAnswer(o: unknown): Answer {
	const r = (o ?? {}) as Record<string, unknown>;
	const v = (r.viz ?? {}) as Record<string, unknown>;
	const type = TYPES.includes(v.type as VizType) ? (v.type as VizType) : 'auto';
	const format = FORMATS.includes(v.format as Format) ? (v.format as Format) : undefined;
	return {
		title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : 'Query',
		sql: typeof r.sql === 'string' ? r.sql.trim().replace(/;\s*$/, '') : '',
		explanation: typeof r.explanation === 'string' ? r.explanation.trim() : '',
		note: typeof r.note === 'string' ? r.note.trim() : '',
		viz: {
			type,
			x: typeof v.x === 'string' && v.x ? v.x : null,
			y: Array.isArray(v.y) && v.y.length ? v.y.filter((s): s is string => typeof s === 'string') : null,
			format
		}
	};
}

/**
 * Reads an answer pasted back from a chatbot: a ```json block (or bare JSON) in the shape above, else a ```sql
 * block, else the text itself when it is a query. Returns null when nothing usable is found.
 */
export function parsePasted(text: string): Answer | null {
	const t = text.trim();
	if (!t) return null;
	const blocks = [...t.matchAll(/```([a-z]*)\s*\n([\s\S]*?)```/gi)].map((m) => ({ lang: m[1].toLowerCase(), body: m[2].trim() }));
	const jsonText = blocks.find((b) => b.lang === 'json')?.body ?? (t.startsWith('{') ? t : null) ?? blocks.find((b) => b.body.startsWith('{'))?.body;
	if (jsonText) {
		try {
			const a = toAnswer(JSON.parse(jsonText));
			if (a.sql) return a;
		} catch {
			/* not JSON: try SQL below */
		}
	}
	const sql = blocks.find((b) => b.lang === 'sql')?.body ?? (/^(select|with|from)\b/i.test(t) ? t : null);
	return sql ? toAnswer({ sql, title: 'Pasted query' }) : null;
}

/** The answer as the JSON a chatbot is asked to reply with (shown as the expected shape). */
export const PASTE_SHAPE = `{
  "title": "short chart title",
  "sql": "one DuckDB query using the placeholders",
  "explanation": "what the numbers count, the range, caveats",
  "note": "",
  "viz": { "type": "line", "x": "", "y": [], "format": "number" }
}`;
