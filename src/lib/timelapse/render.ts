import type { LineStory, RaceStory, Story, ValueFormat } from './data';

/*
 * Draws one moment of a story on a canvas. Plain 2D canvas, so the same pixels can be recorded as a video
 * (canvas.captureStream + MediaRecorder). Sizes scale with the canvas, which can be 16:9, 1:1 or 9:16.
 */

const C = {
	bg0: '#120b1c',
	bg1: '#1d0f22',
	bg2: '#24130d',
	ink: '#ffffff',
	soft: '#c9bfd9',
	faint: 'rgba(255,255,255,0.10)',
	accent: '#ff7a3d',
	accent2: '#ffb347'
};
const DISPLAY = '"Space Grotesk Variable", "Space Grotesk", Inter, system-ui, sans-serif';
const SANS = '"Inter Variable", Inter, system-ui, sans-serif';
const MONO = '"JetBrains Mono Variable", ui-monospace, monospace';

/** Loads the fonts the canvas uses (a canvas does not wait for web fonts on its own). */
export async function loadFonts() {
	if (typeof document === 'undefined' || !document.fonts) return;
	await Promise.all(
		[`700 40px ${DISPLAY}`, `800 40px ${DISPLAY}`, `400 16px ${SANS}`, `600 16px ${SANS}`, `500 16px ${MONO}`].map((f) => document.fonts.load(f).catch(() => null))
	);
}

