import type { QueryResult } from '$lib/lake/db';
import { label } from '$lib/dashboards/run';
import { PASTE_SHAPE, type Answer } from './answer';

/* The user turns Ask Lens sends, and the one-piece prompt for copy-prompt mode. */

export interface TipInfo {
	date: string;
	epoch: number;
}

const tipLine = (tip: TipInfo) => `The data runs through ${tip.date} (UTC), epoch ${tip.epoch}.`;

/** A few lines describing a result, so a follow-up can build on it (public chain data only). */
export function resultBrief(r: QueryResult | null, error: string | null): string {
	if (error) return `It failed in DuckDB: ${error.slice(0, 600)}`;
	if (!r) return 'It was not run.';
	const cell = (v: unknown, i: number) => label(v, r.columns[i]).slice(0, 40);
	const head = r.columns.map((c) => c.name).join('\t');
	const rows = r.rows.slice(0, 3).map((row) => row.map(cell).join('\t'));
	return `It returned ${r.rows.length} rows. Columns and the first rows:\n${[head, ...rows].join('\n')}`;
}

export function firstTurn(question: string, tip: TipInfo): string {
	return `${tipLine(tip)}\n\nQuestion: ${question.trim()}`;
}

export function followUpTurn(question: string, last: Answer, brief: string): string {
	return `The previous query was:\n${last.sql}\n${brief}\n\nFollow-up: ${question.trim()}`;
}

/** A DuckDB error as the model should see it: summary-file URLs written back as the {name} placeholders it uses. */
export const errorForModel = (text: string) =>
	text
		.replace(/\n?LINE \d+:.*(\n\s*\^)?/g, '') // DuckDB's excerpt of the expanded SQL: the model has the query already
		.replace(/read_parquet\('[^']*\/([a-z_]+)\.parquet(?:\?[^']*)?'\)/g, '{$1}')
		.replace(/'https?:\/\/[^']*\/([a-z_]+)\.parquet(?:\?[^']*)?'/g, '{$1}');

export function repairTurn(error: string): string {
	return `That query failed in DuckDB:\n${error.slice(0, 1500)}\n\nReturn a corrected answer.`;
}

/** Everything a chatbot needs in one paste: the guide, the reply format, the data range and the question. */
export function copyPrompt(guide: string, question: string, tip: TipInfo, previous?: { answer: Answer; brief: string }): string {
	const ask = previous ? followUpTurn(question, previous.answer, previous.brief) : `Question: ${question.trim()}`;
	return `${guide}

## Reply format
Reply with ONLY a JSON object in a \`\`\`json code block, in exactly this shape (no other text):
\`\`\`json
${PASTE_SHAPE}
\`\`\`

## Task
${tipLine(tip)}

${ask}`;
}
