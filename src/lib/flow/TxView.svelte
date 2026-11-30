<script lang="ts">
	import FlowCanvas from './FlowCanvas.svelte';
	import type { Flow, FNode } from './flow.svelte';
	import { layered, strokeFor, type LEdge, type LNode } from './layout';
	import { ownerOf, slotTime } from './outputs';
	import { adaShort, ownerLabel } from './labels';

	/*
	 * The transactions view: each transaction a box, each spent output an arrow to the transaction that spent it
	 * (thicker for more ADA). Several outputs between the same two transactions are drawn as one arrow.
	 * "+N" stubs stand for linked transactions not shown yet; click one to show the next batch.
	 */
	let {
		flow,
		playT = null,
		svg = $bindable(),
		size = $bindable({ width: 0, height: 0 })
	}: { flow: Flow; playT?: number | null; svg?: SVGSVGElement; size?: { width: number; height: number } } = $props();

	const W = 252;
	const H = 72;
	const SW = 92;
	const SH = 30;

	const lay = $derived.by(() => {
		const ns: LNode[] = [];
		const es: LEdge[] = [];
		for (const n of flow.nodes.values()) {
			ns.push({ id: n.hash, col: n.gen, order: n.order, h: H });
			const hp = flow.hidden(n.hash, 'parents');
			const hc = flow.hidden(n.hash, 'children');
			if (hp) {
				ns.push({ id: `more:parents:${n.hash}`, col: n.gen - 1, order: 1e6 + n.order, h: SH });
				es.push({ from: `more:parents:${n.hash}`, to: n.hash });
			}
			if (hc) {
				ns.push({ id: `more:children:${n.hash}`, col: n.gen + 1, order: 1e6 + n.order, h: SH });
				es.push({ from: n.hash, to: `more:children:${n.hash}` });
			}
		}
		for (const e of flow.edges.values()) es.push({ from: e.outTx, to: e.byTx });
		// current-balance start: one box for the address's unspent outputs, fed by the transactions that made them
		if (flow.balance?.length) {
			ns.push({ id: 'balance', col: 1, order: -1, h: H });
			for (const t of new Set(flow.balance.map((b) => b.tx))) es.push({ from: t, to: 'balance' });
		}
		return layered(ns, es, { w: W, gapX: 220, gapY: 18, pad: 28 });
	});
	$effect(() => {
		size = { width: lay.width, height: lay.height };
	});

	interface Pair {
		key: string;
		from: string;
		to: string;
		lovelace: number;
		outputs: number;
		tokens: number;
		slot: number;
		collateral: boolean;
		change: boolean;
		script: boolean;
		label: string;
	}
	const pairs = $derived.by(() => {
		const m = new Map<string, Pair>();
		for (const e of flow.edges.values()) {
			const key = `${e.outTx}>${e.byTx}`;
			const o = flow.output(e.outTx, e.outIdx);
			const owner = o ? ownerOf(o) : null;
			let p = m.get(key);
			if (!p) {
				p = {
					key,
					from: e.outTx,
					to: e.byTx,
					lovelace: 0,
					outputs: 0,
					tokens: 0,
					slot: e.slot,
					collateral: false,
					change: true,
					script: false,
					label: owner ? ownerLabel(owner).text : ''
				};
				m.set(key, p);
			}
			p.lovelace += e.lovelace ?? 0;
			p.outputs++;
			p.tokens += o?.assets.length ?? 0;
			p.slot = Math.min(p.slot, e.slot);
			p.collateral ||= e.collateral;
			p.change &&= flow.isChange(e);
			p.script ||= owner?.kind === 'script';
		}
		return [...m.values()];
	});

	/** Per creating transaction: the unspent outputs shown and their ADA. */
	const held = $derived.by(() => {
		const m = new Map<string, { n: number; lovelace: number; tokens: number }>();
		for (const b of flow.balance ?? []) {
			const o = flow.output(b.tx, b.idx);
			const x = m.get(b.tx) ?? m.set(b.tx, { n: 0, lovelace: 0, tokens: 0 }).get(b.tx)!;
			x.n++;
			x.lovelace += o?.lovelace ?? b.lovelace ?? 0;
			x.tokens += o?.assets.length ?? 0;
		}
		return m;
	});
	const heldTotal = $derived([...held.values()].reduce((a, x) => a + x.lovelace, 0));

	const visible = (n: FNode) => playT == null || n.hash === flow.root || (n.tx != null && n.tx.slot <= playT);
	const shownEdge = (p: Pair) => playT == null || p.slot <= playT;
	const fresh = (slot: number) => playT != null && slot <= playT && slot > playT - 3 * 3600;
	const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-6)}`;
	const time = (slot: number | undefined) => (slot == null ? '' : slotTime(slot).toISOString().slice(0, 16).replace('T', ' '));

	function summary(n: FNode): { moved: number | null; who: string[]; dapp: boolean; focus: boolean } {
		const outs = flow.outs.get(n.hash);
		if (!outs?.length) return { moved: null, who: [], dapp: false, focus: false };
		const by = new Map<string, { text: string; v: number; script: boolean }>();
		let moved = 0;
		let focus = false;
		for (const o of outs) {
			if (o.collateralReturn !== !!n.tx?.invalid) continue;
			moved += o.lovelace;
			const ow = ownerOf(o);
			if (flow.focus && (ow.key === flow.focus || ow.stake === flow.focus || ow.address === flow.focus)) focus = true;
			const l = ownerLabel(ow);
			const x = by.get(ow.key) ?? by.set(ow.key, { text: l.text, v: 0, script: ow.kind === 'script' }).get(ow.key)!;
			x.v += o.lovelace;
		}
		const ranked = [...by.values()].sort((a, b) => b.v - a.v);
		if (flow.focus && !focus) focus = flow.senders(n.hash)?.has(flow.focus) ?? false;
		return { moved, who: ranked.slice(0, 2).map((x) => x.text), dapp: ranked.some((x) => x.script), focus };
	}

	function pathD(a: { x: number; y: number }, b: { x: number; y: number }) {
		const x1 = a.x + W;
		const y1 = a.y + H / 2;
		const x2 = b.x;
		const y2 = b.y + H / 2;
		const dx = Math.max(40, (x2 - x1) / 2);
		return { d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
	}
	const related = (p: Pair) => flow.selected != null && (p.from === flow.selected || p.to === flow.selected);
	const onPath = (p: Pair) => flow.path.has(p.from) && flow.path.has(p.to);
	function edgeClass(p: Pair) {
		if (onPath(p)) return 'stroke-brand';
		if (p.collateral) return 'stroke-amber';
		if (related(p)) return 'stroke-cyan';
		if (p.change) return 'stroke-faint/50';
		if (p.script) return 'stroke-violet/70';
		return 'stroke-muted/60';
	}
	function stub(id: string) {
		const [, side, hash] = id.split(':');
		flow.expand(hash, side as 'parents' | 'children');
	}
	const key = (e: KeyboardEvent, f: () => void) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), f());
</script>

<FlowCanvas width={lay.width} height={lay.height} bind:svg testid="tx-view">
	<defs>
		<marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" class="fill-muted" /></marker>
	</defs>
	{#each pairs as p (p.key)}
		{@const a = lay.pos.get(p.from)}
		{@const b = lay.pos.get(p.to)}
		{#if a && b && shownEdge(p)}
			{@const g = pathD(a, b)}
			{@const w = onPath(p) ? Math.max(3.5, strokeFor(p.lovelace)) : strokeFor(p.lovelace)}
			<path
				d={g.d}
				fill="none"
				class="{edgeClass(p)} {fresh(p.slot) ? 'flow-fresh' : ''}"
				stroke-width={w}
				stroke-linecap="round"
				stroke-dasharray={p.collateral ? '5 4' : p.change ? '3 4' : undefined}
				data-testid="edge"
			>
				<title>{adaShort(p.lovelace)} ADA in {p.outputs} output{p.outputs === 1 ? '' : 's'}{p.tokens ? ` + ${p.tokens} token${p.tokens === 1 ? '' : 's'}` : ''}{p.label ? ` to ${p.label}` : ''}{p.change ? ' (change: back to a sender)' : ''}{p.collateral ? ' (collateral of a failed transaction)' : ''}</title>
			</path>
			{#if w >= 2.4 || related(p) || onPath(p)}
				<text x={g.mx} y={g.my - w / 2 - 4} text-anchor="middle" class="fill-ink stroke-bg-2 font-mono" stroke-width="4" paint-order="stroke" font-size="10.5">
					₳{adaShort(p.lovelace)}{p.label ? ` · ${p.label.length > 18 ? p.label.slice(0, 17) + '…' : p.label}` : ''}{p.tokens ? ` +${p.tokens}t` : ''}
				</text>
			{/if}
		{/if}
	{/each}

	{#if flow.balance?.length && lay.pos.get('balance')}
		{@const bp = lay.pos.get('balance')!}
		{#each [...held.entries()] as [tx, h] (tx)}
			{@const a = lay.pos.get(tx)}
			{#if a}
				{@const g = pathD(a, bp)}
				<path d={g.d} fill="none" class="stroke-amber/70" stroke-width={strokeFor(h.lovelace)} stroke-linecap="round" data-testid="held-edge"><title>₳{adaShort(h.lovelace)} in {h.n} unspent output{h.n === 1 ? '' : 's'}{h.tokens ? ` + ${h.tokens} tokens` : ''}</title></path>
				<text x={g.mx} y={g.my - strokeFor(h.lovelace) / 2 - 4} text-anchor="middle" class="fill-ink stroke-bg-2 font-mono" stroke-width="4" paint-order="stroke" font-size="10.5">₳{adaShort(h.lovelace)}{h.n > 1 ? ` · ${h.n} UTxOs` : ''}</text>
			{/if}
		{/each}
		<g data-testid="balance-node">
			<rect x={bp.x} y={bp.y} width={W} height={H} rx="12" class="fill-amber/10 stroke-amber" stroke-width="1.6" />
			<text x={bp.x + 12} y={bp.y + 20} class="fill-ink" font-size="12" font-weight="600">Current balance (shown)</text>
			<text x={bp.x + 12} y={bp.y + 39} class="fill-muted" font-size="11"><tspan class="fill-ink font-semibold">₳{adaShort(heldTotal)}</tspan>{` in ${flow.balance.length} unspent output${flow.balance.length === 1 ? '' : 's'}`}</text>
			<text x={bp.x + 12} y={bp.y + 58} class="fill-faint" font-size="10.5">at the snapshot · still unspent</text>
		</g>
	{/if}

	{#each [...flow.nodes.values()] as n (n.hash)}
		{@const p = lay.pos.get(n.hash)}
		{#if p}
			{@const s = summary(n)}
			{@const sel = n.hash === flow.selected}
			<g
				class="cursor-pointer transition-opacity duration-300"
				opacity={visible(n) ? 1 : 0.12}
				role="button"
				tabindex="0"
				aria-label="Transaction {n.hash}"
				onclick={() => flow.open(n.hash)}
				onkeydown={(e) => key(e, () => flow.open(n.hash))}
				data-testid="node"
				data-hash={n.hash}
			>
				<rect
					x={p.x}
					y={p.y}
					width={W}
					height={H}
					rx="12"
					class="{n.hash === flow.root ? 'fill-brand/10' : sel ? 'fill-surface-2' : 'fill-surface'} {n.tx?.invalid
						? 'stroke-danger'
						: flow.path.has(n.hash)
							? 'stroke-brand'
							: sel
								? 'stroke-cyan'
								: n.hash === flow.root
									? 'stroke-brand'
									: 'stroke-line'}"
					stroke-width={sel || flow.path.has(n.hash) ? 2 : 1.3}
				/>
				{#if s.focus}<rect x={p.x - 4} y={p.y - 4} width={W + 8} height={H + 8} rx="15" fill="none" class="stroke-amber" stroke-width="2" stroke-dasharray="6 4" />{/if}
				<text x={p.x + 12} y={p.y + 19} class="fill-ink font-mono" font-size="12">{short(n.hash)}</text>
				<text x={p.x + W - 12} y={p.y + 19} text-anchor="end" class={n.tx?.invalid ? 'fill-danger' : 'fill-faint'} font-size="10.5">{n.tx?.invalid ? 'failed' : time(n.tx?.slot)}</text>
				<text x={p.x + 12} y={p.y + 39} class="fill-muted" font-size="11">
					{#if n.loading}loading…{:else if s.moved != null}<tspan class="fill-ink font-semibold">₳{adaShort(s.moved)}</tspan>{' out'}{#if n.links} · {n.links.parents.length} in · {n.links.children.length} spent · {n.links.unspent.length} unspent{:else} · click to expand{/if}{:else}{n.links ? `${n.links.parents.length} in · ${n.links.children.length} spent` : 'loading outputs…'}{/if}
				</text>
				<text x={p.x + 12} y={p.y + 58} class={s.dapp ? 'fill-violet' : 'fill-faint'} font-size="10.5">{s.who.length ? `→ ${s.who.join(' · ')}`.slice(0, 40) : ''}</text>
			</g>
		{/if}
	{/each}

	{#each [...lay.pos.entries()].filter(([id]) => id.startsWith('more:')) as [id, p] (id)}
		{@const side = id.split(':')[1] as 'parents' | 'children'}
		{@const n = flow.hidden(id.split(':')[2], side)}
		{@const x = side === 'parents' ? p.x + W - SW : p.x}
		{@const o = lay.pos.get(id.split(':')[2])}
		{#if o}
			{@const a = side === 'parents' ? { x: x + SW, y: p.y + SH / 2 } : { x: o.x + W, y: o.y + H / 2 }}
			{@const b = side === 'parents' ? { x: o.x, y: o.y + H / 2 } : { x, y: p.y + SH / 2 }}
			<path d="M{a.x},{a.y} C{(a.x + b.x) / 2},{a.y} {(a.x + b.x) / 2},{b.y} {b.x},{b.y}" fill="none" class="stroke-faint/40" stroke-dasharray="3 4" />
		{/if}
		<g class="cursor-pointer" role="button" tabindex="0" aria-label="Show {n} more {side === 'parents' ? 'inputs' : 'spenders'}" onclick={() => stub(id)} onkeydown={(e) => key(e, () => stub(id))} data-testid="more">
			<rect {x} y={p.y} width={SW} height={SH} rx="15" class="fill-surface stroke-line" stroke-dasharray="4 3" />
			<text x={x + SW / 2} y={p.y + 19} text-anchor="middle" class="fill-muted" font-size="11">+{n} {side === 'parents' ? 'inputs' : 'spenders'}</text>
		</g>
	{/each}

	{#snippet mini()}
		{#each pairs as p (p.key)}
			{@const a = lay.pos.get(p.from)}
			{@const b = lay.pos.get(p.to)}
			{#if a && b}<line x1={a.x + W} y1={a.y + H / 2} x2={b.x} y2={b.y + H / 2} class="stroke-faint" stroke-width={Math.max(4, strokeFor(p.lovelace) * 3)} />{/if}
		{/each}
		{#each [...flow.nodes.values()] as n (n.hash)}
			{@const p = lay.pos.get(n.hash)}
			{#if p}<rect x={p.x} y={p.y} width={W} height={H} rx="12" class={n.hash === flow.root ? 'fill-brand' : n.hash === flow.selected ? 'fill-cyan' : 'fill-line'} />{/if}
		{/each}
	{/snippet}
</FlowCanvas>

<style>
	:global(.flow-fresh) {
		stroke-dasharray: 10 6;
		animation: flow-dash 0.8s linear infinite;
	}
	@keyframes flow-dash {
		to {
			stroke-dashoffset: -16;
		}
	}
</style>