export function fmt(v: number, f: ValueFormat): string {
	if (!Number.isFinite(v)) return '—';
	if (f === 'percent') return `${(v * 100).toFixed(1)}%`;
	const a = Math.abs(v);
	const s = a >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M` : a >= 1e4 ? `${(v / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k` : Math.round(v).toLocaleString('en-US');
	return f === 'ada' ? `₳${s}` : s;
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Story progress (0..1 of its time) → animation position (0..1), with a short hold at the start and a longer one at the end. */
export const ease = (q: number) => clamp((q - 0.03) / 0.85);

interface Box {
	W: number;
	H: number;
	u: number;
	pad: number;
	wide: boolean;
}

function frame(ctx: CanvasRenderingContext2D, s: Story, b: Box) {
	const { W, H, u, pad } = b;
	const g = ctx.createLinearGradient(0, 0, W, H);
	g.addColorStop(0, C.bg0);
	g.addColorStop(0.55, C.bg1);
	g.addColorStop(1, C.bg2);
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, W, H);
	const glow = (x: number, y: number, r: number, c: string) => {
		const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
		rg.addColorStop(0, c);
		rg.addColorStop(1, 'rgba(0,0,0,0)');
		ctx.fillStyle = rg;
		ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
	};
	glow(W - 120 * u, 90 * u, 320 * u, 'rgba(255,122,61,0.14)');
	glow(80 * u, H - 40 * u, 280 * u, 'rgba(139,92,246,0.12)');

	ctx.textBaseline = 'alphabetic';
	ctx.textAlign = 'left';
	ctx.fillStyle = C.accent2;
	ctx.font = `600 ${15 * u}px ${SANS}`;
	if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${3 * u}px`;
	ctx.fillText(s.kicker.toUpperCase(), pad, pad + 14 * u);
	if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = '0px';
	ctx.fillStyle = C.ink;
	ctx.font = `700 ${40 * u}px ${DISPLAY}`;
	ctx.fillText(s.title, pad, pad + 60 * u);
	ctx.fillStyle = C.soft;
	ctx.font = `400 ${17 * u}px ${SANS}`;
	ctx.fillText(fit(ctx, s.subtitle, W - 2 * pad), pad, pad + 90 * u);

	// Footer: where it comes from.
	ctx.font = `400 ${12 * u}px ${SANS}`;
	ctx.fillStyle = 'rgba(201,191,217,0.75)';
	ctx.fillText(fit(ctx, s.note, W - 2 * pad), pad, H - pad + 2 * u);
	ctx.font = `600 ${15 * u}px ${SANS}`;
	ctx.fillStyle = C.soft;
	ctx.fillText('Yaci Lens · serverless Cardano analytics', pad, H - pad + 24 * u);
	ctx.textAlign = 'right';
	ctx.fillStyle = C.ink;
	ctx.font = `700 ${17 * u}px ${SANS}`;
	ctx.fillText('lens.yaci.xyz', W - pad, H - pad + 24 * u);
	ctx.textAlign = 'left';
}

/** Text cut with an ellipsis to fit a width. */
function fit(ctx: CanvasRenderingContext2D, t: string, w: number): string {
	if (ctx.measureText(t).width <= w) return t;
	let lo = 0;
	let hi = t.length;
	while (lo < hi) {
		const m = (lo + hi + 1) >> 1;
		if (ctx.measureText(t.slice(0, m) + '…').width <= w) lo = m;
		else hi = m - 1;
	}
	return t.slice(0, lo) + '…';
}

/** Stats (label above a big value), stacked in a column or laid out in a row. */
function stats(ctx: CanvasRenderingContext2D, items: { label: string; value: string }[], x: number, y: number, w: number, u: number, row: boolean) {
	const colW = row ? w / Math.max(1, items.length) : w;
	items.forEach((it, i) => {
		const cx = row ? x + i * colW : x;
		const cy = row ? y : y + i * 66 * u;
		ctx.textAlign = 'left';
		ctx.fillStyle = C.soft;
		ctx.font = `400 ${13 * u}px ${SANS}`;
		ctx.fillText(fit(ctx, it.label, colW - 10 * u), cx, cy);
		ctx.fillStyle = C.ink;
		ctx.font = `700 ${30 * u}px ${DISPLAY}`;
		ctx.fillText(it.value, cx, cy + 34 * u);
	});
}

function box(W: number, H: number): Box {
	const u = Math.min(W, H) / 720;
	return { W, H, u, pad: 48 * u, wide: W / H > 1.3 };
}

/** Draws story `s` at animation position `p` (0..1); `fade` (0..1) darkens the picture for transitions. */
export function draw(ctx: CanvasRenderingContext2D, s: Story, p: number, fade = 0) {
	const b = box(ctx.canvas.width, ctx.canvas.height);
	ctx.save();
	frame(ctx, s, b);
	if (s.kind === 'race') drawRace(ctx, s, p, b);
	else drawLine(ctx, s, p, b);
	if (fade > 0) {
		ctx.fillStyle = `rgba(10,6,14,${clamp(fade)})`;
		ctx.fillRect(0, 0, b.W, b.H);
	}
	ctx.restore();
}

// ---- bar-chart race ---------------------------------------------------------------------------------------------

const SHOW = 10;
const rankCache = new WeakMap<RaceStory, Float64Array[]>();

/** rank[frame][entity]: 0-based rank among entities with a value, or Infinity. */
function ranks(s: RaceStory): Float64Array[] {
	let r = rankCache.get(s);
	if (r) return r;
	r = s.frames.map((_, f) => {
		const out = new Float64Array(s.entities.length).fill(Infinity);
		const order = s.entities.map((_, i) => i).filter((i) => s.values[i][f] > 0);
		order.sort((a, b) => s.values[b][f] - s.values[a][f]);
		order.forEach((e, k) => (out[e] = k));
		return out;
	});
	rankCache.set(s, r);
	return r;
}

function drawRace(ctx: CanvasRenderingContext2D, s: RaceStory, p: number, b: Box) {
	const { W, H, u, pad, wide } = b;
	const F = s.frames.length;
	const pos = clamp(p) * (F - 1);
	const i = Math.min(F - 1, Math.floor(pos));
	const j = Math.min(F - 1, i + 1);
	const t = pos - i;
	const rk = ranks(s);

	const sideW = wide ? 300 * u : 0;
	const top = pad + (wide ? 124 : 210) * u;
	const bottom = H - pad - 40 * u;
	const left = pad;
	const right = W - pad - sideW;

	// The period: big, in the side column (wide) or behind the bars (square / tall).
	const stat = s.stats.map((x) => ({ label: x.label, value: fmt(lerp(x.values[i], x.values[j], t), x.format) }));
	const period = t < 0.5 ? s.frames[i] : s.frames[j];
	const sub = t < 0.5 ? s.sublabels[i] : s.sublabels[j];
	ctx.textAlign = wide ? 'left' : 'right';
	if (wide) {
		const x = right + 40 * u;
		ctx.fillStyle = C.ink;
		ctx.font = `800 ${44 * u}px ${DISPLAY}`;
		ctx.fillText(fit(ctx, period, sideW - 40 * u), x, top + 40 * u);
		ctx.fillStyle = C.accent2;
		ctx.font = `500 ${16 * u}px ${SANS}`;
		ctx.fillText(fit(ctx, sub, sideW - 40 * u), x, top + 68 * u);
		stats(ctx, stat, x, top + 130 * u, sideW - 40 * u, u, false);
	} else {
		stats(ctx, stat, pad, pad + 128 * u, W - 2 * pad, u, true);
		ctx.textAlign = 'right';
		ctx.fillStyle = 'rgba(255,255,255,0.16)';
		ctx.font = `800 ${64 * u}px ${DISPLAY}`;
		ctx.fillText(period, right, bottom - 30 * u);
		ctx.font = `500 ${18 * u}px ${SANS}`;
		ctx.fillStyle = 'rgba(255,179,71,0.55)';
		ctx.fillText(sub, right, bottom - 4 * u);
	}

	// Scale: the interpolated top value.
	const vals = s.values.map((v) => lerp(v[i], v[j], t));
	let max = 0;
	for (const v of vals) max = Math.max(max, v);
	if (max <= 0) return;
	const slot = (bottom - top) / SHOW;
	const barH = slot * 0.72;
	const labelW = Math.min(230 * u, (right - left) * 0.3);
	const x0 = left + labelW + 12 * u;
	const valueW = 96 * u;
	const span = right - x0 - valueW;

	// Light grid with a few value ticks.
	const step = niceStep(max / 4);
	ctx.font = `500 ${11 * u}px ${MONO}`;
	ctx.textAlign = 'center';
	for (let v = step; v < max; v += step) {
		const x = x0 + (v / max) * span;
		ctx.strokeStyle = C.faint;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(x, top - 8 * u);
		ctx.lineTo(x, bottom);
		ctx.stroke();
		ctx.fillStyle = 'rgba(201,191,217,0.55)';
		ctx.fillText(fmt(v, s.format), x, top - 14 * u);
	}

	// Bars, lowest first so the leaders draw on top while overtaking.
	const order = s.entities.map((_, e) => e).filter((e) => vals[e] > 0);
	const place = (e: number) => {
		const a = Math.min(rk[i][e], SHOW + 1);
		const c = Math.min(rk[j][e], SHOW + 1);
		return lerp(a, c, t);
	};
	order.sort((a, b2) => place(b2) - place(a));
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, top - 2 * u, W, bottom - top + 4 * u);
	ctx.clip();
	for (const e of order) {
		const r = place(e);
		if (r >= SHOW) continue;
		// Entering and leaving bars fade over their last slot.
		const alpha = clamp(SHOW - r);
		const y = top + r * slot + (slot - barH) / 2;
		const w = Math.max(2 * u, (vals[e] / max) * span);
		const ent = s.entities[e];
		ctx.globalAlpha = alpha;
		const bg = ctx.createLinearGradient(x0, 0, x0 + w, 0);
		bg.addColorStop(0, ent.color + 'cc');
		bg.addColorStop(1, ent.color);
		ctx.fillStyle = bg;
		roundRect(ctx, x0, y, w, barH, Math.min(8 * u, barH / 2, w / 2));
		ctx.fill();
		// Name in the label column; the tag (ticker's pool name, a DRep's id) small beneath.
		ctx.textAlign = 'right';
		ctx.fillStyle = C.ink;
		const nameSize = Math.min(17 * u, barH * 0.5);
		ctx.font = `600 ${nameSize}px ${SANS}`;
		const tagged = !!ent.tag && barH > 30 * u;
		ctx.fillText(fit(ctx, ent.name, labelW - 6 * u), x0 - 10 * u, y + barH / 2 + (tagged ? -2 * u : nameSize * 0.36));
		if (tagged) {
			ctx.fillStyle = C.soft;
			ctx.font = `400 ${Math.min(11.5 * u, barH * 0.32)}px ${SANS}`;
			ctx.fillText(fit(ctx, ent.tag!, labelW - 6 * u), x0 - 10 * u, y + barH / 2 + 13 * u);
		}
		ctx.textAlign = 'left';
		ctx.fillStyle = C.ink;
		ctx.font = `600 ${Math.min(16 * u, barH * 0.48)}px ${MONO}`;
		ctx.fillText(fmt(vals[e], s.format), x0 + w + 8 * u, y + barH / 2 + 5.5 * u);
		ctx.globalAlpha = 1;
	}
	ctx.restore();
}

/** The smallest "nice" number (1, 2, 2.5, 5 × 10ⁿ) at or above raw. */
function niceCeil(raw: number): number {
	if (raw <= 0) return 1;
	const e = Math.pow(10, Math.floor(Math.log10(raw)));
	const m = raw / e;
	return ([1, 2, 2.5, 5, 10].find((x) => x >= m - 1e-9) ?? 10) * e;
}

function niceStep(raw: number): number {
	if (raw <= 0) return 1;
	const e = Math.pow(10, Math.floor(Math.log10(raw)));
	const m = raw / e;
	return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * e;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + w, y, x + w, y + h, r);
	ctx.arcTo(x + w, y + h, x, y + h, r);
	ctx.arcTo(x, y + h, x, y, r);
	ctx.arcTo(x, y, x + w, y, r);
	ctx.closePath();
}

