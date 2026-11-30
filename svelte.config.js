import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { loadEnv } from 'vite';

const dev = process.argv.includes('dev');
// The same variables Vite gives the app: the shell, plus .env / .env.local / .env.[mode] files.
const env = { ...loadEnv(dev ? 'development' : 'production', process.cwd(), 'VITE_LENS_'), ...process.env };
// Data hosts configured over plain http (e.g. a local MinIO): allowed explicitly, since connect-src is https: only.
const httpData = ['VITE_LENS_CATALOG_URL', 'VITE_LENS_SUMMARY_URL', 'VITE_LENS_INDEX_URL', 'VITE_LENS_DATA_METADATA_URL']
	.map((k) => env[k])
	.filter((u) => u && /^http:\/\//i.test(u))
	.map((u) => new URL(u).origin);

// Hosting in a folder (https://<you>.github.io/<repo>/): BASE_PATH=/<repo> at build time. Empty (the default) for a
// site at a domain root such as lens.yaci.xyz. The release workflow sets it.
const base = (process.env.BASE_PATH ?? '').trim().replace(/\/+$/, '').replace(/^(?=[^/])/, '/');

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		// A static site: one index.html, routes in the URL hash, so any static host works without rewrites
		// (GitHub Pages, Cloudflare Pages, an R2 bucket, nginx).
		adapter: adapter(),
		router: { type: 'hash' },
		paths: { relative: true, base },
		// Content Security Policy, as a <meta> tag (static hosts like GitHub Pages can't send headers). SvelteKit adds
		// hashes of its own inline scripts. Scripts come only from this site, plus jsDelivr for DuckDB-WASM's worker
		// (until it is bundled here). connect-src stays https: because Lens reads data from any configured host,
		// governance and DRep documents from their own hosts, and the Claude API.
		csp: {
			mode: 'hash',
			directives: {
				'default-src': ['self'],
				'script-src': ['self', 'wasm-unsafe-eval', 'blob:', 'https://cdn.jsdelivr.net'],
				'worker-src': ['self', 'blob:'],
				'connect-src': ['self', 'https:', ...httpData, ...(dev ? ['ws:', 'http:'] : [])],
				'img-src': ['self', 'data:', 'blob:', 'https:'],
				'style-src': ['self', 'unsafe-inline'],
				'font-src': ['self', 'data:'],
				'object-src': ['none'],
				'base-uri': ['self'],
				'form-action': ['self']
			}
		}
	}
};

export default config;
