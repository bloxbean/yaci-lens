/*
 * Export an SVG drawing as a PNG: the styles come from CSS classes (Tailwind, theme tokens), so every element's
 * computed paint and text styles are copied inline onto a clone before it is drawn on a canvas.
 */

const PROPS = [
	'fill',
	'fill-opacity',
	'stroke',
	'stroke-width',
	'stroke-opacity',
	'stroke-dasharray',
	'opacity',
	'font-family',
	'font-size',
	'font-weight',
	'text-anchor',
	'dominant-baseline'
];

export async function svgToPng(svg: SVGSVGElement, width: number, height: number, opts: { background: string; scale?: number; title?: string }): Promise<Blob> {
	const scale = opts.scale ?? 2;
	const clone = svg.cloneNode(true) as SVGSVGElement;
	const src = svg.querySelectorAll('*');
	const dst = clone.querySelectorAll('*');
	src.forEach((el, i) => {
		const cs = getComputedStyle(el);
		const d = dst[i] as SVGElement;
		d.removeAttribute('class');
		for (const p of PROPS) {
			const v = cs.getPropertyValue(p);
			if (v) d.style.setProperty(p, v);
		}
	});
	// draw the whole content (not the current pan/zoom)
	clone.querySelectorAll('[data-viewport]').forEach((g) => g.setAttribute('transform', ''));
	clone.querySelectorAll('[data-noexport]').forEach((g) => g.remove());
	const titleH = opts.title ? 40 : 0;
	clone.setAttribute('width', String(width));
	clone.setAttribute('height', String(height + titleH));
	clone.setAttribute('viewBox', `0 ${-titleH} ${width} ${height + titleH}`);
	clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	const ns = 'http://www.w3.org/2000/svg';
	const bg = document.createElementNS(ns, 'rect');
	bg.setAttribute('x', '0');
	bg.setAttribute('y', String(-titleH));
	bg.setAttribute('width', String(width));
	bg.setAttribute('height', String(height + titleH));
	bg.setAttribute('fill', opts.background);
	clone.insertBefore(bg, clone.firstChild);
	if (opts.title) {
		const t = document.createElementNS(ns, 'text');
		t.setAttribute('x', '16');
		t.setAttribute('y', String(-titleH + 26));
		t.setAttribute('font-size', '15');
		t.setAttribute('font-family', getComputedStyle(document.body).fontFamily);
		t.setAttribute('fill', getComputedStyle(document.body).color);
		t.textContent = opts.title;
		clone.insertBefore(t, bg.nextSibling);
	}
	const xml = new XMLSerializer().serializeToString(clone);
	const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
	try {
		const img = new Image();
		await new Promise<void>((res, rej) => {
			img.onload = () => res();
			img.onerror = () => rej(new Error('Could not render the image'));
			img.src = url;
		});
		const canvas = document.createElement('canvas');
		// browsers cap canvas size; keep within ~16k px on a side
		const s = Math.min(scale, 16000 / Math.max(width, height + titleH));
		canvas.width = Math.ceil(width * s);
		canvas.height = Math.ceil((height + titleH) * s);
		const ctx = canvas.getContext('2d')!;
		ctx.scale(s, s);
		ctx.drawImage(img, 0, 0, width, height + titleH);
		return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode the PNG'))), 'image/png'));
	} finally {
		URL.revokeObjectURL(url);
	}
}

export function download(blob: Blob, name: string) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
