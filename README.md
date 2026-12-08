<p align="center"><img src="docs/yaci-lens-icon.svg" width="112" alt="Yaci Lens"></p>

<h1 align="center">Yaci Lens</h1>

<p align="center"><b>The serverless Cardano analytics explorer.</b></p>

<p align="center">
<i>A deeper look into Cardano.</i><br>
Explore blockchain data. Discover insights. Build dashboards. Debug smart contracts.
</p>

<p align="center">
Open data. Open source. Powered by your browser.<br>
Powered by <a href="https://github.com/bloxbean/yaci-store">Yaci Store</a>, <a href="https://ducklake.select">DuckLake</a>,
<a href="https://duckdb.org">DuckDB</a> and <a href="https://parquet.apache.org">Apache Parquet</a>.
</p>

Yaci Lens is a static website hosted on GitHub Pages. DuckDB-WASM runs the queries in your browser.

> **Analytics, not real time.** Yaci Lens works on a daily snapshot that is about two days behind the chain (T-2).
> For real-time data (the latest blocks, transactions, balances), use a community Cardano explorer such as
> [Cardanoscan](https://cardanoscan.io), [Cexplorer](https://cexplorer.io) or [AdaStat](https://adastat.net).

- No dedicated explorer backend.
- No centralized query API.
- Browser-side SQL execution.
- Low infrastructure and operating costs.
- Static website deployment.
- Self-hostable using compatible object storage.

**Open-source software (MIT): fork it and make your own Yaci Lens, or contribute to Yaci Lens.** Add the pages and
dashboards your community needs, change the look, point it at your own data and host it on your own GitHub Pages,
or send your improvements back so everyone gets them. See
[Make your own Yaci Lens, or contribute](#make-your-own-yaci-lens-or-contribute).

## How it works

```
Yaci Store (mainnet) ──analytics export──► Parquet + DuckLake catalog (one partition per UTC day / epoch)
        │
        └─ yaci-lens-publisher (daily) ──────► object storage: https://data.bloxbean.org/mainnet/v1/
                                                 catalog.ducklake   the catalog (frozen DuckLake)
                                                 a/ or b/           the Parquet files (A/B slots)
                                                 summary/*.parquet  small precomputed tables for dashboards

Browser: Yaci Lens (static) ── DuckDB-WASM ── ATTACH catalog.ducklake ── HTTP range reads of only the needed files
```

- **Explorer pages** (dashboard, epochs, blocks, transactions, assets, scripts, pools, staking, governance, DReps) read
  the summary pack for history-wide views (one request each) and run live lake queries that touch a few partitions
  (a block, a day, an epoch). Every panel has an **SQL** button that opens its query in the SQL lab.
- **Transactions** as in Yaci Viewer: inputs and outputs (inputs resolved from the days they were created), the
  balance, scripts re-run in the browser with julc and compared with the on-chain budget, mint & burn, metadata,
  certificates & votes, collateral, reference inputs, signers. **Fork in the lab** opens the what-if lab with the
  real transaction loaded. A transaction list shows any day, newest first.
- **Assets**: search tokens by name, ticker, policy, unit or `asset1…` fingerprint (an index of all ~11M assets is
  read with range requests); token activity, minting trends, most used tokens and largest collections; token pages
  with supply, mint/burn history, CIP-26 registry details and CIP-25 metadata.
- **Smart contracts**: scripts and dApps ranked by transactions, fees, CPU or failures over a chosen range, Plutus
  version mix, dApp trends; a page per script with activity and recent executions (each one debuggable). dApp names
  come from Strica's Cardano Contracts Registry and Cardano Fans' registry.
- **Whales**: the 1,000 largest stake accounts by ADA held under their stake key, delegating or not: share of all
  stake, 7- and 30-day change, pool and DRep, unwithdrawn rewards, and whether they moved in the last 24 hours, 7 or
  30 days; how much the top 10 / 100 hold over time, and how many accounts hold 1k … 100M+ ADA.
- **Follow the money** (`#/flow`, needs the indexed lookups below): start from a transaction, an address or a stake
  address and follow where ADA came from and where it went, hop by hop, the largest flows first. Two views: a graph
  of transactions (arrow thickness by ADA, change shown dashed, dApp names on scripts) and a Sankey of ADA moving
  between wallets (grouped by stake key) and dApp contracts. Addresses can start from their biggest recent move,
  their latest transaction or their current balance (unspent outputs, newest first). Play the flow in time order,
  find a path to another transaction or address (a bounded search over the largest flows), share a link that
  rebuilds the graph, or export it as a PNG. Links come from the SQLite `utxo` index, receivers from the lake.
- **Ask Lens** (`#/ask`): ask a question in plain English and get one DuckDB query, its result and a chart. Two
  ways: with your own Claude API key (the browser calls the Claude API directly; the key stays in this browser), or
  **copy prompt**, which needs no key: paste the ready-made prompt into Claude.ai or any chatbot and paste the reply
  back. The prompt carries a data guide built from the catalog and the summary pack's own columns, plus worked
  examples. Generated SQL can only read (one SELECT, no URLs); follow-ups refine the last query, a failed query is
  sent back once for a fix, and an answer can be shared as a link, opened in the SQL lab or saved to a dashboard.
  **Research** mode (key only) answers with a short report instead of one chart: Claude gets a `run_sql` tool that
  this browser carries out, reads each result (columns, ranges and up to ~40 rows), follows up, fixes its own failed
  queries, and ends with a `report` tool call whose charts each point at a query it ran. Quick (up to 5 queries) or
  deep (up to 10). Follow-ups continue the research; a report can be shared as a link (it re-runs its queries),
  copied as text or saved as a dashboard.
- **Cardano in 60 seconds** (`#/timelapse`): animated history from the summary pack: the chain growing since
  Shelley (transactions per day with running totals and era markers), and bar-chart races of dApps (30-day
  transactions), stake pools (delegators) and DReps (voting power, with the built-in options beside the race).
  Drawn on a canvas in 16:9, 1:1 or 9:16, 30–90 seconds; **Download video** records it in the browser
  (`canvas.captureStream` + `MediaRecorder`, MP4 where supported, else WebM). Nothing is precomputed for it.
- **Wrapped 2026** (`#/wrapped`, needs the indexed lookups below): a stake address's (or an address's) year on
  chain: transactions, active days, busiest day and month, longest streak, ADA in and out with the biggest moves,
  fees paid, favourite dApps, staking pool and rewards, and the DRep's votes. Ends with a 1200×675 share card
  (address hidden unless you show it) to download as a PNG. Computed in the browser from the `address`, `stake`,
  `reward` and `utxo` indexes, the lake's `transaction_scripts` and the summary pack's votes; very busy wallets are
  capped and say so.
- **Governance**: DRep power over time and its concentration, votes by role and action type, every DRep's
  participation and record (agreement with outcomes, SPOs and the committee), and a page per action with votes by
  body, the stake-weighted DRep tally and every voter.
- **Dashboard lab**: personal dashboards of SQL widgets (number, line, area, bars, stacked bars, ranked list, split
  bar, table), stored only in the browser (IndexedDB). Export/import as JSON, or share a link that carries the
  whole dashboard in the URL. Templates to start from.
- **SQL lab**: any SQL over the whole lake (47 tables, ~150 GB) in DuckDB-WASM, with schema completion, examples,
  CSV export, share links and a quick chart. It warns when a query on a big table has no `date`/`epoch` filter.
- **Transactions by hash** and **script debugging of real transactions**: the published tx index maps a hash to
  its day; Lens resolves the inputs and reference inputs from the days they were created and re-runs each script in
  the julc debugger with the transaction's real context (`#/transactions/<hash>/debug/<purpose>/<index>`).
- **Names and metadata**: pool tickers/names (CIP-6), DRep profiles (CIP-119) and proposal texts (CIP-108) are
  fetched and hash-checked by the publish job (most metadata hosts send no CORS headers) and published in the
  summary pack; DRep/proposal pages also load the full document in the browser when the host allows it, and token
  names come from the CIP-26 registry. Browser fetches are cached in localStorage (a day; failures an hour; tokens a
  week).
- **Validator lab** (julc): write a validator in Java, or load any on-chain script by hash, evaluate it against a
  transaction you describe, and step-debug it at the UPLC level, all in the browser
  ([`@julclang/julc-wasm`](https://www.npmjs.com/package/@julclang/julc-wasm) 0.1.0-pre22).

Data is a daily snapshot, about two days behind the chain (T-2); the header shows "Data through …". For real-time
data, use a community explorer such as [Cardanoscan](https://cardanoscan.io), [Cexplorer](https://cexplorer.io) or [AdaStat](https://adastat.net).

### Do I need a server?

No. Yaci Lens is a static site: fork it and host `build/` on GitHub Pages or any static web server.
Everything it shows comes from files in the data bucket or is fetched by the browser itself:

- the lake and the summary pack (Parquet) from `data.bloxbean.org`, read with HTTP range requests;
- token names from the CIP-26 registry and governance documents from IPFS/hosts that allow it, cached in
  `localStorage`; personal dashboards in IndexedDB.

The only server is the one that **produces** the data (Yaci Store plus the daily publish job), which also fetches
off-chain metadata most hosts don't let browsers read (pool, DRep and proposal documents) and the dApp registries,
and publishes the results as static files. A fork that reads `data.bloxbean.org` runs nothing at all.

### Performance model

DuckDB-WASM (with the `httpfs` extension) reads only the parts of each Parquet file a query needs, using HTTP range
requests, and opens files one at a time, about 0.3 s per file. So:

| Query shape | Files read | Time |
|---|---|---|
| Catalog metadata (`count(*)`, `max(number)`), summary pack | 0–1 | < 0.1–1 s |
| One day, one epoch, a block by number (pruned by column stats) | 1–6 | 0.2–2 s |
| 90 days of a daily table | ~90 | ~25 s |
| A whole table without a partition filter | hundreds–thousands | minutes |

That is why history-wide views come from the summary pack, built by the publish job on the server.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm run check      # svelte-check
npm run build      # static site in build/
```

Node 22. The app uses SvelteKit with the static adapter and **hash routing** (`#/epochs/600`), so `build/` works
on any static host without rewrite rules.

### Configuration

| Variable (build time) | Default |
|---|---|
| `VITE_LENS_CATALOG_URL` | `https://data.bloxbean.org/mainnet/v1/catalog.ducklake`; when a `catalog.json` sits next to it, Lens attaches the immutable dated catalog it names instead (browser caches never mix two days' bytes) |
| `VITE_LENS_SUMMARY_URL` | `https://data.bloxbean.org/mainnet/v1/summary/` |
| `VITE_LENS_INDEX_URL` | `indexes/` next to the summary pack (`https://data.bloxbean.org/mainnet/v1/indexes/`): SQLite indexes, see below; `off` turns them off |
| `VITE_LENS_DATA_METADATA_URL` | `metadata.json` next to the catalog: the data source's name, publisher and data license, shown in the footer and on the About page |
| `BASE_PATH` | empty: the site is served from a domain root. Set `/<folder>` to host it in a folder, e.g. `BASE_PATH=/yaci-lens` for `https://<you>.github.io/yaci-lens/` (the release workflow sets it for forks) |

### Experimental: indexed lookups (SQLite-WASM)

Some questions are lookups rather than analytics: who spent this output, what did this address do, who holds this
token. The lake answers those only by scanning many partitions, so a build with `VITE_LENS_INDEX_URL` can also read
small **SQLite index files** published next to the lake (see the publisher's `SQLITE-INDEXES.md`), with
**SQLite-WASM over HTTP range requests**: a lookup reads a few 16 KB pieces of a remote B-tree, never a whole file.
DuckDB-WASM stays the analytics engine and still reads the details from the lake.

- On when the indexes are published next to the summary pack (or at `VITE_LENS_INDEX_URL`) — the manifest loads —
  and off otherwise, so data without indexes works as before; `VITE_LENS_INDEX_URL=off` leaves them out of a build.
  Viewers can turn them off and on again on `#/x`; while off the menu shows "Indexed lookups (off)". Builds without the URL load none of it, and when the indexes can't be reached Lens works as
  before. The worker (~230 KB) and the SQLite WASM (~860 KB) load on first use.
- The top search box uses the indexes when they are there: transaction pages find their day through the SQLite
  `tx` table (the Parquet tx index is the fallback), addresses and stake addresses open their activity, and free
  text searches every name (pools, DReps, proposals, dApps, tokens) on `#/x/search`.
- Pages: `#/x` (status, chain-point check, lookup), `#/flow/<tx|addr1…|stake1…>` (Follow the money; the old
  `#/x/graph/<tx>` links redirect there), `#/wrapped/<stake1…|addr1…>` (Wrapped 2026), `#/x/address/<addr1…|stake1…>`
  (activity, a stake credential's addresses and certificates), `#/x/script/<hash>` (executions, state outputs and
  datums), `#/x/holders/<unit>` (holders at the tip), name search on `#/x`; a spent-by panel on transaction pages.
- How it reads: `src/lib/indexdb/http-vfs.ts` is a read-only SQLite VFS doing synchronous range requests in a
  dedicated worker (no SharedArrayBuffer, so no COOP/COEP headers: it works on GitHub Pages); `client.ts` runs four
  such workers so independent lookups go in parallel; `service.ts` is the lookup API (shards, history + recent parts,
  keyset pagination, request / byte / time cost of every call).
- Benchmarks: `bench/` (Playwright) drives `#/x/bench`.

```bash
npm run dev   # indexes from data.bloxbean.org; for the test bucket set all three VITE_LENS_*_URL to data-test
```

## Make your own Yaci Lens, or contribute

Yaci Lens is open-source software under the MIT license, and everything it needs is static, so your own version is a fork away:

1. **Fork** this repository on GitHub.
2. **Change what you like**: add pages under `src/routes/`, charts with the kit in `src/lib/charts/`, starter
   dashboards in `src/lib/dashboards/templates.ts`, or your own branding in `src/lib/shell/`. Pages query the
   published data with SQL (`summary()`, `summaryQuery()` and `live()` in `src/lib/lake/`).
3. **Pick the data**: keep BloxBean's public mainnet data (the default), or publish your own Yaci Store export
   with [Yaci Lens Publisher](https://github.com/bloxbean/yaci-lens-publisher) and set `VITE_LENS_CATALOG_URL` and
   `VITE_LENS_SUMMARY_URL` (see [Configuration](#configuration)).
4. **Deploy**: in your fork, enable Actions, run the **Release** workflow once (Actions → Release → Run workflow), then
   set Pages to deploy from the `gh-pages` branch. Your version is live at `https://<you>.github.io/<repo>/`; later
   releases run when `version` in `package.json` changes, or by hand. For a custom domain, set the repository
   variable `PAGES_CNAME` (e.g. `lens.example.org`) before releasing. No servers, no API keys.

**Contribute to Yaci Lens.** Ideas, bug reports and pull requests are welcome: new explorer pages and charts,
dashboard templates, better SQL examples, fixes, and docs. Open an issue to discuss a bigger change first.

## Deploy

Yaci Lens is hosted on **GitHub Pages** at [lens.yaci.xyz](https://lens.yaci.xyz). A fork can use GitHub Pages too, or
upload `build/` to any static web server.

The page needs CORS on the data bucket (`GET`/`HEAD`, any origin, exposing `Content-Range`, `Content-Length`,
`ETag`), which the publish job's setup covers.

## Self-hosting the data

Publish your own Yaci Store analytics export (DuckLake with a DuckDB catalog) with
[Yaci Lens Publisher](https://github.com/bloxbean/yaci-lens-publisher) to any S3-compatible bucket with public reads and CORS, then build Yaci Lens with the
two variables above pointing at it. The data you publish is yours to license: set the publisher's `DATASET_*`
settings, and Yaci Lens shows what your `metadata.json` declares.

**Content Security Policy.** The built site carries a CSP (`<meta>` tag, set in `svelte.config.js`): scripts only from
the site itself (plus jsDelivr for DuckDB-WASM's worker), network requests over https. Data hosts given over plain
`http://` in the `VITE_LENS_*` variables at build time are allowed automatically; anything else new (another script
host, an http API) has to be added to `kit.csp.directives`.

## Project layout

```
src/lib/lake/      DuckDB-WASM session, lake state, summary pack, catalog, examples, assets, votes, replay loader
src/lib/charts/    SeriesChart, BarList, SplitBar, RangePicker (series colours validated per theme)
src/lib/dashboards/ Dashboard lab: store (IndexedDB), runner, widgets, templates
src/lib/flow/      Follow the money: graph model, receivers from the lake, layouts, views, path search, PNG export
src/lib/wrapped/   Wrapped: a wallet's year computed from the indexes and the lake, share card
src/lib/ask/       Ask Lens: data guide, Claude client (user's key), Research mode loop, copy-prompt parsing, read-only SQL guard
src/lib/timelapse/ Cardano in 60 seconds: story data from the summary pack, canvas renderer
src/lib/api/       lake-backed stand-in for Yaci Store's REST client (used by the julc code)
src/lib/julc/      julc engine, validator lab, UPLC debugger, replay pipeline (forked from Yaci Viewer)
src/lib/shell/     sidebar, top bar, search, data badge (from Yaci Viewer)
src/lib/ui/        panels, stats, charts, tables (from Yaci Viewer)
src/lib/sql/       SQL editor (CodeMirror 6) and result grid
src/routes/        pages (hash-routed)
```

The UI, julc integration and replay pipeline are forked from
[Yaci DevKit Viewer](https://github.com/bloxbean/yaci-devkit/tree/main/applications/viewer) (MIT).

## Roadmap

- Preprod and preview networks.
- A serverless MCP over the same data (the Claude skill is in bloxbean/yaci-lens-skill).

## Data sources and credits

Not everything comes from the chain. Yaci Lens shows:

- **On-chain data**: blocks, transactions, UTxOs, assets, scripts, staking, rewards and governance, indexed from Cardano
  mainnet by [Yaci Store](https://github.com/bloxbean/yaci-store) and published daily by
  [Yaci Lens Publisher](https://github.com/bloxbean/yaci-lens-publisher). NFT metadata (CIP-25) comes from the minting
  transaction.
- **Token names, tickers, decimals and logos**: the
  [Cardano Token Registry](https://github.com/cardano-foundation/cardano-token-registry) (CIP-26) by the Cardano
  Foundation, read by the browser from `tokens.cardano.org`.
- **dApp names for smart contracts**: [Strica's Cardano Contracts Registry](https://github.com/StricaHQ/cardano-contracts-registry)
  and [Cardano Fans' off-chain data registry](https://github.com/Cardano-Fans/crfa-offchain-data-registry), fetched
  daily by the publisher (Strica's label wins when both list a script).
- **Pool tickers and names** (CIP-6), **DRep profiles** (CIP-119) and **governance action texts** (CIP-108): the
  documents their owners anchored on chain, fetched by the publisher and checked against the on-chain hash.
  Self-declared, not verified.
- **IPFS** content through public gateways (ipfs.io, dweb.link, Pinata, Blockfrost).
- **Software**: [DuckDB-WASM](https://duckdb.org/docs/stable/clients/wasm/overview) and DuckLake by DuckDB Labs,
  [julc](https://github.com/bloxbean/julc) for the validator lab, the UI forked from
  [Yaci DevKit Viewer](https://github.com/bloxbean/yaci-devkit), Svelte and Lucide icons.

Thank you to all of these projects. The About page in the app lists the same.

## License

| Component | License |
|---|---|
| Yaci Lens (this repository) | [MIT](LICENSE) |
| [Yaci Lens Publisher](https://github.com/bloxbean/yaci-lens-publisher), [Yaci Store](https://github.com/bloxbean/yaci-store) | MIT |
| BloxBean Open Data, the databases at https://data.bloxbean.org | [Open Database License (ODbL) v1.0](https://opendatacommons.org/licenses/odbl/1-0/), see [DATA-LICENSE.md](DATA-LICENSE.md) |
| Databases you generate with Yaci Store and Yaci Lens Publisher | Your choice, subject to applicable rights |

The MIT license covers the software only. It does not apply to the BloxBean hosted databases, and the ODbL does not
apply to the software or to databases generated independently with it. Databases derived from the BloxBean hosted
databases remain subject to the ODbL's obligations.

Suggested attribution when you use BloxBean Open Data:

> Contains data from BloxBean Open Data, powered by Yaci Store and made available under the Open Database License
> (ODbL) v1.0. Data source: https://data.bloxbean.org

Third-party content (see [Data sources and credits](#data-sources-and-credits)) keeps its own rights and licenses;
the data source's `NOTICE.md` lists it. Yaci Lens reads the data source's `metadata.json` and shows the license it
declares in the footer and on the About page; a data source that declares none is shown without a license.
