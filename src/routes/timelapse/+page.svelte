<script lang="ts">
	import Clapperboard from '@lucide/svelte/icons/clapperboard';
	import Play from '@lucide/svelte/icons/play';
	import Pause from '@lucide/svelte/icons/pause';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Download from '@lucide/svelte/icons/download';
	import Square from '@lucide/svelte/icons/square';
	import Link2 from '@lucide/svelte/icons/link-2';
	import { onDestroy, onMount } from 'svelte';
	import PageHeader from '$lib/ui/PageHeader.svelte';
	import InfoTip from '$lib/ui/InfoTip.svelte';
	import { copyText } from '$lib/ui/toast.svelte';
	import { hashParam } from '$lib/lake/links';
	import { STORIES, loadStory, type Story, type StoryId } from '$lib/timelapse/data';
	import { draw, ease, loadFonts } from '$lib/timelapse/render';

	/*
	 * Cardano in 60 seconds: animated history drawn from the summary pack (the chain growing, the dApp, stake pool
	 * and DRep races). Drawn on a canvas, so the viewer can record it as a video in this browser and post it.
	 */

	type Pick = 'all' | StoryId;
	const FORMATS = {
		'16x9': { w: 1280, h: 720, label: '16:9 (landscape)' },
		'1x1': { w: 1080, h: 1080, label: '1:1 (square)' },
		'9x16': { w: 1080, h: 1920, label: '9:16 (phone)' }
	} as const;
	type Fmt = keyof typeof FORMATS;
	const LENGTHS = [30, 60, 90];
	const FADE = 0.35;

	let pick = $state<Pick>('all');
	let format = $state<Fmt>('16x9');
	let length = $state(60);
	let canvas = $state<HTMLCanvasElement>();
	const loaded = $state<Partial<Record<StoryId, Story>>>({});
	const failed = $state<Partial<Record<StoryId, string>>>({});

	let playing = $state(false);
	let time = $state(0);
	let recording = $state(false);
	let recorder: MediaRecorder | null = null;
	let raf = 0;
	let last = 0;

	const ids = $derived<StoryId[]>(pick === 'all' ? STORIES.map((s) => s.id) : [pick]);
	const segment = $derived(length / ids.length);
	const ready = $derived(ids.every((id) => loaded[id]));
	const dims = $derived(FORMATS[format]);

	onMount(() => {
		const s = hashParam('s');
		if (s === 'all' || STORIES.some((x) => x.id === s)) pick = s as Pick;
		const f = hashParam('f');
		if (f && f in FORMATS) format = f as Fmt;
		const l = Number(hashParam('l'));
		if (LENGTHS.includes(l)) length = l;
		void loadFonts().then(() => paint());
		for (const { id } of STORIES) {
			loadStory(id)
				.then((st) => {
					loaded[id] = st;
					paint();
					if (ids.every((x) => loaded[x]) && !playing && !matchMedia('(prefers-reduced-motion: reduce)').matches && time === 0) play();
				})
				.catch((e) => (failed[id] = e instanceof Error ? e.message : String(e)));
		}
	});
	onDestroy(() => {
		cancelAnimationFrame(raf);
		recorder?.state === 'recording' && recorder.stop();
	});

	/** Draws the frame for the current time. */
	function paint() {
		const ctx = canvas?.getContext('2d');
		if (!ctx || !canvas) return;
		if (canvas.width !== dims.w || canvas.height !== dims.h) {
			canvas.width = dims.w;
			canvas.height = dims.h;
		}
		const k = Math.min(ids.length - 1, Math.floor(time / segment));
		const local = time - k * segment;
		const st = loaded[ids[k]];
		if (!st) {
			ctx.fillStyle = '#120b1c';
			ctx.fillRect(0, 0, dims.w, dims.h);
			ctx.fillStyle = '#c9bfd9';
			ctx.font = `500 ${dims.w / 40}px "Inter Variable", Inter, system-ui, sans-serif`;
			ctx.textAlign = 'center';
			ctx.fillText(failed[ids[k]] ? 'Could not load this story' : 'Loading the data…', dims.w / 2, dims.h / 2);
			return;
		}
		const fadeIn = clamp(1 - local / FADE);
		const fadeOut = k < ids.length - 1 ? clamp(1 - (segment - local) / FADE) : 0;
		draw(ctx, st, ease(local / segment), Math.max(fadeIn * (k > 0 || time > 0 ? 1 : 0), fadeOut));
	}
	const clamp = (v: number) => Math.min(1, Math.max(0, v));

	function tickFrame(now: number) {
		const dt = (now - last) / 1000;
		last = now;
		time = Math.min(length, time + dt);
		paint();
		if (time >= length) {
			playing = false;
			if (recording) setTimeout(stopRecording, 600);
			return;
		}
		raf = requestAnimationFrame(tickFrame);
	}

	function play() {
		if (!ready) return;
		if (time >= length) time = 0;
		playing = true;
		last = performance.now();
		cancelAnimationFrame(raf);
		raf = requestAnimationFrame(tickFrame);
	}

	function pause() {
		playing = false;
		cancelAnimationFrame(raf);
	}

	function restart() {
		time = 0;
		paint();
		play();
	}

	function seek(v: number) {
		time = v;
		paint();
	}

	function choose(p: Pick) {
		if (recording) return;
		pick = p;
		restart();
	}

	function setFormat(f: Fmt) {
		if (recording) return;
		format = f;
		queueMicrotask(paint);
	}

	function setLength(l: number) {
		if (recording) return;
		time = (time / length) * l;
		length = l;
		paint();
	}

	// ---- video -----------------------------------------------------------------------------------------------------

	const TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
	const canRecord = typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype;

	function record() {
		if (!canvas || !ready || recording) return;
		const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
		const stream = canvas.captureStream(30);
		const chunks: Blob[] = [];
		recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: format === '16x9' ? 8_000_000 : 12_000_000 });
		recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
		recorder.onstop = () => {
			recording = false;
			stream.getTracks().forEach((t) => t.stop());
			if (!chunks.length) return;
			const mime = recorder?.mimeType || type || 'video/webm';
			const blob = new Blob(chunks, { type: mime });
			const a = document.createElement('a');
			a.href = URL.createObjectURL(blob);
			a.download = `cardano-in-${length}s-${pick}-${format}.${mime.includes('mp4') ? 'mp4' : 'webm'}`;
			a.click();
			setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
		};
		recording = true;
		time = 0;
		paint();
		recorder.start(1000);
		play();
	}

	function stopRecording() {
		pause();
		if (recorder?.state === 'recording') recorder.stop();
	}

	function share() {
		copyText(`${location.origin}${location.pathname}#/timelapse?s=${pick}&f=${format}&l=${length}`, 'Link copied');
	}
