import { scriptName } from '$lib/names/names.svelte';
import { shortAddr, type Owner } from './outputs';

/** How an owner is shown: a dApp label for known scripts, else a short address. Reactive (names load lazily). */
export function ownerLabel(o: Owner): { text: string; title: string; known: boolean } {
	if (o.kind === 'script') {
		const s = scriptName(o.address);
		const hash = o.key.slice('script:'.length);
		return s
			? { text: s.label, title: `${s.label} (${s.project}) — script ${hash}; dApp label from a curated registry`, known: true }
			: { text: `script ${hash.slice(0, 8)}…`, title: `Script ${hash} (no dApp label known)`, known: false };
	}
	if (o.kind === 'wallet') return { text: shortAddr(o.stake ?? o.address), title: `Stake address ${o.stake} (all its addresses grouped)`, known: false };
	return { text: shortAddr(o.address), title: `Address ${o.address} (no stake part)`, known: false };
}

/** The address page for an owner (wallets: the stake address, which groups its addresses). */
export function ownerHref(o: Owner): string {
	return `#/x/address/${o.kind === 'wallet' && o.stake ? o.stake : o.address}`;
}

/** Where "start from here" goes for an owner. */
export function ownerFlowHref(o: Owner): string {
	return `#/flow/${o.kind === 'wallet' && o.stake ? o.stake : o.address}`;
}

/** ADA, short: 1.2M, 12.3K, 950, 0.42. */
export function adaShort(lovelace: number | null | undefined): string {
	const a = (lovelace ?? 0) / 1e6;
	const abs = Math.abs(a);
	if (abs >= 1e9) return `${(a / 1e9).toFixed(2)}B`;
	if (abs >= 1e6) return `${(a / 1e6).toFixed(abs >= 1e7 ? 1 : 2)}M`;
	if (abs >= 1e4) return `${(a / 1e3).toFixed(abs >= 1e5 ? 0 : 1)}K`;
	if (abs >= 100) return a.toFixed(0);
	if (abs >= 1) return a.toFixed(1);
	return a.toFixed(2);
}
