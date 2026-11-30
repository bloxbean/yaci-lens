import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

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
		paths: { relative: true, base }
	}
};

export default config;