// ---- line through time ------------------------------------------------------------------------------------------

const maxCache = new WeakMap<LineStory, Float64Array>();

/** Running maximum of the plotted values (the y scale grows as the line reaches new highs). */
function runningMax(s: LineStory): Float64Array {
	let m = maxCache.get(s);
	if (m) return m;
	m = new Float64Array(s.values.length);
	let x = 0;
	s.values.forEach((v, k) => (m![k] = x = Math.max(x, v)));
	maxCache.set(s, m);
	return m;
}

function drawLine(ctx: CanvasRenderingContext2D, s: LineStory, p: number, b: Box) {
	const { W, H, u, pad, wide } = b;
	const N = s.days.length;
	const pos = clamp(p) * (N - 1);
	const k = Math.floor(pos);
	const t = pos - k;
	const k1 = Math.min(N - 1, k + 1);
	const now = lerp(s.days[k], s.days[k1], t);

	const sideW = wide ? 300 * u : 0;
	// Room above the plot for three staggered rows of era labels.
	const top = pad + (wide ? 230 : 340) * u;
	const bottom = H - pad - 60 * u;
	const left = pad + 52 * u;
	const right = W - pad - sideW - 10 * u;
	const t0 = s.days[0];
	const t1 = s.days[N - 1];
	const X = (d: number) => left + ((d - t0) / (t1 - t0)) * (right - left);
	const rmax = runningMax(s);
	const ymax = niceCeil((lerp(rmax[k], rmax[k1], t) * 1.08) / 4) * 4;
	const Y = (v: number) => bottom - (v / ymax) * (bottom - top);

	// Grid, y ticks and years.
	ctx.font = `500 ${11 * u}px ${MONO}`;
	for (let g = 0; g <= 4; g++) {
		const v = (ymax / 4) * g;
		ctx.strokeStyle = C.faint;
		ctx.beginPath();
		ctx.moveTo(left, Y(v));
		ctx.lineTo(right, Y(v));
		ctx.stroke();
		ctx.textAlign = 'right';
		ctx.fillStyle = 'rgba(201,191,217,0.55)';
		ctx.fillText(fmt(v, 'count'), left - 8 * u, Y(v) + 4 * u);
	}
	ctx.textAlign = 'center';
	for (let y = new Date(t0).getUTCFullYear() + 1; y <= new Date(t1).getUTCFullYear(); y++) {
		const x = X(Date.UTC(y, 0, 1));
		ctx.fillStyle = 'rgba(201,191,217,0.55)';
		ctx.fillText(String(y), x, bottom + 18 * u);
	}

	// Era markers that have been reached: a dashed line, the era name and what it brought.
	s.markers.forEach((m, n) => {
		if (m.t > now) return;
		const age = (now - m.t) / ((t1 - t0) * 0.03);
		const a = clamp(age);
		const x = X(m.t);
		ctx.globalAlpha = a;
		ctx.strokeStyle = 'rgba(255,179,71,0.45)';
		ctx.setLineDash([4 * u, 5 * u]);
		ctx.beginPath();
		ctx.moveTo(x, bottom);
		ctx.lineTo(x, top - (n % 3) * 34 * u - 6 * u);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.textAlign = 'left';
		const ly = top - (n % 3) * 34 * u - 22 * u;
		ctx.fillStyle = C.accent2;
		ctx.font = `700 ${14 * u}px ${SANS}`;
		ctx.fillText(m.label, x + 5 * u, ly);
		ctx.fillStyle = C.soft;
		ctx.font = `400 ${11.5 * u}px ${SANS}`;
		ctx.fillText(m.sub, x + 5 * u, ly + 14 * u);
		ctx.globalAlpha = 1;
	});

	// The line so far, with a filled area and a glowing head.
	const headV = lerp(s.values[k], s.values[k1], t);
	ctx.beginPath();
	ctx.moveTo(X(s.days[0]), Y(s.values[0]));
	for (let q = 1; q <= k; q++) ctx.lineTo(X(s.days[q]), Y(s.values[q]));
	ctx.lineTo(X(now), Y(headV));
	const line = new Path2D();
	line.moveTo(X(s.days[0]), Y(s.values[0]));
	for (let q = 1; q <= k; q++) line.lineTo(X(s.days[q]), Y(s.values[q]));
	line.lineTo(X(now), Y(headV));
	ctx.lineTo(X(now), bottom);
	ctx.lineTo(X(s.days[0]), bottom);
	ctx.closePath();
	const fill = ctx.createLinearGradient(0, top, 0, bottom);
	fill.addColorStop(0, 'rgba(255,122,61,0.45)');
	fill.addColorStop(1, 'rgba(255,122,61,0.02)');
	ctx.fillStyle = fill;
	ctx.fill();
	ctx.strokeStyle = C.accent;
	ctx.lineWidth = 2.2 * u;
	ctx.lineJoin = 'round';
	ctx.stroke(line);
	const hx = X(now);
	const hy = Y(headV);
	const rg = ctx.createRadialGradient(hx, hy, 0, hx, hy, 18 * u);
	rg.addColorStop(0, 'rgba(255,179,71,0.9)');
	rg.addColorStop(1, 'rgba(255,179,71,0)');
	ctx.fillStyle = rg;
	ctx.fillRect(hx - 18 * u, hy - 18 * u, 36 * u, 36 * u);
	ctx.fillStyle = '#fff';
	ctx.beginPath();
	ctx.arc(hx, hy, 3.5 * u, 0, Math.PI * 2);
	ctx.fill();

	// The date and the running totals.
	const date = new Date(now).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
	const items = [{ label: `${s.valueLabel} (7-day avg)`, value: fmt(headV, 'count') }, ...s.counters.map((c) => ({ label: `${c.label} so far`, value: fmt(lerp(c.cum[k], c.cum[k1], t), c.format) }))];
	if (wide) {
		const x = right + 50 * u;
		ctx.textAlign = 'left';
		ctx.fillStyle = C.ink;
		ctx.font = `800 ${44 * u}px ${DISPLAY}`;
		ctx.fillText(date, x, top - 40 * u);
		stats(ctx, items, x, top + 20 * u, sideW - 40 * u, u, false);
	} else {
		ctx.textAlign = 'left';
		ctx.fillStyle = C.ink;
		ctx.font = `800 ${40 * u}px ${DISPLAY}`;
		ctx.fillText(date, pad, pad + 140 * u);
		stats(ctx, items.slice(0, 3), pad, pad + 180 * u, W - 2 * pad, u, true);
	}
}