</script>

<svelte:head><title>Cardano in 60 seconds · Yaci Lens</title></svelte:head>

<PageHeader kind="Analytics · animated history" title="Cardano in 60 seconds">
	{#snippet icon()}<Clapperboard class="h-5 w-5" />{/snippet}
	{#snippet actions()}
		<InfoTip label="How it works">
			<p class="mb-1.5">Each story is drawn in your browser from the public summary pack (daily totals, dApp, pool and DRep figures per day or epoch), the same files the rest of Lens reads. Nothing is precomputed for the animation.</p>
			<p class="mb-1.5">Values between two months or epochs are interpolated so the bars glide; every month or epoch shown is a real data point.</p>
			<p><b class="text-ink">Download video</b> records the animation in real time in this browser (MP4 where the browser supports it, otherwise WebM). Keep this tab visible while it records.</p>
		</InfoTip>
		<button class="y-btn h-9" onclick={share}><Link2 class="h-4 w-4" />Link</button>
	{/snippet}
	Cardano's history as animation: the chain growing since Shelley, and the races between dApps, stake pools and DReps. Play it here, or download it as a video to share.
</PageHeader>

<div class="flex flex-col gap-4">
	<div class="flex flex-wrap items-center gap-2">
		<div class="flex flex-wrap rounded-xl border border-line p-0.5" role="tablist" aria-label="Story">
			<button role="tab" aria-selected={pick === 'all'} class="h-8 rounded-lg px-3 text-sm {pick === 'all' ? 'bg-surface-2 text-ink' : 'text-muted'}" onclick={() => choose('all')} data-testid="story-all">All four</button>
			{#each STORIES as s (s.id)}
				<button role="tab" aria-selected={pick === s.id} class="h-8 rounded-lg px-3 text-sm {pick === s.id ? 'bg-surface-2 text-ink' : 'text-muted'}" onclick={() => choose(s.id)} data-testid="story-{s.id}">
					{s.label}{#if !loaded[s.id] && !failed[s.id]}<span class="ml-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-brand align-middle"></span>{/if}
				</button>
			{/each}
		</div>
		<select class="y-input h-9 w-auto py-0 text-sm" value={format} onchange={(e) => setFormat(e.currentTarget.value as Fmt)} aria-label="Format" disabled={recording}>
			{#each Object.entries(FORMATS) as [k, f] (k)}<option value={k}>{f.label}</option>{/each}
		</select>
		<select class="y-input h-9 w-auto py-0 text-sm" value={length} onchange={(e) => setLength(Number(e.currentTarget.value))} aria-label="Length" disabled={recording}>
			{#each LENGTHS as l (l)}<option value={l}>{l} seconds</option>{/each}
		</select>
	</div>

	<div class="flex justify-center rounded-2xl border border-line bg-[#120b1c] p-2 sm:p-3">
		<canvas bind:this={canvas} width={dims.w} height={dims.h} class="block h-auto max-h-[66vh] w-auto max-w-full rounded-xl" data-testid="timelapse-canvas"></canvas>
	</div>

	<div class="flex flex-wrap items-center gap-2">
		{#if playing}
			<button class="y-btn h-10 w-10 justify-center p-0" onclick={pause} aria-label="Pause" disabled={recording}><Pause class="h-4 w-4" /></button>
		{:else}
			<button class="y-btn y-btn-primary h-10 w-10 justify-center p-0" onclick={play} aria-label="Play" disabled={!ready} data-testid="play"><Play class="h-4 w-4" /></button>
		{/if}
		<button class="y-btn h-10 w-10 justify-center p-0" onclick={restart} aria-label="Restart" disabled={!ready || recording}><RotateCcw class="h-4 w-4" /></button>
		<input class="order-first w-full min-w-0 accent-[rgb(var(--c-brand))] sm:order-none sm:w-auto sm:flex-1" type="range" min="0" max={length} step="0.05" value={time} oninput={(e) => (pause(), seek(Number(e.currentTarget.value)))} disabled={!ready || recording} aria-label="Position" />
		<span class="mr-auto w-20 text-xs tabular-nums text-muted sm:mr-0 sm:text-right">{time.toFixed(1)} / {length} s</span>
		{#if recording}
			<button class="y-btn h-10" onclick={stopRecording}><Square class="h-4 w-4 text-danger" />Stop recording</button>
		{:else}
			<button class="y-btn h-10" onclick={record} disabled={!ready || !canRecord} title={canRecord ? 'Record the animation as a video file' : 'This browser cannot record a canvas'} data-testid="record"><Download class="h-4 w-4" />Download video</button>
		{/if}
	</div>
	{#if recording}<p class="text-xs text-amber" data-testid="recording">Recording in real time: keep this tab visible. The video downloads when the animation ends.</p>{/if}
	{#each Object.entries(failed) as [id, msg] (id)}<p class="text-xs text-danger">Could not load “{STORIES.find((s) => s.id === id)?.label}”: {msg}</p>{/each}
</div>
