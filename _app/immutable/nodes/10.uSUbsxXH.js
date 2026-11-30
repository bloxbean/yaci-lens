import"../chunks/NZTpNUN0.js";import{p as pt,f as $,g as s,c,a as ct,b as ht,e as mt,t as O,u as _t,h as G,s as r,$ as Et,n as x,r as d,o as R}from"../chunks/BtzADDb4.js";import{d as ut,t as vt,a as h,e as bt,b as L,f as _,s as f}from"../chunks/rlnC3QH1.js";import{s as Q,r as X,i as j}from"../chunks/54ICcI_R.js";import{e as J}from"../chunks/J0fzUlQs.js";import{I as Z,h as Rt,r as ft,s as wt}from"../chunks/O23jViA9.js";import{b as yt}from"../chunks/MvjcqNUI.js";import{b as gt}from"../chunks/Bt3sZ-0i.js";import{g as St}from"../chunks/ByZS3uXp.js";import{P as kt}from"../chunks/gy0W9kdd.js";import{P as V}from"../chunks/DdJw-g1J.js";import{t as z}from"../chunks/jtCcjeTG.js";import{d as m,L as K,n as xt}from"../chunks/StwPpIJV.js";import{i as Ot}from"../chunks/CwI0hJxZ.js";import{P as Lt}from"../chunks/C-jPYKnj.js";import{D as Tt}from"../chunks/D4KhTl29.js";var At=new Set(["$$slots","$$events","$$legacy"]);function Dt(w,y){let E=X(y,At);const u={name:"upload",size:24,node:[["path",{d:"M12 3v12"}],["path",{d:"m17 8-5-5-5 5"}],["path",{d:"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"}]]};Z(w,Q(()=>E,{get icon(){return u}}))}var It=new Set(["$$slots","$$events","$$legacy"]);function Mt(w,y){let E=X(y,It);const u={name:"hard-drive",size:24,node:[["path",{d:"M10 16h.01"}],["path",{d:"M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"}],["path",{d:"M21.946 12.013H2.054"}],["path",{d:"M6 16h.01"}]]};Z(w,Q(()=>E,{get icon(){return u}}))}const Ct=[{id:"network",name:"Network pulse",description:"Transactions, fees, smart-contract share and block size over the last 90 days.",widgets:[{title:"Transactions yesterday",width:1,viz:{type:"stat"},sql:`SELECT txs, script_txs, fees_ada
FROM {daily}
WHERE date = {tip_date}`},{title:"Smart-contract share",width:1,viz:{type:"area",format:"percent"},sql:`SELECT date, script_txs / txs AS script_share
FROM {daily}
WHERE date > {tip_date} - 90
ORDER BY date`},{title:"Fees per day",width:1,viz:{type:"bar",format:"ada"},sql:`SELECT date, fees_ada
FROM {daily}
WHERE date > {tip_date} - 90
ORDER BY date`},{title:"Transactions per day",width:3,viz:{type:"stacked"},sql:`SELECT date, script_txs AS smart_contract, txs - script_txs AS other
FROM {daily}
WHERE date > {tip_date} - 90
ORDER BY date`},{title:"Average block size (bytes)",width:2,viz:{type:"line"},sql:`SELECT date, avg_block_bytes
FROM {daily}
WHERE date > {tip_date} - 90
ORDER BY date`},{title:"Mints and burns, last 30 days",width:1,viz:{type:"split"},sql:`SELECT 'Mint events' AS kind, sum(mint_events) AS events FROM {daily} WHERE date > {tip_date} - 30
UNION ALL
SELECT 'Burn events', sum(burn_events) FROM {daily} WHERE date > {tip_date} - 30`}]},{id:"defi",name:"DeFi watch",description:"Which dApps and scripts are busiest and what they cost.",widgets:[{title:"Busiest dApps, last 30 days",width:2,viz:{type:"barlist"},sql:`SELECT n.project, sum(d.txs) AS txs
FROM {script_daily} d JOIN {script_names} n USING (script_hash)
WHERE d.date > {tip_date} - 30
GROUP BY 1 ORDER BY txs DESC LIMIT 15`},{title:"Plutus versions, last 30 days",width:1,viz:{type:"split"},sql:`SELECT 'Plutus V' || script_type AS version, sum(txs) AS executions
FROM {script_daily}
WHERE date > {tip_date} - 30 AND script_type IS NOT NULL
GROUP BY 1 ORDER BY 1`},{title:"Fees of smart-contract transactions per day",width:1,viz:{type:"bar",format:"ada"},sql:`SELECT date, fees_ada * script_txs / txs AS script_fees_ada
FROM {daily}
WHERE date > {tip_date} - 90
ORDER BY date`,note:"Estimated: the day's fees in proportion to its smart-contract transactions."},{title:"Most expensive scripts (CPU steps per tx), last 30 days",width:2,viz:{type:"table"},sql:`SELECT coalesce(n.label, left(d.script_hash, 12)) AS script, round(sum(d.steps) / sum(d.txs) / 1e6, 1) AS m_steps_per_tx, sum(d.txs) AS txs
FROM {script_daily} d LEFT JOIN {script_names} n USING (script_hash)
WHERE d.date > {tip_date} - 30
GROUP BY 1 HAVING sum(d.txs) >= 100
ORDER BY 2 DESC LIMIT 15`},{title:"Minswap vs SundaeSwap vs WingRiders (weekly)",width:3,viz:{type:"line"},sql:`SELECT date_trunc('week', d.date) AS week,
  sum(d.txs) FILTER (WHERE n.project = 'Minswap') AS minswap,
  sum(d.txs) FILTER (WHERE n.project = 'SundaeSwap') AS sundaeswap,
  sum(d.txs) FILTER (WHERE n.project = 'WingRiders') AS wingriders
FROM {script_daily} d JOIN {script_names} n USING (script_hash)
WHERE d.date > {tip_date} - 365
GROUP BY 1 ORDER BY 1`}]},{id:"governance",name:"Governance",description:"DRep power, participation and how proposals fare.",widgets:[{title:"Vote-delegated stake (ADA)",width:2,viz:{type:"stacked",format:"ada"},sql:`SELECT epoch, drep_power_ada AS registered_dreps, abstain_ada AS always_abstain, no_confidence_ada AS no_confidence
FROM {drep_epochs}
ORDER BY epoch`},{title:"Proposals by status",width:1,viz:{type:"split"},sql:`SELECT status, count(*) AS proposals
FROM {governance}
GROUP BY 1 ORDER BY 2 DESC`},{title:"Biggest DReps",width:1,viz:{type:"barlist",format:"ada"},sql:`SELECT coalesce(m.given_name, left(d.drep_id, 16)) AS drep, d.voting_power_ada
FROM {dreps} d LEFT JOIN {drep_meta} m USING (drep_hash)
WHERE d.drep_id IS NOT NULL
ORDER BY 2 DESC LIMIT 15`},{title:"Votes per epoch by role",width:2,viz:{type:"stacked"},sql:`SELECT epoch,
  count(*) FILTER (WHERE voter_type LIKE 'DREP%') AS dreps,
  count(*) FILTER (WHERE voter_type LIKE 'STAKING%') AS spos,
  count(*) FILTER (WHERE voter_type LIKE 'CONST%') AS committee
FROM {votes}
GROUP BY 1 ORDER BY 1`},{title:"Treasury withdrawals requested (ADA)",width:3,viz:{type:"table"},sql:`SELECT g.proposed_epoch AS epoch, coalesce(a.title, left(g.tx_hash, 12)) AS proposal, g.status, g.drep_yes, g.drep_no
FROM {governance} g LEFT JOIN {action_meta} a USING (tx_hash, idx)
WHERE g.type = 'TREASURY_WITHDRAWALS_ACTION'
ORDER BY g.proposed_epoch DESC LIMIT 30`}]},{id:"live",name:"Yesterday, from the lake",description:"Live queries on the newest day of raw tables (one partition each).",widgets:[{title:"Biggest transactions by output, newest day",width:2,viz:{type:"table"},sql:`SELECT tx_hash, sum(quantity) FILTER (WHERE asset_unit = 'lovelace') / 1e6 AS output_ada, count(DISTINCT output_index) AS outputs
FROM address_utxo
WHERE date = {tip_date}
GROUP BY 1 ORDER BY 2 DESC LIMIT 15`},{title:"Transactions per hour (UTC)",width:1,viz:{type:"bar"},sql:`SELECT hour(block_time) AS hour, count(*) AS txs
FROM transaction
WHERE date = {tip_date}
GROUP BY 1 ORDER BY 1`},{title:"Metadata labels used",width:1,viz:{type:"barlist"},sql:`SELECT label, count(*) AS txs
FROM transaction_metadata
WHERE date = {tip_date}
GROUP BY 1 ORDER BY 2 DESC LIMIT 12`},{title:"Blocks per pool, newest day",width:2,viz:{type:"barlist"},sql:`SELECT coalesce(p.ticker, left(b.slot_leader, 12)) AS pool, count(*) AS blocks
FROM block b LEFT JOIN {pool_meta} p ON p.pool_hash = b.slot_leader
WHERE b.date = {tip_date}
GROUP BY 1 ORDER BY 2 DESC LIMIT 20`}]},{id:"wallet",name:"My wallet",description:"Balance, balance over time, rewards, flows, tokens, delegation and latest transactions of a stake address (indexed lookups).",indexed:!0,params:[{name:"stake",kind:"stake",value:""}],widgets:[{title:"Balance",width:1,viz:{type:"stat",format:"ada"},sql:"",lookup:{kind:"wallet-balance",param:"stake"},note:"ADA in its addresses at the published tip; rewards not included."},{title:"Balance over time",width:2,viz:{type:"area",format:"ada"},sql:"",lookup:{kind:"wallet-history",param:"stake"}},{title:"Rewards per epoch",width:2,viz:{type:"stacked",format:"ada"},sql:"",lookup:{kind:"rewards",param:"stake"}},{title:"Received and sent per month",width:1,viz:{type:"bar",format:"ada"},sql:"",lookup:{kind:"wallet-flows",param:"stake"}},{title:"Tokens held",width:1,viz:{type:"table"},sql:"",lookup:{kind:"tokens-held",param:"stake"}},{title:"Delegation history",width:1,viz:{type:"table"},sql:"",lookup:{kind:"delegation",param:"stake"}},{title:"Unspent outputs",width:1,viz:{type:"table"},sql:"",lookup:{kind:"utxos",param:"stake"}},{title:"Latest transactions",width:3,viz:{type:"table"},sql:"",lookup:{kind:"wallet-activity",param:"stake"}}]},{id:"pool",name:"Pool operator",description:"A stake pool over time: stake, delegators, blocks vs expected, members' return, joins and leaves, parameter changes.",params:[{name:"pool",kind:"pool",value:""}],widgets:[{title:"Lifetime",width:1,viz:{type:"stat"},sql:`SELECT count(*) AS epochs, sum(blocks) AS blocks, round(sum(member_rewards_ada)) AS member_rewards_ada
FROM {pool_epochs}
WHERE pool_hash = {$pool} AND epoch <= {tip_epoch}`},{title:"Active stake",width:2,viz:{type:"area",format:"ada"},sql:`SELECT epoch, stake_ada
FROM {pool_epochs}
WHERE pool_hash = {$pool} AND epoch <= {tip_epoch}
ORDER BY epoch`},{title:"Blocks made vs expected, last 50 epochs",width:2,viz:{type:"bar"},sql:`SELECT epoch, blocks, round(expected_blocks, 1) AS expected
FROM {pool_epochs}
WHERE pool_hash = {$pool} AND epoch <= {tip_epoch}
ORDER BY epoch DESC LIMIT 50`},{title:"Members' return (annualised)",width:1,viz:{type:"line",format:"percent"},sql:`SELECT epoch, member_roa
FROM {pool_epochs}
WHERE pool_hash = {$pool} AND member_roa IS NOT NULL
ORDER BY epoch`},{title:"Delegators",width:1,viz:{type:"line"},sql:`SELECT epoch, delegators
FROM {pool_epochs}
WHERE pool_hash = {$pool} AND epoch <= {tip_epoch}
ORDER BY epoch`},{title:"Stake keys joining and leaving",width:2,viz:{type:"bar"},sql:`SELECT epoch, joins, leaves
FROM {pool_epochs}
WHERE pool_hash = {$pool} AND epoch <= {tip_epoch}
ORDER BY epoch DESC LIMIT 60`},{title:"Parameter changes",width:3,viz:{type:"table"},sql:`SELECT block_time, kind, pledge_ada, margin, cost_ada, retiring_epoch
FROM {pool_updates}
WHERE pool_hash = {$pool}
ORDER BY slot DESC`},{title:"Latest delegators joining and leaving",width:3,viz:{type:"table"},sql:"",lookup:{kind:"pool-events",param:"pool"},note:"Indexed lookup."}]},{id:"dapp",name:"dApp and token",description:"A smart contract (value locked, transactions, fees) and a token (largest holders), with indexed lookups.",indexed:!0,params:[{name:"script",kind:"script",value:"a65ca58a4e9c755fa830173d2a5caed458ac0c73f97db7faae2e7e3b"},{name:"token",kind:"unit",value:"a0028f350aaabe0545fdcb56b039bfb08e4bb4d8c4d7c3c7d481c235484f534b59"}],widgets:[{title:"Value locked at the script",width:2,viz:{type:"area",format:"ada"},sql:"",lookup:{kind:"script-tvl",param:"script"}},{title:"Largest token holders",width:1,viz:{type:"barlist",format:"percent"},sql:"",lookup:{kind:"holders",param:"token"}},{title:"Script transactions per day",width:2,viz:{type:"stacked"},sql:`SELECT date, txs - failed_txs AS ok, failed_txs AS failed
FROM {script_daily}
WHERE script_hash = {$script} AND date > {tip_date} - 180
ORDER BY date`},{title:"Fees paid per day",width:1,viz:{type:"line",format:"ada"},sql:`SELECT date, fees_ada
FROM {script_daily}
WHERE script_hash = {$script} AND date > {tip_date} - 180
ORDER BY date`}]}];var Bt=_('<button class="y-btn h-9"><!>Import</button> <button class="y-btn h-9"><!>Export all</button> <input type="file" accept="application/json,.json" class="hidden"/>',1),$t=_('<span class="block truncate text-xs text-muted"> </span>'),zt=_('<li><a class="flex items-center gap-3 rounded-xl border border-line px-3.5 py-2.5 hover:border-brand/40 hover:bg-surface-2/60"><!> <span class="min-w-0 flex-1"><span class="block truncate font-medium"> </span> <!></span> <span class="shrink-0 text-xs text-faint"> </span></a></li>'),Ft=_('<ul class="flex flex-col gap-1.5"></ul>'),qt=_('<p class="text-sm text-muted">None yet. Create one, or start from a template.</p>'),Ht=_('<form class="mb-4 flex gap-2"><input class="y-input h-10 flex-1" placeholder="New dashboard name"/> <button class="y-btn y-btn-primary h-10"><!>Create</button></form> <!>',1),Yt=_('<button class="flex flex-col items-start gap-1.5 rounded-xl border border-line p-4 text-left transition hover:border-brand/40 hover:bg-surface-2/60"><span class="font-display font-semibold"> </span> <span class="text-xs text-muted"> </span> <span class="mt-1 text-[11px] text-faint"> </span></button>'),Wt=_('<div class="grid gap-3 sm:grid-cols-2"></div>'),Nt=_(`<!> <div class="mb-6 flex items-start gap-2.5 rounded-xl border border-blue/30 bg-blue/10 px-4 py-3 text-sm"><!> <span>Dashboards live only in this browser (IndexedDB): their names, SQL and chart settings, never the data, which is queried again each time. Nothing is
		uploaded. Use <b>Export</b> or a dashboard's <b>Share link</b> to move them to another browser; clearing site data deletes them.</span></div> <section class="mb-8 grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]"><!> <!></section>`,1);function re(w,y){pt(y,!0),m.load();let E=ht(""),u;async function F(e){const n=await m.create(e?.name??(s(E).trim()||"My dashboard"),e?.description??"",(e?.widgets??[]).map(t=>({...t,id:xt()})),(e?.params??[]).map(t=>({...t})));G(E,""),St(`#/dashboards/${n.id}${e?"":"?edit=1"}`)}function tt(e,n){const t=document.createElement("a");t.href=URL.createObjectURL(new Blob([e],{type:"application/json"})),t.download=n,t.click(),setTimeout(()=>URL.revokeObjectURL(t.href),1e3)}async function et(e){const n=e.currentTarget.files?.[0];if(e.currentTarget.value="",!!n){if(n.size>2e6)return z.show("That file is too large for a dashboard export.","error",4e3);try{const t=await m.importJson(await n.text());z.show(`Imported ${t} dashboard${t>1?"s":""}.`,"ok",3e3)}catch(t){z.show(`Couldn't import: ${t.message}`,"error",5e3)}}}var q=Nt();Rt("1mkan62",e=>{mt(()=>{Et.title="Dashboard lab · Yaci Lens"})});var H=$(q);kt(H,{kind:"Analytics",title:"Dashboard lab",icon:t=>{K(t,{class:"h-5 w-5"})},actions:t=>{var o=Bt(),a=$(o),p=c(a);Dt(p,{class:"h-4 w-4"}),x(),d(a);var l=r(a,2),g=c(l);Tt(g,{class:"h-4 w-4"}),x(),d(l);var v=r(l,2);gt(v,S=>u=S,()=>u),O(()=>l.disabled=!m.list.length),L("click",a,()=>u.click()),L("click",l,()=>tt(m.exportJson(),"yaci-lens-dashboards.json")),L("change",v,et),h(t,o)},children:(t,o)=>{x();var a=vt("Build your own dashboards from SQL: each widget is a query over the published data, drawn as a number, chart, ranked list or table.");h(t,a)},$$slots:{icon:!0,actions:!0,default:!0}});var T=r(H,2),at=c(T);Mt(at,{class:"mt-0.5 h-4 w-4 shrink-0 text-blue"}),x(2),d(T);var Y=r(T,2),W=c(Y);{let e=_t(()=>m.loaded?`${m.list.length} in this browser`:"Loading…");V(W,{title:"Your dashboards",get sub(){return s(e)},children:(n,t)=>{var o=Ht(),a=$(o),p=c(a);ft(p);var l=r(p,2),g=c(l);Lt(g,{class:"h-4 w-4"}),x(),d(l),d(a);var v=r(a,2);{var S=i=>{var k=Ft();J(k,21,()=>m.list,D=>D.id,(D,b)=>{var I=zt(),M=c(I),N=c(M);K(N,{class:"h-4 w-4 shrink-0 text-brand"});var C=r(N,2),U=c(C),ot=R(U,!0),it=r(U,2);{var rt=B=>{var P=$t(),lt=R(P,!0);O(()=>f(lt,s(b).description)),h(B,P)};j(it,B=>{s(b).description&&B(rt)})}d(C);var dt=r(C,2),nt=R(dt);d(M),d(I),O(()=>{wt(M,"href",`#/dashboards/${s(b).id??""}`),f(ot,s(b).name),f(nt,`${s(b).widgets.length??""} widget${s(b).widgets.length===1?"":"s"}`)}),h(D,I)}),d(k),h(i,k)},A=i=>{var k=qt();h(i,k)};j(v,i=>{m.list.length?i(S):m.loaded&&i(A,1)})}bt("submit",a,i=>(i.preventDefault(),F())),yt(p,()=>s(E),i=>G(E,i)),h(n,o)},$$slots:{default:!0}})}var st=r(W,2);V(st,{title:"Start from a template",sub:"A copy is added to your dashboards; change anything",children:(e,n)=>{var t=Wt();J(t,21,()=>Ct.filter(o=>!o.indexed||Ot()),o=>o.id,(o,a)=>{var p=Yt(),l=c(p),g=R(l,!0),v=r(l,2),S=R(v,!0),A=r(v,2),i=R(A);d(p),O(()=>{f(g,s(a).name),f(S,s(a).description),f(i,`${s(a).widgets.length??""} widgets`)}),L("click",p,()=>F(s(a))),h(o,p)}),d(t),h(e,t)},$$slots:{default:!0}}),d(Y),h(w,q),ct()}ut(["click","change"]);export{re as component};
