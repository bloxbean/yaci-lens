// Playwright check of Follow the money (#/flow): STEP=nav|tx|share|addr|path|play (addr: ADDR=…, path: TARGET=…).
import { chromium } from 'playwright';
import fs from 'node:fs';
const BASE = process.env.BASE ?? 'http://localhost:5176/';
const OUT = process.env.OUT ?? '.';
const TX = '184acae1899b18159d11713afeb3d3fe88a69b1f0f2eb7b74123d11409efbbde';
const STEP = process.env.STEP ?? 'tx';

await (async () => {
	const browser = await chromium.launch();
	const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
	const page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => (m.type() === 'error' || m.text().includes('[lens]')) && errors.push(`console ${m.type()}: ${m.text().slice(0, 300)}`));
	const t0 = Date.now();
	const log = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);

	if (STEP === 'tx' || STEP === 'all') {
		await page.goto(`${BASE}#/flow/${TX}`);
		await page.waitForSelector('[data-testid=node]', { timeout: 90_000 });
		log(`nodes: ${await page.locator('[data-testid=node]').count()}`);
		await page.waitForFunction(() => document.querySelectorAll('[data-testid=edge]').length > 0, null, { timeout: 90_000 });
		// wait for owner labels (outputs from the lake)
		await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=node] text')].some((t) => t.textContent.includes('→')), null, { timeout: 120_000 }).catch(() => log('no owner labels yet'));
		log(`edges: ${await page.locator('[data-testid=edge]').count()}, more stubs: ${await page.locator('[data-testid=more]').count()}`);
		await page.waitForSelector('[data-testid=panel-outputs] li a', { timeout: 120_000 }).catch(() => log('panel outputs not loaded'));
		await page.waitForTimeout(1500);
		await page.screenshot({ path: `${OUT}/flow-tx.png`, fullPage: true });
		log('trace forward 2');
		await page.click('[data-testid=trace-forward]');
		await page.waitForFunction(() => !document.body.textContent.includes('tracing…'), null, { timeout: 180_000 });
		log(`after trace: nodes ${await page.locator('[data-testid=node]').count()}`);
		await page.waitForTimeout(4000);
		await page.screenshot({ path: `${OUT}/flow-traced.png`, fullPage: true });
		await page.click('[data-testid=view-wallet]');
		await page.waitForSelector('[data-testid=ribbon]', { timeout: 120_000 }).catch(() => log('no ribbons'));
		await page.waitForTimeout(3000);
		log(`wallet: owners ${await page.locator('[data-testid=owner]').count()}, ribbons ${await page.locator('[data-testid=ribbon]').count()}`);
		await page.screenshot({ path: `${OUT}/flow-wallet.png`, fullPage: true });
		// png export
		const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.click('[data-testid=png]')]);
		await dl.saveAs(`${OUT}/flow-export.png`);
		log('png exported');
		// share link
		await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.click('[data-testid=share]');
		await page.waitForTimeout(500);
		const link = await page.evaluate(() => navigator.clipboard.readText());
		log(`share link length ${link.length}`);
		fs.writeFileSync(`${OUT}/share.txt`, link);
	}
	if (STEP === 'share') {
		const link = fs.readFileSync(`${OUT}/share.txt`, 'utf8');
		await page.goto(link.replace(/^https?:\/\/[^/]+\//, BASE));
		await page.waitForSelector('[data-testid=ribbon], [data-testid=node]', { timeout: 120_000 });
		await page.waitForTimeout(15000);
		log(`replayed: nodes ${await page.locator('[data-testid=node]').count()} owners ${await page.locator('[data-testid=owner]').count()}`);
		await page.screenshot({ path: `${OUT}/flow-share.png`, fullPage: true });
	}
	if (STEP === 'addr') {
		const ADDR = process.env.ADDR;
		await page.goto(`${BASE}#/flow/${ADDR}`);
		await page.waitForSelector('[data-testid=activity] li', { timeout: 90_000 });
		await page.waitForSelector('[data-testid=node]', { timeout: 90_000 });
		await page.waitForTimeout(12000);
		log(`addr: activity ${await page.locator('[data-testid=activity] li').count()} nodes ${await page.locator('[data-testid=node]').count()}`);
		await page.screenshot({ path: `${OUT}/flow-addr.png`, fullPage: true });
	}
	if (STEP === 'path') {
		await page.goto(`${BASE}#/flow/${TX}`);
		await page.waitForSelector('[data-testid=node]', { timeout: 90_000 });
		await page.fill('[data-testid=path-target]', process.env.TARGET);
		await page.click('[data-testid=path-find]');
		await page.waitForSelector('[data-testid=path-result]', { timeout: 240_000 });
		log(`path: ${await page.textContent('[data-testid=path-result]')}`);
		await page.waitForTimeout(5000);
		await page.screenshot({ path: `${OUT}/flow-path.png`, fullPage: true });
	}
	if (STEP === 'play') {
		await page.goto(`${BASE}#/flow/${TX}`);
		await page.waitForSelector('[data-testid=node]', { timeout: 90_000 });
		await page.click('[data-testid=trace-forward]');
		await page.waitForFunction(() => !document.body.textContent.includes('tracing…'), null, { timeout: 180_000 });
		await page.click('[data-testid=play]');
		await page.waitForTimeout(2500);
		await page.screenshot({ path: `${OUT}/flow-play.png`, fullPage: false });
		log('played');
	}
	if (STEP === 'nav') {
		await page.goto(`${BASE}#/`);
		await page.waitForSelector('[data-testid=home-flow]', { timeout: 60_000 });
		await page.goto(`${BASE}#/transactions/${TX}`);
		await page.waitForSelector('[data-testid=follow-money]', { timeout: 90_000 });
		await page.goto(`${BASE}#/x/graph/${TX}`);
		await page.waitForURL(/#\/flow\//, { timeout: 30_000 });
		await page.goto(`${BASE}#/flow`);
		await page.waitForSelector('[data-testid=flow-start]');
		await page.screenshot({ path: `${OUT}/flow-landing.png`, fullPage: true });
		log('nav ok');
	}
	console.log(errors.length ? errors.join('\n') : 'no page errors');
	await browser.close();
})().catch((e) => {
	console.error('FAILED', e.message);
	process.exit(1);
});
