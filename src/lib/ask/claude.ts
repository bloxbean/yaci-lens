import type Anthropic from '@anthropic-ai/sdk';
import { ANSWER_SCHEMA, toAnswer, type Answer } from './answer';

/*
 * Ask Lens with the user's own Claude API key. The browser calls the Claude API directly: the key and the
 * conversation go only to Anthropic, never to BloxBean (Lens has no server). The key is kept in memory, or in this
 * browser only when the user ticks "remember", and then encrypted (see saveKey).
 */

export interface ModelInfo {
	id: string;
	label: string;
	/** USD per million tokens: input, output, cache read, cache write (5-minute). */
	price: [number, number, number, number];
}

export const MODELS: ModelInfo[] = [
	{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best)', price: [4, 20, 0.2, 5] },
	{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', price: [2, 10, 0.1, 2.5] },
	{ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (cheapest)', price: [0.1, 0.5, 0.01, 0.125] }
];

export type Effort = 'low' | 'medium' | 'high';

const PLAIN = 'lens:claude-key'; // older builds stored it in plain text: migrated on load
const SEALED = 'lens:claude-key-sealed';
const PREFS = 'lens:ask-prefs';

let memoryKey = '';

/*
 * "Remember on this device" stores the API key encrypted at rest: AES-GCM with a browser-generated key that is
 * non-extractable (page code can use it but never read its bytes) and kept in IndexedDB. The sealed key in
 * localStorage is useless on its own (copied storage, synced profiles, a glance at devtools). It does not stop code
 * running on this site, or an extension with access to it, from asking the browser to decrypt: nothing stored in a
 * browser can, short of a passphrase typed each session.
 */
const IDB = 'yaci-lens-secrets';
const STORE = 'keys';
const WRAP = 'claude-api-key';

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(IDB, 1);
		open.onupgradeneeded = () => open.result.createObjectStore(STORE);
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const req = run(db.transaction(STORE, mode).objectStore(STORE));
			req.onsuccess = () => (resolve(req.result), db.close());
			req.onerror = () => (reject(req.error), db.close());
		};
	});
}

async function wrapKey(create: boolean): Promise<CryptoKey | null> {
	const k = await idb<CryptoKey | undefined>('readonly', (s) => s.get(WRAP));
	if (k || !create) return k ?? null;
	const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
	await idb('readwrite', (s) => s.put(fresh, WRAP));
	return fresh;
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function seal(text: string): Promise<string> {
	const k = await wrapKey(true);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k!, new TextEncoder().encode(text)));
	return `v1.${b64(iv)}.${b64(ct)}`;
}

async function unseal(sealed: string): Promise<string | null> {
	const [v, iv, ct] = sealed.split('.');
	if (v !== 'v1' || !iv || !ct) return null;
	const k = await wrapKey(false);
	if (!k) return null;
	const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, k, unb64(ct));
	return new TextDecoder().decode(pt);
}

/** Whether this browser can keep the key encrypted (needs WebCrypto and IndexedDB). */
export const canRemember = () => typeof indexedDB !== 'undefined' && !!globalThis.crypto?.subtle;

export async function loadKey(): Promise<{ key: string; remembered: boolean }> {
	try {
		const plain = localStorage.getItem(PLAIN);
		if (plain) {
			// From an older build: seal it now and drop the plain copy.
			localStorage.removeItem(PLAIN);
			if (canRemember()) await saveKey(plain, true);
			return { key: plain, remembered: canRemember() };
		}
		const sealed = localStorage.getItem(SEALED);
		if (sealed) {
			const key = await unseal(sealed);
			if (key) return { key, remembered: true };
			localStorage.removeItem(SEALED); // the encryption key is gone (site data cleared): the sealed copy is useless
		}
	} catch {
		/* storage or crypto unavailable */
	}
	return { key: memoryKey, remembered: false };
}

/** Keeps the key in memory, and sealed in this browser when `remember`. Returns whether it was remembered. */
export async function saveKey(key: string, remember: boolean): Promise<boolean> {
	memoryKey = key;
	try {
		if (remember && key && canRemember()) {
			localStorage.setItem(SEALED, await seal(key));
			return true;
		}
		localStorage.removeItem(SEALED);
		localStorage.removeItem(PLAIN);
	} catch {
		/* storage or crypto unavailable: memory only */
	}
	return false;
}

