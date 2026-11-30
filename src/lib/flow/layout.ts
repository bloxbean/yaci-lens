/*
 * Layouts for the flow graph: columns (by generation / time step), the order within each column chosen to reduce
 * crossings (a few barycenter sweeps), and for the wallets view, a Sankey layout whose node heights and ribbon
 * widths are proportional to the ADA that moved.
 */

export interface LNode {
	id: string;
	col: number;
	/** initial order within the column */
	order: number;
	/** height (layered: fixed; sankey: from the value) */
	h: number;
}
export interface LEdge {
	from: string;
	to: string;
}
export interface Placed {
	x: number;
	y: number;
	h: number;
}

/** Order the nodes of each column by the average position of their neighbours, sweeping both ways. */
function orderColumns(nodes: LNode[], edges: LEdge[], sweeps = 4): Map<number, LNode[]> {
	const cols = new Map<number, LNode[]>();
	for (const n of [...nodes].sort((a, b) => a.order - b.order)) cols.set(n.col, [...(cols.get(n.col) ?? []), n]);
	const keys = [...cols.keys()].sort((a, b) => a - b);
	const nb = new Map<string, { prev: string[]; next: string[] }>();
	const col = new Map(nodes.map((n) => [n.id, n.col]));
	for (const n of nodes) nb.set(n.id, { prev: [], next: [] });
	for (const e of edges) {
		const a = col.get(e.from);
		const b = col.get(e.to);
		if (a == null || b == null) continue;
		if (a < b) {
			nb.get(e.to)!.prev.push(e.from);
			nb.get(e.from)!.next.push(e.to);
		} else if (a > b) {
			nb.get(e.from)!.prev.push(e.to);
			nb.get(e.to)!.next.push(e.from);
		}
	}
	const index = () => {
		const m = new Map<string, number>();
		for (const k of keys) cols.get(k)!.forEach((n, i) => m.set(n.id, i / Math.max(1, cols.get(k)!.length - 1)));
		return m;
	};
	for (let s = 0; s < sweeps; s++) {
		const forward = s % 2 === 0;
		const seq = forward ? keys.slice(1) : keys.slice(0, -1).reverse();
		for (const k of seq) {
			const idx = index();
			const list = cols.get(k)!;
			const bary = new Map<string, number>();
			list.forEach((n, i) => {
				const ref = forward ? nb.get(n.id)!.prev : nb.get(n.id)!.next;
				const vals = ref.map((r) => idx.get(r)).filter((v): v is number => v != null);
				bary.set(n.id, vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : i / Math.max(1, list.length - 1));
			});
			list.sort((a, b) => bary.get(a.id)! - bary.get(b.id)!);
		}
	}
	return cols;
}

/** Columns of fixed-size boxes, each column centred vertically. */
export function layered(nodes: LNode[], edges: LEdge[], opt: { w: number; gapX: number; gapY: number; pad: number }) {
	const cols = orderColumns(nodes, edges);
	const keys = [...cols.keys()].sort((a, b) => a - b);
	const colH = (k: number) => cols.get(k)!.reduce((a, n) => a + n.h, 0) + (cols.get(k)!.length - 1) * opt.gapY;
	const height = Math.max(0, ...keys.map(colH)) + opt.pad * 2;
	const pos = new Map<string, Placed>();
	keys.forEach((k, ci) => {
		let y = opt.pad + (height - opt.pad * 2 - colH(k)) / 2;
		for (const n of cols.get(k)!) {
			pos.set(n.id, { x: opt.pad + ci * (opt.w + opt.gapX), y, h: n.h });
			y += n.h + opt.gapY;
		}
	});
	return { pos, width: opt.pad * 2 + keys.length * opt.w + Math.max(0, keys.length - 1) * opt.gapX, height, cols: keys };
}

export interface SLink {
	id: string;
	from: string;
	to: string;
	value: number;
}
export interface Ribbon {
	id: string;
	/** source top / bottom, target top / bottom, x0 (source right), x1 (target left) */
	sy0: number;
	sy1: number;
	ty0: number;
	ty1: number;
	x0: number;
	x1: number;
}

/** Sankey: node heights and ribbon widths proportional to value; the tallest column gets `span` pixels of value. */
export function sankey(
	nodes: (LNode & { value: number })[],
	links: SLink[],
	opt: { w: number; gapX: number; gapY: number; pad: number; span: number; minH: number }
) {
	const totals = new Map<number, number>();
	for (const n of nodes) totals.set(n.col, (totals.get(n.col) ?? 0) + n.value);
	const k = opt.span / Math.max(1, ...totals.values());
	const sized = nodes.map((n) => ({ ...n, h: Math.max(opt.minH, n.value * k) }));
	const lay = layered(sized, links, opt);
	const ribbons: Ribbon[] = [];
	const outOff = new Map<string, number>();
	const inOff = new Map<string, number>();
	// stack ribbons at each node in the order of the other end, so they don't cross at the node
	const sorted = [...links].sort((a, b) => (lay.pos.get(a.to)?.y ?? 0) - (lay.pos.get(b.to)?.y ?? 0));
	const bySource = new Map<string, number>();
	for (const l of sorted) {
		const s = lay.pos.get(l.from);
		const t = lay.pos.get(l.to);
		if (!s || !t) continue;
		const w = Math.max(1, l.value * k);
		const so = outOff.get(l.from) ?? 0;
		outOff.set(l.from, so + w);
		bySource.set(l.id, so);
		ribbons.push({ id: l.id, sy0: s.y + so, sy1: s.y + so + w, ty0: 0, ty1: 0, x0: s.x + opt.w, x1: t.x });
	}
	const byTarget = [...links].sort((a, b) => (lay.pos.get(a.from)?.y ?? 0) - (lay.pos.get(b.from)?.y ?? 0));
	const rib = new Map(ribbons.map((r) => [r.id, r]));
	for (const l of byTarget) {
		const r = rib.get(l.id);
		const t = lay.pos.get(l.to);
		if (!r || !t) continue;
		const w = r.sy1 - r.sy0;
		const o = inOff.get(l.to) ?? 0;
		inOff.set(l.to, o + w);
		r.ty0 = t.y + o;
		r.ty1 = t.y + o + w;
	}
	return { ...lay, ribbons, scale: k };
}

/** A filled ribbon between two vertical segments. */
export function ribbonPath(r: Ribbon): string {
	const mx = (r.x0 + r.x1) / 2;
	return `M${r.x0},${r.sy0} C${mx},${r.sy0} ${mx},${r.ty0} ${r.x1},${r.ty0} L${r.x1},${r.ty1} C${mx},${r.ty1} ${mx},${r.sy1} ${r.x0},${r.sy1} Z`;
}

/** Stroke width for an amount of ADA: thin for dust, thick for large moves (log scale). */
export function strokeFor(lovelace: number | null): number {
	const a = (lovelace ?? 0) / 1e6;
	return Math.min(10, 1.2 + 1.7 * Math.log10(1 + a / 20));
}
