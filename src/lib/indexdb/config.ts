/*
 * Indexed lookups with SQLite-WASM over published SQLite files (see yaci-lens-publisher's SQLITE-INDEXES.md).
 *
 * Where the indexes are: VITE_LENS_INDEX_URL when the build sets it ("off" turns the feature off), else the indexes/
 * folder next to the summary pack, the way the Parquet indexes are found (production: data.bloxbean.org/mainnet/v1/
 * indexes/). Pages use them only when they are published there (indexAvailable() in service.ts: the manifest loads)
 * and fall back to the lake otherwise, so a fork pointing at data without indexes works as before. Viewers can turn
 * them off on #/x.
 */
import { network } from '$lib/lake/config';

const env = import.meta.env;

/** Folder holding manifest.json and the .db files, with a trailing slash; '' = turned off at build time. */
export const INDEX_URL: string = (() => {
	const set = (env.VITE_LENS_INDEX_URL ?? '').trim();
	if (set.toLowerCase() === 'off') return '';
	if (set) return set.endsWith('/') ? set : `${set}/`;
	return /summary\/?$/.test(network.summaryUrl) ? network.summaryUrl.replace(/summary\/?$/, 'indexes/') : '';
})();

const KEY = 'lens:exp:index';

/** '1' on, '0' turned off by the viewer, null: the default (on). */
function read(): string | null {
	try {
		return localStorage.getItem(KEY);
	} catch {
		return null;
	}
}

/** Whether indexed lookups can run here (configured) and the viewer has not turned them off. */
export function indexEnabled(): boolean {
	if (!INDEX_URL) return false;
	if (typeof location !== 'undefined' && /[?&]exp=index\b/.test(location.hash)) setIndexEnabled(true);
	return read() !== '0';
}

export function setIndexEnabled(on: boolean): void {
	try {
		localStorage.setItem(KEY, on ? '1' : '0');
	} catch {
		/* private mode: the choice lasts for this page only */
	}
}
