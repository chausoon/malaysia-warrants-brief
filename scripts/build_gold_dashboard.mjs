import fs from "node:fs/promises";

const HISTORY_PATH = new URL("../data/gold_history.json", import.meta.url);
const OUTPUT_PATH = new URL("../gold_dashboard.html", import.meta.url);
const SOURCES = [
  { id: "tomei", name: "TOMEI", url: "https://price-api.tomei.com.my/v1.0/price/gold-jewellery-and-silver-coin-prices/live-quotes-table" },
  { id: "poh-kong", name: "Poh Kong", url: "https://www.pohkong.com.my/" },
  { id: "wah-chan", name: "Wah Chan", url: "https://wahchan.com.my/gold-price/" },
  { id: "chiang-heng", name: "Chiang Heng", url: "https://www.chgold.com.my/home" },
];
const USER_AGENT = "Mozilla/5.0 (compatible; MalaysiaGoldDashboard/1.0)";
const fmt = (value, digits = 2) => Number.isFinite(value)
  ? value.toLocaleString("en-MY", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";

function dateKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
function cleanText(html) {
  return String(html).replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&#x2F;/gi, "/").replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"').replace(/\s+/g, " ").trim();
}
function money(value) {
  if (value == null) return null;
  const n = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 && n < 100000 ? n : null;
}
function extractLabelPrice(text, purity) {
  const p = purity === "999" ? "999(?:\\.9)?" : "916";
  const patterns = [
    new RegExp(p + "\\s*(?:Gold)?\\s*(?:\\/\\s*(?:Gram|gm|g))?\\s*[-:|]?\\s*(?:MYR\\s*)?RM?\\s*([0-9][0-9,]*(?:\\.\\d+)?)", "i"),
    new RegExp(p + "\\s*(?:MYR)?\\s*\\/\\s*(?:Gram|gm|g)\\s*(?:We Sell\\s*)?\\s*(?:RM\\s*)?([0-9][0-9,]*(?:\\.\\d+)?)", "i"),
    new RegExp(p + "\\s*\\|+\\s*(?:RM\\s*)?([0-9][0-9,]*(?:\\.\\d+)?)", "i"),
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) { const value = money(match[1]); if (value) return value; }
  }
  return null;
}
function extractChiangHeng(text, purity) {
  const p = purity === "999" ? "999(?:\\.9)?" : "916";
  const row = text.match(new RegExp(p + "\\s+MYR\\s*\\/\\s*Gram\\s+([0-9,.]+)(?:\\s+([0-9,.]+))?", "i"));
  if (row) return { sell: money(row[1]), buy: money(row[2]) };
  const banner = text.match(new RegExp(p + "\\s+Gold(?:\\s*\\([^)]*\\))?\\s+RM\\s*([0-9,.]+)", "i"));
  return banner ? { sell: money(banner[1]), buy: null } : null;
}
function extractRates(source, html) {
  const text = cleanText(html);
  const result = { sell999: null, buy999: null, sell916: null, buy916: null };
  if (source.id === "chiang-heng") {
    const a = extractChiangHeng(text, "999"), b = extractChiangHeng(text, "916");
    if (a) { result.sell999 = a.sell; result.buy999 = a.buy; }
    if (b) { result.sell916 = b.sell; result.buy916 = b.buy; }
  } else {
    result.sell999 = extractLabelPrice(text, "999");
    result.sell916 = extractLabelPrice(text, "916");
  }
  return result;
}
function sourceReferrer(url) { return url.includes("price-api.tomei.com.my") ? "https://etomei.com/" : "https://www.google.com/"; }
async function fetchText(url) {
  const headers = { "user-agent": USER_AGENT, "accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8", "referer": sourceReferrer(url) };
  if (url.includes("price-api.tomei.com.my")) headers.origin = "https://etomei.com";
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.text();
}
async function fetchMalaysiaSpot() {
  const url = "https://api.hargaemas.my/prices";
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT, "accept": "application/json" },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error("Malaysia spot API HTTP " + response.status);
  const json = await response.json();
  const prices = json.prices || {};
  const sell999 = Number(prices.spotSellRmPerKg) / 1000;
  if (!Number.isFinite(sell999) || sell999 <= 0) throw new Error("Malaysia spot API returned invalid 999 price");
  return {
    sell999: Number(sell999.toFixed(2)),
    sell916: Number((sell999 * 0.916).toFixed(2)),
    updatedAt: json.lastUpdate || new Date().toISOString(),
    stale: Boolean(json.isStale),
  };
}
async function fetchInternational() {
  const url = "https://xaus.com/api/v1/history?days=30&compact=1";
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT, "accept": "application/json" },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error("XAUS history HTTP " + response.status);
  const json = await response.json();
  const points = Array.isArray(json.points) ? json.points : [];
  const rows = points.map(point => ({
    date: String(point.d || "").slice(0, 10),
    close: Number(point.c),
  })).filter(item => /^\d{4}-\d{2}-\d{2}$/.test(item.date) && Number.isFinite(item.close) && item.close > 0);
  if (!rows.length) throw new Error("XAUS returned no valid daily XAU/USD history");
  return rows.slice(-30);
}
async function readHistory() {
  try { const parsed = JSON.parse(await fs.readFile(HISTORY_PATH, "utf8")); return Array.isArray(parsed.days) ? parsed : { days: [] }; }
  catch { return { days: [] }; }
}
function change(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return { amount: null, pct: null };
  return { amount: Number((current - previous).toFixed(2)), pct: previous ? Number((((current - previous) / previous) * 100).toFixed(3)) : null };
}
function snapshotForSource(prices, previous) {
  const fields = ["sell999", "buy999", "sell916", "buy916"], result = {};
  for (const field of fields) {
    result[field] = prices?.[field] ?? previous?.[field] ?? null;
    result[field + "Change"] = change(result[field], previous?.[field] ?? null);
  }
  result.observedAt = prices && fields.some(field => prices[field] != null) ? new Date().toISOString() : previous?.observedAt ?? null;
  result.status = prices && fields.some(field => prices[field] != null) ? "updated" : "stale";
  return result;
}
function renderHtml(history, generatedAt, errors) {
  const latest = history.days[history.days.length - 1] || {}, gold = latest.international || {};
  const market = latest.marketReference || {};
  const prevGold = history.days.length > 1 ? history.days[history.days.length - 2].international?.close : null;
  const goldDiff = change(gold.close, prevGold), goldDir = goldDiff.amount > 0 ? "up" : goldDiff.amount < 0 ? "down" : "flat";
  const dealerCards = SOURCES.map(source => {
    const item = latest.sources?.[source.id] || {};
    const cells = ["999", "916"].map(purity => {
      const sell = item["sell" + purity], buy = item["buy" + purity], diff = item["sell" + purity + "Change"] || {};
      const direction = diff.amount > 0 ? "up" : diff.amount < 0 ? "down" : "flat";
      const delta = diff.amount == null ? "—" : (diff.amount > 0 ? "+" : "") + fmt(diff.amount);
      return '<div class="rate"><span>' + purity + '</span><strong>RM ' + fmt(sell) + '<small>/g</small></strong><em class="' + direction + '">' + delta + (diff.pct == null ? "" : " (" + (diff.pct > 0 ? "+" : "") + fmt(diff.pct, 2) + '%)') + '</em>' + (buy != null ? '<small class="buy">回购 RM ' + fmt(buy) + '/g</small>' : '') + '</div>';
    }).join("");
    const status = item.status === "updated" ? "已更新" : "沿用上次报价";
    const date = item.observedAt ? new Date(item.observedAt).toLocaleString("zh-MY", { timeZone: "Asia/Kuala_Lumpur" }) : "尚无可读取报价";
    return '<article class="dealer"><div class="dealer-head"><div><h3>' + source.name + '</h3><span class="muted">' + status + ' · ' + date + '</span></div><a href="' + source.url + '" target="_blank" rel="noopener">官方来源 ↗</a></div><div class="rates">' + cells + '</div></article>';
  }).join("");
  const tableRows = history.days.slice().reverse().map(day => {
    const s = day.sources || {}, val = (id, key) => s[id]?.[key] == null ? "—" : fmt(s[id][key]);
    return '<tr><td>' + day.date + '</td><td>' + fmt(day.international?.close) + '</td><td>' + val("tomei","sell999") + '</td><td>' + val("tomei","sell916") + '</td><td>' + val("poh-kong","sell999") + '</td><td>' + val("poh-kong","sell916") + '</td><td>' + val("wah-chan","sell999") + '</td><td>' + val("wah-chan","sell916") + '</td><td>' + val("chiang-heng","sell999") + '</td><td>' + val("chiang-heng","sell916") + '</td></tr>';
  }).join("");
  const data = JSON.stringify(history.days).replace(/</g, "\\u003c");
  const errorText = Object.entries(errors).map(([name, message]) => name + "：" + message).join("；");
  const css = ':root{color-scheme:dark;--bg:#0b1220;--panel:#121d2e;--line:#26364c;--muted:#91a1b7;--gold:#e8bd62;--green:#39c68b;--red:#f07878}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:#eef3fa;font:14px/1.5 Inter,system-ui,sans-serif}.topbar{height:58px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;padding:0 max(22px,calc((100% - 1240px)/2));position:sticky;top:0;background:#0b1220ed;z-index:5}.nav{display:flex;gap:22px;font-weight:700}.nav a{color:#d8e2ef;text-decoration:none}.nav a.active,.nav a:hover{color:var(--gold)}.wrap{max-width:1240px;margin:auto;padding:30px 22px 60px}.eyebrow{color:var(--gold);letter-spacing:.12em;font-size:11px;font-weight:800}h1{font-size:30px;margin:5px 0}.muted{color:var(--muted);font-size:11px}.sub{color:var(--muted);margin:0 0 24px}.grid,.dealers{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.panel,.dealer{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:20px}.panel h2{font-size:15px;margin:0 0 12px}.big{font-size:32px;font-weight:800}.big small{font-size:13px;color:var(--muted);font-weight:500}.delta{font-weight:700;margin-top:4px}.up{color:var(--green)}.down{color:var(--red)}.flat{color:var(--muted)}.section{margin-top:28px}.section-title{display:flex;justify-content:space-between;align-items:end;margin-bottom:12px}.section-title h2{font-size:19px;margin:0}.dealer-head{display:flex;justify-content:space-between;gap:12px}.dealer h3{font-size:17px;margin:0 0 4px}.dealer a{color:var(--gold);text-decoration:none;font-size:12px}.rates{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px}.rate{background:#0c1726;border:1px solid var(--line);border-radius:10px;padding:12px}.rate span,.rate strong,.rate em{display:block}.rate span{color:var(--muted);font-size:12px}.rate strong{font-size:22px;margin:3px 0}.rate strong small{font-size:11px;color:var(--muted)}.rate em{font-style:normal;font-size:12px}.buy{display:block;color:var(--muted);margin-top:5px}.chart{height:270px}.chart canvas{width:100%;height:100%}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;white-space:nowrap}th,td{text-align:right;padding:11px 12px;border-bottom:1px solid var(--line)}th:first-child,td:first-child{text-align:left}th{color:var(--muted);font-size:12px}td{font-variant-numeric:tabular-nums}.notice{border:1px solid #66552e;background:#302817;color:#e7d6aa;padding:12px;border-radius:10px;margin-top:16px;font-size:12px}.footer{margin-top:28px;color:var(--muted);font-size:11px}@media(max-width:760px){.grid,.dealers{grid-template-columns:1fr}.topbar{padding:0 14px;overflow:auto}.nav{gap:14px;white-space:nowrap}.wrap{padding:22px 14px 40px}h1{font-size:25px}.big{font-size:27px}}';
  return '<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>黄金价格看板</title><style>' + css + '</style></head><body><header class="topbar"><nav class="nav"><a href="index.html">Dashboard</a><a href="warrants_filtered.html">Warrants</a><a class="active" href="gold_dashboard.html">Gold</a></nav><span class="muted">Malaysia Gold Monitor</span></header><main class="wrap"><span class="eyebrow">PRECIOUS METALS · MALAYSIA</span><h1>黄金价格看板</h1><p class="sub">马来西亚市场参考现货价、国际黄金与四家金店独立报价 · 最近 30 天每日记录</p><section class="grid"><article class="panel"><h2>国际黄金现货 · XAU/USD</h2><div class="big">US$ ' + fmt(gold.close) + '<small> / Troy Ounce</small></div><div class="delta ' + goldDir + '">' + (goldDiff.amount == null ? "—" : (goldDiff.amount > 0 ? "+" : "") + fmt(goldDiff.amount) + " (" + (goldDiff.pct > 0 ? "+" : "") + fmt(goldDiff.pct, 2) + "%)") + ' <span class="muted">对比上一记录日</span></div></article><article class="panel"><h2>马来西亚市场参考金价 · 现货基准</h2><div class="rates"><div class="rate"><span>999（24K）</span><strong>RM ' + fmt(market.sell999) + '<small>/g</small></strong></div><div class="rate"><span>916（22K）</span><strong>RM ' + fmt(market.sell916) + '<small>/g</small></strong></div></div><p class="muted">更新：' + (market.updatedAt ? new Date(market.updatedAt).toLocaleString("zh-MY", { timeZone: "Asia/Kuala_Lumpur" }) : "暂无") + ' · ' + (market.stale ? "来源标记为旧数据" : "市场参考价，非金店零售价") + ' · <a href="https://www.hargaemas.my/gold-price-malaysia" target="_blank" rel="noopener">数据来源 ↗</a></p></article><article class="panel"><h2>数据状态</h2><div class="big">' + history.days.length + '<small> / 30 天</small></div><p class="muted">最近记录：' + (latest.date || "暂无") + ' · 生成时间：' + new Date(generatedAt).toLocaleString("zh-MY", { timeZone: "Asia/Kuala_Lumpur" }) + '</p></article></section><section class="section"><div class="section-title"><h2>国际黄金 · 30 天走势</h2><span class="muted">USD / Troy Ounce</span></div><div class="panel chart"><canvas id="goldChart"></canvas></div></section><section class="section"><div class="section-title"><h2>马来西亚本地金价</h2><span class="muted">各商家独立报价 · MYR / Gram</span></div><div class="dealers">' + dealerCards + '</div></section><section class="section"><div class="section-title"><h2>最近 30 天每日记录</h2><span class="muted">MYT · RM / Gram</span></div><div class="panel table-wrap"><table><thead><tr><th>日期</th><th>XAU/USD</th><th>TOMEI 999</th><th>TOMEI 916</th><th>Poh Kong 999</th><th>Poh Kong 916</th><th>Wah Chan 999</th><th>Wah Chan 916</th><th>Chiang Heng 999</th><th>Chiang Heng 916</th></tr></thead><tbody>' + tableRows + '</tbody></table></div></section>' + (errorText ? '<div class="notice">本次部分来源读取失败，已保留上次成功报价：' + errorText + '</div>' : '') + '<p class="footer">资料仅供参考，不构成投资建议。不同商家的卖出价、回购价及报价口径可能不同，购买前请以商家实时柜台报价为准。国际金价来源：XAUS；马来西亚现货参考价来源：HargaEmas.my；金店报价来源：各商家公开网页。市场参考价不等同于金店卖出价或回购价。</p></main><script>const HISTORY=' + data + ';const c=document.getElementById("goldChart"),ctx=c.getContext("2d");function draw(){const dpr=devicePixelRatio||1,w=c.clientWidth,h=c.clientHeight;c.width=w*dpr;c.height=h*dpr;ctx.scale(dpr,dpr);const vals=HISTORY.map(x=>x.international?.close).filter(Number.isFinite);if(!vals.length)return;const min=Math.min(...vals),max=Math.max(...vals),pad=30;ctx.strokeStyle="#2b3b51";ctx.fillStyle="#91a1b7";ctx.font="11px sans-serif";for(let i=0;i<4;i++){const y=pad+(h-2*pad)*i/3;ctx.beginPath();ctx.moveTo(pad,y);ctx.lineTo(w-pad,y);ctx.stroke();ctx.fillText((max-(max-min)*i/3).toFixed(0),2,y-4)}ctx.strokeStyle="#e8bd62";ctx.lineWidth=2.5;ctx.beginPath();vals.forEach((v,i)=>{const x=pad+(w-2*pad)*(i/Math.max(1,vals.length-1)),y=h-pad-(v-min)/Math.max(.0001,max-min)*(h-2*pad);i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.stroke()}draw();window.addEventListener("resize",draw);</script></body></html>';
}
async function main() {
  const [history, international, marketReference] = await Promise.all([readHistory(), fetchInternational().catch(error => { console.error("XAU/USD:", error.message); return []; }), fetchMalaysiaSpot().catch(error => { console.error("Malaysia spot:", error.message); return null; })]);
  const today = dateKey(), existing = history.days.find(day => day.date === today) || {};
  const previous = history.days.filter(day => day.date !== today).slice(-1)[0] || {}, errors = {};
  const fetched = await Promise.all(SOURCES.map(async source => {
    try {
      const html = await fetchText(source.url), rates = extractRates(source, html);
      if (![rates.sell999, rates.sell916, rates.buy999, rates.buy916].some(value => value != null)) throw new Error("页面未找到可识别的每克报价");
      return [source.id, rates];
    } catch (error) { errors[source.name] = error.message; console.error(source.name + ": " + error.message); return [source.id, null]; }
  }));
  const sourcePrices = Object.fromEntries(fetched), internationalToday = international.length ? international[international.length - 1] : null;
  const day = { date: today, international: internationalToday || existing.international || previous.international || null, marketReference: marketReference || existing.marketReference || previous.marketReference || null, sources: {} };
  for (const source of SOURCES) {
    const fresh = sourcePrices[source.id], old = existing.sources?.[source.id] || previous.sources?.[source.id] || {}, baseline = previous.sources?.[source.id] || {};
    const fields = ["sell999", "buy999", "sell916", "buy916"], snap = {};
    for (const field of fields) {
      snap[field] = fresh?.[field] ?? old[field] ?? null;
      const prior = old[field];
      snap[field + "Change"] = change(snap[field], baseline[field] ?? prior);
    }
    snap.observedAt = fresh && fields.some(field => fresh[field] != null) ? new Date().toISOString() : old.observedAt || null;
    snap.status = fresh && fields.some(field => fresh[field] != null) ? "updated" : "stale";
    day.sources[source.id] = snap;
  }
  const byDate = new Map(history.days.filter(item => item.date !== today).map(item => [item.date, item]));
  for (const quote of international) {
    const priorDay = byDate.get(quote.date) || { date: quote.date, sources: {} };
    priorDay.international = quote;
    byDate.set(quote.date, priorDay);
  }
  byDate.set(today, day);
  history.days = [...byDate.values()].sort((a,b) => a.date.localeCompare(b.date)).slice(-30);
  history.updatedAt = new Date().toISOString();
  await fs.mkdir(new URL("../data/", import.meta.url), { recursive: true });
  await fs.writeFile(HISTORY_PATH, JSON.stringify(history, null, 2) + "\n", "utf8");
  await fs.writeFile(OUTPUT_PATH, renderHtml(history, history.updatedAt, errors), "utf8");
  console.log("Gold dashboard updated: " + today + "; days=" + history.days.length + "; sourceErrors=" + Object.keys(errors).length);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
