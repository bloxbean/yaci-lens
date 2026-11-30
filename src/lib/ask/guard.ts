/*
 * Generated SQL runs only if it is one read-only statement with no URLs: the summary pack comes in through the
 * {name} placeholders, so a query can never point DuckDB at another host or change the session.
 */

const BLOCKED = /\b(attach|detach|copy|install|load|create|insert|update|delete|drop|alter|set|reset|pragma|export|import|call|use|checkpoint|vacuum)\b/i;

/** Returns why the SQL is refused, or null when it may run. */
export function refuse(sql: string): string | null {
	const s = sql.trim();
	if (!s) return 'The answer has no query.';
	// Look at the code only: blank out comments and string literals first.
	const code = s
		.replace(/--[^\n]*/g, ' ')
		.replace(/\/\*[\s\S]*?\*\//g, ' ')
		.replace(/'(?:[^']|'')*'/g, "''")
		.replace(/"(?:[^"]|"")*"/g, '""');
	if (/:\/\//.test(s)) return 'The query contains a URL. Use the {name} placeholders for summary files.';
	if (/;\s*\S/.test(code)) return 'Only one statement can run.';
	if (!/^\s*(\(\s*)*(select|with|from|values|describe|summarize)\b/i.test(code)) return 'Only SELECT queries can run.';
	const bad = code.match(BLOCKED);
	if (bad) return `"${bad[1].toUpperCase()}" is not allowed in a generated query.`;
	return null;
}