export async function forgetKey() {
	memoryKey = '';
	try {
		localStorage.removeItem(SEALED);
		localStorage.removeItem(PLAIN);
		await idb('readwrite', (s) => s.delete(WRAP));
	} catch {
		/* nothing stored */
	}
}

export function loadPrefs(): { model: string; effort: Effort } {
	try {
		const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}');
		return { model: MODELS.some((m) => m.id === p.model) ? p.model : MODELS[0].id, effort: ['low', 'medium', 'high'].includes(p.effort) ? p.effort : 'medium' };
	} catch {
		return { model: MODELS[0].id, effort: 'medium' };
	}
}

export function savePrefs(p: { model: string; effort: Effort }) {
	try {
		localStorage.setItem(PREFS, JSON.stringify(p));
	} catch {
		/* storage unavailable */
	}
}

export interface Usage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	usd: number;
}

export function cost(model: string, u: Anthropic.Usage): Usage {
	const p = (MODELS.find((m) => m.id === model) ?? MODELS[0]).price;
	const input = u.input_tokens ?? 0;
	const output = u.output_tokens ?? 0;
	const cacheRead = u.cache_read_input_tokens ?? 0;
	const cacheWrite = u.cache_creation_input_tokens ?? 0;
	const usd = (input * p[0] + output * p[1] + cacheRead * p[2] + cacheWrite * p[3]) / 1e6;
	return { input, output, cacheRead, cacheWrite, usd };
}

/** A conversation with Claude: the cached data guide plus the question / answer turns. */
export class Conversation {
	messages: Anthropic.MessageParam[] = [];
	constructor(
		readonly model: string,
		readonly guide: string
	) {}

	/** Sends one user turn and returns the parsed answer. The assistant turn is kept as returned (thinking included). */
	async send(key: string, text: string, effort: Effort, signal?: AbortSignal, onText?: (chars: number) => void): Promise<{ answer: Answer; usage: Usage }> {
		const { default: Client } = await import('@anthropic-ai/sdk');
		// The user's own key, used from their own browser: the SDK's browser guard exists to stop apps shipping a
		// shared key to the client, which is not the case here.
		const client = new Client({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1 });
		const messages: Anthropic.MessageParam[] = [...this.messages, { role: 'user', content: text }];
		const stream = client.messages.stream(
			{
				model: this.model,
				max_tokens: 16000,
				cache_control: { type: 'ephemeral' },
				system: [{ type: 'text', text: this.guide, cache_control: { type: 'ephemeral' } }],
				messages,
				output_config: { effort, format: { type: 'json_schema', schema: ANSWER_SCHEMA as unknown as Record<string, unknown> } }
			},
			{ signal }
		);
		let chars = 0;
		stream.on('text', (t) => onText?.((chars += t.length)));
		const msg = await stream.finalMessage();
		if (msg.stop_reason === 'refusal') throw new Error('Claude declined to answer this question.');
		if (msg.stop_reason === 'max_tokens') throw new Error('The answer was cut off (too long). Try a narrower question.');
		const text1 = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
		let parsed: unknown;
		try {
			parsed = JSON.parse(text1);
		} catch {
			throw new Error('Claude returned an answer Lens could not read. Try again.');
		}
		this.messages = [...messages, { role: 'assistant', content: msg.content }];
		return { answer: toAnswer(parsed), usage: cost(this.model, msg.usage) };
	}
}

/** A readable message for an API error (typed errors, no string matching). */
export async function errorText(e: unknown): Promise<string> {
	const { default: Client } = await import('@anthropic-ai/sdk');
	if (e instanceof Client.AuthenticationError) return 'The API key was rejected. Check it on console.anthropic.com.';
	if (e instanceof Client.PermissionDeniedError) return 'This API key is not allowed to use that model.';
	if (e instanceof Client.RateLimitError) return 'Rate limited by the Claude API. Wait a moment and try again.';
	if (e instanceof Client.APIUserAbortError) return 'Stopped.';
	if (e instanceof Client.BadRequestError) return `The Claude API refused the request: ${e.message}`;
	if (e instanceof Client.APIConnectionError) return 'Could not reach the Claude API (network or browser blocked the request).';
	if (e instanceof Client.APIError) return `Claude API error ${e.status ?? ''}: ${e.message}`;
	return e instanceof Error ? e.message : String(e);
}
