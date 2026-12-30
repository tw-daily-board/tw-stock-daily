const BASE = [
  { k: "rank",   t: "#" },
  { k: "code",   t: "代號" },
  { k: "name",   t: "名稱" },
  { k: "market", t: "市場" },
  { k: "close",  t: "收盤價", f: v => v.toFixed(2) },
  { k: "change", t: "漲跌", f: v => signed(v.toFixed(2), v), c: true },
  { k: "pct",    t: "漲跌幅", f: v => signed(v.toFixed(2) + "%", v), c: true },
  { k: "volume", t: "成交量(張)", f: v => v.toLocaleString() },
  { k: "value",  t: "成交金額(億)", f: v => (v / 1e8).toFixed(2) },
];
const CAP_EXTRA = [
  { k: "mktcap", t: "市值(億)", f: v => v.toLocaleString() },
  { k: "weight", t: "占該市場", f: v => v.toFixed(2) + "%" },
];
// 法人欄位：[前綴, 群組名稱]；每組 當日 / 前日 / 10日合計（單位：張）
// 法人欄位一次只顯示一組（外資／投信／自營商／合計），表格才不會寬到要橫向捲動
const INST_VIEWS = { fi: ["fi", "外資"], it: ["it", "投信"], dl: ["dl", "自營商"], inst: ["inst", "三大法人合計"] };
const INST_SUB = [["today", "當日"], ["prev", "前日"], ["10d", "10日合計"]];
function signed(s, v) { return v > 0 ? "+" + s : s; }
function n(v) { return v == null ? "-" : signed(v.toLocaleString(), v); }
const cls = v => (v > 0 ? "up" : v < 0 ? "down" : "");

// 外資買賣超分頁：買超、賣超兩張表，各自一組「外資及陸資」當日 / 前日 / 10日合計
const FI_SECTIONS = {
  fi: [["fi_buy", "外資買超前20大（個股）", "fi_total"], ["fi_sell", "外資賣超前20大（個股）", "fi_total"]],
  fi_etf: [["fi_etf_buy", "外資買超前20大（ETF）", "fi_etf_total"], ["fi_etf_sell", "外資賣超前20大（ETF）", "fi_etf_total"]],
};
const isFi = t => t in FI_SECTIONS;

// 代號／名稱點下去開個股頁（新分頁）；網站可在右上角切換，記在瀏覽器裡
const SITES = {
  yahoo: ["Yahoo 股市", c => `https://tw.stock.yahoo.com/quote/${c}`],
  cnyes: ["鉅亨網", c => `https://www.cnyes.com/twstock/${c}`],
  goodinfo: ["Goodinfo", c => `https://goodinfo.tw/tw/StockDetail.asp?STOCK_ID=${c}`],
  wantgoo: ["玩股網", c => `https://www.wantgoo.com/stock/${c}`],
};
let site = "yahoo";
try { const v = localStorage.getItem("site"); if (v in SITES) site = v; } catch (e) { /* 無痕模式等情況下略過 */ }
const stockLink = (code, txt) => `<a class="sl" href="${SITES[site][1](encodeURIComponent(code))}" target="_blank" rel="noopener noreferrer">${txt}</a>`;

let data = null, tab = "home", view = "fi", sort = null;

function cols() {
  if (isFi(tab)) {
    const c = BASE.slice();
    c.push({ k: "fi_amt", t: "當日金額(億)", f: v => n(v.toFixed(2)), c: true, g: "外資及陸資", first: true });
    for (const [s, t] of INST_SUB) c.push({ k: `fi_${s}`, t, f: n, c: true, g: "外資及陸資" });
    return c;
  }
  const c = BASE.slice();
  if (tab === "cap") c.splice(9, 0, ...CAP_EXTRA);
  const [p, g] = INST_VIEWS[view];
  for (const [s, t] of INST_SUB) c.push({ k: `${p}_${s}`, t, f: n, c: true, g, first: s === "today" });
  return c;
}

function tableHtml(key, rows, cs, total) {
  if (sort?.sec === key) {
    const { k, dir } = sort;
    rows = rows.slice().sort((a, b) => (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : (a[k] ?? -Infinity) - (b[k] ?? -Infinity)) * dir);
  }
  const plain = cs.filter(c => !c.g).length;
  const grps = isFi(tab) ? [["fi", "外資及陸資"]] : [INST_VIEWS[view]];
  const groupRow = "<tr>" + `<th class="plain" colspan="${plain}"><span class="swipe">← 左滑看${grps[0][1]} →</span></th>` +
    grps.map(([p, g]) => `<th class="grp" colspan="${cs.filter(c => c.g === g).length}">${g}（張）</th>`).join("") + "</tr>";
  const th = c => `<th data-k="${c.k}" data-sec="${key}" class="${c.first ? "gl " : ""}${sort?.sec === key && sort.k === c.k ? (sort.dir > 0 ? "asc" : "desc") : ""}">${c.t}</th>`;
  const cell = (c, r) => {
    const v = r[c.k];
    let txt = c.f ? (v == null ? "-" : c.f(v)) : v;
    if (c.k === "code" || c.k === "name") txt = stockLink(r.code, txt);
    const klass = [c.c ? cls(v) : "", c.k === "name" ? "name" : "", c.first ? "gl" : ""].join(" ");
    return `<td class="${klass}">${txt}</td>`;
  };
  const body = rows.map(r => "<tr>" + cs.map(c => cell(c, r)).join("") + "</tr>").join("");
  const foot = (total || []).map(([label, r]) => {
    const lead = `<td colspan="${plain}" class="name">${label}</td>`;
    return "<tr class=\"tot\">" + lead + cs.filter(c => c.g).map(c => cell(c, r)).join("") + "</tr>";
  }).join("");
  // 外資分頁有上下兩張表，固定欄寬讓兩表對齊
  const widths = [40, 80, 170, 64];
  const colgroup = isFi(tab) ? "<colgroup>" + cs.map((c, i) => `<col style="width:${widths[i] ?? 110}px">`).join("") + "</colgroup>" : "";
  return `<table class="${isFi(tab) ? "fx" : ""}">${colgroup}<thead>${groupRow}<tr>${cs.map(th).join("")}</tr></thead><tbody>${body}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ""}</table>`;
}

function sumOf(rows) {
  const r = { fi_amt: 0 };
  for (const k of ["fi_today", "fi_prev", "fi_10d"]) r[k] = rows.reduce((a, x) => a + (x[k] ?? 0), 0);
  r.fi_amt = Math.round(rows.reduce((a, x) => a + x.fi_amt, 0) * 100) / 100;
  return r;
}

// ---- 台指期盤後快訊：收盤行情表、三大法人籌碼變化、十大交易人期權淨部位 ----
const isMob = () => matchMedia("(max-width:600px)").matches;
// 手機轉橫向（或視窗拉寬縮窄）跨過 600px 時重畫，表格欄位跟著換成對應的版本
matchMedia("(max-width:600px)").addEventListener("change", () => { if (data) render(); });
const num = (v, d = 0) => v == null ? "-" : v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const sg = (v, d = 0) => v == null ? "-" : signed(num(v, d), v);
// 數值（上）＋ 與前一交易日的變化（下，括號）
const vd = (v, dv, d = 0) => `<span class="${cls(v)}">${sg(v, d)}</span>` + (dv == null ? "" : `<span class="dv ${cls(dv)}">(${sg(dv, d)})</span>`);
const ftable = (title, head, rows, extra = "", tcls = "") =>
  `<h2 class="sec">${title}</h2><div class="sc"><table class="ft ${tcls}"><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>${extra}</div>`;

// 選擇權支撐壓力：最近到期的幾個系列，可切換
let optSel = 0, optOpen = null;   // optOpen：點開看口數的履約價（手機沒有滑鼠移上去）
function renderOpt(o, pc, date) {
  if (!o || !o.series.length) return '<div class="empty">選擇權資料尚未公布，之後排程會自動補上。</div>';
  const s = o.series[Math.min(optSel, o.series.length - 1)];
  const tabs = o.series.map((x, i) => `<button data-opt="${i}" class="${x === s ? "on" : ""}">${x.label}</button>`).join("");
  const lst = (arr, side) => arr.length ? arr.map(x =>
    `<li><b>${num(x.strike)}</b><span>${num(x.oi)} 口</span><span class="${cls(x.d)}">${x.d == null ? "" : `(${sg(x.d)})`}</span></li>`).join("")
    : `<li class="mute">指數${side}${Math.round(o.sr_range * 100)}% 內無未平倉</li>`;
  // 長條含今日減少的部分（昨天的口數），比例尺取最大的那根
  const max = Math.max(1, ...s.rows.map(r => Math.max(r[1], r[2], r[1] - (r[3] || 0), r[2] - (r[4] || 0))));
  // 長條：昨天留下的（淺色）＋今日增加（深一階）或今日減少（灰色斜線，畫在實心長條外側）
  const seg = (oi, d, side) => {
    const dec = d < 0 ? -d : 0, inc = d > 0 ? d : 0, all = oi + dec;
    const w = v => `style="width:${all ? v / all * 100 : 0}%"`;
    const p = [`<i class="${side}" ${w(oi - inc)}></i>`, inc ? `<i class="${side} inc" ${w(inc)}></i>` : "", dec ? `<i class="dec" ${w(dec)}></i>` : ""];
    return `<span class="bar" style="width:${all / max * 100}%">${(side === "put" ? p.reverse() : p).join("")}</span>`;
  };
  const hot = new Set([...s.resist, ...s.support].map(x => x.strike));
  const lab = new Set([...s.resist.map(x => "c" + x.strike), ...s.support.map(x => "p" + x.strike)]);
  const tip = r => `履約價 ${num(r[0])}｜買權 ${num(r[1])} 口${r[3] == null ? "" : `（${sg(r[3])}）`}｜賣權 ${num(r[2])} 口${r[4] == null ? "" : `（${sg(r[4])}）`}`;
  let marked = false;
  const rows = s.rows.slice().reverse().map(r => {
    let mark = "";
    if (!marked && r[0] <= o.ref) { marked = true; mark = `<div class="ix"><span>加權 ${num(o.ref, 2)}</span></div>`; }
    const open = optOpen === r[0];
    return mark + `<div class="br${hot.has(r[0]) ? " hot" : ""}${open ? " on" : ""}" title="${tip(r)}" data-k="${r[0]}" role="button" tabindex="0" aria-expanded="${open}">` +
      `<div class="pl">${lab.has("p" + r[0]) ? `<em>${num(r[2])}</em>` : ""}${seg(r[2], r[4], "put")}</div>` +
      `<div class="k">${num(r[0])}</div>` +
      `<div class="cl">${seg(r[1], r[3], "call")}${lab.has("c" + r[0]) ? `<em>${num(r[1])}</em>` : ""}</div></div>` +
      (open ? `<div class="bt"><span class="put">賣權 <b>${num(r[2])}</b> 口${r[4] == null ? "" : ` <span class="${cls(r[4])}">(${sg(r[4])})</span>`}</span>` +
        `<b class="k">${num(r[0])}</b><span class="call">買權 <b>${num(r[1])}</b> 口${r[3] == null ? "" : ` <span class="${cls(r[3])}">(${sg(r[3])})</span>`}</span></div>` : "");
  }).join("");
  const tbl = `<details class="tv"><summary>以表格檢視</summary><table class="ft"><thead><tr><th>履約價</th><th>買權 OI</th><th>變化</th><th>賣權 OI</th><th>變化</th></tr></thead><tbody>` +
    s.rows.map(r => `<tr><td>${num(r[0])}</td><td>${num(r[1])}</td><td class="${cls(r[3])}">${sg(r[3])}</td><td>${num(r[2])}</td><td class="${cls(r[4])}">${sg(r[4])}</td></tr>`).join("") + "</tbody></table></details>";
  const pcRows = (pc || []).slice().reverse().map(x => `<tr><td>${x.date}</td><td>${num(x.oi, 2)}%</td><td>${num(x.vol, 2)}%</td></tr>`).join("");
  return `<h2 class="sec">選擇權支撐壓力（臺指選擇權，${date}）</h2><div class="sc opt">
    <nav class="optnav">${tabs}</nav>
    <div class="sr">
      <div><h3>壓力：指數以上買權未平倉最大</h3><ol>${lst(s.resist, "以上")}</ol></div>
      <div><h3>支撐：指數以下賣權未平倉最大</h3><ol>${lst(s.support, "以下")}</ol></div>
      <div><h3>此系列 P/C（未平倉）</h3><p class="big">${s.pc == null ? "-" : num(s.pc, 1) + "%"}</p><p class="mute">買權 ${num(s.call_oi)} 口・賣權 ${num(s.put_oi)} 口</p></div>
    </div>
    <div class="lg"><span><i class="put"></i>賣權未平倉（支撐）</span><span><i class="call"></i>買權未平倉（壓力）</span><span><i class="put inc"></i><i class="call inc"></i>今日增加</span><span><i class="dec"></i>今日減少</span><span class="mute">加權指數上下 ${Math.round(o.chart_range * 100)}%${o.chart_min_oi ? `，僅列買權或賣權達 ${o.chart_min_oi} 口的價位` : ""}；點任一列（電腦也可滑鼠移上去）看口數與變化</span></div>
    ${s.rows.length ? `<div class="bf">${rows}</div>${tbl}` : `<div class="empty">此系列沒有未平倉達 ${o.chart_min_oi || 0} 口的價位。</div>`}
    <p class="fn">支撐壓力在加權指數上下 ${Math.round(o.sr_range * 100)}% 內找，排除遠價外舊倉；括號為較前一交易日的未平倉變化。週選分週三（W）與週五（F）到期，月選於每月第三個週三結算。</p>
    ${pcRows ? `<h3 class="pch">全市場 P/C 比（近 10 日）</h3><table class="ft pc"><thead><tr><th>日期</th><th>未平倉</th><th>成交量</th></tr></thead><tbody>${pcRows}</tbody></table>` : ""}
  </div>`;
}

// ---- 選擇權建倉：三大法人買賣權分計（官方）＋逐履約價建倉熱區與買方／賣方推測 ----
let obSel = 0;
const GUESS_CLS = { "偏賣方": "gs", "偏買方": "gb", "不明": "gn" };
const guessTag = g => `<span class="gtag ${GUESS_CLS[g] || "gn"}">${g === "不明" ? "不明" : "推測" + g}</span>`;
const cmbTag = x => x.combo ? `<span class="gtag gc">組合${x.combo}</span>` : "";
function renderOB(b) {
  if (!b) return '<div class="empty">選擇權建倉分析尚未產生，之後排程會自動補上。</div>';
  const M = isMob(), r = b.rule;
  // 官方：三大法人買方／賣方未平倉
  const keys = [["call_b", "Buy Call"], ["call_s", "Sell Call"], ["put_b", "Buy Put"], ["put_s", "Sell Put"]];
  const inst = b.inst.map(x => `<tr><td class="name">${x.name}</td>` + keys.map(([k]) =>
    `<td>${num(x[k])}<span class="dv ${cls(x[k + "_d"])}">(${sg(x[k + "_d"])})</span>${M ? "" : `<span class="dv mute">${num(x[k + "_amt"], 2)} 億</span>`}</td>`).join("") + "</tr>");
  // 外資今日變化最大的一項（事實敘述）
  const fi = b.inst[0], big = keys.slice().sort((a, c) => Math.abs(fi[c[0] + "_d"]) - Math.abs(fi[a[0] + "_d"]))[0];
  const fiLine = `外資今日變化最大的是 <b>${big[1]}</b> 未平倉 <b class="${cls(fi[big[0] + "_d"])}">${sg(fi[big[0] + "_d"])}</b> 口；` +
    keys.map(([k, t]) => `${t} ${sg(fi[k + "_d"])}`).join("、") + "。";
  const instHtml = ftable(`三大法人選擇權買賣方未平倉（口）<span class="otag">官方資料</span>`, ["", "Buy Call", "Sell Call", "Buy Put", "Sell Put"], inst,
    `<p class="obl">${fiLine}</p><p class="fn">期交所「三大法人－選擇權買賣權分計」，臺指選擇權所有到期月份合計；Buy＝買方未平倉、Sell＝賣方未平倉，括號為較前一交易日（${b.prev_date}）的變化${M ? "" : "，下方為未平倉契約金額"}。這是各身份別的加總，看不出建在哪個履約價。</p>`, "m5 obi");
  if (!b.series.length) return `<h2 class="sec">選擇權建倉（臺指選擇權，${b.date}）</h2>` + instHtml;
  const s = b.series[Math.min(obSel, b.series.length - 1)];
  const tabs = b.series.map((x, i) => `<button data-ob="${i}" class="${x === s ? "on" : ""}">${x.label}</button>`).join("");
  const rng = s.range, rp = rng.put, rc = rng.call;
  const rangeBox = `<div class="infer"><h3><span class="gtag gs">推測</span> 賣方佈局區間</h3>` +
    (rp && rc ? `<p class="big">${num(rp.strike)} ～ ${num(rc.strike)}</p>
      <p>指數下方：賣權 <b>${num(rp.strike)}</b> 未平倉 +${num(rp.d)} 口、隱含波動率 ${sg(rp.iv_d, 1)}；指數上方：買權 <b>${num(rc.strike)}</b> 未平倉 +${num(rc.d)} 口、隱含波動率 ${sg(rc.iv_d, 1)}。</p>
      <p class="mute">意思接近「Sell Put ${num(rp.strike)} ＋ Sell Call ${num(rc.strike)}」（賣勒式）：押指數到期時待在這個區間內。這是全市場加總後的推測，<b>不代表有人真的同時建了這組部位</b>。</p>`
    : `<p class="big">無法推測</p><p class="mute">${rp ? `指數下方有偏賣方建倉（賣權 ${num(rp.strike)}），` : "指數下方的賣權沒有偏賣方的明顯建倉，"}${rc ? `指數上方有偏賣方建倉（買權 ${num(rc.strike)}）。` : "指數上方的買權沒有偏賣方的明顯建倉。"}兩邊都有才組成區間。</p>`) +
    ([rp, rc].some(x => x && x.combo) ? `<p class="warn">這裡提到的 ${[rp, rc].filter(x => x && x.combo).map(x => `${num(x.strike)}（組合${x.combo}）`).join("、")}可能屬於組合單，不一定是單純的賣方，這個推測參考性較低。</p>` : "") + "</div>";
  const ctx = `<div><h3>此系列背景</h3><p>對應台指期 <b>${num(s.fwd, 0)}</b>・距到期 ${s.days} 個交易日</p>
    <p>價平隱含波動率 <b>${s.atm_iv == null ? "-" : num(s.atm_iv, 1) + "%"}</b>（${s.atm_d == null ? "-" : sg(s.atm_d, 1)}）</p>
    <p>未平倉 買權 <span class="${cls(s.call_d)}">${sg(s.call_d)}</span>・賣權 <span class="${cls(s.put_d)}">${sg(s.put_d)}</span> 口</p>
    ${s.atm_d != null && Math.abs(s.atm_d) >= 3 ? `<p class="warn">今天整體波動率${s.atm_d < 0 ? "大跌" : "大漲"}，多數價位都會被判成${s.atm_d < 0 ? "偏賣方" : "偏買方"}，推測參考性較低。</p>` : ""}
    ${s.days <= 2 ? '<p class="warn">距到期 2 個交易日內，隱含波動率變化很大，推測更不可靠。</p>' : ""}</div>`;
  // 可能的組合單（推測）：未平倉增加口數幾乎一樣的相近履約價
  const cmbs = s.combos || [];
  const legTxt = l => `${l.side === "c" ? "買權" : "賣權"} ${num(l.strike)}（+${num(l.d)}）`;
  const cmbHint = g => g.kind === "買賣權組合" ? "可能是跨式、勒式或合成部位" : g.legs.length === 2 ? "可能是垂直價差（一買一賣）" : "可能是梯形組合或多組相連的價差";
  const cmbBox = cmbs.length ? `<div class="cmb"><h3><span class="gtag gs">推測</span> 可能的組合單</h3><ul>` +
    cmbs.map(g => `<li><span class="gtag gc">組合${g.id}</span> ${g.legs.map(legTxt).join("、")}：${cmbHint(g)}</li>`).join("") +
    `</ul><p class="mute">這幾個履約價的未平倉增加口數幾乎一樣（差距 1% 以內），很難用巧合解釋，比較像同一人一次下的組合單。組合單同時有買和賣，風險有上限，不一定會「守」某個價位，所以<b>不宜當成一層一層的賣方壓力或支撐</b>；兩腳的隱含波動率通常一起變動，上面的偏買方／偏賣方推測也不準。公開資料看不出是誰下的、哪一腳買哪一腳賣，也看不出方向。</p></div>` : "";
  const side = (rows, t, c) => {
    const head = M ? ["履約價", "OI 增加", "結算價", "IV 變化", "推測"] : ["履約價", "未平倉", "增加", "成交量", "結算價", "漲跌", "隱含波動率", "IV 變化", "推測"];
    const body = rows.length ? rows.map(x => M
      ? `<tr><td class="name ${c}">${num(x.strike)}</td><td>+${num(x.d)}<span class="dv">${num(x.oi)}</span></td><td>${x.px == null ? "-" : num(x.px, 1)}<span class="dv ${cls(x.px_d)}">${x.px_d == null ? "" : sg(x.px_d, 1)}</span></td><td>${x.iv_d == null ? "-" : sg(x.iv_d, 1)}</td><td>${guessTag(x.guess)}${cmbTag(x)}</td></tr>`
      : `<tr><td class="name ${c}">${num(x.strike)}</td><td>${num(x.oi)}</td><td>+${num(x.d)}</td><td>${num(x.vol)}</td><td>${x.px == null ? "-" : num(x.px, 1)}</td><td class="${cls(x.px_d)}">${x.px_d == null ? "-" : sg(x.px_d, 1)}</td><td>${x.iv == null ? "-" : num(x.iv, 1) + "%"}</td><td>${x.iv_d == null ? "-" : sg(x.iv_d, 1)}</td><td>${guessTag(x.guess)}${cmbTag(x)}</td></tr>`).join("")
      : `<tr><td colspan="${head.length}" class="mute">沒有未平倉增加 ${r.min} 口以上的履約價</td></tr>`;
    return `<h3 class="obh"><i class="${c}"></i>${t}</h3><table class="ft m5 obt"><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
  };
  return `<h2 class="sec">選擇權建倉（臺指選擇權，${b.date}）</h2>` + instHtml +
    `<h2 class="sec">建倉熱區與推測<span class="gtag gs">含推測</span></h2><div class="sc opt">
    <nav class="optnav">${tabs}</nav>
    <div class="sr">${rangeBox}${ctx}</div>${cmbBox}
    ${side(s.call, `買權建倉前 ${r.top}（未平倉增加最多）`, "call")}
    ${side(s.put, `賣權建倉前 ${r.top}（未平倉增加最多）`, "put")}
    <p class="fn"><b>官方數字</b>：未平倉、增加口數、成交量、結算價（期交所逐履約價行情）。<b>推測</b>：每一口未平倉同時有買方與賣方，公開資料看不出是誰新增的，也看不出不同履約價是不是同一人建的。這裡用「隱含波動率變化」推測：以台指期結算價為標的、利率 0、依交易日計算到期時間反推同一履約價的隱含波動率，未平倉增加且隱含波動率下降 ${r.iv_th} 個百分點以上推測偏賣方（權利金比理論便宜，賣方急著賣），上升 ${r.iv_th} 個百分點以上推測偏買方，其餘為不明；權利金低於 ${r.min_premium} 點時不推測。只列指數上下 ${Math.round(r.range * 100)}% 內、未平倉增加 ${r.min} 口以上的價位。<b>組合單</b>（推測）：同一系列中未平倉增加 ${num(r.combo_min ?? 500)} 口以上、口數差距在 ${(r.combo_tol ?? 0.01) * 100}% 以內、履約價相距 ${num(r.combo_span ?? 1000)} 點以內的兩個以上價位（買權、賣權都算）。指數大漲大跌、整體波動率變化、接近到期都會影響判斷，僅供參考，不構成投資建議。</p>
  </div>`;
}

// ---- 市場整體強弱：指數與量能、漲跌家數、近 10 日騰落、類股資金 ----
function breadthCard(title, m) {
  const tot = m.up + m.down + m.flat || 1;
  return `<div><h3>${title}</h3>
    <p class="bd"><span class="up">上漲 ${num(m.up)}<small>（漲停 ${m.up_limit}）</small></span><span class="mute2">平盤 ${num(m.flat)}</span><span class="down">下跌 ${num(m.down)}<small>（跌停 ${m.down_limit}）</small></span></p>
    <div class="ratio" title="上漲 ${num(m.up / tot * 100, 1)}%・平盤 ${num(m.flat / tot * 100, 1)}%・下跌 ${num(m.down / tot * 100, 1)}%"><i class="u" style="width:${m.up / tot * 100}%"></i><i class="f" style="width:${m.flat / tot * 100}%"></i><i class="d" style="width:${m.down / tot * 100}%"></i></div>
    <p class="mute">上漲占 ${num(m.up / tot * 100, 1)}%</p></div>`;
}

function renderMarket(m) {
  if (!m) return '<div class="empty">市場強弱資料尚未產生，之後排程會自動補上。</div>';
  const pct = (c, i) => c == null || i == null ? null : c / (i - c) * 100;
  const idxCard = (t, x, extra) => `<div><h3>${t}</h3><p class="big">${num(x.index, 2)}</p>
    <p class="${cls(x.change)}">${sg(x.change, 2)}（${sg(pct(x.change, x.index), 2)}%）</p>${extra}</div>`;
  const rv = v => v == null ? "-" : `<span class="${v >= 1 ? "up" : "down"}">${num(v, 2)} 倍</span>`;
  const cards = `<div class="sr">
    ${idxCard("加權指數", m.twse, `<p class="mute">上市成交金額 ${num(m.twse.value, 0)} 億・量比 5日 ${rv(m.ratio5)}／20日 ${rv(m.ratio20)}</p>`)}
    ${idxCard("櫃買指數", m.tpex, `<p class="mute">上櫃成交金額 ${num(m.tpex.value, 0)} 億</p>`)}
    ${breadthCard("上市漲跌家數", m.twse)}
    ${breadthCard("上櫃漲跌家數", m.tpex)}
  </div>`;
  const maxNet = Math.max(1, ...m.trend.map(r => Math.abs(r.net)));
  const tr = m.trend.slice().reverse().map(r => `<tr><td>${r.date}</td><td>${num(r.index, 2)}</td><td class="${cls(r.change)}">${sg(r.change, 2)}</td>
    <td>${num(r.value, 0)}</td><td>${num(r.tpex_value, 0)}</td><td class="up">${num(r.up)}</td><td class="down">${num(r.down)}</td>
    <td class="nb"><span class="${cls(r.net)}">${sg(r.net)}</span><i class="${r.net >= 0 ? "u" : "d"}" style="width:${Math.abs(r.net) / maxNet * 60}px"></i></td>
    <td class="${cls(r.adl)}">${sg(r.adl)}</td></tr>`).join("");
  const maxShare = Math.max(1, ...m.sectors.map(s => s.share));
  const sec = m.sectors.map(s => `<tr><td>${s.name}</td><td class="${cls(s.pct)}">${s.pct == null ? "-" : sg(s.pct, 2) + "%"}</td><td>${num(s.value, 2)}</td>
    <td class="sb"><i style="--w:${(s.share / maxShare).toFixed(4)}"></i>${num(s.share, 2)}%</td></tr>`).join("");
  return `<h2 class="sec">市場整體強弱（${m.date}）</h2><div class="sc opt">${cards}</div>` +
    ftable("近 10 個交易日：指數、量能與騰落", ["日期", "加權指數", "漲跌", "上市成交(億)", "上櫃成交(億)", "上漲家數", "下跌家數", "騰落（漲－跌）", "累計騰落"], [tr],
      '<p class="fn">漲跌家數為上市＋上櫃股票（不含 ETF、權證）；騰落＝上漲家數－下跌家數，累計騰落從表內第一天起算，指數漲但累計騰落往下時，代表只有少數權值股在撐盤。量比＝當日上市成交金額 ÷ 前 5 日／20 日平均。</p>') +
    ftable("上市類股：漲跌與資金占比", isMob() ? ["類股", "漲跌", "成交(億)", "占比"] : ["類股", "類股指數漲跌", "成交金額(億)", "占上市成交"], [sec],
      '<p class="fn">成交金額由上市普通股依產業別加總，占比以這些類股合計為分母；漲跌為證交所各類股指數。</p>', "m5 sect");
}

// ---- 綜合分析：規則式訊號表 ----
const vcls = v => v === "偏多" ? "up" : v === "偏空" ? "down" : "";
const leanTag = b => b > 0 ? '<span class="tag up">偏多</span>' : b < 0 ? '<span class="tag down">偏空</span>' : '<span class="tag neu">中性</span>';
function termBox(t) {
  const dims = t.dims.map(d => `<li><span>${d.name}</span>${leanTag(d.lean)}<span class="mute2">${d.bull} 多・${d.bear} 空・${d.n - d.bull - d.bear} 中性</span></li>`).join("");
  return `<div><h3>${t.name}判讀</h3><p class="big ${vcls(t.verdict)}">${t.verdict}</p>
    <p class="mute">偏多 ${t.bull} 個面向・偏空 ${t.bear} 個・中性 ${t.neutral} 個</p><ul class="dl">${dims}</ul></div>`;
}
function renderSignals(s) {
  if (!s) return '<div class="empty">綜合分析尚未產生，之後排程會自動補上。</div>';
  if (!s.terms) return '<div class="empty">綜合分析格式已更新，下次排程後顯示新版。</div>';
  const DN = { spot: "現貨籌碼", fut: "期權籌碼", breadth: "市場廣度", sentiment: "情緒槓桿", position: "指數位置" };
  const table = term => {
    let last = "";
    const its = s.items.filter(i => i.term === term).sort((a, b) => (a.dim ? Object.keys(DN).indexOf(a.dim) : 9) - (b.dim ? Object.keys(DN).indexOf(b.dim) : 9));
    const rows = its.map(i => {
      const gname = i.dim ? DN[i.dim] : "資訊（不計分）";
      const g = gname === last ? "" : gname;
      last = gname;
      return `<tr class="${g ? "g1" : ""}"><td class="grpc">${g}</td><td class="name">${i.name}</td><td class="val">${i.value}</td><td>${i.scored ? leanTag(i.bias) : '<span class="tag neu">資訊</span>'}</td><td class="dt">${i.detail}</td></tr>`;
    }).join("");
    return `<table class="ft sig"><thead><tr><th>面向</th><th>項目</th><th>數值</th><th>判讀</th><th>說明</th></tr></thead><tbody>${rows}</tbody></table>`;
  };
  const sum = term => { const t = s.terms[term]; return `<span class="sgs"><b class="${vcls(t.verdict)}">${t.verdict}</b>・${t.bull} 多 ${t.bear} 空</span>`; };
  const dates = [`股票 ${s.date}`, s.fut_date && `期貨 ${s.fut_date}`, `融資融券 ${s.chips_date || "尚未公布"}`, `趨勢 ${s.trend_date || "-"}`].filter(Boolean).join("・");
  const miss = s.missing?.length ? `<p class="behind"><b class="neg">${s.missing.join("、")}今天抓取失敗，中期訊號少了這幾項（不拿前一天的數字頂替）。</b></p>` : "";
  return `<h2 class="sec">綜合分析（${s.date}）</h2><div class="sc opt">${miss}
    <div class="sr">${termBox(s.terms.short)}${termBox(s.terms.mid)}
      <div><h3>資料日期</h3><p>${dates}</p><p class="mute">產出時間 ${s.generated_at.replace("T", " ").slice(0, 16)}</p>
        <p class="mute">判讀方式：先把每個面向內的計分項目加總，得出該面向偏多、偏空或中性；偏多與偏空的面向數相差 2 個以上，才判為偏多或偏空，否則為多空互見。</p></div>
    </div></div>
    <details class="sgd" open><summary class="sec">短線（看今天的變化）${sum("short")}</summary><div class="sc">${table("short")}</div></details>
    <details class="sgd"${isMob() ? "" : " open"}><summary class="sec">中期（看近 20～60 個交易日）${sum("mid")}</summary><div class="sc">${table("mid")}</div></details>
    <div class="sc"><p class="fn">短線門檻：外資現貨 ±30 億、投信 ±10 億、台積電外資 ±1,000 張、前 20 大權值股外資合計 ±5,000 張、全市場借券賣出餘額單日 ±0.3%（增加偏空）、騰落 ±200 家、漲停減跌停 ±9 家、量能放量（20 日量比 ≥1.2）時依漲跌判讀、外資台指與十大特定法人變化 ±1,000 口、外資選擇權淨金額 ±0.5 億、融資在指數下跌時增加偏空／指數上漲時減少偏多、小台散戶多空比較前幾日平均 ±10 個百分點（反向）、P/C 比較前 5 日平均 ±5 個百分點。
    中期門檻：指數在 20／60 日均線之上偏多、之下偏空；外資 20 日累計 ±1,000 億；借券賣出餘額 5 日 ±1%（增加偏空）；騰落線與指數 20 日同向時依騰落方向、背離時反向判讀；外資台指淨未平倉、散戶多空比（反向）、P/C 比、融資餘額（反向）、台指 VIX（反向：恐慌視為偏多）在近 60 日區間的前後 10% 才判讀。
    此為規則統計，不是預測，也不構成投資建議。</p></div>`;
}

// ---- 籌碼篩選：連買連賣、籌碼背離、隔日沖（讀 data/screens.json，第一次打開分頁才載入） ----
let scr = null, scrState = { mode: "streak", cat: "fi", dir: 1, min: 3, etf: false, sort: null, flipView: null };
const SCR_MODES = [["streak", "連買連賣"], ["diverge", "籌碼背離"], ["flips", "隔日沖"], ["combo", "董監融資篩選"]];
const pctCell = v => v == null ? "<td>-</td>" : `<td class="${cls(v)}">${sg(v, 2)}%</td>`;
const lotCell = v => `<td class="${cls(v)}">${sg(v)}</td>`;

function scrRows() {
  const s = scrState, list = (scr[s.mode === "streak" ? "streaks" : s.mode][s.cat] || []).filter(r => r.etf === s.etf);
  if (s.mode === "streak") return list.filter(r => Math.sign(r.days) === s.dir && Math.abs(r.days) >= s.min);
  if (s.mode === "diverge") return list.filter(r => Math.sign(r.cum) === s.dir);
  return list;
}

// 隔日沖：逐日名單（近 5 個交易日可切換）或熱門股（近 5 日沖銷次數、連續一買一賣天數）
function flipRows() {
  const s = scrState, d = s.flipView || scr.flip_dates[0];
  if (d === "hot") return (scr.flip_hot[s.cat] || []).filter(r => r.etf === s.etf)
    .map(r => ({ ...r, ...Object.fromEntries(r.lots.map((v, i) => ["l" + i, v])) }));
  return ((scr.flips[s.cat] || {})[d] || []).filter(r => r.etf === s.etf && Math.sign(r.prev) === s.dir);
}

function renderScreens() {
  if (scrState.mode === "combo") return renderCombo();
  if (!scr) return '<div class="empty">載入中…</div>';
  if (scr.error) return `<div class="empty">${scr.error}</div>`;
  const s = scrState, R = scr.rules;
  const cats = Object.entries(scr.cats).filter(([k]) => s.mode !== "diverge" || ["fi", "it"].includes(k));
  if (!cats.some(([k]) => k === s.cat)) s.cat = "fi";
  const btn = (attr, val, label, on) => `<button ${attr}="${val}" class="${on ? "on" : ""}">${label}</button>`;
  const hot = s.mode === "flips" && s.flipView === "hot";
  const fv = s.flipView || scr.flip_dates[0];
  const dirs = hot ? [] : s.mode === "streak" ? [[1, "連買"], [-1, "連賣"]] : s.mode === "diverge" ? [[1, "買超但不漲"], [-1, "賣超但不跌"]] : [[1, "前日買→今日賣"], [-1, "前日賣→今日買"]];
  const md = d => d.slice(5).replace("-", "/");
  const ctrl = `<nav class="optnav">${SCR_MODES.map(([k, t]) => btn("data-sm", k, t, s.mode === k)).join("")}</nav>
    <nav class="optnav">${cats.map(([k, t]) => btn("data-sc", k, t, s.cat === k)).join("")}</nav>
    ${s.mode === "flips" ? `<nav class="optnav">${scr.flip_dates.map(d => btn("data-sfv", d, md(d), fv === d)).join("")}${btn("data-sfv", "hot", `熱門股（近 ${R.flip_days} 日）`, hot)}</nav>` : ""}
    <nav class="optnav">${dirs.map(([v, t]) => btn("data-sd", v, t, s.dir === v)).join("")}
      ${s.mode === "streak" ? [3, 5].map(n => btn("data-sn", n, `${n} 日以上`, s.min === n)).join("") : ""}
      ${btn("data-se", 0, "個股", !s.etf)}${btn("data-se", 1, "ETF", s.etf)}</nav>`;
  const head = ["#", "代號", "名稱", "市場", "收盤價", "漲跌幅", "成交量(張)"];
  const keys = ["rank", "code", "name", "market", "close", "pct", "volume"];
  let extra;
  if (s.mode === "streak") extra = [["days", "連續天數"], ["cum", "期間累計(張)"], ["today", "當日(張)"], ["ppct", "期間漲跌幅"]];
  else if (s.mode === "diverge") extra = [["cum", `近${R.diverge_days}日累計(張)`], ["today", "當日(張)"], ["ppct", `近${R.diverge_days}日漲跌幅`]];
  else if (hot) extra = [...scr.flip_dates.slice().reverse().map((d, i) => ["l" + i, md(d)]), ["n_flip", "沖銷次數"], ["alt", "連續一買一賣"]];
  else extra = [["prev", "前日(張)"], ["today", "當日(張)"], ["ratio", "反向比例"]];
  let rows = (s.mode === "flips" ? flipRows() : scrRows()).map((r, i) => ({ ...r, rank: i + 1 }));
  if (s.sort) {
    const { k, dir } = s.sort;
    rows.sort((a, b) => (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : (a[k] ?? -Infinity) - (b[k] ?? -Infinity)) * dir);
  }
  const th = [...head.map((t, i) => [keys[i], t]), ...extra].map(([k, t]) =>
    `<th data-ssk="${k}" class="${s.sort?.k === k ? (s.sort.dir > 0 ? "asc" : "desc") : ""}">${t}</th>`).join("");
  const body = rows.map(r => `<tr><td>${r.rank}</td><td>${stockLink(r.code, r.code)}</td><td class="name">${stockLink(r.code, r.name)}</td><td>${r.market}</td>
    <td>${r.close.toFixed(2)}</td>${pctCell(r.pct)}<td>${num(r.volume)}</td>` +
    extra.map(([k]) => k === "days" ? `<td>${Math.abs(r.days)} 天</td>` : k === "ppct" ? pctCell(r.ppct) : k === "ratio" ? `<td>${num(r.ratio, 1)}%</td>`
      : k === "n_flip" ? `<td>${r.n_flip} 次</td>` : k === "alt" ? `<td class="${r.alt >= R.flip_days ? "hot5" : ""}">${r.alt ? r.alt + " 天" : "-"}</td>` : lotCell(r[k])).join("") + "</tr>").join("");
  const rule = s.mode === "streak" ? `${scr.cats[s.cat]}每日買賣超至少 1 張且方向相同，連續 ${s.min} 天以上；期間累計與期間漲跌幅以連續的那幾天計算`
    : s.mode === "diverge" ? `${scr.cats[s.cat]}近 ${R.diverge_days} 日累計${s.dir > 0 ? "買超" : "賣超"} ${num(R.diverge_lots)} 張以上，但同期股價${s.dir > 0 ? "沒漲（≤0%）" : "沒跌（≥0%）"}`
    : hot ? `${scr.cats[s.cat]}近 ${R.flip_days} 日沖銷 ${R.hot_min_flips} 次以上，或連續一買一賣（每天 ${num(R.flip_lots)} 張以上、方向逐日相反）${R.hot_min_alt} 天以上；沖銷＝前一日買（賣）超 ${num(R.flip_lots)} 張以上、當日反向達 ${R.flip_ratio * 100}% 以上，第一天以再前一個交易日判斷`
    : `${md(fv)} ${scr.cats[s.cat]}前一日${s.dir > 0 ? "買超" : "賣超"} ${num(R.flip_lots)} 張以上，當日反向${s.dir > 0 ? "賣超" : "買超"}達前一日的 ${R.flip_ratio * 100}% 以上`;
  return `<h2 class="sec">籌碼篩選（${scr.date}）</h2><div class="sc opt">${ctrl}
    <p class="mute">條件：${rule}；只列當日成交量 ${num(R.min_vol)} 張以上。共 ${rows.length} 檔。</p></div>
    <div class="sc"><table class="ft scr"><thead><tr>${th}</tr></thead><tbody>${body || `<tr><td colspan="${head.length + extra.length}" class="mute">今天沒有符合條件的${s.etf ? " ETF" : "個股"}</td></tr>`}</tbody></table>
    <p class="fn">法人資料為證交所、櫃買中心三大法人買賣超日報（外資含外資自營商）；只能看到法人類別，看不到券商分點，所以「隔日沖」是指這一類法人整體一天買、隔天賣，不是特定分點主力。自營商（避險）多為權證避險，常一天買一天賣，訊號雜訊較大。期間漲跌幅以收盤價計算，未還原除權息。此為規則篩選，不構成投資建議。</p></div>`;
}

function bindScreens(box) {
  const set = (sel, fn) => box.querySelectorAll(sel).forEach(b => b.onclick = () => { fn(b); scrState.sort = null; render(); });
  set("[data-sm]", b => { scrState.mode = b.dataset.sm; });
  set("[data-sc]", b => { scrState.cat = b.dataset.sc; });
  set("[data-sd]", b => { scrState.dir = +b.dataset.sd; });
  set("[data-sn]", b => { scrState.min = +b.dataset.sn; });
  set("[data-se]", b => { scrState.etf = b.dataset.se === "1"; });
  set("[data-sfv]", b => { scrState.flipView = b.dataset.sfv; });
  set("[data-srv]", b => { scrState.rev = b.dataset.srv; });
  box.querySelectorAll("[data-ssk]").forEach(el => el.onclick = () => {
    const k = el.dataset.ssk, cur = scrState.sort;
    scrState.sort = cur?.k === k ? { k, dir: -cur.dir } : { k, dir: ["rank", "code", "name", "market"].includes(k) ? 1 : -1 };
    render();
  });
}

let scrLoading = false;
function loadScreens() {
  if (scr || scrLoading) return;
  scrLoading = true;
  fetch("data/screens.json", { cache: "no-cache" })
    .then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(j => { scr = j; })
    .catch(() => { scr = { error: "籌碼篩選資料尚未產生，之後排程會自動補上。" }; })
    .finally(() => { if (tab === "scr" || tab === "ss") render(); });
}

// ---- 董監融資篩選：估算融資維持率、董監持股、成交量、營收連續 2 個月成長（讀 data/combo.json） ----
let combo = null, comboLoading = false;
function loadCombo() {
  if (combo || comboLoading) return;
  comboLoading = true;
  fetch("data/combo.json", { cache: "no-cache" })
    .then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(j => { combo = j.rows ? j : { error: 1 }; })
    .catch(() => { combo = { error: 1 }; })
    .finally(() => { if (tab === "scr") render(); });
}

function renderCombo() {
  const s = scrState, btn = (attr, val, label, on) => `<button ${attr}="${val}" class="${on ? "on" : ""}">${label}</button>`;
  const modes = `<nav class="optnav">${SCR_MODES.map(([k, t]) => btn("data-sm", k, t, s.mode === k)).join("")}</nav>`;
  if (!combo) { loadCombo(); return `<h2 class="sec">籌碼篩選</h2><div class="sc opt">${modes}</div><div class="empty">載入中…</div>`; }
  if (combo.error) return `<h2 class="sec">籌碼篩選</h2><div class="sc opt">${modes}</div><div class="empty">董監融資篩選尚未產生，之後排程會自動補上。</div>`;
  const R = combo.rules, rk = s.rev || "mom", rl = rk === "mom" ? "月增" : "年增";
  const mon = combo.rev_months.map(m => +m.slice(5) + "月");
  const rows = combo.rows.filter(r => r[rk].every(v => v != null && v > 0)).map((r, i) => ({ ...r, r0: r[rk][0], r1: r[rk][1], rank: i + 1 }));
  if (s.sort) {
    const { k, dir } = s.sort;
    rows.sort((a, b) => (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : (a[k] ?? -Infinity) - (b[k] ?? -Infinity)) * dir);
  }
  const cols = [["rank", "#"], ["code", "代號"], ["name", "名稱"], ["market", "市場"], ["close", "收盤價"], ["pct", "漲跌幅"], ["volume", "成交量(張)"],
    ["mr", '融資維持率<span class="gtag gs">估算</span>'], ["dir", "董監持股"], ["fin", "融資餘額(張)"], ["r0", `${mon[0]}營收${rl}`], ["r1", `${mon[1]}營收${rl}`]];
  const M = isMob(), pct1 = v => v == null ? "<td>-</td>" : `<td class="${cls(v)}">${sg(v, 1)}%</td>`;
  const cell = {
    rank: r => `<td>${r.rank}</td>`, code: r => `<td>${stockLink(r.code, r.code)}</td>`, name: r => `<td class="name">${stockLink(r.code, r.name)}</td>`,
    market: r => `<td>${r.market}</td>`, close: r => `<td>${r.close.toFixed(2)}</td>`, pct: r => pctCell(r.pct), volume: r => `<td>${num(r.volume)}</td>`,
    mr: r => `<td>${num(r.mr, 1)}%</td>`, dir: r => `<td>${num(r.dir, M ? 1 : 2)}%</td>`, fin: r => `<td>${num(r.fin)}</td>`, r0: r => M ? pct1(r.r0) : pctCell(r.r0), r1: r => M ? pct1(r.r1) : pctCell(r.r1),
  };
  // 手機：只留名稱、維持率、董監與兩個月營收（成交量都已超過門檻），其餘欄位點名稱到個股查詢看
  const show = M ? cols.filter(([k]) => ["name", "mr", "dir", "r0", "r1"].includes(k))
    .map(([k, t]) => [k, { mr: '維持率<span class="gtag gs">估</span>', dir: "董監", volume: "量(張)", r0: mon[0], r1: mon[1] }[k] || t]) : cols;
  const th = show.map(([k, t]) => `<th data-ssk="${k}" class="${s.sort?.k === k ? (s.sort.dir > 0 ? "asc" : "desc") : ""}">${t}</th>`).join("");
  const body = rows.map(r => `<tr>${show.map(([k]) => cell[k](r)).join("")}</tr>`).join("");
  const c = combo.counts;
  return `<h2 class="sec">籌碼篩選（${combo.date}）</h2><div class="sc opt">${modes}
    <nav class="optnav">${btn("data-srv", "mom", "營收月增", rk === "mom")}${btn("data-srv", "yoy", "營收年增", rk === "yoy")}</nav>
    <p class="mute">條件：① 融資維持率 &lt; ${R.mr}%（<b>估算</b>）② 董監持股 &gt; ${R.dir}%（${combo.dir_ym.replace("-", " 年 ")} 月申報）③ 當日成交量 &gt; ${num(R.vol)} 張 ④ ${mon.join("、")}營收${rl}率都 &gt; 0（上市、上櫃普通股）。
    單項符合：① ${num(c.mr)} 檔、② ${num(c.dir)} 檔、③ ${num(c.vol)} 檔；①～③ 同時符合 ${c.all3} 檔，加上 ④ 共 ${rows.length} 檔。</p></div>
    <div class="sc"><table class="ft scr${M ? " cmb" : ""}"><thead><tr>${th}</tr></thead><tbody>${body || `<tr><td colspan="${show.length}" class="mute">今天沒有同時符合四項條件的個股</td></tr>`}</tbody></table>
    <p class="fn"><span class="gtag gs">估算</span> 證交所與櫃買中心只公布個股融資「張數」，沒有融資金額，所以融資維持率是推估值，<b>不是官方數字</b>：
    每天融資增加的張數視為當天以收盤價買進的一批；融資減少時，先扣掉已跌破追繳線（${R.call * 100}%）的批次（視為斷頭或償還），不夠再從最早的批次扣；
    維持率 ＝ 收盤價 ÷（融資成本 × 融資成數），成數一律假設 ${R.rate * 10} 成，個股調降成數、除權息、減資都沒有調整。起算日為 2026/3/13（當天餘額視為當天收盤價買進），
    實際維持率是以整戶計算，個股估算值只能參考。
    官方資料：董監持股＝證交所、櫃買中心公開資訊的董監事逐人持股（董事長、副董事長、常務董事、董事、獨立董事、監察人本人，法人董事算法人本身，不含法人代表人個人與關係人）÷ 已發行普通股數；
    營收為公開資訊觀測站月營收；成交量與收盤價為當日行情。此為規則篩選，不構成投資建議。</p></div>`;
}

// 散戶多空比（坊間算法）：散戶＝全市場未平倉扣掉三大法人
function renderRetail(r) {
  if (!r) return "";
  const M = isMob();
  const fn = '<p class="fn">坊間算法：散戶多單＝全市場未平倉－三大法人多單；散戶空單＝全市場未平倉－三大法人空單；散戶多空比＝（散戶多單－散戶空單）÷全市場未平倉×100%。全市場未平倉含所有月份與週契約；散戶當日交易淨口數＝三大法人空方交易口數－多方交易口數；括號為較前一交易日的變化（多空比為百分點）。「散戶」是三大法人以外的所有交易人，包含大戶與一般投資人。</p>';
  const rows = r.rows.map(x => `<tr><td class="name">${x.label}</td><td>${num(x.oi)}</td><td>${num(x.long)}</td><td>${num(x.short)}</td>
    <td>${vd(x.net, x.net_d)}</td><td>${x.ratio == null ? "-" : vd(x.ratio, x.ratio_d, 2).replace(/(\d)<\/span>/, "$1%</span>")}</td><td class="${cls(x.trade_net)}">${sg(x.trade_net)}</td></tr>`);
  // 手機：每個契約一張卡片，多空比放大，其餘數字列在右邊
  const dv = (v, d = 0) => v == null ? "" : ` <small class="${cls(v)}">(${sg(v, d)})</small>`;
  const cards = r.rows.map(x => `<div class="rtc"><div class="rl"><h3>${x.label}</h3><p class="big ${cls(x.ratio)}">${x.ratio == null ? "-" : sg(x.ratio, 2) + "%"}</p><p class="mute">多空比${dv(x.ratio_d, 2)}</p></div>
    <dl><dt>散戶多單</dt><dd>${num(x.long)}</dd><dt>散戶空單</dt><dd>${num(x.short)}</dd><dt>散戶淨部位</dt><dd><span class="${cls(x.net)}">${sg(x.net)}</span>${dv(x.net_d)}</dd>
    <dt>當日交易淨口數</dt><dd class="${cls(x.trade_net)}">${sg(x.trade_net)}</dd><dt>全市場未平倉</dt><dd>${num(x.oi)}</dd></dl></div>`).join("");
  const tr = r.trend.slice().reverse().map(t => `<tr><td>${M ? mdw(t.date) : t.date}</td>${["TX", "MTX", "TMF"].map(c => `<td class="${cls(t[c])}">${t[c] == null ? "-" : sg(t[c], 2) + "%"}</td>`).join("")}</tr>`);
  return (M ? `<h2 class="sec">散戶多空比（${r.date}，口）</h2><div class="sc opt">${cards}</div>${fn}`
      : ftable(`散戶多空比（${r.date}，口）`, ["契約", "全市場未平倉", "散戶多單", "散戶空單", "散戶淨部位", "散戶多空比", "散戶當日交易淨口數"], rows, fn)) +
    (tr.length > 1 ? ftable("散戶多空比走勢", M ? ["日期", "台指", "小台", "微台"] : ["日期", "台指（TXF）", "小台（MXF）", "微台（TMF）"], tr, "", "m5") : "");
}

// ---- 營收 × 估值 × 股價落後（讀 data/value.json，第一次打開分頁才載入） ----
let val = null, valLoading = false;
const valState = { on: { c_rev: true, c_val: true, c_lag: true, c_inst: true, yoy3: false, high12: false }, market: "", sort: null, open: new Set() };
const VAL_CONDS = [["c_rev", "營收轉強"], ["c_val", "估值偏低"], ["c_lag", "股價落後"], ["c_inst", "法人沒在買"], ["yoy3", "連續 3 個月年增"], ["high12", "營收創 12 個月新高"]];

function loadValue() {
  if (val || valLoading) return;
  valLoading = true;
  fetch("data/value.json", { cache: "no-cache" })
    .then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(j => { val = j; })
    .catch(() => { val = { error: "營收估值資料尚未產生，之後排程會自動補上。" }; })
    .finally(() => { if (tab === "val" || tab === "ss") render(); });
}

function renderValue() {
  if (!val) return '<div class="empty">載入中…</div>';
  if (val.error) return `<div class="empty">${val.error}</div>`;
  const s = valState, R = val.rules, months = val.rev_months;
  const avail = k => k === "yoy3" ? months >= 3 : k === "high12" ? months >= 12 : true;
  const ym = `${val.rev_month.slice(0, 4)}/${val.rev_month.slice(4)}`;
  const desc = {
    c_rev: `當月營收年增 > ${R.rev_yoy}% 且累計年增 > ${R.rev_cum_yoy}%`,
    c_val: `本益比 < ${R.per_max} 倍，或低於同產業中位數`,
    c_lag: "近 60 日漲幅落後加權指數，或收盤低於 60 日均價",
    c_inst: `近 ${R.inst_days} 日外資＋投信合計沒有買超`,
    yoy3: `連續 3 個月營收年增 > ${R.rev_yoy}%`, high12: "當月營收為近 12 個月最高",
  };
  const conds = VAL_CONDS.map(([k, t]) => `<button data-vc="${k}" class="${s.on[k] && avail(k) ? "on" : ""}" ${avail(k) ? "" : "disabled"} title="${desc[k]}${avail(k) ? "" : `（營收資料累積 ${months} 個月，還不夠）`}">${t}</button>`).join("");
  const mk = [["", "全部"], ["上市", "上市"], ["上櫃", "上櫃"]].map(([v, t]) => `<button data-vm="${v}" class="${s.market === v ? "on" : ""}">${t}</button>`).join("");
  let rows = val.rows.filter(r => VAL_CONDS.every(([k]) => !s.on[k] || !avail(k) || r[k]) && (!s.market || r.market === s.market));
  if (s.sort) {
    const { k, dir } = s.sort;
    rows = rows.slice().sort((a, b) => (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : (a[k] ?? -Infinity) - (b[k] ?? -Infinity)) * dir);
  }
  const cols = [["rank", "#"], ["code", "代號"], ["name", "名稱"], ["industry", "產業"], ["close", "收盤價"], ["rev", "營收(億)"],
    ["yoy", "年增"], ["cum_yoy", "累計年增"], ["per", "本益比"], ["ind_per", "同業PER"], ["dy", "殖利率"],
    ["ret60", "近60日"], ["rel60", "相對大盤"], ["inst10", `法人${R.inst_days}日(張)`], ["score", "分數"]];
  const th = cols.map(([k, t]) => `<th data-vsk="${k}" class="${s.sort?.k === k ? (s.sort.dir > 0 ? "asc" : "desc") : ""}">${t}</th>`).join("");
  const p2 = v => v == null ? "<td>-</td>" : `<td class="${cls(v)}">${sg(v, 2)}%</td>`;
  const n2 = v => `<td>${v == null ? "-" : num(v, 2)}</td>`;
  // 點 ▸ 或「註」展開該列細節（手機沒有滑鼠移上去的提示，所以細節都放在展開列）
  const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const detail = r => `<tr class="vd"><td colspan="${cols.length}"><div>
    <span>市場 <b>${r.market}</b></span><span>月增 <b class="${cls(r.mom)}">${r.mom == null ? "-" : sg(r.mom, 2) + "%"}</b></span>
    <span>淨值比 <b>${r.pb == null ? "-" : num(r.pb, 2)}</b></span><span>成交量 <b>${num(r.volume)}</b> 張（20 日均量 ${num(r.avg20)}）</span>
    <span>收盤${r.below_ma60 == null ? "：60 日均價資料不足" : r.below_ma60 ? "<b>低於</b> 60 日均價" : "高於 60 日均價"}</span></div>
    <p>${r.note ? `營收備註：${esc(r.note)}` : "這個月沒有營收備註。"}</p></td></tr>`;
  const body = rows.map((r, i) => {
    const open = s.open.has(r.code);
    return `<tr class="${open ? "vo" : ""}"><td><button class="vt" data-vt="${r.code}" aria-expanded="${open}" aria-label="展開 ${r.name} 細節">${open ? "▾" : "▸"}</button>${i + 1}</td><td>${stockLink(r.code, r.code)}</td><td class="name">${stockLink(r.code, r.name)}${r.note ? `<button class="nt" data-vt="${r.code}">註</button>` : ""}</td>
    <td>${r.industry}</td><td>${r.close.toFixed(2)}</td><td>${num(r.rev, 2)}</td>${p2(r.yoy)}${p2(r.cum_yoy)}
    ${n2(r.per)}${n2(r.ind_per)}<td>${r.dy == null ? "-" : num(r.dy, 2) + "%"}</td>${p2(r.ret60)}${p2(r.rel60)}<td class="${cls(r.inst10)}">${sg(r.inst10)}</td>
    <td><b>${r.score == null ? "-" : num(r.score, 1)}</b></td></tr>` + (open ? detail(r) : "");
  }).join("");
  return `<h2 class="sec">營收 × 估值 × 股價落後（${val.date}）</h2><div class="sc opt">
    <p class="mute">營收月份 ${ym}（已累積 ${months} 個月）・估值與股價 ${val.date}・加權指數近 60 日 ${sg(val.index_ret60, 2)}%（自 ${val.index_from}）</p>
    <nav class="optnav">${conds}</nav><nav class="optnav">${mk}</nav>
    <details class="cond"><summary>共 <b>${rows.length}</b> 檔・條件說明</summary>
    <p class="mute">已選條件：${VAL_CONDS.filter(([k]) => s.on[k] && avail(k)).map(([k]) => desc[k]).join("；") || "無（列出全部）"}。點 ▸ 或「註」看細節。</p></details></div>
    <div class="sc"><table class="ft scr val"><thead><tr>${th}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}" class="mute">沒有同時符合這些條件的個股，可以取消部分條件</td></tr>`}</tbody></table>
    <p class="fn">只列上市櫃普通股；排除近 20 日均量不到 ${num(R.min_avg_vol)} 張、去年同月營收不到 ${R.min_rev_ly} 億的公司。本益比以近四季獲利計算，虧損公司沒有本益比，不會通過「估值偏低」；同業本益比為同產業（營收表的產業別）有本益比公司的中位數。分數 0～100：年增率越高、本益比越低、近 60 日相對大盤越落後，分數越高，三項各占三分之一。點每列最前面的 ▸ 或名稱旁的「註」可展開細節：營收備註（常是報價、併購、一次性收入等原因，請自行判斷）、市場、月增、淨值比、成交量。尚未排除全額交割股與處置股。營收要到 3 個月、12 個月後才能使用「連續 3 個月年增」「營收創 12 個月新高」。此為規則篩選，不構成投資建議。</p></div>`;
}

function bindValue(box) {
  box.querySelectorAll("[data-vc]").forEach(b => b.onclick = () => { valState.on[b.dataset.vc] = !valState.on[b.dataset.vc]; render(); });
  box.querySelectorAll("[data-vm]").forEach(b => b.onclick = () => { valState.market = b.dataset.vm; render(); });
  box.querySelectorAll("[data-vt]").forEach(b => b.onclick = () => {
    const c = b.dataset.vt;
    valState.open.has(c) ? valState.open.delete(c) : valState.open.add(c);
    render();
  });
  box.querySelectorAll("[data-vsk]").forEach(el => el.onclick = () => {
    const k = el.dataset.vsk, cur = valState.sort;
    valState.sort = cur?.k === k ? { k, dir: -cur.dir } : { k, dir: ["rank", "code", "name", "industry", "per", "ind_per", "ret60", "rel60", "inst10"].includes(k) ? 1 : -1 };
    render();
  });
}

// ---- 當沖觀察（讀 data/daytrade.json，第一次打開分頁才載入） ----
let dtd = null, dtLoading = false;
const dtState = { mode: "dt", etf: "stock", market: "", hide: false, sort: null, open: new Set() };
const DT_MODES = [["dt", "當沖量", "dt"], ["dt_ratio", "當沖比率", "dt_ratio"], ["amp", "振幅", "amp"], ["vol_ratio", "量能放大", "vol_ratio"], ["flag", "有標記", "volume"]];
const DT_BAD = ["處置", "非當沖標的"];

function loadDaytrade() {
  if (dtd || dtLoading) return;
  dtLoading = true;
  fetch("data/daytrade.json", { cache: "no-cache" })
    .then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(j => { dtd = j; })
    .catch(() => { dtd = { error: "當沖觀察資料尚未產生，之後排程會自動補上。" }; })
    .finally(() => { if (tab === "dt" || tab === "ss") render(); });
}

function renderDaytrade() {
  if (!dtd) return '<div class="empty">載入中…</div>';
  if (dtd.error) return `<div class="empty">${dtd.error}</div>`;
  const s = dtState, R = dtd.rules, md = d => d.slice(5).replace("-", "/");
  const btn = (attr, v, t, on) => `<button ${attr}="${v}" class="${on ? "on" : ""}">${t}</button>`;
  const mode = DT_MODES.find(m => m[0] === s.mode);
  let rows = dtd.rows.filter(r => (s.etf === "all" || (s.etf === "etf") === r.etf) && (!s.market || r.market === s.market)
    && (!s.hide || !r.flags.some(f => DT_BAD.includes(f))) && (s.mode !== "flag" || r.flags.length) && (r.volume >= R.min_vol || s.mode === "flag"));
  const key = s.sort?.k || mode[2], dir = s.sort ? s.sort.dir : -1;
  rows = rows.slice().sort((a, b) => (typeof a[key] === "string" ? a[key].localeCompare(b[key]) : (a[key] ?? -Infinity) - (b[key] ?? -Infinity)) * dir).slice(0, 100);
  const mk = m => { const x = dtd.market[m]; return `<div><h3>${m}當沖</h3><p class="big">${num(x.ratio_vol, 2)}%</p><p class="mute">占成交股數；買進金額占 ${num(x.ratio_buy, 2)}%</p></div>`; };
  const cols = [["rank", "#"], ["code", "代號"], ["name", "名稱"], ["close", "收盤價"], ["pct", "漲跌幅"], ["amp", "振幅"], ["volume", "成交量(張)"],
    ["vol_ratio", "量比(20日)"], ["dt", "當沖(張)"], ["dt_ratio", "當沖比率"], ["flags", "標記"]];
  const th = cols.map(([k, t]) => `<th data-dsk="${k}" class="${(s.sort?.k || mode[2]) === k ? (dir > 0 ? "asc" : "desc") : ""}">${t}</th>`).join("");
  const badge = f => `<span class="fg ${DT_BAD.includes(f) ? "bad" : f === "暫停先賣後買" ? "warn" : ""}">${f}</span>`;
  const body = rows.map((r, i) => {
    const open = s.open.has(r.code);
    return `<tr class="${open ? "vo" : ""}"><td>${r.flag_text.length ? `<button class="vt" data-dt="${r.code}" aria-expanded="${open}">${open ? "▾" : "▸"}</button>` : '<span class="vt"></span>'}${i + 1}</td>
      <td>${stockLink(r.code, r.code)}</td><td class="name">${stockLink(r.code, r.name)}<span class="mute2"> ${r.market}</span></td><td>${r.close.toFixed(2)}</td>${pctCell(r.pct)}
      <td>${r.amp == null ? "-" : num(r.amp, 2) + "%"}</td><td>${num(r.volume)}</td><td>${r.vol_ratio == null ? "-" : num(r.vol_ratio, 2) + " 倍"}</td>
      <td>${r.dt == null ? "-" : num(r.dt)}</td><td>${r.dt_ratio == null ? "-" : num(r.dt_ratio, 1) + "%"}</td><td class="fgs">${r.flags.map(badge).join("")}</td></tr>` +
      (open ? `<tr class="vd"><td colspan="${cols.length}"><p>${r.flag_text.map(t => t.replace(/&/g, "&amp;").replace(/</g, "&lt;")).join("<br>")}</p></td></tr>` : "");
  }).join("");
  return `<h2 class="sec">當沖觀察（${dtd.date}，供 ${md(dtd.next_day)} 盤前參考）</h2><div class="sc opt">
    <div class="sr">${mk("上市")}${mk("上櫃")}</div>
    <nav class="optnav">${DT_MODES.map(([k, t]) => btn("data-dm", k, t, s.mode === k)).join("")}</nav>
    <nav class="optnav">${[["stock", "個股"], ["etf", "ETF"], ["all", "全部"]].map(([v, t]) => btn("data-de", v, t, s.etf === v)).join("")}
      ${[["", "上市＋上櫃"], ["上市", "上市"], ["上櫃", "上櫃"]].map(([v, t]) => btn("data-dk", v, t, s.market === v)).join("")}
      ${btn("data-dh", 1, "隱藏不能當沖的", s.hide)}</nav>
    <p class="mute">依「${mode[1]}」排序，取前 100 檔；只列成交量 ${num(R.min_vol)} 張以上（「有標記」另含成交量較小但有標記的股票）。點 ▸ 看標記說明。</p></div>
    <div class="sc"><table class="ft scr dtt"><thead><tr>${th}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}" class="mute">沒有符合的股票</td></tr>`}</tbody></table>
    <p class="fn">當沖(張)與當沖比率來自證交所、櫃買中心「當日沖銷交易標的及成交量值」；當沖比率＝當沖成交股數÷當日成交股數。振幅＝（最高－最低）÷昨收。量比＝當日成交量÷前 20 日平均。標記：<b>處置</b>（下一交易日仍在處置期間，人工撮合、通常要預收款券，不能現股當沖）、<b>非當沖標的</b>（不在當日現股當沖標的清單）、<b>暫停先賣後買</b>（當日註記或下一交易日在預告期間）、<b>注意</b>（當日被公布注意交易資訊）、<b>可能處置</b>（注意次數累計可能達處置標準）。盤中即時報價請以券商軟體為準；此為盤後整理，不構成投資建議。</p></div>`;
}

function bindDaytrade(box) {
  const set = (sel, fn) => box.querySelectorAll(sel).forEach(b => b.onclick = () => { fn(b); render(); });
  set("[data-dm]", b => { dtState.mode = b.dataset.dm; dtState.sort = null; });
  set("[data-de]", b => { dtState.etf = b.dataset.de; });
  set("[data-dk]", b => { dtState.market = b.dataset.dk; });
  set("[data-dh]", () => { dtState.hide = !dtState.hide; });
  set("[data-dt]", b => { const c = b.dataset.dt; dtState.open.has(c) ? dtState.open.delete(c) : dtState.open.add(c); });
  box.querySelectorAll("[data-dsk]").forEach(el => el.onclick = () => {
    const k = el.dataset.dsk, cur = dtState.sort || { k: DT_MODES.find(m => m[0] === dtState.mode)[2], dir: -1 };
    if (k === "flags") return;
    dtState.sort = cur.k === k ? { k, dir: -cur.dir } : { k, dir: ["rank", "code", "name"].includes(k) ? 1 : -1 };
    render();
  });
}

// ---- 長期體質（讀 data/longterm.json，第一次打開分頁才載入） ----
let ltd = null, ltLoading = false;
const ltState = { on: { c_roe: true, c_eps: true, c_div: true, c_expect: true, c_cheap: false }, noai: true, market: "", sort: null, open: new Set() };
const LT_CONDS = [["c_roe", "ROE 穩定"], ["c_eps", "獲利成長"], ["c_div", "連續配息"], ["c_expect", "預估報酬 ≥ 門檻"], ["c_cheap", "本益比低於 5 年中位數"]];

function loadLongterm() {
  if (ltd || ltLoading) return;
  ltLoading = true;
  fetch("data/longterm.json", { cache: "no-cache" })
    .then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(j => { ltd = j; })
    .catch(() => { ltd = { error: "長期體質資料尚未產生，之後排程會自動補上。" }; })
    .finally(() => { if (tab === "lt" || tab === "ss") render(); });
}

function renderLongterm() {
  if (!ltd) return '<div class="empty">載入中…</div>';
  if (ltd.error) return `<div class="empty">${ltd.error}</div>`;
  const s = ltState, R = ltd.rules;
  const desc = {
    c_roe: `近 ${R.years} 年每個年度點的 ROE 都 ≥ ${R.roe_min}%`, c_eps: `近 ${R.years} 年都沒有虧損，且 EPS 年化成長 > 0`,
    c_div: `近 ${R.years} 年每年都有配現金股利`, c_expect: `殖利率＋EPS 年化成長 ≥ ${R.expect_min}%`, c_cheap: "目前本益比低於自己近 5 年的中位數",
  };
  const btn = (attr, v, t, on, title = "") => `<button ${attr}="${v}" class="${on ? "on" : ""}" title="${title}">${t}</button>`;
  let rows = ltd.rows.filter(r => LT_CONDS.every(([k]) => !s.on[k] || r[k]) && (!s.noai || !r.ai) && (!s.market || r.market === s.market));
  if (s.sort) {
    const { k, dir } = s.sort;
    rows = rows.slice().sort((a, b) => (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : (a[k] ?? -Infinity) - (b[k] ?? -Infinity)) * dir);
  }
  const cols = [["rank", "#"], ["code", "代號"], ["name", "名稱"], ["industry", "產業"], ["close", "收盤價"], ["dy", "殖利率"], ["eps_cagr", "EPS 年化成長"],
    ["expect", "預估報酬"], ["roe_min", "5 年最低 ROE"], ["roe_now", "目前 ROE"], ["per", "本益比"], ["per_med5", "5 年本益比中位數"]];
  const th = cols.map(([k, t]) => `<th data-lsk="${k}" class="${s.sort?.k === k ? (s.sort.dir > 0 ? "asc" : "desc") : ""}">${t}</th>`).join("");
  const p2 = v => v == null ? "<td>-</td>" : `<td class="${cls(v)}">${sg(v, 2)}%</td>`;
  const pl = v => v == null ? "<td>-</td>" : `<td>${num(v, 2)}%</td>`;
  const ym = x => `${x.slice(0, 4)}/${x.slice(4)}`;
  const detail = r => `<tr class="vd"><td colspan="${cols.length}"><div class="ltd"><table><thead><tr><th>時點</th>${r.years.map((y, i) => `<th>${i ? ym(y.ym) : "目前"}</th>`).join("")}</tr></thead><tbody>
    <tr><td>近四季 EPS</td>${r.years.map(y => `<td>${y.eps == null ? "虧損/無" : num(y.eps, 2)}</td>`).join("")}</tr>
    <tr><td>現金股利</td>${r.years.map(y => `<td>${y.dps == null ? "-" : num(y.dps, 2)}</td>`).join("")}</tr>
    <tr><td>ROE</td>${r.years.map(y => `<td>${y.roe == null ? "-" : num(y.roe, 1) + "%"}</td>`).join("")}</tr></tbody></table>
    <p class="mute">市場 ${r.market}・股價淨值比 ${r.pb == null ? "-" : num(r.pb, 2)}。由每月本益比、殖利率、淨值比反推的近似值，不是財報原始數字。</p></div></td></tr>`;
  const body = rows.slice(0, 200).map((r, i) => {
    const open = s.open.has(r.code);
    return `<tr class="${open ? "vo" : ""}"><td><button class="vt" data-lt="${r.code}" aria-expanded="${open}">${open ? "▾" : "▸"}</button>${i + 1}</td><td>${stockLink(r.code, r.code)}</td>
      <td class="name">${stockLink(r.code, r.name)}</td><td>${r.industry}</td><td>${r.close.toFixed(2)}</td>${pl(r.dy)}${p2(r.eps_cagr)}<td><b>${r.expect == null ? "-" : sg(r.expect, 2) + "%"}</b></td>
      ${pl(r.roe_min)}${pl(r.roe_now)}<td>${r.per == null ? "-" : num(r.per, 2)}</td><td>${r.per_med5 == null ? "-" : num(r.per_med5, 2)}</td></tr>` + (open ? detail(r) : "");
  }).join("");
  const partial = ltd.months < ltd.need_months ? `<p class="behind">估值歷史已回補 ${ltd.months}／${ltd.need_months} 個月，缺月份的個股暫時不會出現，之後排程會繼續補。</p>` : "";
  return `<h2 class="sec">長期體質篩選（${ltd.date}）</h2><div class="sc opt">${partial}
    <nav class="optnav">${LT_CONDS.map(([k, t]) => btn("data-lc", k, t, s.on[k], desc[k])).join("")}</nav>
    <nav class="optnav">${btn("data-lai", 1, "排除 AI／電子產業", s.noai, ltd.ai_industries.join("、") + "（電信業者" + (ltd.telecom || []).join("、") + "除外）")}
      ${[["", "上市＋上櫃"], ["上市", "上市"], ["上櫃", "上櫃"]].map(([v, t]) => btn("data-lk", v, t, s.market === v)).join("")}</nav>
    <details class="cond"><summary>共 <b>${rows.length}</b> 檔${rows.length > 200 ? "（顯示前 200 檔）" : ""}・條件說明</summary>
    <p class="mute">已選條件：${[...LT_CONDS.filter(([k]) => s.on[k]).map(([k]) => desc[k]), s.noai ? "排除 " + ltd.ai_industries.join("、") + "（電信業者" + (ltd.telecom || []).join("、") + "除外）" : ""].filter(Boolean).join("；") || "無"}。預設依預估報酬排序；點 ▸ 看 5 年逐年數字。</p></details></div>
    <div class="sc"><table class="ft scr lt"><thead><tr>${th}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}" class="mute">沒有同時符合這些條件的個股，可以取消部分條件</td></tr>`}</tbody></table>
    <p class="fn">資料由證交所、櫃買中心每月的本益比、殖利率、股價淨值比反推（每月取 15 日起第一個交易日）：近四季 EPS＝收盤價÷本益比、現金股利＝收盤價×殖利率（上櫃直接用每股股利）、每股淨值＝收盤價÷淨值比、ROE≈近四季 EPS÷每股淨值。年度點為「目前」與 1～5 年前同月份。EPS 年化成長＝目前與 5 年前近四季 EPS 的年化成長率；預估報酬＝目前殖利率＋EPS 年化成長，是粗估，不代表未來報酬。虧損時本益比為「-」，該年只能標示虧損。產業別取自營收表。只列上市櫃普通股、近 20 日均量 ${R.min_avg_vol} 張以上、上市滿 5 年的公司。此為規則篩選，不構成投資建議。</p></div>`;
}

function bindLongterm(box) {
  const set = (sel, fn) => box.querySelectorAll(sel).forEach(b => b.onclick = () => { fn(b); render(); });
  set("[data-lc]", b => { ltState.on[b.dataset.lc] = !ltState.on[b.dataset.lc]; });
  set("[data-lai]", () => { ltState.noai = !ltState.noai; });
  set("[data-lk]", b => { ltState.market = b.dataset.lk; });
  set("[data-lt]", b => { const c = b.dataset.lt; ltState.open.has(c) ? ltState.open.delete(c) : ltState.open.add(c); });
  box.querySelectorAll("[data-lsk]").forEach(el => el.onclick = () => {
    const k = el.dataset.lsk, cur = ltState.sort;
    ltState.sort = cur?.k === k ? { k, dir: -cur.dir } : { k, dir: ["rank", "code", "name", "industry", "per", "per_med5"].includes(k) ? 1 : -1 };
    render();
  });
}

// ---- 共用：分頁第一次打開才載入 JSON；可排序表格 ----
const store = {}, loading = {}, wantBy = {};
function need(file, tabs) {
  tabs.forEach(t => (wantBy[file] ||= new Set()).add(t));
  if (store[file] || loading[file]) return store[file] || null;
  loading[file] = true;
  fetch(`data/${file}.json`, { cache: "no-cache" })
    .then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(j => { store[file] = j; })
    .catch(() => { store[file] = { error: true }; })
    .finally(() => { loading[file] = false; if (wantBy[file].has(tab)) render(); });
  return null;
}
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const md = d => d.slice(5).replace("-", "/");
const WD = "日一二三四五六";
const mdw = d => `${md(d)}（${WD[new Date(d + "T00:00:00Z").getUTCDay()]}）`;
const twToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const btn = (attr, v, t, on, dis = false) => `<button ${attr}="${v}" class="${on ? "on" : ""}"${dis ? " disabled" : ""}>${t}</button>`;
// 依網頁上的「權值股／熱門個股／熱門 ETF／外資買賣超」判斷是否為熱門股
const hotCodes = () => new Set(["cap", "stocks", "etfs", "fi_buy", "fi_sell"].flatMap(k => (data?.[k] || []).map(r => r.code)));

const tsort = {};   // 各表格目前的排序 {k, dir}
// cols：[鍵, 標題, 產生 <td> 的函式]；def：預設排序
function stable(id, rows, cols, def, limit = 100) {
  const st = tsort[id] || def;
  // 手機：把目前排序的那一欄移到名稱旁邊，不用往右滑就看得到
  const ni = cols.findIndex(c => c[0] === "name"), si = cols.findIndex(c => c[0] === st.k);
  if (isMob() && ni >= 0 && si > ni + 1) { cols = cols.slice(); cols.splice(ni + 1, 0, cols.splice(si, 1)[0]); }
  rows = rows.slice().sort((a, b) => (typeof a[st.k] === "string" ? a[st.k].localeCompare(b[st.k]) : (a[st.k] ?? -Infinity) - (b[st.k] ?? -Infinity)) * st.dir || a.code.localeCompare(b.code));
  const th = cols.map(([k, t]) => `<th data-ts="${id}" data-tk="${k}" class="${st.k === k ? (st.dir > 0 ? "asc" : "desc") : ""}">${t}</th>`).join("");
  const body = rows.slice(0, limit).map((r, i) => `<tr class="${r._cls || ""}">${cols.map(c => c[2](r, i)).join("")}</tr>`).join("");
  return { html: `<table class="ft scr nt2"><thead><tr>${th}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}" class="mute">沒有符合的資料</td></tr>`}</tbody></table>`, n: rows.length };
}
function bindTs(box) {
  box.querySelectorAll("[data-ts]").forEach(el => el.onclick = () => {
    const id = el.dataset.ts, k = el.dataset.tk, cur = tsort[id];
    if (k === "rank") return;
    tsort[id] = cur?.k === k ? { k, dir: -cur.dir } : { k, dir: ["code", "name", "market", "d", "cat"].includes(k) ? 1 : -1 };
    render();
  });
}
const td = v => `<td>${v}</td>`;
const tdRank = (r, i) => td(i + 1);
const tdCode = r => td(stockLink(r.code, r.code));
const tdName = r => `<td class="name">${stockLink(r.code, esc(r.name))}<span class="mute2"> ${r.market}</span></td>`;
const tdNum = (k, d = 0) => r => td(r[k] == null ? "-" : num(r[k], d));
const tdSg = (k, d = 0, unit = "") => r => r[k] == null ? td("-") : `<td class="${cls(r[k])}">${sg(r[k], d)}${unit}</td>`;
const tdPct = k => tdSg(k, 2, "%");
const kindBtns = (attr, cur) => [["stock", "個股"], ["etf", "ETF"], ["all", "全部"]].map(([v, t]) => btn(attr, v, t, cur === v)).join("");
const kindOk = (r, k) => k === "all" || (k === "etf") === r.etf;

// ---- 盤前速覽（data/pre.json，07:15 更新） ----
function renderPre() {
  const p = need("pre", ["pre"]), ev = need("events", ["pre", "news", "exr"]);
  if (!p) return '<div class="empty">載入中…</div>';
  if (p.error) return '<div class="empty">盤前資料尚未產生：每個交易日早上 07:15 自動更新（夜盤 05:00 收盤）。</div>';
  const today = twToday(), e = p.events;
  const stale = p.date !== today ? `<p class="behind">這是 ${p.date} 的盤前資料（今天 ${today} 休市或尚未更新）。</p>` : "";
  const night = p.night.map(r => r.no_trade ? `<tr><td class="name">${r.name}<span class="mute2"> ${r.month.slice(2, 4)}/${r.month.slice(4)}</span></td><td class="mute">無成交</td><td>-</td><td>-</td><td>-</td><td>-</td><td>0</td></tr>` : `<tr><td class="name">${r.name}<span class="mute2"> ${r.month.slice(2, 4)}/${r.month.slice(4)}</span></td><td>${num(r.close, r.close % 1 ? 2 : 0)}</td>` +
    `<td class="${cls(r.change)}">${sg(r.change, r.close % 1 ? 2 : 0)}</td><td class="${cls(r.pct)}">${r.pct == null ? "-" : sg(r.pct, 2) + "%"}</td>` +
    `<td>${num(r.high, r.close % 1 ? 2 : 0)}</td><td>${num(r.low, r.close % 1 ? 2 : 0)}</td><td>${num(r.volume)}</td></tr>`);
  const fxd = p.fx[0].dates;
  const fx = p.fx.map(r => `<tr><td class="name">${r.name}</td>${r.values.map(v => td(v == null ? "-" : num(v, v < 10 ? 4 : 3))).join("")}` +
    `<td class="${cls(r.change)}">${r.change == null ? "-" : sg(r.change, r.values.at(-1) < 10 ? 4 : 3)}</td></tr>`);
  const names = (xs, n = 12) => xs.length ? xs.slice(0, n).map(x => stockLink(x.code, esc(x.name))).join("、") + (xs.length > n ? ` …等 ${xs.length} 檔` : "") : "無";
  const exToday = e.exright.filter(x => x.d === p.date), exSoon = e.exright.filter(x => x.d > p.date);
  const cards = [
    `<div><h3>選擇權結算</h3><p class="bd">${e.settle.length ? e.settle.join("、") + " 今日結算" : "今日無結算"}</p></div>`,
    `<div><h3>今日除權息（${exToday.length} 檔）</h3><p>${names(exToday)}</p><p class="mute">未來 7 天還有 ${exSoon.length} 檔・<button class="lk" data-go="exr">看除權息 ›</button></p></div>`,
    `<div><h3>處置中（${(e.flags["處置"] || []).length} 檔）</h3><p>${names(e.flags["處置"] || [])}</p><p class="mute">${e.flags_from ? `依 ${e.flags_from} 盤後公告・` : '<b class="neg">前一日當沖觀察資料不是供今天使用，處置名單暫不列出（0 檔不代表沒有）</b>・'}人工撮合，通常要預收款券，不能現股當沖</p></div>`,
    `<div><h3>暫停先賣後買（${(e.flags["暫停先賣後買"] || []).length} 檔）</h3><p>${names(e.flags["暫停先賣後買"] || [])}</p><p class="mute">${e.flags_from ? `依 ${e.flags_from} 盤後公告` : '<b class="neg">前一日當沖觀察資料不是供今天使用，暫不列出（0 檔不代表沒有）</b>'}・<button class="lk" data-go="dt">看當沖觀察 ›</button></p></div>`,
  ];
  let news = "";
  if (ev && !ev.error) {
    const since = e.stock_date, hot = hotCodes();
    const xs = ev.news.filter(x => x.d > since || (x.d === since && x.t >= "13:30:00"));
    const gs = newsGroups(xs);
    const li = gs.slice(0, 30).map(g => { const x = g[0]; return `<li><span class="mute2">${md(x.d)} ${x.t.slice(0, 5)}</span> ${stockLink(x.code, `<b>${esc(x.name)}</b>`)} ${hot.has(x.code) ? '<span class="fg bad">熱門</span>' : ""}${g.length > 1 ? `<span class="fg cnt">${g.length} 則</span>` : ""}<span class="fg">${x.cat}</span> ${esc(x.subject)}${g.length > 1 ? `<span class="mute2">　…等 ${g.length} 則</span>` : ""}</li>`; }).join("");
    news = `<h2 class="sec">${md(since)} 收盤後的重大訊息（${xs.length} 則、${gs.length} 家）</h2><div class="sc opt"><ul class="nl">${li || '<li class="mute">沒有</li>'}</ul>
      <p class="mute">${gs.length > 30 ? "只列最新 30 家・" : ""}同公司的訊息合併成一列・<button class="lk" data-go="news">看全部重大訊息 ›</button></p></div>`;
  }
  const nd = p.night_date || p.date;
  const sess = p.night_from ? `${mdw(p.night_from)} 15:00 開盤～隔天 05:00` : "前一個交易日晚上";
  const nightNote = `<p class="${nd !== p.date ? "behind" : "mute"}">${nd !== p.date ? "今天不是這筆夜盤的交易日（休市或手動執行）。" : ""}這是 ${sess} 的夜盤，期交所記在 ${mdw(nd)} 交易日。</p>`;
  return `<h2 class="sec">盤前速覽（${p.date}・更新 ${p.updated_at.replace("T", " ").slice(0, 16)}）</h2><div class="sc opt">${stale}<div class="sr ev2">${cards.join("")}</div></div>` +
    `<div class="w2"><div>` + ftable(`期貨夜盤（近月，${md(nd)} 交易日）`, ["合約", "收盤", "漲跌", "漲跌幅", "最高", "最低", "成交量"], night,
      nightNote + `<p class="fn">夜盤為前一個交易日 15:00～隔天 05:00；期交所把它記在下一個交易日（遇到休市會跳過，例如週五晚上的夜盤記在週一）。漲跌相對前一個交易日的結算價（不是日盤收盤價）。手機版不顯示最高、最低。</p>`, "ngt") + `</div><div>` +
    ftable("匯率（期交所每日外幣參考匯率）", ["", ...fxd.map(md), "較前日"], fx,
      `<p class="fn">每日外幣參考匯率為前一個交易日的資料；美元／新台幣數字變大＝新台幣貶值。手機版只顯示最近 3 天。</p>`, "fxt") + `</div></div>` + preSection(p, "night_inst", nd, nightInstHtml) + preSection(p, "stock_night", nd, stockNightHtml) + arbWatchHtml(p.arb) + preSection(p, "world", nd, worldHtml) + news;
}

// 盤前三段（夜盤三大法人、股票期貨夜盤、國際市場）：抓取失敗時 pre.json 的欄位是 null，舊資料在 failed[欄位]，
// 照樣畫出來但標明是哪一天的舊資料，不和「尚未公布」混在一起
const PRE_SEC = { night_inst: "夜盤三大法人", stock_night: "股票期貨夜盤", world: "國際市場" };
function preSection(p, key, nd, fn) {
  const f = p.failed?.[key];
  if (!f) return fn(p[key], nd);
  const at = (f.at || "").replace("T", " ").slice(5, 16);
  const note = `<p class="behind"><b class="neg">${PRE_SEC[key]}在 ${at} 抓取失敗${f.prev ? `，下面是 ${f.prev_night ? md(f.prev_night) + " 交易日" : "上一次"}的舊資料，不是今天的` : "，也沒有舊資料可以顯示"}。</b></p>`;
  if (!f.prev) return `<h2 class="sec">${PRE_SEC[key]}</h2><div class="sc opt">${note}</div>`;
  const html = fn(f.prev, f.prev_night || nd);
  const i = html.indexOf('<div class="sc');
  return i < 0 ? note + html : html.slice(0, html.indexOf(">", i) + 1) + note + html.slice(html.indexOf(">", i) + 1);
}
// 盤前：期現價差留意（前一交易日 17:00 股票期貨流程的判斷）
function arbWatchHtml(a) {
  if (!a) return "";
  if (!a.rows) return `<h2 class="sec">期現價差留意</h2><div class="sc opt"><p class="mute">股票期貨資料是 ${a.date || "-"}，不是夜盤前一個交易日 ${a.want || "-"}，這次不列出。</p></div>`;
  const rows = a.rows.map(r => `<tr class="${r.arb_days >= 2 ? "td0" : ""}"><td class="name">${stockLink(r.code, esc(r.name))}</td><td class="lft ${r.arb > 0 ? "up" : "down"}">${arbSide(r)}</td>` +
    `<td>${r.arb_days} 天</td><td class="${cls(r.gap)}">${sg(r.gap, 2)}%</td><td>${num(r.cost, 2)}%</td><td><b>+${num(r.edge, 2)}%</b></td>` +
    `<td class="${cls(r.pct)}">${sg(r.pct, 2)}%</td><td class="${cls(r.fpct)}">${r.fpct == null ? "-" : sg(r.fpct, 2) + "%"}</td>` +
    `<td class="${cls(r.night_prem)}">${r.night_prem == null ? "-" : sg(r.night_prem, 2) + "%"}</td><td class="lft">${r.ca ? esc(r.ca) : "-"}</td></tr>`);
  return ftable(`期現價差留意（依 ${md(a.date)} 收盤估算）`, ["標的", "方向", "連續", "可成交價差", "估計成本", "扣成本後", "現貨漲跌", "期貨漲跌", "夜盤相對昨收", "事件"],
    rows.length ? rows : ['<tr><td colspan="10" class="mute">沒有符合條件的標的</td></tr>'],
    `<p class="fn">底色＝連續 2 天以上同方向。${arbRule(a.rule)}${ARB_WARN}<button class="lk" data-go="sf">看股票期貨 ›</button></p>`, "scr");
}

// 盤前：股票期貨夜盤（目前只有少數標的有夜盤）
function stockNightHtml(sn, nd) {
  if (!sn || !sn.length) return "";
  const d = v => v % 1 ? 2 : 0;
  const rows = sn.map(r => r.no_trade
    ? `<tr><td class="name">${stockLink(r.code, esc(r.name))}</td><td class="mute">無成交</td><td>-</td><td>-</td><td>-</td><td>-</td><td>-</td><td>0</td></tr>`
    : `<tr><td class="name">${stockLink(r.code, esc(r.name))}<span class="mute2"> ${r.fut} ${r.month.slice(4)}月</span></td><td>${num(r.close, d(r.close))}</td>` +
      `<td class="${cls(r.change)}">${sg(r.change, d(r.close))}</td><td class="${cls(r.pct)}">${r.pct == null ? "-" : sg(r.pct, 2) + "%"}</td>` +
      `<td>${num(r.high, d(r.close))}</td><td>${num(r.low, d(r.close))}</td>` +
      `<td class="${cls(r.prem)}">${r.prem == null ? "-" : sg(r.prem, 2) + "%"}${r.ex_cash ? '<span class="mute2"> 已扣息</span>' : ""}</td><td>${num(r.lots)}</td></tr>`);
  return ftable(`股票期貨夜盤（${md(nd)} 交易日）`, ["標的", "收盤", "漲跌", "漲跌幅", "最高", "最低", "相對昨收", "成交(張)"], rows,
    `<p class="fn">期交所目前只有少數股票期貨開放夜盤。同一標的有多個契約（一般型、小型）或多個月份時，價格取夜盤成交量最多的那一個；成交量為所有契約、月份合計後換算成張（1,000 股）。漲跌相對前一個交易日的結算價。「相對昨收」＝夜盤收盤相對前一日現貨收盤價，可當今天開盤的參考；今天除息的標的先把昨收扣掉現金股利（標示「已扣息」），因為期交所的參考價也已扣除。手機版不顯示最高、最低。</p>`, "ngt");
}

// ---- 夜盤三大法人（期交所盤後交易時段；只有交易口數，沒有未平倉） ----
function nightInstHtml(ni, nd) {
  const title = `夜盤三大法人（${md(nd)} 交易日）`;
  if (!ni) return `<h2 class="sec">${title}</h2><div class="sc opt"><p class="mute">夜盤三大法人尚未公布，之後排程會自動補上。</p></div>`;
  const M = isMob(), lot = v => `<td class="${cls(v)}">${sg(v)}</td>`, yi = v => `<td class="${cls(v)}">${sg(v, 2)}</td>`;
  const fut = ni.fut.map(r => `<tr><td class="name">${r.name}</td><td>${num(r.long)}</td><td>${num(r.short)}</td>${lot(r.net)}${M ? "" : yi(r.net_amt)}</tr>`);
  const opt = ni.opt.map(r => `<tr><td class="name">${r.name}</td>` + (M
    ? lot(r.call_net) + yi(r.call_amt) + lot(r.put_net) + yi(r.put_amt)
    : `<td>${num(r.call_b)}</td><td>${num(r.call_s)}</td>${lot(r.call_net)}${yi(r.call_amt)}<td>${num(r.put_b)}</td><td>${num(r.put_s)}</td>${lot(r.put_net)}${yi(r.put_amt)}`) + "</tr>");
  const fi = ni.fut[0], fo = ni.opt[0];
  const say = v => v > 0 ? `淨買 ${num(v)} 口` : v < 0 ? `淨賣 ${num(-v)} 口` : "買賣相當";
  const lead = `<p class="mute">外資夜盤：台指期${say(fi.net)}；買權（Call）${say(fo.call_net)}、賣權（Put）${say(fo.put_net)}。</p>`;
  return ftable(`${title}：臺股期貨`, M ? ["身份", "多方(口)", "空方(口)", "淨額(口)"] : ["身份", "多方(口)", "空方(口)", "多空淨額(口)", "淨額(億)"], fut,
      lead + `<p class="fn">期交所盤後交易時段（夜盤）的三大法人交易口數，外資含陸資。夜盤只公布交易量，<b>沒有未平倉</b>：看得出夜盤誰在買賣，看不出留倉多少；未平倉要等日盤收盤後的資料。${M ? "手機版不顯示金額。" : ""}</p>`, "ngi") +
    ftable(`${title}：臺指選擇權`, M ? ["身份", "Call淨(口)", "Call淨(億)", "Put淨(口)", "Put淨(億)"]
      : ["身份", "Call買(口)", "Call賣(口)", "Call淨(口)", "Call淨(億)", "Put買(口)", "Put賣(口)", "Put淨(口)", "Put淨(億)"], opt,
      `<p class="fn">淨額＝買方－賣方。口數與金額方向可能相反：例如買進的是權利金較貴（較價內或較遠月）的合約，賣出的是便宜的合約，口數淨賣、金額卻淨買。${M ? "手機版只顯示淨額。" : ""}</p>`, "ngo");
}

// ---- 國際市場（盤前速覽；Yahoo Finance／Nasdaq.com 非官方介面） ----
function worldHtml(w) {
  if (!w) return "";
  const dd = x => x.dec ?? 2;
  const row = x => x.close == null
    ? `<tr><td class="name">${esc(x.name)}<span class="mute2"> ${esc(x.sym)}</span></td><td colspan="4" class="mute2">未取得</td></tr>`
    : `<tr><td class="name">${esc(x.name)}<span class="mute2"> ${esc(x.sym)}</span></td><td>${num(x.close, dd(x))}${x.live ? ' <span class="fg warn">盤中</span>' : ""}</td>` +
      `<td class="${cls(x.change)}">${sg(x.change, dd(x))}</td><td class="${cls(x.pct)}">${x.pct == null ? "-" : sg(x.pct, 2) + "%"}</td><td class="mute2">${x.date ? md(x.date) : esc(x.time || "")}</td></tr>`;
  const grp = (rows, key) => [...new Set(rows.map(r => r[key]))].map(g => `<tr class="gh"><td colspan="5">${g}</td></tr>` + rows.filter(r => r[key] === g).map(row).join("")).join("");
  const head = `<thead><tr><th>項目</th><th>收盤</th><th>漲跌</th><th>漲跌幅</th><th>日期</th></tr></thead>`;
  const a = w.adr;
  const adr = a && a.close != null ? `<div class="sr"><div><h3>台積電 ADR（TSM）</h3><p class="big">${num(a.close, 2)} <small class="${cls(a.change)}">${sg(a.change, 2)}（${sg(a.pct, 2)}%）</small>${a.live ? ' <span class="fg warn">盤中</span>' : ""}</p>
      <p class="mute">${a.date ? md(a.date) + " 收盤" : esc(a.time || "")}・資料 ${a.src}</p></div>
    ${a.premium != null ? `<div><h3>ADR 溢價</h3><p class="big ${cls(a.premium)}">${sg(a.premium, 2)}%</p><p class="mute">ADR 換算台股 ${num(a.equiv, 1)} 元（× ${num(a.fx, 3)} ÷ 5，${a.fx_src}）vs 台股收盤 ${num(a.tw_close, 1)} 元</p></div>` : ""}</div>` : "";
  return `<h2 class="sec">國際市場（更新 ${w.updated_at.replace("T", " ").slice(5, 16)}）</h2><div class="sc opt">${adr}</div>
    <div class="w2"><div><h2 class="sec">各國指數、期貨與商品</h2><div class="sc"><table class="ft wd">${head}<tbody>${grp(w.markets, "group")}</tbody></table></div></div>
    <div><h2 class="sec">相關美股</h2><div class="sc"><table class="ft wd">${head}<tbody>${grp(w.stocks, "group")}</tbody></table></div></div></div>
    <div class="sc"><p class="fn">資料來源：Yahoo Finance（Nasdaq.com 備援，美股個股），皆為公開但非官方的網頁介面，可能延遲或暫時抓不到；抓不到的項目顯示「未取得」，不補任何數字。「盤中」表示抓取時該市場仍在交易，數字是最新成交價而不是收盤。期貨幾乎全天交易，是抓取時的最新價。日期為該市場當地的交易日。ADR 溢價＝台積電 ADR × 美元兌新台幣 ÷ 5（1 股 ADR＝5 股普通股）相對台股收盤的差距。OpenAI 尚未上市，沒有股價；微軟為其最大股東，甲骨文有大型算力合約。</p></div>`;
}

// ---- 重大訊息（data/events.json） ----
const NEWS_PAGE = 50;
const newsState = { d: null, cat: "", hot: false, n: NEWS_PAGE };   // d：null＝預設（最近一天）、""＝全部日期
// 同一家公司同一天的訊息排在一起（依各組最新一則的時間排序）
function newsGroups(xs) {
  const m = new Map();
  xs.forEach(x => { const k = x.d + x.code; (m.get(k) || m.set(k, []).get(k)).push(x); });
  return [...m.values()];
}
function renderNews() {
  const ev = need("events", ["pre", "news", "exr"]);
  if (!ev) return '<div class="empty">載入中…</div>';
  if (ev.error) return '<div class="empty">重大訊息資料尚未產生，之後排程會自動補上。</div>';
  const s = newsState, hot = hotCodes();
  if (s.d == null) s.d = ev.news_dates[0] || "";
  const base = ev.news.filter(x => (!s.d || x.d === s.d) && (!s.hot || hot.has(x.code)));
  const xs = base.filter(x => !s.cat || x.cat === s.cat);
  const cnt = c => base.filter(x => x.cat === c).length;
  const one = (x, sub) => `<details class="nw${sub ? " sub" : ""}"><summary><span class="mute2">${sub ? "" : md(x.d) + " "}${x.t.slice(0, 5)}</span> ${sub ? "" : `${stockLink(x.code, `<b>${esc(x.code)} ${esc(x.name)}</b>`)}<span class="mute2"> ${x.market}</span>
    ${hot.has(x.code) ? '<span class="fg bad">熱門</span>' : ""}`}<span class="fg">${x.cat}</span><span class="sj">${esc(x.subject)}</span></summary>
    <div class="nwd"><p>${esc(x.desc).replace(/\n/g, "<br>")}</p><p class="mute">${x.rule ? `符合條款：${esc(x.rule)}・` : ""}原文：<a href="https://mops.twse.com.tw/mops/#/web/t05sr01_1" target="_blank" rel="noopener noreferrer">公開資訊觀測站</a></p></div></details>`;
  const groups = newsGroups(xs);
  const items = groups.slice(0, s.n).map(g => {
    if (g.length === 1) return one(g[0]);
    const x = g[0], cats = [...new Set(g.map(y => y.cat))];
    return `<details class="nw grp"><summary><span class="mute2">${md(x.d)} ${x.t.slice(0, 5)}</span> ${stockLink(x.code, `<b>${esc(x.code)} ${esc(x.name)}</b>`)}<span class="mute2"> ${x.market}</span>
      ${hot.has(x.code) ? '<span class="fg bad">熱門</span>' : ""}<span class="fg cnt">${g.length} 則</span>${cats.map(c => `<span class="fg">${c}</span>`).join("")}<span class="sj">${esc(x.subject)}<span class="mute2">　…等 ${g.length} 則，點開看全部</span></span></summary>
      <div class="nwg">${g.map(y => one(y, true)).join("")}</div></details>`;
  }).join("");
  return `<h2 class="sec">重大訊息（近 ${ev.news_days} 天，共 ${ev.news.length} 則；目前 ${xs.length} 則、${groups.length} 家次）</h2><div class="sc opt">
    <nav class="optnav">${btn("data-nd", "", "全部日期", !s.d)}${ev.news_dates.map(d => btn("data-nd", d, mdw(d), s.d === d)).join("")}</nav>
    <nav class="optnav">${btn("data-nc", "", `全部（${base.length}）`, !s.cat)}${ev.categories.map(c => btn("data-nc", c, `${c}（${cnt(c)}）`, s.cat === c, !cnt(c))).join("")}
      ${btn("data-nh", 1, "只看熱門股", s.hot)}</nav>
    <div class="nws">${items || '<p class="mute">沒有符合的訊息</p>'}</div>
    ${groups.length > s.n ? `<button class="more" data-nmore="1">再顯示 ${Math.min(NEWS_PAGE, groups.length - s.n)} 組（還有 ${groups.length - s.n} 組）</button>` : ""}
    <p class="fn">同一家公司同一天的訊息收成一組（標示則數），點開看每一則；點一則看說明。預設顯示最近一天，可改選其他日期或全部日期。資料來源：證交所、櫃買中心 OpenAPI 的「上市／上櫃公司每日重大訊息」（公司自行申報的公告原文，不是新聞報導）。分類依主旨關鍵字自動判斷，可能不精準。「熱門」＝出現在本站權值股、熱門個股／ETF、外資買賣超前 20 名。OpenAPI 只提供最近一天，本站從 2026-10-24 起每天累積。</p></div>`;
}

// ---- 除權息（data/events.json） ----
const exrState = { kind: "all" };
function renderExr() {
  const ev = need("events", ["pre", "news", "exr"]);
  if (!ev) return '<div class="empty">載入中…</div>';
  if (ev.error) return '<div class="empty">除權息資料尚未產生，之後排程會自動補上。</div>';
  const today = twToday();
  const rows = ev.exright.filter(r => kindOk(r, exrState.kind)).map(r => ({ ...r, _cls: r.d === today ? "td0" : r.d < today ? "past" : "" }));
  const t = stable("exr", rows, [
    ["d", "除權息日", r => td(mdw(r.d))], ["code", "代號", tdCode], ["name", "名稱", tdName], ["kind", "類型", r => td(r.kind)],
    ["cash", "現金股利(元)", r => td(r.cash == null ? '<span class="mute2">待公告</span>' : num(r.cash, r.cash < 1 ? 3 : 2))],
    ["stock", "配股(每股)", r => td(r.stock == null ? "-" : num(r.stock, 4))], ["close", "收盤價", tdNum("close", 2)],
    ["yield", "現金殖利率", r => td(r.yield == null ? "-" : num(r.yield, 2) + "%")],
  ], { k: "d", dir: 1 }, 300);
  return `<h2 class="sec">除權除息預告（${t.n} 檔）</h2><div class="sc opt"><nav class="optnav">${kindBtns("data-xk", exrState.kind)}</nav></div>
    <div class="sc">${t.html}<p class="fn">資料來源：證交所「除權除息預告表」、櫃買中心「上櫃股票除權除息預告表」。收盤價與殖利率用 ${ev.close_date || "-"} 收盤價計算（除息當天參考價會扣掉股利）；現金殖利率＝現金股利÷收盤價，只算這一次配發。灰色為已除權息（保留 3 天），底色為今天。</p></div>`;
}

// ---- 外資持股比率（籌碼 → 外資持股）、庫藏股（事件 → 庫藏股）、景氣指標（大盤 → 趨勢下方） ----
const FH_MODES = [["d20", "20 日增加", "d20", -1], ["d5", "5 日增加", "d5", -1], ["d20r", "20 日減少", "d20", 1], ["streak", "連續增加", "streak", -1],
  ["hi", "創區間新高", "d20", -1], ["avail", "接近投資上限", "avail", 1]];
const ndState = { mode: "d20", bbv: "active" };
const ppt = k => r => r[k] == null ? td("-") : `<td class="${cls(r[k])}">${sg(r[k], 2)}</td>`;
function ndForeign() {
  const f = need("foreign", ["fh"]);
  if (!f) return '<div class="empty">載入中…</div>';
  if (f.error) return '<div class="empty">外資持股比率尚未產生，之後排程會自動補上。</div>';
  const s = ndState, m = FH_MODES.find(x => x[0] === s.mode) || FH_MODES[0];
  let rows = f.rows.filter(r => r.volume >= 500);
  if (s.mode === "hi") rows = rows.filter(r => r.hi);
  if (s.mode === "streak") rows = rows.filter(r => r.streak > 0);
  if (s.mode === "avail") rows = f.rows.filter(r => r.limit != null && r.limit < 100 || r.avail != null && r.avail < 10);
  const t = stable("fh", rows, [
    ["rank", "#", tdRank], ["code", "代號", tdCode], ["name", "名稱", tdName], ["close", "收盤價", tdNum("close", 2)], ["pct", "漲跌幅", tdPct("pct")],
    ["volume", "成交量", tdNum("volume")], ["fh", "外資持股%", tdNum("fh", 2)], ["d1", "1 日", ppt("d1")], ["d5", "5 日", ppt("d5")], ["d20", "20 日", ppt("d20")],
    ["streak", "連續", r => r.streak ? `<td class="${cls(r.streak)}">${r.streak > 0 ? "增" : "減"} ${Math.abs(r.streak)} 天</td>` : td("-")],
    ["avail", "尚可投資%", tdNum("avail", 2)], ["limit", "上限%", tdNum("limit", 0)],
  ], tsort.fh ? null : { k: m[2], dir: m[3] });
  const short = f.days < 21 ? `<p class="behind">歷史資料目前只有 ${f.days} 個交易日（${f.first} 起），20 日變化與「創區間新高」要累積到 21 天以上才會完整。</p>` : "";
  return `<h2 class="sec">外資持股比率（${f.date}）</h2><div class="sc opt">
    <nav class="optnav">${FH_MODES.map(([k, tt]) => btn("data-fhm", k, tt, s.mode === k)).join("")}</nav>${short}
    <p class="mute">依「${m[1]}」排序，取前 100 檔${s.mode === "avail" ? "（尚可投資比率低於 10% 或法令上限不是 100%）" : "（只列成交量 500 張以上的普通股）"}；變化單位為百分點。</p></div>
    <div class="sc">${t.html}<p class="fn">資料來源：證交所「外資及陸資投資持股統計」、櫃買中心「僑外資及陸資持股比例排行表」。證交所通常隔一個交易日才公布，所以這裡多半是前一個交易日的持股（收盤價、成交量為最新一天）。外資持股%＝全體外資及陸資持股÷發行股數；1／5／20 日為持股比率較 N 個交易日前的變化（百分點）。連續＝持股比率連續上升（下降）的交易日數。創區間新高＝高於近 ${f.days - 1} 個交易日的最高值（至少要有 ${f.min_hist} 天資料）。尚可投資%＝法令上限－目前持股，越低代表外資越接近買不下去。</p></div>`;
}
const BB_PURPOSE = s => /員工/.test(s) ? "轉讓員工" : /信用|股東權益/.test(s) ? "維護信用" : /註銷|銷除/.test(s) ? "註銷" : s ? esc(s.slice(0, 8)) : "-";
const bbPos = r => r.close == null || r.lo == null ? td("-") : r.close < r.lo ? `<td class="up">低於下限 ${num((r.lo / r.close - 1) * 100, 1)}%</td>`
  : r.close > r.hi ? `<td class="down">高於上限 ${num((r.close / r.hi - 1) * 100, 1)}%</td>` : `<td>區間內（距下限 ${num((r.close / r.lo - 1) * 100, 1)}%）</td>`;
function ndBuyback() {
  const b = need("buyback", ["bb"]);
  if (!b) return '<div class="empty">載入中…</div>';
  if (b.error) return '<div class="empty">庫藏股資料尚未產生，之後排程會自動補上。</div>';
  const act = ndState.bbv === "active";
  const rows = (act ? b.active : b.ended).map(r => ({ ...r, _cls: r.new ? "td0" : "", rate: r.qty && r.bought != null ? r.bought / r.qty * 100 : null,
    dd: act ? r.announced || r.start : (r.done || {}).d || r.end }));
  const cols = act ? [
    ["dd", "公告日", r => td(r.dd ? md(r.dd) : "-")], ["code", "代號", tdCode], ["name", "名稱", tdName], ["purpose", "目的", r => td(BB_PURPOSE(r.purpose))],
    ["end", "預定期間", r => td(`${md(r.start)}～${md(r.end)}`)], ["qty", "預定張數", tdNum("qty")], ["ratio", "占股本%", tdNum("ratio", 2)],
    ["lo", "價格區間", r => td(r.lo == null ? "-" : `${num(r.lo, r.lo % 1 ? 2 : 0)}～${num(r.hi, r.hi % 1 ? 2 : 0)}`)],
    ["close", "收盤價", tdNum("close", 2)], ["pos", "收盤 vs 區間", bbPos], ["bought", "已買回(張)", r => td(r.bought == null ? '<span class="mute2">未公告</span>' : num(r.bought))],
  ] : [
    ["dd", "結束公告", r => td(r.dd ? md(r.dd) : "-")], ["code", "代號", tdCode], ["name", "名稱", tdName], ["purpose", "目的", r => td(BB_PURPOSE(r.purpose))],
    ["qty", "預定張數", tdNum("qty")], ["bought", "實際買回", tdNum("bought")], ["rate", "執行率", r => td(r.rate == null ? "-" : num(r.rate, 0) + "%")],
    ["avg", "買回均價", r => td(r.done?.avg == null ? "-" : num(r.done.avg, 2))], ["close", "收盤價", tdNum("close", 2)],
    ["reason", "未完成原因", r => `<td class="lft">${r.done?.reason ? esc(r.done.reason.slice(0, 40)) + (r.done.reason.length > 40 ? "…" : "") : r.done ? "-" : '<span class="mute2">期滿未公告</span>'}</td>`],
  ];
  const t = stable(act ? "bba" : "bbe", rows, cols, { k: "dd", dir: -1 }, 300);
  return `<h2 class="sec">庫藏股買回（${b.date}）</h2><div class="sc opt">
    <nav class="optnav">${btn("data-bbv", "active", `進行中（${b.active.length}）`, act)}${btn("data-bbv", "ended", `最近結束（${b.ended.length}）`, !act)}</nav>
    <p class="mute">${act ? `底色為 ${b.new_days} 天內的新公告。` : `列出最近 ${b.done_days} 天內結束的計畫。`}</p></div>
    <div class="sc">${t.html}<p class="fn">資料來源：證交所、櫃買中心每日重大訊息中的庫藏股公告（董事會決議買回、買回達 3 億元或 2%、執行完畢）。目前從 ${b.since} 起累積，之前公告、仍在進行中的計畫只有在發布執行完畢時才會出現。已買回只有公司公告時才知道（買回達 3 億元或 2%、執行完畢），不是每天的實際進度。收盤低於價格區間下限時，公司通常會繼續買回；高於上限時暫停買回。</p></div>`;
}
const LIGHT_C = { "紅": "#d93025", "黃紅": "#f08c00", "綠": "#2b9348", "黃藍": "#4fa3d1", "藍": "#1f5fbf" };
const dot = l => `<span class="lt"><span class="ldot" style="background:${LIGHT_C[l] || "#999"}"></span>${l}</span>`;
function ndMacro() {
  const m = need("macro", ["trend"]);
  if (!m) return '<div class="empty">載入中…</div>';
  if (m.error) return '<div class="empty">景氣指標尚未產生，之後排程會自動補上。</div>';
  const by = {};
  m.signal.forEach((r, i) => by[r.ym] = { ...by[r.ym], ...r, lead_d: i ? r.lead - m.signal[i - 1].lead : null });
  m.pmi.forEach(r => by[r.ym] = { ...by[r.ym], ...r });
  m.orders.forEach(r => by[r.ym] = { ...by[r.ym], ym: r.ym, usd: r.usd, yoy: r.yoy });
  const months = Object.keys(by).sort().reverse().slice(0, 13);
  const s = m.signal.at(-1), p = m.pmi.at(-1), o = m.orders.at(-1), s1 = m.signal.at(-2), p1 = m.pmi.at(-2);
  const leadUp = m.signal.slice(-4).every((r, i, a) => !i || r.lead > a[i - 1].lead), leadDn = m.signal.slice(-4).every((r, i, a) => !i || r.lead < a[i - 1].lead);
  const cards = `<div class="cards mac">
    <div><h3>景氣對策信號（${s.ym}）</h3><p class="bd">${dot(s.light)} ${s.score} 分</p><p class="mute">上月 ${s1.light} ${s1.score} 分</p></div>
    <div><h3>領先指標（不含趨勢）</h3><p class="bd ${cls(s.lead - s1.lead)}">${num(s.lead, 2)}</p><p class="mute">${leadUp ? "連續 3 個月上升" : leadDn ? "連續 3 個月下降" : `較上月 ${sg(s.lead - s1.lead, 2)}`}</p></div>
    <div><h3>製造業 PMI（${p.ym}）</h3><p class="bd ${p.pmi >= 50 ? "up" : "down"}">${num(p.pmi, 1)}</p><p class="mute">${p.pmi >= 50 ? "擴張" : "緊縮"}・上月 ${num(p1.pmi, 1)}・NMI ${p.nmi == null ? "-" : num(p.nmi, 1)}</p></div>
    <div><h3>外銷訂單（${o.ym}）</h3><p class="bd">${num(o.usd, 1)} 億美元</p><p class="mute">年增 <span class="${cls(o.yoy)}">${sg(o.yoy, 2)}%</span></p></div></div>`;
  const body = months.map(k => { const r = by[k]; return `<tr><td class="name">${k}</td><td>${r.light ? dot(r.light) : "-"}</td><td>${r.score ?? "-"}</td>` +
    `<td>${r.lead == null ? "-" : num(r.lead, 2)}</td><td class="${cls(r.lead_d)}">${r.lead_d == null ? "-" : sg(r.lead_d, 2)}</td><td>${r.coin == null ? "-" : num(r.coin, 2)}</td>` +
    `<td class="${r.pmi == null ? "" : r.pmi >= 50 ? "up" : "down"}">${r.pmi == null ? "-" : num(r.pmi, 1)}</td><td>${r.nmi == null ? "-" : num(r.nmi, 1)}</td>` +
    `<td>${r.usd == null ? "-" : num(r.usd, 1)}</td><td class="${cls(r.yoy)}">${r.yoy == null ? "-" : sg(r.yoy, 2) + "%"}</td></tr>`; }).join("");
  return `<h2 class="sec">景氣指標（每月）</h2>${cards}<div class="sc"><table class="ft mac"><thead><tr><th>月份</th><th>燈號</th><th>分數</th><th>領先指標</th><th>月變化</th><th>同時指標</th><th>PMI</th><th>NMI</th><th>外銷訂單(億美元)</th><th>年增率</th></tr></thead><tbody>${body}</tbody></table>
    <p class="fn">資料來源：國家發展委員會「景氣指標及燈號」「臺灣採購經理人指數」、經濟部統計處「外銷訂單」（政府資料開放平臺）。景氣對策信號 9～16 分藍燈、17～22 黃藍燈、23～31 綠燈、32～37 黃紅燈、38～45 紅燈；國發會約每月 27 日公布上個月。領先、同時指標用「不含趨勢指數」（100 為長期趨勢），領先指標連續上升通常代表未來景氣轉好。PMI、NMI 50 以上為擴張，中經院約每月 1 日公布。外銷訂單約每月 20 日公布。三項資料公布日不同，所以最新月份不一定一樣；國發會每月會回溯修正歷史數字。手機版可左右滑動表格。</p></div>`;
}

// ---- 可轉債（事件 → 可轉債，data/cb.json） ----
const CB_MODES = [["new", "新發行"], ["conv", "近期轉換／買回"], ["itm", "價內＋稀釋"], ["all", "全部"]];
const cbState = { mode: "new" };
function ndCb() {
  const c = need("cb", ["cb"]);
  if (!c) return '<div class="empty">載入中…</div>';
  if (c.error) return '<div class="empty">可轉債資料尚未產生，之後排程會自動補上。</div>';
  const s = cbState;
  let rows = c.rows.map(r => ({ ...r, _cls: r.soon ? "past" : r.new ? "td0" : "" }));
  const def = { new: { k: "issue_d", dir: -1 }, conv: { k: "chg_d", dir: -1 }, itm: { k: "dil", dir: -1 }, all: { k: "out", dir: -1 } }[s.mode];
  if (s.mode === "new") rows = rows.filter(r => r.new || r.soon);
  if (s.mode === "conv") rows = rows.filter(r => r.recent || (r.d_out != null && r.d_out < 0));
  if (s.mode === "itm") rows = rows.filter(r => r.prem != null && r.prem > 0 && r.out > 0);
  const t = stable("cb", rows, [
    ["cb", "債券", r => `<td class="name">${esc(r.short)}<span class="mute2"> ${r.cb}</span></td>`], ["code", "代號", tdCode], ["name", "標的", tdName],
    ["close", "收盤價", tdNum("close", 2)], ["conv_px", "轉換價*", tdNum("conv_px", 2)],
    ["prem", "價內外*", r => r.prem == null ? td("-") : `<td class="${cls(r.prem)}">${sg(r.prem, 1)}%</td>`],
    ["issue_d", "發行日", r => td(r.issue_d ? (r.soon ? `<span class="mute2">${md(r.issue_d)} 將發行</span>` : r.issue_d.slice(2).replace(/-/g, "/")) : "-")],
    ["issue", "發行(億)", tdNum("issue", 2)], ["out", "餘額(億)", tdNum("out", 2)],
    ["done_pct", "已轉換／買回", r => td(r.done_pct == null ? "-" : num(r.done_pct, 1) + "%")],
    ["d_out", `餘額變化(${c.hist_days}日)`, r => r.d_out == null || !r.d_out ? td(r.d_out === 0 ? "0" : "-") : `<td class="${cls(r.d_out)}">${sg(r.d_out, 2)}</td>`],
    ["dil", "可換股占股本*", r => td(r.dil == null ? "-" : num(r.dil, 2) + "%")],
    ["chg_d", "最近變動", r => `<td class="lft">${r.chg_d && r.chg && r.chg !== "發行" ? `${md(r.chg_d)} ${esc(r.chg)}` : "-"}</td>`],
    ["conv_to", "轉換截止", r => td(r.conv_to ? r.conv_to.slice(2).replace(/-/g, "/") : "-")],
    ["put_d", "賣回日", r => td(r.put_d ? r.put_d.slice(2).replace(/-/g, "/") + (r.put_px ? `<span class="mute2"> ${num(r.put_px, 2)}</span>` : "") : "-")],
  ], tsort.cb ? null : def, 300);
  const note = { new: `近 ${c.new_days} 天發行（底色）與即將發行（灰字）的轉換債。`, conv: `最近 ${c.recent_days} 天公告餘額變動（轉換、買回、賣回），或近 ${c.hist_days} 個交易日餘額減少的轉換債。`,
    itm: "收盤價高於轉換價（價內）且還有餘額：持有人轉換成股票賣出有利，可能增加股票供給；依「可換股占股本」排序。", all: "所有標的為上市櫃股票的國內轉換債，依餘額排序。" }[s.mode];
  return `<h2 class="sec">可轉債（${c.date}）</h2><div class="sc opt">
    <nav class="optnav">${CB_MODES.map(([k, tt]) => btn("data-cbm", k, tt, s.mode === k)).join("")}</nav>
    <p class="mute">${note}共 ${t.n} 檔。</p></div>
    <div class="sc">${t.html}<p class="fn">資料來源：櫃買中心「轉(交)換債發行資料」（每日）。餘額變化為今天餘額減 ${c.since} 的餘額（億元，負數＝被轉換成股票、公司買回或投資人賣回），快取從 ${c.since} 開始累積。已轉換／買回＝1－目前餘額÷發行總額。*轉換價只有「發行時」的價格，之後除權息、增資會依公式調降，所以價內外與可換股占股本都是估算（實際轉換價通常更低，價內程度會被低估）。可換股占股本＝目前餘額÷轉換價÷已發行股數，代表剩下的可轉債全部轉換時會增加多少股數。</p></div>`;
}

// ---- 股票期貨（期權 → 股票期貨，data/sfut.json） ----
const SF_MODES = [["arb", "期現套利觀察"], ["pos", "正價差"], ["neg", "逆價差"], ["div", "除息標的"], ["oiu", "未平倉增加"], ["oid", "未平倉減少"], ["vol", "成交量／期現比"], ["cal", "近遠月價差"]];
const SF_LIQ = [[0, "全部"], [100, "期貨成交 ≥100 張"], [1000, "≥1,000 張"]];
const sfState = { mode: "arb", liq: 100, per: "d1" };
const arbSide = r => r.arb > 0 ? "正價差：買現貨、賣期貨" : "逆價差：融券賣現貨、買期貨";
// 套利判斷說明（盤前速覽與股票期貨分頁共用）
const arbRule = a => a ? `判斷方式：期貨用收盤時的最後最佳買價（正價差，賣期貨）或賣價（逆價差，買期貨），對現貨收盤價算「可成交價差」，再扣掉估計成本：現股手續費 ${a.stock_fee}%×2（未打折）、證交稅 ${a.tax_stock}%（ETF ${a.tax_etf}%）、期交稅 ${a.fut_tax}%×2；正價差另加買現股的資金成本（年利率 ${a.funding}%×到期天數），逆價差另加融券手續費 ${a.short_fee}%（借券費、融券是否暫停都沒算）。只看近月成交 ${a.min_fut} 張以上、現貨成交 ${a.min_spot} 張以上、期貨買賣價差不超過股價 ${a.max_spread}%、現貨漲跌幅未達 ${a.limit}% 的標的。` : "";
const ARB_WARN = "注意：現貨 13:30 收盤、期貨 13:45 收盤，最後 15 分鐘大盤變動會讓價差看起來很大（期貨漲跌幅和現貨差很多時多半是這個原因），只出現 1 天的通常隔天就消失；連續多天的才比較可能是真的價差，但也常和除權、減資、現增、停止融券等事件有關。這是收盤後的粗估，開盤後價格會變，請自行確認實際報價與成本，不構成投資建議。";
function ndSfut() {
  const f = need("sfut", ["sf"]);
  if (!f) return '<div class="empty">載入中…</div>';
  if (f.error) return '<div class="empty">股票期貨資料尚未產生，之後排程會自動補上。</div>';
  const s = sfState, per = s.per, perN = per === "d1" ? "1 日" : "5 日";
  let rows = f.rows.filter(r => s.mode === "div" ? r.cash : s.mode === "arb" ? r.arb : r.vol >= s.liq);
  if (s.mode === "pos") rows = rows.filter(r => r.basis > 0);
  if (s.mode === "neg") rows = rows.filter(r => r.basis < 0);
  if (s.mode === "cal") rows = rows.filter(r => r.cal != null);
  if (s.mode === "oiu") rows = rows.filter(r => r[per] > 0);
  if (s.mode === "oid") rows = rows.filter(r => r[per] < 0);
  rows = rows.map(r => ({ ...r, _k: r.arb ? r.arb_days * 100 + r.edge : null, _cls: r.arb_days >= 2 ? "td0" : "", oip: r[per] != null && r.oi - r[per] ? r[per] / (r.oi - r[per]) * 100 : null }));
  const base = [["rank", "#", tdRank], ["code", "代號", tdCode], ["name", "名稱", tdName], ["close", "現貨收盤", tdNum("close", 2)], ["pct", "漲跌幅", tdPct("pct")]];
  const fut = ["fpx", "期貨近月", r => td(`${num(r.fpx, 2)}<span class="mute2"> ${r.fut}</span>`)];
  const basis = [["basis", "價差", tdSg("basis", 2)], ["bpct", "價差%", tdPct("bpct")]];
  const oiC = ["oi", "未平倉(張)", tdNum("oi")], volC = ["vol", "期貨成交(張)", tdNum("vol")];
  const cols = {
    arb: [["arb", "方向", r => `<td class="lft ${r.arb > 0 ? "up" : "down"}">${arbSide(r)}</td>`], ["arb_days", "連續", r => td(r.arb_days + " 天")],
      ["fpct", "期貨漲跌", tdPct("fpct")], ["bid", "期貨買／賣", r => td(`${num(r.bid, 2)}／${num(r.ask, 2)}<span class="mute2"> ${r.fut}</span>`)],
      ["gap", "可成交價差", tdPct("gap")], ["cost", "估計成本", r => td(num(r.cost, 2) + "%")], ["_k", "扣成本後", r => td(`<b>+${num(r.edge, 2)}%</b>`)],
      ["ca", "事件", r => `<td class="lft">${r.ca ? esc(r.ca) : "-"}</td>`]],
    pos: [fut, ["fpct", "期貨漲跌", tdPct("fpct")], ...basis, ["nvol", "近月量(口)", tdNum("nvol")], oiC, volC],
    div: [["ex_d", "除息日", r => td(md(r.ex_d))], ["cash", "現金股利", r => td(num(r.cash, r.cash < 1 ? 3 : 2))],
      ["cadj", "契約調整", r => td(r.cadj ? "已公告" : '未見公告')], fut, ...basis,
      ["apct", "扣息後價差%", r => r.apct == null ? td("-") : `<td class="${cls(r.apct)}">${sg(r.apct, 2)}%</td>`], volC],
    oiu: [fut, ["fpct", "期貨漲跌", tdPct("fpct")], oiC, [per, `${perN}增減`, tdSg(per, 0)], ["oip", "增減%", r => r.oip == null ? td("-") : `<td class="${cls(r.oip)}">${sg(r.oip, 1)}%</td>`],
      [per === "d1" ? "d5" : "d1", per === "d1" ? "5 日增減" : "1 日增減", tdSg(per === "d1" ? "d5" : "d1", 0)], volC, ["bpct", "價差%", tdPct("bpct")]],
    vol: [volC, ["nt", "其中夜盤", tdNum("nt")], ["volume", "現貨成交(張)", tdNum("volume")], ["vs", "期現比", r => td(r.vs == null ? "-" : num(r.vs, 1) + "%")], oiC, fut, ["bpct", "價差%", tdPct("bpct")]],
    cal: [fut, ["npx", "次月", r => td(`${num(r.npx, 2)}<span class="mute2"> ${r.next.slice(4)}月</span>`)], ["cal", "遠近價差", tdSg("cal", 2)], ["cpct", "占股價", tdPct("cpct")],
      ["nvol", "近月量(口)", tdNum("nvol")], ["nvol2", "次月量(口)", tdNum("nvol2")], ["noi2", "次月未平倉(口)", tdNum("noi2")]],
  };
  cols.neg = cols.pos; cols.oid = cols.oiu;
  const def = { arb: { k: "_k", dir: -1 }, pos: { k: "bpct", dir: -1 }, neg: { k: "bpct", dir: 1 }, div: { k: "ex_d", dir: 1 }, oiu: { k: per, dir: -1 }, oid: { k: per, dir: 1 }, vol: { k: "vol", dir: -1 }, cal: { k: "cpct", dir: -1 } }[s.mode];
  const t = stable("sf", rows, [...base, ...cols[s.mode]], tsort.sf ? null : def);
  const note = {
    arb: `用 ${f.date} 收盤估算，扣除交易成本後期貨與現貨仍有價差的標的；底色＝連續 2 天以上同方向。`,
    pos: "期貨近月價格高於現貨收盤（正價差），依價差占股價排序。", neg: "期貨近月價格低於現貨收盤（逆價差），依價差占股價排序。",
    div: `除息日在今天之後、近月到期（${md(f.exp)}）之前的標的。期交所遇現金股利會調整股票期貨契約（除息日起多單每口加、空單每口減「股利×每口股數」的權益數），所以「已公告」的標的期貨價格不需要預先扣股利；只有沒有調整公告的才另算扣息後價差。`,
    oiu: `所有月份未平倉合計（一般型、小型都換算成張）比 ${per === "d1" ? f.prev : f.prev5} 增加。`, oid: `所有月份未平倉合計比 ${per === "d1" ? f.prev : f.prev5} 減少。`,
    vol: `所有月份、日盤＋夜盤成交量合計（換算成張；期交所把前一晚 15:00～隔天 05:00 的夜盤記在隔天，所以含 ${f.prev ? md(f.prev) + " " : "前一個交易日"}晚上的夜盤），期現比＝期貨成交張數÷現貨成交張數。目前只有少數股票期貨有夜盤。`, cal: "次月結算價減近月結算價；正數代表遠月較貴（一般情況），負數代表遠月較便宜。",
  }[s.mode];
  const oiNav = s.mode === "oiu" || s.mode === "oid" ? `<nav class="optnav">${[["d1", "1 日"], ["d5", "5 日"]].map(([k, tt]) => btn("data-sfp", k, tt, per === k, k === "d5" && !f.prev5)).join("")}</nav>` : "";
  const liqNav = s.mode === "div" || s.mode === "arb" ? "" : `<nav class="optnav">${SF_LIQ.map(([k, tt]) => btn("data-sfl", k, tt, s.liq === k)).join("")}</nav>`;
  return `<h2 class="sec">股票期貨（${f.date}）</h2><div class="sc opt">
    <nav class="optnav">${SF_MODES.map(([k, tt]) => btn("data-sfm", k, tt, s.mode === k)).join("")}</nav>${oiNav}${liqNav}
    <p class="mute">${note}共 ${t.n} 檔${t.n > 100 ? "，列前 100 檔" : ""}。近月 ${f.near.slice(0, 4)}/${f.near.slice(4)}（${md(f.exp)} 到期）。</p></div>
    <div class="sc">${t.html}${s.mode === "arb" ? `<p class="fn">${arbRule(f.arb_rule)}${ARB_WARN}</p>` : ""}<p class="fn">資料來源：期交所「每日期貨行情」「股票期貨、選擇權商品標的」「契約調整一覽」；現貨收盤價與成交量來自證交所、櫃買中心。期貨價格用近月「結算價」（沒有就用收盤價），價差＝期貨－現貨收盤價。注意：股票期貨 13:45 收盤、現貨 13:30 收盤，差 15 分鐘的行情變化也會算進價差；成交量少的契約結算價可能是期交所推算的理論價，價差參考性低，可用上方門檻篩掉。同一檔股票有一般型（2,000 股）、小型（100 股）等多個契約時，價格取近月成交量最多的那個，成交量與未平倉合計後換算成張。期交所沒有公布個股期貨的三大法人買賣，無法區分是誰在建倉。</p></div>`;
}

// 資金面（央行 M1B／M2 年增率、外匯存底），接在景氣指標下方
function ndMoney() {
  const m = store.macro;
  if (!m || m.error || !m.money || !m.fx) return "";
  const mo = m.money, fx = m.fx, a = mo.at(-1), f = fx.at(-1), f1 = fx.at(-2);
  // 最近一次交叉：M1B 年增率由下往上穿過 M2＝黃金交叉，反之死亡交叉
  let cross = null;
  for (let i = mo.length - 1; i > 0; i--) {
    const d0 = mo[i].m1b - mo[i].m2, d1 = mo[i - 1].m1b - mo[i - 1].m2;
    if ((d0 > 0) !== (d1 > 0)) { cross = { ym: mo[i].ym, gold: d0 > 0 }; break; }
  }
  const gap = a.m1b - a.m2;
  const fxBy = Object.fromEntries(fx.map((r, i) => [r.ym, { ...r, d: i ? r.usd - fx[i - 1].usd : null }]));
  const mBy = Object.fromEntries(mo.map(r => [r.ym, r]));
  const months = [...new Set([...mo.map(r => r.ym), ...fx.map(r => r.ym)])].sort().reverse().slice(0, 13);
  const cards = `<div class="cards mac">
    <div><h3>M1B 年增率（${a.ym}）</h3><p class="bd">${num(a.m1b, 2)}%</p><p class="mute">M2 ${num(a.m2, 2)}%・差 <span class="${cls(gap)}">${sg(gap, 2)}</span> 個百分點</p></div>
    <div><h3>M1B／M2 交叉</h3><p class="bd ${cross ? (cross.gold ? "up" : "down") : ""}">${gap > 0 ? "M1B 在上" : "M1B 在下"}</p><p class="mute">${cross ? `最近一次${cross.gold ? "黃金交叉" : "死亡交叉"}：${cross.ym}` : "近 3 年沒有交叉"}</p></div>
    <div><h3>外匯存底（${f.ym}）</h3><p class="bd">${num(f.usd * 10, 1)} 億美元</p><p class="mute">較上月 <span class="${cls(f.usd - f1.usd)}">${sg((f.usd - f1.usd) * 10, 1)}</span> 億美元</p></div></div>`;
  const body = months.map(k => { const r = mBy[k] || {}, x = fxBy[k] || {}, g = r.m1b == null ? null : r.m1b - r.m2;
    return `<tr><td class="name">${k}</td><td>${r.m1b == null ? "-" : num(r.m1b, 2) + "%"}</td><td>${r.m2 == null ? "-" : num(r.m2, 2) + "%"}</td>` +
      `<td class="${cls(g)}">${g == null ? "-" : sg(g, 2)}</td><td>${x.usd == null ? "-" : num(x.usd * 10, 1)}</td><td class="${cls(x.d)}">${x.d == null ? "-" : sg(x.d * 10, 1)}</td></tr>`; }).join("");
  return `<h2 class="sec">資金面（中央銀行，每月）</h2>${cards}<div class="sc"><table class="ft mac"><thead><tr><th>月份</th><th>M1B 年增率</th><th>M2 年增率</th><th>M1B－M2</th><th>外匯存底(億美元)</th><th>月變化</th></tr></thead><tbody>${body}</tbody></table>
    <p class="fn">資料來源：中央銀行「貨幣總計數」（日平均數，年增率由央行公布）、「外匯存底」（月底數），皆取自政府資料開放平臺。M1B＝通貨淨額＋活期性存款（可隨時動用的錢）；M2＝M1B＋定期性存款等。M1B 年增率高於 M2 代表資金從定存轉向活存、較可能流入股市（常稱「資金行情」），由下往上穿過為黃金交叉、反之為死亡交叉；這是常見的觀察方式，不保證股市方向。貨幣總計數約每月 25 日公布上個月，外匯存底約每月 5 日公布。</p></div>`;
}

// ---- 借券賣出（data/sbl.json） ----
const SBL_MODES = [["sell", "當日借券賣出", "sell", -1], ["d1", "餘額增加（當日）", "d1", -1], ["d5", "餘額增加（5 日）", "d5", -1], ["d5r", "餘額減少（5 日）", "d5", 1], ["ratio", "占成交量", "sell_ratio", -1]];
const sblState = { mode: "sell", kind: "stock" };
function renderSbl() {
  const sb = need("sbl", ["sbl"]);
  if (!sb) return '<div class="empty">載入中…</div>';
  if (sb.error) return '<div class="empty">借券賣出資料尚未產生，之後排程會自動補上。</div>';
  const s = sblState, m = SBL_MODES.find(x => x[0] === s.mode);
  const rows = sb.rows.filter(r => kindOk(r, s.kind) && (s.mode !== "ratio" || r.volume >= 1000));
  const t = stable("sbl", rows, [
    ["rank", "#", tdRank], ["code", "代號", tdCode], ["name", "名稱", tdName], ["close", "收盤價", tdNum("close", 2)], ["pct", "漲跌幅", tdPct("pct")],
    ["volume", "成交量", tdNum("volume")], ["sell", "借券賣出", tdNum("sell")], ["ret", "還券", tdNum("ret")], ["bal", "借券賣出餘額", tdNum("bal")],
    ["d1", "當日增減", tdSg("d1")], ["d5", "5 日增減", tdSg("d5")], ["sell_ratio", "占成交量", r => td(r.sell_ratio == null ? "-" : num(r.sell_ratio, 1) + "%")],
    ["short", "融券餘額", tdNum("short")], ["fi", "外資當日", tdSg("fi")],
  ], tsort.sbl ? null : { k: m[2], dir: m[3] });
  return `<h2 class="sec">借券賣出（${sb.date}）</h2><div class="sc opt">
    <nav class="optnav">${SBL_MODES.map(([k, tt]) => btn("data-bm", k, tt, s.mode === k)).join("")}</nav>
    <nav class="optnav">${kindBtns("data-bk", s.kind)}</nav>
    <p class="mute">依「${m[1]}」排序，取前 100 檔${s.mode === "ratio" ? "（只列成交量 1,000 張以上）" : ""}；單位：張。</p></div>
    <div class="sc">${t.html}<p class="fn">資料來源：證交所、櫃買中心「融券借券賣出餘額」。借券賣出是借股票來賣（多為法人避險或放空），餘額增加代表放空部位變多；還券代表回補。5 日增減＝今天餘額－${sb.dates.length >= 6 ? sb.dates[5] : "5 個交易日前"} 餘額。占成交量＝當日借券賣出÷當日成交量。外資當日為三大法人買賣超（張）。借券賣出餘額約晚上 9 點後公布。</p></div>`;
}

// ---- 融資融券（data/margin.json） ----
const MGN_MODES = [["d1", "融資增加（當日）", "fin_d1", -1], ["d1r", "融資減少（當日）", "fin_d1", 1], ["d5", "融資增加（5 日）", "fin_d5", -1], ["d5r", "融資減少（5 日）", "fin_d5", 1],
  ["use", "融資使用率", "fin_use", -1], ["sd1", "融券增加（當日）", "short_d1", -1], ["ratio", "券資比", "ratio", -1]];
const mgnState = { mode: "d1", kind: "stock" };
function renderMgn() {
  const mg = need("margin", ["mgn"]);
  if (!mg) return '<div class="empty">載入中…</div>';
  if (mg.error) return '<div class="empty">融資融券資料尚未產生，之後排程會自動補上。</div>';
  const s = mgnState, m = MGN_MODES.find(x => x[0] === s.mode);
  // 券資比、使用率只看有一定規模的（融資至少 1,000 張），避免冷門股的極端比例
  const rows = mg.rows.filter(r => kindOk(r, s.kind) && (!["ratio", "use"].includes(s.mode) || r.fin >= 1000));
  const t = stable("mgn", rows, [
    ["rank", "#", tdRank], ["code", "代號", tdCode], ["name", "名稱", tdName], ["close", "收盤價", tdNum("close", 2)], ["pct", "漲跌幅", tdPct("pct")],
    ["volume", "成交量", tdNum("volume")], ["fin", "融資餘額", tdNum("fin")], ["fin_d1", "融資增減", tdSg("fin_d1")], ["fin_d5", "融資 5 日", tdSg("fin_d5")],
    ["fin_use", "融資使用率", r => td(r.fin_use == null ? "-" : num(r.fin_use, 2) + "%")], ["short", "融券餘額", tdNum("short")], ["short_d1", "融券增減", tdSg("short_d1")],
    ["ratio", "券資比", r => td(r.ratio == null ? "-" : num(r.ratio, 2) + "%")], ["fi", "外資當日", tdSg("fi")],
  ], tsort.mgn ? null : { k: m[2], dir: m[3] });
  return `<h2 class="sec">融資融券（${mg.date}）</h2><div class="sc opt">
    <nav class="optnav">${MGN_MODES.map(([k, tt]) => btn("data-mm", k, tt, s.mode === k)).join("")}</nav>
    <nav class="optnav">${kindBtns("data-mk", s.kind)}</nav>
    <p class="mute">依「${m[1]}」排序，取前 100 檔${["ratio", "use"].includes(s.mode) ? "（只列融資餘額 1,000 張以上）" : ""}；單位：張。</p></div>
    <div class="sc">${t.html}<p class="fn">資料來源：證交所「融資融券彙總」、櫃買中心「上櫃股票融資融券餘額」。融資是散戶借錢買股，餘額增加代表槓桿買盤變多；股價跌、融資卻增加，常被視為籌碼較亂。融券是借股票來賣（放空），券資比＝融券餘額÷融資餘額，偏高時有軋空的可能。融資使用率＝融資餘額÷融資限額。5 日＝今天餘額－${mg.dates.length >= 6 ? mg.dates[5] : "5 個交易日前"} 餘額。外資當日為三大法人買賣超（張）。約晚上 9 點公布。</p></div>`;
}

// ---- 大戶持股（data/holders.json，集保每週） ----
const BIG_MODES = [["up", "千張大戶增加", "d1000", -1, true], ["down", "千張大戶減少", "d1000", 1, true], ["conc", "股東人數減少", "dpeople", 1, true], ["high", "千張大戶比例", "r1000", -1, false]];
const bigState = { mode: null, kind: "stock" };
function renderBig() {
  const h = need("holders", ["big"]);
  if (!h) return '<div class="empty">載入中…</div>';
  if (h.error) return '<div class="empty">大戶持股資料尚未產生，之後排程會自動補上。</div>';
  const s = bigState, one = !h.prev;
  if (!s.mode) s.mode = one ? "high" : "up";
  const m = BIG_MODES.find(x => x[0] === s.mode);
  const rows = h.rows.filter(r => kindOk(r, s.kind) && r.volume >= 100 && (!m[4] || r[m[2]] != null));
  const pp = k => r => r[k] == null ? td("-") : `<td class="${cls(r[k])}">${sg(r[k], 2)}</td>`;
  const t = stable("big", rows, [
    ["rank", "#", tdRank], ["code", "代號", tdCode], ["name", "名稱", tdName], ["close", "收盤價", tdNum("close", 2)], ["wk_pct", "週漲跌幅", tdPct("wk_pct")],
    ["r1000", "千張大戶%", r => td(num(r.r1000, 2))], ["d1000", "週增減", pp("d1000")], ["d1000_4w", "4 週增減", pp("d1000_4w")],
    ["r400", "400 張以上%", r => td(num(r.r400, 2))], ["d400", "週增減", pp("d400")], ["people", "股東人數", tdNum("people")], ["dpeople", "人數週增減", tdPct("dpeople")],
  ], tsort.big ? null : { k: m[2], dir: m[3] });
  const first = one ? `<p class="behind">目前只有 ${h.date} 這一週。集保每週公布一次且只提供最新一週，週增減要等下一週資料出來後才算得出來（4 週增減要累積 5 週）。</p>` : "";
  return `<h2 class="sec">大戶持股（集保 ${h.date}${h.prev ? `，比較 ${h.prev}` : ""}）</h2><div class="sc opt">${first}
    <nav class="optnav">${BIG_MODES.map(([k, tt, , , needPrev]) => btn("data-gm", k, tt, s.mode === k, needPrev && one)).join("")}</nav>
    <nav class="optnav">${kindBtns("data-gk", s.kind)}</nav>
    <p class="mute">依「${m[1]}」排序，取前 100 檔；只列成交量 100 張以上。增減單位為百分點。</p></div>
    <div class="sc">${t.html}<p class="fn">資料來源：集保結算所「集保戶股權分散表」（每週最後一個交易日的持股，通常週五晚間或週六公布）。千張大戶＝單一集保戶持有 1,000 張（1,000,001 股）以上；400 張以上＝400,001 股以上。週漲跌幅為兩次集保資料日之間的還原股價漲跌。大戶比例上升、股東人數減少，通常解讀為籌碼集中；集保戶包含法人、信託與券商保管帳戶，不等於自然人大戶。</p></div>`;
}
// ---- 趨勢（data/trend.json）：每張圖一個量、一條 Y 軸，日期對齊；點或滑過任一張，所有圖同一天一起標示 ----
const trState = { days: 60, sel: null };
const TR_CHARTS = [
  { k: "index", t: "加權指數", type: "line", f: v => num(v, 2) },
  { k: "fi", t: "外資現貨買賣超（上市，億元）", type: "bar", f: v => sg(v, 2) + " 億" },
  { k: "fi_oi", t: "外資台指期淨未平倉（口）", type: "line", f: v => sg(v) + " 口", zero: true },
  { k: "adl", t: "騰落線（上市＋上櫃，漲家數－跌家數累計）", type: "line", f: v => sg(v), sub: r => r.up == null ? "" : `漲 ${num(r.up)}・跌 ${num(r.down)}` },
  { k: "fin_amt", t: "融資餘額（上市＋上櫃，億元）", type: "line", f: v => num(v, 2) + " 億" },
  { k: "pc_oi", t: "選擇權 P/C 比（未平倉，%）", type: "line", f: v => num(v, 2) + "%" },
];
// 台指 VIX 與 20 日歷史波動率：單位都是年化 %，可以共用一條 Y 軸
const VIX_CHART = { k: ["vix", "hv20"], t: "台指 VIX vs 20 日歷史波動率（年化 %）", type: "line", names: ["VIX", "歷史波動率"], colors: ["var(--call)", "var(--put)"], f: v => num(v, 2) + "%" };
// 散戶多空比走勢圖放在台指期頁（散戶多空比的表格也在那裡），不在走勢對照重複
const RETAIL_CHART = { k: ["MTX", "TMF"], t: "散戶多空比走勢（%）", type: "line", names: ["小台", "微台"], colors: ["var(--call)", "var(--put)"], f: v => sg(v, 2) + "%", zero: true };
function niceTicks(lo, hi) {
  if (lo === hi) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / 3, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw);
  const a = Math.floor(lo / step) * step, out = [];
  for (let v = a; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
  if (out.at(-1) < hi) out.push(out.at(-1) + step);
  return out;
}
const compact = v => Math.abs(v) >= 1e5 ? num(v / 1e4, 0) + "萬" : num(v, Math.abs(v) < 10 && v % 1 ? 1 : 0);
function trChart(c, rows, W, ci) {
  const keys = Array.isArray(c.k) ? c.k : [c.k], H = 150, L = 50, R = 10, T = 10, B = 22, pw = W - L - R, ph = H - T - B;
  const vals = rows.flatMap(r => keys.map(k => r[k])).filter(v => v != null);
  if (!vals.length) return `<div class="tc"><h3>${c.t}</h3><p class="mute">尚無資料</p></div>`;
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (c.type === "bar" || c.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const ticks = niceTicks(lo, hi); lo = ticks[0]; hi = ticks.at(-1);
  const n = rows.length, bw = pw / n, x = i => L + bw * (i + 0.5), y = v => T + ph - (v - lo) / (hi - lo) * ph;
  let g = ticks.map(v => `<line class="gd${v === 0 && lo < 0 ? " z" : ""}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="yl" x="${L - 6}" y="${y(v) + 4}">${compact(v)}</text>`).join("");
  const xi = [0, Math.floor((n - 1) / 2), n - 1];
  g += xi.map((i, j) => `<text class="xl" x="${x(i)}" y="${H - 6}" text-anchor="${["start", "middle", "end"][j]}">${md(rows[i].date)}</text>`).join("");
  let marks = "";
  if (c.type === "bar") {
    const w = Math.max(1, Math.min(24, bw - 2)), y0 = y(0);
    marks = rows.map((r, i) => {
      const v = r[keys[0]];
      if (v == null || v === 0) return "";
      const top = Math.min(y(v), y0), h = Math.max(1, Math.abs(y(v) - y0)), rr = Math.min(4, w / 2, h);
      // 4px 圓角在資料端、基線端是直角
      const x0 = x(i) - w / 2, x1 = x0 + w;
      const d = v > 0 ? `M${x0},${y0}V${top + rr}Q${x0},${top} ${x0 + rr},${top}H${x1 - rr}Q${x1},${top} ${x1},${top + rr}V${y0}Z`
        : `M${x0},${y0}V${top + h - rr}Q${x0},${top + h} ${x0 + rr},${top + h}H${x1 - rr}Q${x1},${top + h} ${x1},${top + h - rr}V${y0}Z`;
      return `<path class="${v > 0 ? "bu" : "bd2"}" d="${d}"/>`;
    }).join("");
  } else {
    marks = keys.map((k, si) => {
      let d = "", pen = false;
      rows.forEach((r, i) => { if (r[k] == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(r[k]).toFixed(1)}`; pen = true; });
      const last = rows.map((r, i) => [r[k], i]).filter(([v]) => v != null).at(-1);
      const col = c.colors ? c.colors[si] : "var(--accent)";
      return `<path class="ln" style="stroke:${col}" d="${d}"/>` + (last ? `<circle class="ed" cx="${x(last[1])}" cy="${y(last[0])}" r="4" style="fill:${col}"/>` : "");
    }).join("");
  }
  const legend = c.names ? `<span class="tlg">${c.names.map((nm, i) => `<span><i style="background:${c.colors[i]}"></i>${nm}</span>`).join("")}</span>` : "";
  return `<div class="tc" data-ci="${ci}"><h3>${c.t}${legend}</h3><p class="tv" data-tv="${ci}"></p>
    <svg class="tch" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-n="${n}" data-l="${L}" data-bw="${bw}" role="img" aria-label="${c.t}">${g}${marks}
    <line class="xh" data-xh="${ci}" x1="0" x2="0" y1="${T}" y2="${T + ph}" visibility="hidden"/><rect class="hit" x="${L}" y="0" width="${pw}" height="${H}"/></svg></div>`;
}
function trValue(c, r) {
  const keys = Array.isArray(c.k) ? c.k : [c.k];
  const v = keys.map((k, i) => r[k] == null ? null : `${c.names ? `<span class="mute2">${c.names[i]}</span> ` : ""}<b>${c.f(r[k])}</b>`);
  return `<span class="mute2">${mdw(r.date)}</span> ` + (v.every(x => x == null) ? '<span class="mute2">當天尚無資料</span>' : v.map(x => x ?? "-").join("　")) + (c.sub && c.sub(r) ? ` <span class="mute2">${c.sub(r)}</span>` : "");
}
// 來源抓取失敗、沿用上一版同一天數字的趨勢欄位（data/trend.json 的 failed）：大聲標示，不讓舊數字看起來像剛更新
const TR_FAIL = { fut: "外資台指淨未平倉、散戶多空比", pc: "P/C 比", vix: "台指 VIX" };
function trendFailNote(t, groups = Object.keys(TR_FAIL)) {
  const f = t?.failed || {};
  const xs = groups.filter(g => f[g]).map(g => {
    const x = f[g], at = (x.at || "").replace("T", " ").slice(5, 16);
    return `${TR_FAIL[g]}在 ${at || "最近一次更新"} 抓取失敗：數字沿用上一版，最後到 ${x.filled_to ? md(x.filled_to) : "-"}` +
      (x.missing?.length ? `，${x.missing.map(md).join("、")} 空白（不拿前一天的數字頂替）` : "") + `。下一班排程會再抓。`;
  });
  return xs.length ? `<p class="behind"><b class="neg">${xs.join("<br>")}</b></p>` : "";
}
function renderTrend() {
  const t = need("trend", ["trend"]);
  if (!t) return '<div class="empty">載入中…</div>';
  if (t.error) return '<div class="empty">趨勢資料尚未產生，之後排程會自動補上。</div>';
  const rows = t.rows.slice(-trState.days);
  // 圖寬：分頁內容寬減掉卡片內距；寬螢幕兩欄
  const cw = (document.querySelector(".scroll")?.clientWidth || 360) - 28, two = window.innerWidth >= 1100;
  const W = Math.max(250, Math.floor((two ? (cw - 10) / 2 : cw) - 26));
  const charts = TR_CHARTS.map((c, i) => trChart(c, rows, W, i)).join("");
  const cols = [["date", "日期"], ["index", "加權指數"], ["fi", "外資現貨(億)"], ["fi_oi", "外資台指淨OI"], ["MTX", "小台散戶%"], ["TMF", "微台散戶%"], ["up", "上漲"], ["down", "下跌"], ["adl", "騰落線"], ["fin_amt", "融資餘額(億)"], ["pc_oi", "P/C(未平倉)%"], ["vix", "VIX"], ["hv20", "歷史波動率%"]];
  const fmt = (k, v) => v == null ? "-" : k === "date" ? md(v) : ["fi", "fi_oi", "MTX", "TMF", "adl"].includes(k) ? `<span class="${cls(v)}">${sg(v, ["fi", "MTX", "TMF"].includes(k) ? 2 : 0)}</span>` : num(v, ["index", "fin_amt", "pc_oi", "vix", "hv20"].includes(k) ? 2 : 0);
  const tbl = `<details class="tv2"><summary>以表格檢視</summary><div class="sc"><table class="ft"><thead><tr>${cols.map(([, h]) => `<th>${h}</th>`).join("")}</tr></thead><tbody>` +
    rows.slice().reverse().map(r => `<tr>${cols.map(([k]) => `<td>${fmt(k, r[k])}</td>`).join("")}</tr>`).join("") + "</tbody></table></div></details>";
  return `<h2 class="sec">走勢對照（近 ${rows.length} 個交易日，至 ${t.date}）</h2><div class="sc opt">
    <nav class="optnav">${[20, 60].map(d => btn("data-td", d, `近 ${d} 日`, trState.days === d)).join("")}</nav>
    <p class="mute">點或滑過任一張圖，所有圖會標出同一天並顯示當天數字。外資買賣超、騰落線與指數放在不同圖、同一條日期軸，方便上下對照。散戶多空比走勢在「台指期」頁，台指 VIX 走勢在「選擇權支撐壓力」頁。</p>
    ${trendFailNote(t)}<div class="tgrid">${charts}</div>${tbl}
    <p class="fn">資料來源：證交所（加權指數、外資買賣超、融資、漲跌家數）、櫃買中心（上櫃融資、漲跌家數）、期交所（外資台指期淨未平倉＝外資及陸資在臺股期貨的多空未平倉淨額；散戶多空比＝（全市場未平倉－法人多單）與（全市場未平倉－法人空單）之差÷全市場未平倉；P/C 比＝賣權未平倉÷買權未平倉）。騰落線從圖上第一天起累計，只看形狀，不看絕對值。融資餘額約晚上 9 點公布，下午時當天會先空著。</p></div>`;
}
function bindTrend(box, charts = TR_CHARTS, rows = null) {
  const t = store.trend;
  if (!t || t.error) return;
  rows = rows || t.rows.slice(-trState.days);
  const show = i => {
    trState.sel = i;
    box.querySelectorAll("svg.tch").forEach(svg => {
      const xh = svg.querySelector(".xh"), xx = +svg.dataset.l + +svg.dataset.bw * (i + 0.5);
      xh.setAttribute("x1", xx); xh.setAttribute("x2", xx); xh.setAttribute("visibility", "visible");
    });
    box.querySelectorAll("[data-tv]").forEach(p => { p.innerHTML = trValue(charts[+p.dataset.tv], rows[i]); });
  };
  box.querySelectorAll("svg.tch").forEach(svg => {
    const pick = e => {
      const r = svg.getBoundingClientRect(), i = Math.floor((e.clientX - r.left - +svg.dataset.l) / +svg.dataset.bw);
      show(Math.max(0, Math.min(rows.length - 1, i)));
    };
    svg.addEventListener("pointermove", pick);
    svg.addEventListener("pointerdown", pick);
  });
  show(trState.sel != null && trState.sel < rows.length ? trState.sel : rows.length - 1);
}
// ---- 選擇權頁的波動率區塊（data/trend.json 的 vix、hv20） ----
const volRows = () => { const t = store.trend; return t && !t.error ? t.rows.slice(-60) : null; };
function renderVol() {
  const t = need("trend", ["opt", "trend", "home"]);
  if (!t) return '<div class="empty">波動率載入中…</div>';
  if (t.error) return "";
  const rows = volRows(), v = rows.map(r => r.vix).filter(x => x != null);
  const last = [...rows].reverse().find(r => r.vix != null);
  if (!last) return "";
  const prev = rows[rows.indexOf(last) - 1], d = prev?.vix != null ? last.vix - prev.vix : null;
  const pr = Math.round(v.filter(x => x < last.vix).length / Math.max(1, v.length - 1) * 100), gap = last.hv20 == null ? null : last.vix - last.hv20;
  const W = Math.max(250, Math.min(900, (document.querySelector(".scroll")?.clientWidth || 360) - 28 - 26));
  return `<h2 class="sec">波動率（台指 VIX，${last.date}）</h2><div class="sc opt">
    <div class="sr vs">
      <div><h3>台指 VIX</h3><p class="big">${num(last.vix, 2)}</p><p class="mute">較前日 <span class="${cls(d)}">${d == null ? "-" : sg(d, 2)}</span><span class="hm">・60 日區間 ${num(Math.min(...v), 2)}～${num(Math.max(...v), 2)}</span>・60 日第 ${pr} 百分位</p></div>
      <div><h3>20 日歷史波動率</h3><p class="big">${last.hv20 == null ? "-" : num(last.hv20, 2) + "%"}</p><p class="mute hm">加權指數近 20 日實際漲跌幅的年化標準差</p></div>
      <div><h3>VIX－歷史波動率</h3><p class="big">${gap == null ? "-" : sg(gap, 2)}</p><p class="mute hm">${gap == null ? "" : gap > 0 ? "選擇權隱含的波動高於實際波動：市場在付較高的保險費（偏恐慌）" : "隱含波動低於實際波動：市場相對安心"}</p></div>
    </div>
    ${trendFailNote(t, ["vix"])}<div class="tgrid one">${trChart(VIX_CHART, rows, W, 0)}</div>
    <p class="fn">台指 VIX：期交所「臺指選擇權波動率指數」，依 CBOE VIX 編製公式，以近月與次近月臺指選擇權價格計算未來 30 天的預期年化波動。數字越高代表市場預期波動越大、通常也越恐慌。歷史波動率由本站用加權指數每日漲跌計算（近 20 日對數報酬標準差 × √252）。點或滑過圖看當天數字。</p></div>`;
}
let trResize = null;
window.addEventListener("resize", () => { clearTimeout(trResize); trResize = setTimeout(() => { if (["trend", "opt", "fut", "home", "map"].includes(tab)) render(); }, 200); });

function bindNew(box) {
  const set = (sel, fn) => box.querySelectorAll(sel).forEach(b => b.onclick = () => { fn(b); render(); });
  set("[data-nd]", b => { newsState.d = b.dataset.nd; newsState.n = NEWS_PAGE; });
  set("[data-nc]", b => { newsState.cat = b.dataset.nc; newsState.n = NEWS_PAGE; });
  set("[data-nh]", () => { newsState.hot = !newsState.hot; newsState.n = NEWS_PAGE; });
  box.querySelectorAll("[data-nmore]").forEach(b => b.onclick = () => { const y = scrollY; newsState.n += NEWS_PAGE; render(); scrollTo(0, y); });
  set("[data-xk]", b => { exrState.kind = b.dataset.xk; });
  set("[data-fhm]", b => { ndState.mode = b.dataset.fhm; delete tsort.fh; });
  set("[data-bbv]", b => { ndState.bbv = b.dataset.bbv; });
  set("[data-cbm]", b => { cbState.mode = b.dataset.cbm; delete tsort.cb; });
  set("[data-sfm]", b => { sfState.mode = b.dataset.sfm; delete tsort.sf; });
  set("[data-sfl]", b => { sfState.liq = +b.dataset.sfl; });
  set("[data-sfp]", b => { sfState.per = b.dataset.sfp; delete tsort.sf; });
  set("[data-bm]", b => { sblState.mode = b.dataset.bm; delete tsort.sbl; });
  set("[data-mm]", b => { mgnState.mode = b.dataset.mm; delete tsort.mgn; });
  set("[data-mk]", b => { mgnState.kind = b.dataset.mk; });
  set("[data-bk]", b => { sblState.kind = b.dataset.bk; });
  set("[data-gm]", b => { bigState.mode = b.dataset.gm; delete tsort.big; });
  set("[data-gk]", b => { bigState.kind = b.dataset.gk; });
  set("[data-td]", b => { trState.days = +b.dataset.td; trState.sel = null; });
  box.querySelectorAll("[data-go]").forEach(b => b.onclick = () => go(b.dataset.go));
  bindTs(box);
  if (tab === "trend") bindTrend(box);
}

function retailChart() {
  const rows = store.trend && !store.trend.error ? volRows() : null;
  if (!rows) return "";
  const W = Math.max(250, Math.min(900, (document.querySelector(".scroll")?.clientWidth || 360) - 28 - 26));
  return `<h2 class="sec">散戶多空比走勢圖（近 ${rows.length} 個交易日，至 ${rows.at(-1).date}）</h2><div class="sc opt">${trendFailNote(store.trend, ["fut"])}<div class="tgrid one">${trChart(RETAIL_CHART, rows, W, 0)}</div>
    <p class="fn">點或滑過圖看當天數字。資料日是股票交易日（data/trend.json），15:15 期貨更新後當天的點要等 17:00 那班才會加上；當天數字看上方表格。</p></div>`;
}
function renderFut(f) {
  const ix = f.index, M = isMob(), dd = r => r.close % 1 ? 1 : 0;
  // 手機：漲跌與漲跌幅、OI 與 OI 增減各疊成一格，五欄剛好放得下
  const mk = M
    ? [`<tr class="idx"><td class="name">加權</td><td>${num(ix.close, 2)}</td><td class="${cls(ix.change)}">${sg(ix.change, 2)}<span class="dv">${sg(ix.pct, 2)}%</span></td><td>${num(ix.value_tril, 2)} 兆</td><td>-</td></tr>`]
      .concat(f.market.map(r => `<tr><td class="name">${r.name}</td><td>${num(r.close, dd(r))}</td><td class="${cls(r.change)}">${sg(r.change, dd(r))}<span class="dv">${r.pct == null ? "-" : sg(r.pct, 2) + "%"}</span></td><td>${num(r.volume)}</td><td>${num(r.oi)}<span class="dv ${cls(r.oi_chg)}">(${sg(r.oi_chg)})</span></td></tr>`))
    : [`<tr class="idx"><td class="name">加權指數</td><td>${num(ix.close, 2)}</td><td class="${cls(ix.change)}">${sg(ix.change, 2)}</td><td class="${cls(ix.change)}">${sg(ix.pct, 2)}%</td><td>${num(ix.value_tril, 6)} 兆元</td><td>-</td><td>-</td></tr>`]
      .concat(f.market.map(r => `<tr><td class="name">${r.name}</td><td>${num(r.close, dd(r))}</td><td class="${cls(r.change)}">${sg(r.change, dd(r))}</td><td class="${cls(r.change)}">${r.pct == null ? "-" : sg(r.pct, 2) + "%"}</td><td>${num(r.volume)}</td><td>${num(r.oi)}</td><td class="${cls(r.oi_chg)}">${sg(r.oi_chg)}</td></tr>`));
  const instK = M ? [["fut", 0], ["call", 0], ["put", 0]] : [["fut", 0], ["call", 0], ["put", 0], ["call_amt", 2], ["put_amt", 2]];
  const inst = f.inst.map(r => `<tr class="${r.name === "合計" ? "tot" : ""}"><td class="name">${r.name}</td><td class="${cls(r.cash)}">${sg(r.cash, 2)}</td>` +
    instK.map(([k, d]) => `<td>${vd(r[k], r[k + "_d"], d)}</td>`).join("") + "</tr>");
  const large = f.large.map(r => `<tr><td class="name">${r.name}</td>` +
    ["sp_near", "sp_far", "ot_near", "ot_far"].map(k => `<td>${vd(r[k], r[k + "_d"])}</td>`).join("") +
    (M ? "" : `<td class="oi">${num(r.oi)}<span class="dv ${cls(r.oi_d)}">(${sg(r.oi_d)})</span></td>`) + "</tr>");
  return ftable(`收盤行情表（${f.date}）`, M ? ["合約", "收盤", "漲跌", "成交量", "OI"] : ["合約", "收盤", "漲跌", "漲跌幅", "成交量", "OI", "OI增減"], mk,
      `<p class="fn">收盤採期交所日最後結算價；成交量為一般＋盤後；OI增減為相較前一交易日${M ? "（括號）；加權指數的成交量欄為成交金額（兆元）" : ""}。</p>`, "m5") +
    ftable("三大法人籌碼變化（口／億元）", M ? ["", "現貨(億)", "台指(口)", "Call(口)", "Put(口)"] : ["", "現貨(金額)", "台指(口數)", "Call(口數)", "Put(口數)", "Call(金額)", "Put(金額)"], inst,
      `<p class="fn">現貨為買賣超金額（億元）；其餘為淨未平倉，括號為較前一交易日${f.prev_date ? `（${f.prev_date}）` : ""}的變化；台指為臺股期貨（不含小台、微台）。${M ? "手機版不顯示選擇權的 Call／Put 金額。" : ""}</p>`, "m5") +
    renderRetail(f.retail) + retailChart() +
    ftable("十大交易人期權淨部位（口）", M ? ["", "特定人近月", "特定人其他", "非特定近月", "非特定其他"] : ["", "十大(特定人) 近月", "十大(特定人) 其他月", "十大(非特定人) 近月", "十大(非特定人) 其他月", "全市場OI"], large,
      `<p class="fn">淨部位＝十大買方部位－十大賣方部位；特定人＝特定法人，非特定人＝其餘交易人；近月為最近月份契約，其他月含週契約；括號為較前一交易日的變化。${M ? "手機版不顯示全市場 OI。" : ""}</p>`, "m5") + cycleHtml();
}

// 結算週期法人動向（data/cycle.json）：台指期每月結算日之間，三大法人台指期淨未平倉的變化與同期加權指數
function cycleHtml() {
  const c = need("cycle", ["fut"]);
  if (!c || c.error) return "";
  const M = isMob(), span = r => `${md(r.from)}${M ? "<br>" : ""}→${md(r.to)}`;
  const k3 = [["fi", "外資"], ["it", "投信"], ["dl", "自營商"]];
  const row = (r, cur) => `<tr class="${cur ? "td0" : ""}"><td class="name">${span(r)}${cur ? '<span class="mute2"> 本週期</span>' : ""}</td>` +
    `<td class="${cls(r.ret)}">${sg(r.ret, 2)}%</td>` + (M ? "" : `<td>${r.days}</td>`) +
    k3.map(([k]) => `<td class="${cls(r[k])}">${sg(r[k])}</td>`).join("") + (M ? "" : k3.map(([k]) => td(sg(r[k + "_lv"]))).join("")) + "</tr>";
  const rows = (c.current ? [row(c.current, true)] : []).concat(c.cycles.slice().reverse().map(r => row(r)));
  const cur = c.current;
  const head = cur ? `<div class="cards mac">${k3.map(([k, n]) => `<div><h3>${n}（${md(cur.from)} 結算後）</h3><p class="bd ${cls(cur[k])}">${sg(cur[k])} 口</p><p class="mute">淨未平倉 ${sg(cur[k + "_lv"])} 口</p></div>`).join("")}
    <div><h3>同期加權指數</h3><p class="bd ${cls(cur.ret)}">${sg(cur.ret, 2)}%</p><p class="mute">${sg(cur.pts, 0)} 點・${cur.days} 個交易日・下次結算 ${md(c.next_settle)}</p></div></div>`
    : `<p class="mute">今天 ${c.date} 是結算日，新週期從今天開始。</p>`;
  return `<h2 class="sec">結算週期法人動向（台指期淨未平倉變化）</h2>${head}` +
    `<div class="sc"><table class="ft ${M ? "m5" : "mac"}"><thead><tr><th>週期</th><th>加權</th>${M ? "" : "<th>交易日</th>"}${k3.map(([, n]) => `<th>${M ? n.slice(0, 2) : n + "增減"}</th>`).join("")}${M ? "" : k3.map(([, n]) => `<th>${n}期末</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>
    <p class="fn">以台指期每月結算日（第三個星期三，遇休市順延）為分界，增減＝期末－期初（上一次結算日收盤）的臺股期貨淨未平倉（口，所有月份合計；三大法人資料沒有分月份）。換月（近月平倉、轉到次月）不會改變所有月份合計，所以這個數字反映的是整個週期加碼或減碼的方向。<b>這是描述性資料，不是訊號</b>：2024/01～2026/11 共 34 個週期回測，三家的增減和同期、下一週期的指數方向都沒有穩定關係（方向一致約一半）；外資的空單有很大部分是現貨避險，持股市值越大空單越多，投信多單很多來自槓桿型 ETF。${M ? "手機版不顯示交易日與期末水位。" : ""}資料來源：期交所三大法人（區分各期貨契約）、證交所加權指數。</p></div>`;
}

// ---- 個股查詢：輸入代號或名稱，把這檔股票在網站各處的資料集中在一頁 ----
// data/stock.json：每檔 60 日收盤價、10 日三大法人；其餘直接讀各分頁已有的資料檔（打開這頁才載入）
const ssState = { code: null };
const SS_RECENT = "ssRecent";
const ssRecent = () => { try { return JSON.parse(localStorage.getItem(SS_RECENT)) || []; } catch (e) { return []; } };
function ssRemember(code) {
  try { localStorage.setItem(SS_RECENT, JSON.stringify([code, ...ssRecent().filter(c => c !== code)].slice(0, 8))); } catch (e) { /* 略過 */ }
}
// 代號完全相同 → 代號開頭相同 → 名稱開頭相同 → 名稱包含
function ssMatch(st, q) {
  q = q.trim().toUpperCase();
  if (!q) return [];
  const out = [];
  for (const [c, r] of Object.entries(st.rows)) {
    const n = r[0].toUpperCase();
    const s = c === q ? 0 : c.startsWith(q) ? 1 : n.startsWith(q) ? 2 : n.includes(q) ? 3 : -1;
    if (s >= 0) out.push([s, r[2], c.length, c]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3].localeCompare(b[3])).slice(0, 8).map(x => x[3]);
}
function ssPick(code) {
  ssState.code = code;
  ssRemember(code);
  history.replaceState(null, "", "#ss/" + code);
  const box = document.querySelector(".scroll");
  box.innerHTML = "";        // 整頁重畫（含輸入框），換一檔時回到頂端
  render();
  window.scrollTo({ top: 0 });
}
// 60 日收盤價折線（含 20 日均線）；hover／點擊標示當天
function ssChart(dates, closes) {
  const pts = closes.map((v, i) => [i, v]).filter(p => p[1] != null);
  if (pts.length < 2) return '<p class="mute">歷史股價不足</p>';
  const ma = closes.map((_, i) => { const w = closes.slice(Math.max(0, i - 19), i + 1).filter(v => v != null); return i >= 19 && w.length === 20 ? w.reduce((a, b) => a + b, 0) / 20 : null; });
  const all = [...pts.map(p => p[1]), ...ma.filter(v => v != null)];
  let lo = Math.min(...all), hi = Math.max(...all); const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const W = 600, H = 150, x = i => i / (closes.length - 1) * W, y = v => H - (v - lo) / (hi - lo) * H;
  const path = arr => { let d = "", pen = false; arr.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; }); return d; };
  const hiV = Math.max(...pts.map(p => p[1])), loV = Math.min(...pts.map(p => p[1]));
  return `<div class="ssc" data-dates='${JSON.stringify(dates)}' data-closes='${JSON.stringify(closes)}' data-ma='${JSON.stringify(ma.map(v => v == null ? null : +v.toFixed(2)))}'>
    <p class="ssh mute"><span class="ssd">${md(dates.at(-1))}</span>　收盤 <b class="ssv">${num(closes.at(-1), 2)}</b>　<span class="ssm">20 日均線 ${ma.at(-1) == null ? "-" : num(ma.at(-1), 2)}</span></p>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="近 60 日收盤價"><path class="ma" d="${path(ma)}"/><path class="px" d="${path(closes)}"/><line class="cur" x1="${W}" x2="${W}" y1="0" y2="${H}"/></svg>
    <p class="ssx mute"><span>${md(dates[0])}</span><span>最高 ${num(hiV, 2)}・最低 ${num(loV, 2)}</span><span>${md(dates.at(-1))}</span></p>
    <p class="lg2 mute"><i class="px"></i>收盤價 <i class="ma"></i>20 日均線</p></div>`;
}
function bindSSChart(box) {
  const c = box.querySelector(".ssc"); if (!c) return;
  const dates = JSON.parse(c.dataset.dates), cl = JSON.parse(c.dataset.closes), ma = JSON.parse(c.dataset.ma), svg = c.querySelector("svg"), ln = c.querySelector("line.cur");
  const show = e => {
    const r = svg.getBoundingClientRect(), px = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    const i = Math.max(0, Math.min(dates.length - 1, Math.round(px / r.width * (dates.length - 1))));
    const X = (i / (dates.length - 1) * 600).toFixed(1); ln.setAttribute("x1", X); ln.setAttribute("x2", X);
    c.querySelector(".ssd").textContent = mdw(dates[i]); c.querySelector(".ssv").textContent = cl[i] == null ? "-" : num(cl[i], 2);
    c.querySelector(".ssm").textContent = `20 日均線 ${ma[i] == null ? "-" : num(ma[i], 2)}`;
  };
  svg.onmousemove = show; svg.onclick = show; svg.ontouchstart = show; svg.ontouchmove = show;
}
const ssKV = items => `<dl class="kv">${items.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
const ssSec = (title, to, body, note = "") => `<section class="sss"><h3>${title}${to ? `<button class="lk" data-go="${to}">看排行 ›</button>` : ""}</h3>${body}${note ? `<p class="fn">${note}</p>` : ""}</section>`;
const ssWait = '<p class="mute">載入中…</p>';
const pctS = (v, d = 2) => v == null ? "-" : `<span class="${cls(v)}">${sg(v, d)}%</span>`;
const lotS = v => v == null ? "-" : `<span class="${cls(v)}">${sg(v)}</span>`;
const ok = b => b ? '<span class="ck y">✓</span>' : '<span class="ck n">✗</span>';

function ssResult(code) {
  const st = store.stock, r = st.rows[code];
  if (!r) return `<div class="empty">找不到代號 ${esc(code)}（只收上市、上櫃的普通股與 ETF）。</div>`;
  const [name, market, etf, closes, fi, it, dl] = r;
  const mg = need("margin", ["ss"]), sb = need("sbl", ["ss"]), hd = need("holders", ["ss"]), ev = need("events", ["ss"]);
  loadScreens(); loadValue(); loadLongterm(); loadDaytrade();
  const find = (j, k = "rows") => j && !j.error ? (j[k] || []).find(x => x.code === code) : undefined;
  const m = find(mg), s = find(sb), h = find(hd), v = val && !val.error ? val.rows.find(x => x.code === code) : undefined;
  const lt = ltd && !ltd.error ? ltd.rows.find(x => x.code === code) : undefined, dt = dtd && !dtd.error ? dtd.rows.find(x => x.code === code) : undefined;
  const last = closes.at(-1), prev = closes.at(-2), chg = last != null && prev != null ? last - prev : null;
  const base = m || s || dt;   // 這幾個檔案有當天漲跌幅與成交量
  const p60 = closes[0] != null && last != null ? (last / closes[0] - 1) * 100 : null;

  // 出現在哪裡
  const tags = [];
  const tag = (to, t, c = "") => tags.push(`<button class="ssg ${c}" data-go="${to}">${t}</button>`);
  const rank = (k, t, to) => { const i = (data[k] || []).findIndex(x => x.code === code); if (i >= 0) tag(to, `${t} 第 ${i + 1} 名`); };
  rank("cap", "權值股", "cap"); rank("stocks", "熱門個股", "stocks"); rank("etfs", "熱門 ETF", "etfs");
  rank("fi_buy", "外資買超", "fi"); rank("fi_sell", "外資賣超", "fi"); rank("fi_etf_buy", "ETF 外資買超", "fi_etf"); rank("fi_etf_sell", "ETF 外資賣超", "fi_etf");
  if (scr && !scr.error) {
    for (const [c, cn] of Object.entries(scr.cats)) {
      const x = scr.streaks[c]?.find(y => y.code === code);
      if (x) tag("scr", `${cn}連${x.days > 0 ? "買" : "賣"} ${Math.abs(x.days)} 天${Math.abs(x.days) >= scr.inst_dates.length ? "以上" : ""}`, x.days > 0 ? "up" : "down");
      const y = scr.diverge?.[c]?.find(z => z.code === code);
      if (y) tag("scr", `${cn}${y.cum > 0 ? "買超但股價沒漲" : "賣超但股價沒跌"}`);
      if (scr.flip_hot?.[c]?.some(z => z.code === code)) tag("scr", `${cn}隔日沖熱區`);
      if (scr.flips?.[c]?.[scr.date]?.some(z => z.code === code)) tag("scr", `${cn}今日隔日沖`);
    }
  }
  // 營收估值、長期體質：符合該分頁「預設條件」（打開分頁時就會列出）才算出現
  if (v && ["c_rev", "c_val", "c_lag", "c_inst"].every(k => v[k])) tag("val", "營收估值名單");
  if (lt && ["c_roe", "c_eps", "c_div", "c_expect"].every(k => lt[k]) && !lt.ai) tag("lt", "長期體質名單");
  if (dt?.flags.length) dt.flags.forEach(f => tag("dt", `當沖：${f}`, DT_BAD.includes(f) ? "down" : ""));
  const news = ev && !ev.error ? ev.news.filter(x => x.code === code) : [];
  const exr = ev && !ev.error ? ev.exright.filter(x => x.code === code) : [];
  if (news.length) tag("news", `重大訊息 ${news.length} 則`);
  exr.forEach(x => tag("exr", `${md(x.d)} ${x.kind}`));
  const loadingAny = [mg, sb, hd, ev].some(x => !x) || !scr || !val || !ltd || !dtd;

  // 三大法人 10 日
  const idates = st.inst_dates;
  const streak = arr => { let n = 0, sum = 0; for (let i = arr.length - 1; i >= 0; i--) { const x = arr[i]; if (!x || (n && Math.sign(x) !== Math.sign(sum))) break; n++; sum += x; } return { n, sum }; };
  const tot = arr => arr.reduce((a, b) => a + (b || 0), 0);
  const instRow = (t, arr) => { const k = streak(arr); return `<tr><td class="name">${t}</td><td>${lotS(arr.at(-1))}</td><td>${k.n ? `<span class="${cls(k.sum)}">連${k.sum > 0 ? "買" : "賣"} ${k.n} 天${k.n >= arr.length ? "+" : ""}</span><span class="dv ${cls(k.sum)}">${sg(k.sum)}</span>` : "-"}</td><td>${lotS(tot(arr))}</td></tr>`; };
  const sum3 = idates.map((_, i) => (fi[i] ?? 0) + (it[i] ?? 0) + (dl[i] ?? 0));
  const maxAbs = Math.max(1, ...fi.map(x => Math.abs(x || 0)));
  const daily = idates.map((d, i) => `<tr><td>${mdw(d)}</td><td class="bar2"><i class="${(fi[i] || 0) >= 0 ? "u" : "d"}" style="--w:${(Math.abs(fi[i] || 0) / maxAbs).toFixed(3)}"></i>${lotS(fi[i])}</td><td>${lotS(it[i])}</td><td>${lotS(dl[i])}</td><td>${lotS(sum3[i])}</td></tr>`).reverse().join("");
  const instHtml = `<table class="ft m5 sst"><thead><tr><th></th><th>${md(idates.at(-1))}</th><th>連續</th><th>10 日累計</th></tr></thead><tbody>${instRow("外資", fi)}${instRow("投信", it)}${instRow("自營商", dl)}${instRow("合計", sum3)}</tbody></table>
    <details class="tv2"><summary>每日明細（張）</summary><table class="ft m5 sst"><thead><tr><th>日期</th><th>外資</th><th>投信</th><th>自營商</th><th>合計</th></tr></thead><tbody>${daily}</tbody></table></details>`;

  const sections = [
    ssSec("三大法人買賣超（張）", etf ? "fi_etf" : "fi", instHtml, "外資含外資自營商；自營商含自行買賣與避險。連續＝從最近一天往前，同方向（買或賣）連續幾天、合計多少張；只有 10 天資料，「10 天+」表示至少 10 天。"),
    ssSec(`融資融券（${mg && !mg.error ? mg.date : "-"}，張）`, "mgn", !mg ? ssWait : m ? ssKV([
      ["融資餘額", num(m.fin)], ["融資增減", lotS(m.fin_d1)], ["融資 5 日", lotS(m.fin_d5)], ["融資使用率", m.fin_use == null ? "-" : num(m.fin_use, 2) + "%"],
      ["融券餘額", num(m.short)], ["融券增減", lotS(m.short_d1)], ["融券 5 日", lotS(m.short_d5)], ["券資比", m.ratio == null ? "-" : num(m.ratio, 2) + "%"],
      m.offset != null && ["資券互抵", num(m.offset)]]) : '<p class="mute">這檔沒有融資融券資料（可能不是信用交易標的）。</p>'),
    ssSec(`借券賣出（${sb && !sb.error ? sb.date : "-"}，張）`, "sbl", !sb ? ssWait : s ? ssKV([
      ["借券賣出", num(s.sell)], ["還券", num(s.ret)], ["借券賣出餘額", num(s.bal)], ["當日增減", lotS(s.d1)], ["5 日增減", lotS(s.d5)],
      ["占成交量", s.sell_ratio == null ? "-" : num(s.sell_ratio, 1) + "%"]]) : '<p class="mute">這檔沒有借券賣出資料。</p>'),
    ssSec(`大戶持股（集保 ${hd && !hd.error ? hd.date : "-"}）`, "big", !hd ? ssWait : h ? ssKV([
      ["千張大戶", num(h.r1000, 2) + "%"], ["週增減", h.d1000 == null ? "-" : `<span class="${cls(h.d1000)}">${sg(h.d1000, 2)}</span> 個百分點`],
      ["4 週增減", h.d1000_4w == null ? "-" : `<span class="${cls(h.d1000_4w)}">${sg(h.d1000_4w, 2)}</span> 個百分點`], ["千張大戶人數", num(h.p1000)],
      ["400 張以上", num(h.r400, 2) + "%"], ["股東人數", num(h.people)], ["人數週增減", pctS(h.dpeople)]]) : '<p class="mute">這檔沒有集保股權分散資料。</p>'),
  ];
  if (!etf) {
    const R = val && !val.error ? val.rules : null;
    sections.push(ssSec(`營收估值（營收 ${val && !val.error ? val.rev_month.slice(0, 4) + "/" + val.rev_month.slice(4) : "-"}）`, "val", !val ? ssWait : v ? ssKV([
      ["產業", esc(v.industry)], ["月營收", num(v.rev, 2) + " 億"], ["年增", pctS(v.yoy)], ["月增", pctS(v.mom)], ["累計年增", pctS(v.cum_yoy)],
      ["本益比", v.per == null ? "-" : num(v.per, 2)], ["同業本益比", v.ind_per == null ? "-" : num(v.ind_per, 2)], ["股價淨值比", v.pb == null ? "-" : num(v.pb, 2)],
      ["殖利率", v.dy == null ? "-" : num(v.dy, 2) + "%"], ["近 60 日", pctS(v.ret60)], ["相對大盤", pctS(v.rel60)], [`法人 ${R?.inst_days ?? 10} 日`, lotS(v.inst10) + " 張"],
    ]) + `<p class="cks">${VAL_CONDS.filter(([k]) => v[k] != null).map(([k, t]) => `${ok(v[k])}${t}`).join(" ")}</p>` +
      (v.note ? `<p class="mute">營收說明：${esc(v.note)}</p>` : "") : '<p class="mute">這檔沒有營收或估值資料。</p>'));
    const ym = x => `${x.slice(0, 4)}/${x.slice(4)}`;
    sections.push(ssSec("長期體質（近 5 年）", "lt", !ltd ? ssWait : lt ? ssKV([
      ["目前 ROE", lt.roe_now == null ? "-" : num(lt.roe_now, 2) + "%"], ["5 年最低 ROE", lt.roe_min == null ? "-" : num(lt.roe_min, 2) + "%"],
      ["EPS 年化成長", pctS(lt.eps_cagr)], ["預估報酬", pctS(lt.expect)], ["本益比", lt.per == null ? "-" : num(lt.per, 2)], ["5 年本益比中位數", lt.per_med5 == null ? "-" : num(lt.per_med5, 2)],
    ]) + `<p class="cks">${LT_CONDS.map(([k, t]) => `${ok(lt[k])}${t}`).join(" ")}</p>` +
      `<div class="sc"><table class="ft m5 sst"><thead><tr><th>時點</th>${lt.years.map((y, i) => `<th>${i ? ym(y.ym) : "目前"}</th>`).join("")}</tr></thead><tbody>
      <tr><td>近四季 EPS</td>${lt.years.map(y => `<td>${y.eps == null ? "虧損/無" : num(y.eps, 2)}</td>`).join("")}</tr>
      <tr><td>現金股利</td>${lt.years.map(y => `<td>${y.dps == null ? "-" : num(y.dps, 2)}</td>`).join("")}</tr>
      <tr><td>ROE</td>${lt.years.map(y => `<td>${y.roe == null ? "-" : num(y.roe, 1) + "%"}</td>`).join("")}</tr></tbody></table></div>` : '<p class="mute">這檔沒有足夠的 5 年估值資料。</p>',
      lt ? "由每月本益比、殖利率、淨值比反推的近似值，不是財報原始數字。" : ""));
  }
  sections.push(ssSec(`當沖觀察（${dtd && !dtd.error ? dtd.date : "-"}）`, "dt", !dtd ? ssWait : dt ? ssKV([
    ["當沖張數", num(dt.dt)], ["當沖比率", dt.dt_ratio == null ? "-" : num(dt.dt_ratio, 1) + "%"], ["振幅", dt.amp == null ? "-" : num(dt.amp, 2) + "%"], ["量比（20 日）", dt.vol_ratio == null ? "-" : num(dt.vol_ratio, 2) + " 倍"],
  ]) + (dt.flags.length ? `<p>${dt.flags.map(f => `<span class="fg ${DT_BAD.includes(f) ? "bad" : f === "暫停先賣後買" ? "warn" : ""}">${f}</span>`).join("")}</p><p class="mute">${dt.flag_text.map(esc).join("<br>")}</p>` : "")
    : `<p class="mute">不在當沖觀察名單（只列成交量 ${dtd.error ? "-" : num(dtd.rules.min_vol)} 張以上，或有注意、處置等標記的股票）。</p>`));
  const nl = news.slice(0, 20).map(x => `<details class="nw"><summary><span class="mute2">${md(x.d)} ${x.t.slice(0, 5)}</span> <span class="fg">${x.cat}</span><span class="sj">${esc(x.subject)}</span></summary>
    <div class="nwd"><p>${esc(x.desc).replace(/\n/g, "<br>")}</p><p class="mute">${x.rule ? `符合條款：${esc(x.rule)}・` : ""}原文：<a href="https://mops.twse.com.tw/mops/#/web/t05sr01_1" target="_blank" rel="noopener noreferrer">公開資訊觀測站</a></p></div></details>`).join("");
  const xl = exr.map(x => `<li>${mdw(x.d)} ${x.kind}・現金 ${x.cash == null ? "待公告" : num(x.cash, x.cash < 1 ? 3 : 2) + " 元"}${x.stock ? `・配股 ${num(x.stock, 4)}` : ""}${x.yield != null ? `・殖利率 ${num(x.yield, 2)}%` : ""}</li>`).join("");
  sections.push(ssSec(`重大訊息與除權息（近 ${ev && !ev.error ? ev.news_days : 10} 天）`, "news", !ev ? ssWait : (xl ? `<ul class="nl">${xl}</ul>` : "") +
    (nl ? `<div class="nws">${nl}</div>` : '<p class="mute">近期沒有重大訊息。</p>') + (news.length > 20 ? `<p class="mute">只列最新 20 則，共 ${news.length} 則。</p>` : "")));

  return `<div class="ssr">
    <div class="ssh1"><div><h2>${esc(name)} <span class="mute2">${code}・${market}${etf ? "・ETF" : ""}</span></h2>
      <p class="big ${cls(chg)}">${num(last, 2)} <small>${chg == null ? "" : `${sg(chg, 2)}（${sg(base?.pct ?? chg / prev * 100, 2)}%）`}</small></p>
      <p class="mute">${md(st.date)} 收盤・成交 ${base ? num(base.volume) + " 張" : "-"}・近 60 日 ${pctS(p60)}・${stockLink(code, "外部個股頁 ›")}</p></div></div>
    ${ssChart(st.price_dates, closes)}
    <div class="ssgs">${tags.join("") || (loadingAny ? '<span class="mute">檢查各分頁中…</span>' : '<span class="mute">今天沒有出現在任何排行或篩選名單</span>')}</div>
    <div class="ssgrid">${sections.join("")}</div>
    <p class="fn">本頁集中顯示網站各分頁已有的資料，日期以各區塊標題為準；上方標籤是這檔股票今天出現在哪些排行或篩選名單，點了可以跳過去。資料來源：臺灣證券交易所、證券櫃檯買賣中心、集保結算所、公開資訊觀測站。不構成投資建議。</p></div>`;
}

function renderSS(box) {
  const st = need("stock", ["ss"]);
  if (!box.querySelector("#ssq")) {
    box.innerHTML = `<h2 class="sec">個股查詢</h2><div class="sc opt"><div class="ssf">
      <input id="ssq" type="search" inputmode="search" autocomplete="off" placeholder="輸入代號或名稱，例如 合晶、6182" aria-label="輸入股票代號或名稱">
      <ul id="sssug" class="sug" hidden></ul></div><div id="ssrec"></div></div><div id="ssres"></div>`;
    const q = box.querySelector("#ssq"), sug = box.querySelector("#sssug");
    let hits = [], sel = 0;
    const draw = () => {
      const s = store.stock;
      hits = s && !s.error ? ssMatch(s, q.value) : [];
      sel = Math.min(sel, Math.max(0, hits.length - 1));
      sug.hidden = !hits.length;
      sug.innerHTML = hits.map((c, i) => `<li><button data-c="${c}" class="${i === sel ? "on" : ""}"><b>${c}</b> ${esc(s.rows[c][0])}<span class="mute2"> ${s.rows[c][1]}${s.rows[c][2] ? "・ETF" : ""}</span></button></li>`).join("");
      sug.querySelectorAll("button").forEach(b => b.onmousedown = e => { e.preventDefault(); ssPick(b.dataset.c); });
    };
    q.oninput = () => { sel = 0; draw(); };
    q.onkeydown = e => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % Math.max(1, hits.length); draw(); }
      else if (e.key === "Enter") { e.preventDefault(); if (hits[sel]) ssPick(hits[sel]); }
      else if (e.key === "Escape") { sug.hidden = true; }
    };
    q.onblur = () => setTimeout(() => { sug.hidden = true; }, 150);
    q.onfocus = draw;
  }
  const rec = box.querySelector("#ssrec"), res = box.querySelector("#ssres");
  if (!st) { res.innerHTML = '<div class="empty">載入中…</div>'; return; }
  if (st.error) { res.innerHTML = '<div class="empty">個股查詢資料尚未產生，下次排程後就能使用。</div>'; return; }
  const recent = ssRecent().filter(c => st.rows[c]);
  const quick = recent.length ? recent : (data.stocks || []).slice(0, 6).map(r => r.code).filter(c => st.rows[c]);
  rec.innerHTML = `<p class="mute ssqk">${recent.length ? "最近查過" : "熱門個股"}：${quick.map(c => `<button class="ssg" data-c="${c}">${esc(st.rows[c][0])}</button>`).join("")}</p>`;
  rec.querySelectorAll("[data-c]").forEach(b => b.onclick = () => ssPick(b.dataset.c));
  res.innerHTML = ssState.code ? ssResult(ssState.code) : '<div class="empty">輸入股票代號或名稱（可以只打一部分，例如「台積」），從下拉選單選一檔，就會列出這檔在網站各分頁的資料。</div>';
  res.querySelectorAll("[data-go]").forEach(b => b.onclick = () => go(b.dataset.go));
  bindSSChart(res);
}

// ---- 今日交易地圖（data/map.json，由 scripts/fetch_map.py 用網站既有資料計算）----
// 夜盤收只當參考：相對 σ 基準（前一日日盤結算價）走了幾點、幾 σ；月份不同（換月）不比較
const nightTxt = n => n.moved_pts != null ? `夜盤收 ${num(n.close)}（${md(n.date)} 交易日），比基準 ${sg(n.moved_pts)} 點${n.moved_sigma != null ? `、約 ${sg(n.moved_sigma, 2)}σ` : ""}` : `夜盤收 ${num(n.close)}：${n.note || "和基準月份不同，不比較"}`;
const nightNote = m => m.night ? `<p class="nref">${nightTxt(m.night)}。只當參考，σ 區間不跟著移動。</p>` : "";
const LV_KIND = { day: "日盤", night: "夜盤", opt: "選擇權", pain: "最大痛點", sigma: "預期波動", round: "整數" };
function renderMap() {
  const m = need("map", ["map", "home"]);
  if (!m) return '<div class="empty">載入中…</div>';
  if (m.error) return '<div class="empty">今日交易地圖尚未產生，下一班排程會自動補上。</div>';
  const r = m.range, b = m.basis, ref = m.ref;
  const head = `<h2 class="sec">今日交易地圖（期貨 ${m.fut_date}${m.night ? "・含夜盤" : ""}）</h2>`;
  // 1 預期波動
  const hit = r?.hit;
  const rng = r ? `<div class="sr vs">
      <div><h3>σ 基準</h3><p class="big">${num(ref)}</p><p class="mute">${esc(m.ref_label)}</p></div>
      <div><h3>預期一天 ±1σ</h3><p class="big">±${num(r.sigma_pts)} 點</p><p class="mute">${num(r.dn1)}～${num(r.up1)}（±${num(r.sigma_pct, 2)}%）</p></div>
      <div><h3>±2σ</h3><p class="big">±${num(r.sigma_pts * 2)} 點</p><p class="mute">${num(r.dn2)}～${num(r.up2)}</p></div>
    </div>${m.ref_warn ? `<p class="neg">基準價有疑問：${esc(m.ref_warn)}</p>` : ""}${nightNote(m)}<p class="fn">區間以前一個日盤的近月結算價為中心（期交所漲跌的基準），夜盤只當參考、不移動區間。±1σ＝台指 VIX ${num(r.vix, 2)}（${md(r.vix_date)}）÷√252 換成一天的標準差。${hit ? `近 ${hit.n} 日加權指數收盤實際落在前一天 ±1σ 內 ${hit.within} 天（${num(hit.pct, 1)}%，95% 信賴區間 ${num(hit.lo, 1)}%～${num(hit.hi, 1)}%，Wilson 法），常態分布理論值約 68%；區間沒有涵蓋 68% 才代表 VIX 這段期間明顯低估或高估實際波動。` : "命中率樣本不足。"}</p>` : '<p class="mute">台指 VIX 尚未產生，無法估算預期波動。</p>';
  // 2 價位地圖
  const rows = m.levels.map(x => {
    const isRef = ref != null && Math.round(ref) === x.price;
    return `<tr class="${isRef ? "lvref" : ""}"><td><b>${num(x.price)}</b></td><td class="l">${esc(x.label)}${x.cluster ? ' <span class="gtag gs">密集</span>' : ""}</td><td class="mute l mh">${LV_KIND[x.kind] || ""}</td><td class="${cls(x.dist)}">${x.dist ? sg(x.dist) : "0"}</td><td class="${cls(x.dist)} mh">${sg(x.dist_pct, 2)}%</td></tr>`;
  });
  const lv = `<div class="sc"><table class="ft lvl"><thead><tr><th>價位</th><th class="l">來源</th><th class="l mh">類別</th><th>距基準</th><th class="mh">%</th></tr></thead><tbody>${rows.join("")}</tbody></table>
    <p class="fn">依價位由高到低。日盤高低收與結算價是近月台指期（${m.month || "-"}）${m.night ? "；夜盤高低是接在這個日盤之後的夜盤" : "；夜盤還沒開或還沒公布（早上 07:15 更新後會列入）"}。壓力／支撐取最近到期系列未平倉最大的買權／賣權履約價（同選擇權支撐壓力頁）；最大痛點是最近系列讓買方到期總價值最小的結算價；整數關卡每 ${num(500)} 點。「密集」：${num(60)} 點內還有其他種類的價位。超過 ±3σ 的價位不列。全部依固定規則計算，不是預測。</p></div>`;
  // 3 基差與價差
  const bh = b?.hist || [];
  const bas = b ? `<div class="sr vs">
      <div><h3>基差（${esc(b.near?.name || "近月")}－加權）</h3><p class="big ${cls(b.basis)}">${sg(b.basis, 1)}</p><p class="mute">${b.basis > 0 ? "正價差" : b.basis < 0 ? "逆價差" : "平"}・${num(b.near?.close)} vs ${num(b.index, 2)}</p>${spark(bh.map(x => x.basis), "bar")}</div>
      <div><h3>近遠月價差（${esc(b.far?.name || "次月")}－${esc(b.near?.name || "近月")}）</h3><p class="big ${cls(b.spread)}">${sg(b.spread, 1)}</p><p class="mute">近 ${bh.length} 日 ${bh.length ? num(Math.min(...bh.map(x => x.spread ?? Infinity)), 0) + "～" + num(Math.max(...bh.map(x => x.spread ?? -Infinity)), 0) : "-"}</p>${spark(bh.map(x => x.spread))}</div>
      <div><h3>距近月結算</h3><p class="big">${b.days_to_settle == null ? "-" : b.days_to_settle + " 天"}</p><p class="mute">${b.settle ? mdw(b.settle) + " 結算；接近結算日基差會收斂到 0" : ""}</p></div>
    </div><p class="fn">${esc(b.note)}。走勢圖為近 ${bh.length} 個交易日（每日存檔最多保留約 30 天）。</p>` : "";
  // 4 最大痛點
  const mp = m.maxpain?.length ? `<div class="sc"><table class="ft"><thead><tr><th>到期</th><th>最大痛點</th><th>距基準</th><th class="mh">總未平倉</th></tr></thead><tbody>${m.maxpain.map(x =>
    `<tr><td>${mdw(x.exp)}${x.kind}</td><td><b>${num(x.strike)}</b></td><td class="${cls(x.strike - ref)}">${ref == null || x.strike == null ? "-" : sg(Math.round(x.strike - ref))}</td><td class="mh">${num(x.oi)} 口</td></tr>`).join("")}</tbody></table>
    <p class="fn">最大痛點＝讓買方到期總價值（各履約價未平倉口數 × 價內點數）最小的結算價，常被當成賣方希望的結算位置。未平倉少的遠期系列參考性低；這是描述性的計算，沒有驗證過預測力。</p></div>` : "";
  // 5 總經事件
  const c = m.calendar;
  const ev = c?.events?.length ? `<div class="sc"><table class="ft"><thead><tr><th>台北時間</th><th class="l">事件</th><th>重要度</th><th class="mh">預估／前值</th></tr></thead><tbody>${c.events.map(e => {
    const t = e.at.replace("T", " ").slice(5, 16), past = new Date(e.at) < Date.now();
    return `<tr class="${past ? "mute" : ""}"><td>${t}</td><td class="l">${e.cc}・${esc(e.title)}</td><td class="${e.impact === "高" ? "up" : ""}">${e.impact}</td><td class="mh">${esc(e.forecast ?? "-")}／${esc(e.previous ?? "-")}</td></tr>`;
  }).join("")}</tbody></table>
    <p class="fn">來源：${esc(c.source)}，更新 ${c.updated_at.replace("T", " ").slice(5, 16)}。只列美、日、中、歐的高／中重要度事件（過去 12 小時到未來 7 天，週曆只提供本週）；灰色為已公布。台灣央行理監事會不在這個週曆裡。</p></div>`
    : `<p class="mute">${c ? "這段期間沒有高／中重要度事件。" : "總經行事曆尚未產生。"}</p>`;
  return head + `<div class="sc opt">${rng}</div>` +
    `<h2 class="sec">價位地圖</h2>${lv}` +
    `<h2 class="sec">基差與近遠月價差</h2><div class="sc opt">${bas}</div>` +
    `<h2 class="sec">最大痛點</h2>${mp}` +
    `<h2 class="sec">未來幾天的總經事件</h2>${ev}` +
    `<p class="fn">更新 ${m.generated_at.replace("T", " ").slice(5, 16)}。數字都來自網站已有的期貨、選擇權、VIX 資料（總經事件除外），和台指期、選擇權頁同一份資料。僅供參考，不構成投資建議。</p>`;
}

// ---- 國際行情（data/global.json，scripts/fetch_global.py）：美債、匯率、能源、金屬的變化與近 60 個交易日位置 ----
// 數值、變化、百分位、走勢都是 global.json 裡同一段序列算的；抓不到的項目整組沿用舊值並標明日期與原因
function glRow(x) {
  const bp = x.kind === "yield" || x.kind === "spread", f = x.dec, nm = `<span class="nm">${esc(x.name)}<small>${esc([x.note, x.sym].filter(Boolean).join("・"))}</small></span>`;
  const why = x.err ? `<span class="gw neg">${esc((x.err_at || "").slice(5, 16).replace("T", " "))} 抓取失敗${x.date ? `，沿用 ${md(x.date)} 的舊資料` : "，也沒有舊資料"}：${esc(x.err.replace(/https?:\/\/([^/\s]+)\S*/g, "$1").slice(0, 120))}</span>` : "";
  if (x.value == null) return `<div class="st2 gl2">${nm}<span class="v mute">未取得</span>${why}</div>`;
  const s = x.series.map(r => r[1]), pct = x.pct, hot = pct != null && (pct <= 10 || pct >= 90), win = store.global.window;
  const val = x.kind === "spread" ? `${sg2(x.value)}<span class="u"> bp</span>` : num(x.value, f) + (x.kind === "yield" ? "%" : "");
  const roll = x.roll, cross = k => roll && roll.ago < k;   // 往回 k 日會跨過換月那天：變化含換月價差
  const chg = (k, v) => `<span class="gc"><i>${k} 日</i><b class="${cls(v)}">${v == null ? "-" : bp ? sg2(v) + " bp" : sg2(v, 2) + "%"}</b>${cross(k) ? "<u>含換月</u>" : ""}</span>`;
  const warn = [x.prov ? "剛收盤，數字暫定，15:15 那班換成定案值" : "", x.lag > 0 && !x.err ? `資料停在 ${md(x.date)}，落後 ${x.lag} 個交易日（來源還沒公布或該市場休市）` : "",
    !bp && x.same >= store.global.stuck ? `連續 ${x.same} 個交易日收盤完全相同，來源可能沒更新` : "", x.n < win ? `樣本不足：只有 ${x.n} 個交易日` : "",
    roll ? `${md(roll.date)} 起換成 ${esc(x.contract)}（之前 ${esc(roll.from)}），兩張合約本來就有價差` : ""].filter(Boolean);
  const prev = s.slice(-5, -1).map(v => rank2(s, v));
  const bar = pct == null ? `<span class="rax"><span>不到 20 個交易日，不算位置</span></span>` : `<span class="rbar"><i class="rz" style="left:0;width:10%"></i><i class="rz" style="left:90%;width:10%"></i>${prev.map(p => `<i class="rpd" style="left:${p}%"></i>`).join("")}<i class="rdt" style="left:${pct}%"></i></span>
    <span class="rax"><span>0</span><span>${x.n} 日第 <b>${pct}</b> 百分位${pct <= 10 ? "・低檔" : pct >= 90 ? "・高檔" : ""}</span><span>100</span></span>
    <span class="rrg">${x.n} 日區間 ${num(x.lo, f)} ～ ${num(x.hi, f)}</span>`;
  return `<div class="st2 gl2${hot ? " hot" : ""}">${nm}<span class="v">${val}<small class="mute">${md(x.date)}${x.prov ? " 暫定" : ""}</small></span>
    <span class="gcs">${chg(1, x.d1)}${chg(5, x.d5)}${chg(20, x.d20)}</span><span class="gp">${bar}</span>${spk2(s, 120, 34)}
    ${why}${warn.length ? `<span class="gw">${warn.join("；")}</span>` : ""}</div>`;
}
function renderGlobal() {
  const g = need("global", ["intl"]);
  if (!g) return '<div class="empty">載入中…</div>';
  if (g.error) return '<div class="empty">國際行情尚未產生，下一班排程（07:15、15:15、17:00、21:00）會自動補上。</div>';
  const bad = g.items.filter(x => x.err), at = g.updated_at.replace("T", " ").slice(5, 16);
  const note = bad.length ? `<p class="behind"><b class="neg">${at} 有 ${bad.length} 項沒抓到，沿用舊資料或留空：${bad.map(x => esc(x.name)).join("、")}。下一班排程會再抓。</b></p>` : "";
  const SUB = { 債券: "變化用 bp（1 bp＝0.01 個百分點）", 匯率: "每 1 單位前面那個貨幣換多少後面的貨幣", 能源: "近月期貨", 金屬: "近月期貨" };
  return [...new Set(g.items.map(x => x.g))].map((k, i) => `<h2 class="sec">${k}<small class="gs2">${SUB[k] || ""}</small></h2><div class="sc opt">${i ? "" : note}<div class="sts">${g.items.filter(x => x.g === k).map(glRow).join("")}</div></div>`).join("") +
    `<div class="sc"><p class="fn">更新 ${at}。只用已收盤的日資料，日期是各市場當地的交易日；各市場休市日不同，1／5／20 日是各自的第幾個交易日，所以日期和天數不一定對齊。位置條：黃點＝最新值在近 ${g.window} 個交易日的百分位（等距 0～100，小於等於最新值的天數比例），淡點＝前 4 天，兩端深色是前後 10%。數值區間（最低～最高收盤）寫在條下方，和位置條不是同一把尺。右邊小圖是同一段走勢。</p>
    <p class="fn">美債是財政部每日公布的票面殖利率（par yield），和盤前速覽的 Yahoo 即時 10 年期殖利率算法不同，會差一點；利差＝同一天的 10 年減 2 年。美元／人民幣用期交所每日參考匯率。其餘取自 Yahoo Finance（公開但非官方，收盤可能和交易所結算價略有差異），匯率以紐約 17:00 當一天的結束。能源與金屬是連續近月期貨，換月時會跳一段，不是真的漲跌；換月只能從這一頁上線後開始記錄，布蘭特的合約名稱沒有月份，認不出換月。60 日的高低檔只描述位置，不代表會反轉；僅供參考，不構成投資建議。</p></div>`;
}

// ---- 總經與大事（data/econ.json，scripts/fetch_econ.py）：本週總經數據、美日歐央行會議日、央行官方公告 ----
// 時間都是台北時間；「本週沒有」和「沒抓到」分開寫；公告標題照原文，不翻譯
const ecDay = t => new Date(new Date(t).getTime() + 288e5).toISOString().slice(0, 10);   // 時間點 → 台北日期
const ecHm = t => new Date(new Date(t).getTime() + 288e5).toISOString().slice(11, 16);
const ecErr = (g, what) => g.err ? `<p class="behind ec-e"><b>${esc((g.err_at || "").slice(5, 16).replace("T", " ").replace("-", "/"))} ${what}沒抓到，${g.checked_at ? `沿用 ${md(g.checked_at.slice(0, 10))} ${g.checked_at.slice(11, 16)} 抓到的版本` : "也沒有舊資料"}</b>：${esc(g.err.replace(/https?:\/\/([^/\s]+)\S*/g, "$1").slice(0, 140))}</p>` : "";
function ecRow(e, now) {
  const past = new Date(e.at) <= now;
  return `<div class="ec-r${past ? " ec-past" : ""}"><time>${ecHm(e.at)}</time><span class="ec-cc">${esc(e.cc)}</span><span class="ec-nm">${e.impact === "低" ? "" : `<b class="ec-im${e.impact === "高" ? " ec-hi" : ""}">${e.impact}</b>`}${esc(e.zh || e.title)}${e.zh ? `<small>${esc(e.title)}</small>` : ""}</span><span class="ec-v"><i>預期</i>${esc(e.forecast ?? "-")}</span><span class="ec-v"><i>前值</i>${esc(e.previous ?? "-")}</span></div>`;
}
function ecDays(ev, now) {
  const today = ecDay(now);
  return [...new Set(ev.map(e => ecDay(e.at)))].map(d => `<h3 class="ec-d">${mdw(d)}${d === today ? "<b>今天</b>" : ""}</h3>${ev.filter(e => ecDay(e.at) === d).map(e => ecRow(e, now)).join("")}`).join("");
}
function ecCal(c, now) {
  if (!c.events) return `${ecErr(c, "本週總經數據")}<p class="mute">本週總經數據還沒抓到過，不代表本週沒有。</p>`;
  const span = `${mdw(c.from)}～${mdw(c.to)}`, main = c.events.filter(e => e.impact !== "低"), low = c.events.filter(e => e.impact === "低");
  const old = now >= new Date(c.until) ? `<p class="behind ec-e"><b>下面是 ${span} 那一週的數據，新的一週還沒抓到</b>，週一 07:15 那班起會再抓。</p>` : "";
  return ecErr(c, "本週總經數據") + old + (main.length ? ecDays(main, now) : `<p class="mute">${span} 沒有高／中重要度的數據（週曆有抓到，是真的沒有）。</p>`) +
    (low.length ? `<details class="ec-low"${main.length < 5 ? " open" : ""}><summary>低重要度 ${low.length} 筆</summary>${ecDays(low, now)}</details>` : "");
}
function ecBank(b, now) {
  const m = b.meet, over = x => now >= (x.at ? new Date(x.at) : new Date(x.end + "T24:00:00+08:00")), up = (m.items || []).filter(x => !over(x)), n = up[0], today = ecDay(now);
  const when = x => x.at ? `${mdw(ecDay(x.at))} ${ecHm(x.at)}` : mdw(x.end);
  const tag = x => x.tags.includes("strategy") ? "策略會議，官方列為不照例公布決議的例外" : [b.k === "BOJ" ? "時間不固定" : "", x.tags.includes("sep") ? "附經濟預測" : "", x.tags.includes("outlook") ? "附展望報告" : ""].filter(Boolean).join("・");
  const left = n && Math.round((Date.parse(n.at ? ecDay(n.at) : n.end) - Date.parse(today)) / 864e5);
  return { next: n ? n.at || n.end + "T12:00:00+08:00" : "9", html: `<div class="ec-b"><h3>${esc(b.name)}</h3>${ecErr(m, "會議日")}${n ? `
    <p class="ec-next">${when(n)}<small>${left ? `還有 ${left} 天` : "今天"}</small></p><p class="mute">會期 ${md(n.start)}～${md(n.end)}（當地）${tag(n) ? "・" + tag(n) : ""}</p>
    <ul>${up.slice(1, 4).map(x => `<li><span>${when(x)}</span><small>${tag(x)}</small></li>`).join("")}</ul>` : '<p class="mute">沒有未來的會議日資料。</p>'}
    ${m.change ? `<p class="ec-chg">${md(m.change.at.slice(0, 10))} 發現官方日程有變動：${esc(m.change.text)}（當地日期）</p>` : ""}
    <p class="ec-src"><a href="${esc(b.page)}" target="_blank" rel="noopener">官方日程</a>${m.checked_at ? `，${md(m.checked_at.slice(0, 10))} ${m.checked_at.slice(11, 16)} 核對` : ""}</p></div>` };
}
function ecNews(b, days, now) {
  const g = b.news, xs = g.items || [], li = x => `<li><time>${md(ecDay(x.at))} ${ecHm(x.at)}</time><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a></li>`, MAX = 5;
  const none = xs.length && now - new Date(xs[0].at) > days * 864e5 ? `<p class="mute">近 ${days} 天沒有新公告，最近一則：</p>` : "";
  return `<div class="ec-g"><h3>${esc(b.name)}</h3>${ecErr(g, "公告")}${g.quiet ? `<p class="ec-chg">官方 RSS 最新一則是 ${md(ecDay(g.newest))}，比平常久，來源可能沒更新。</p>` : ""}${none}
    ${xs.length ? `<ul>${xs.slice(0, MAX).map(li).join("")}</ul>${xs.length > MAX ? `<details><summary>其餘 ${xs.length - MAX} 則</summary><ul>${xs.slice(MAX).map(li).join("")}</ul></details>` : ""}` : g.err ? "" : `<p class="mute">近 ${days} 天沒有貨幣政策公告。</p>`}</div>`;
}
function renderEcon() {
  const d = need("econ", ["econ"]);
  if (!d) return '<div class="empty">載入中…</div>';
  if (d.error) return '<div class="empty">總經與大事尚未產生，下一班排程（07:15、15:15、17:00、21:00）會自動補上。</div>';
  const now = new Date(), c = d.cal, banks = d.banks.map(b => ecBank(b, now)).sort((a, b) => a.next < b.next ? -1 : 1);
  return `<h2 class="sec">本週總經數據<small class="gs2">${c.from ? `${md(c.from)}～${md(c.to)}・` : ""}台北時間</small></h2><div class="sc opt">${ecCal(c, now)}
      <p class="fn">來源：ForexFactory 週曆（非官方），只有本週，美、日、中、歐四地。灰色是已過公布時間。<b>沒有實際公布值</b>：這份週曆不提供。名稱用固定對照表翻成中文，對不到的顯示原文。</p></div>
    <h2 class="sec">央行會議日<small class="gs2">公布決議的時間，台北時間</small></h2><div class="sc opt"><div class="ec-bs">${banks.map(b => b.html).join("")}</div>
      <p class="fn">日期每班從三家央行的官方頁面重新讀取。時間是推算的：聯準會以美東 14:00、歐洲央行以法蘭克福 14:15 換算（依 2026 年 12 月官方公告的發布時間）；日本央行不預告時間，12 月那次在台北 10:53。聯準會的日期在前一次會議確認前都是暫定。</p></div>
    <h2 class="sec">央行官方公告<small class="gs2">近 ${d.news_days} 天，點標題看官方原文</small></h2><div class="sc opt">${d.banks.map(b => ecNews(b, d.news_days, now)).join("")}
      <p class="fn">取自三家央行自己的 RSS，標題照原文。聯準會與日本央行只列貨幣政策類；歐洲央行列新聞稿、記者會、理事會決定與會議紀要，不列演講和專訪。這一頁不放戰爭、關稅這類突發新聞。更新 ${d.updated_at.replace("T", " ").slice(5, 16)}。僅供參考，不構成投資建議。</p></div>`;
}

// ---- 研究統計（data/stats.json，由 scripts/fetch_stats.py 用長期存檔計算）----
function renderStats() {
  const st = need("stats", ["stat"]);
  if (!st) return '<div class="empty">載入中…</div>';
  if (st.error) return '<div class="empty">研究統計尚未產生，下一班排程會自動補上。</div>';
  // 樣本不足（n < min_n）的列整列變淡，不另外加標籤（手機上太擠）
  const few = x => x && !x.enough ? "few" : "";
  const sub = t => `<br><span class="mute sm">${t}</span>`;
  const pm = (x, d = 2, u = "%") => x ? `${sg(x.mean, d)}${u}${sub(x.se != null ? `±${num(x.se, d)}` : "樣本太少")}` : "-";
  const pr = x => x ? `${num(x.pct, 1)}%${sub(`${num(x.lo, 0)}～${num(x.hi, 0)}%・${x.k}/${x.n}`)}` : "-";
  const fewNote = `<p class="fn">淡色列＝樣本不足（n 少於 ${st.min_n}），先別當真。比例下一行是 95% 信賴區間（Wilson 法）；平均下一行是 ±1 個標準誤，n 少於 5 不算標準誤。</p>`;
  const fn = t => `<p class="fn">${t}</p>`;
  const sig = st.signals, g = st.gaps, nu = st.night_us, fc = st.foreign_cost;
  // 1 綜合訊號命中率
  const vrows = (sig?.verdicts || []).map(v => `<tr class="${few(v)}"><td>${esc(v.verdict)}</td><td>${v.n}</td><td class="${cls(v.mean)}">${pm(v)}</td><td>${pr(v.up)}</td></tr>`);
  const base = sig?.baseline;
  const side = x => x ? `${sg(x.mean, 2)}%${sub(`${x.se != null ? `±${num(x.se, 2)}` : "樣本太少"}・n=${x.n}`)}` : "-";
  const irows = (sig?.items || []).filter(x => x.term === "short").map(x => `<tr class="${few(x.hit)}"><td class="l">${esc(x.name)}</td><td class="${cls(x.bull?.mean)}">${side(x.bull)}</td><td class="${cls(x.bear?.mean)}">${side(x.bear)}</td><td>${pr(x.hit)}</td></tr>`);
  const s1 = `<h2 class="sec">綜合訊號命中率（${sig?.from ? md(sig.from) + "～" + md(sig.to) : "-"}）</h2><div class="sc">
    <table class="ft"><thead><tr><th>短線判讀</th><th>n</th><th>隔日漲跌</th><th>隔日上漲</th></tr></thead><tbody>${vrows.join("")}
    ${base ? `<tr class="mute"><td>全部交易日（對照）</td><td>${base.n}</td><td>${pm(base)}</td><td>-</td></tr>` : ""}</tbody></table>
    <table class="ft"><thead><tr><th>短線項目</th><th>偏多時隔日</th><th>偏空時隔日</th><th>命中率</th></tr></thead><tbody>${irows.join("") || '<tr><td colspan="4" class="mute">還沒有資料</td></tr>'}</tbody></table>
    ${fewNote}${fn(`隔日漲跌（平均，下一行是標準誤）＝下一個交易日台指期近月日盤收盤相對當天的漲跌 %，換月那天不算。方向命中＝判偏多隔日漲、判偏空隔日跌。標準誤＝標準差÷√n；平均 ±2 個標準誤仍跨過 0 或對照組，就看不出有預測力。命中率、上漲比例的區間是 95% 信賴區間（Wilson 法，n 小或接近 0%、100% 時比 ±標準誤可靠）；區間跨過 50% 就看不出比丟銅板好。n 少於 ${st.min_n} 標「樣本不足」。綜合訊號的判讀從 ${sig?.from || "-"} 開始存檔，之後每天累積；這是描述性統計，沒有做樣本外驗證，也沒有扣交易成本。`)}</div>`;
  // 2 跳空與回補
  const bk = b => b.hi ? `${num(b.lo)}～${num(b.hi)} 點` : `${num(b.lo)} 點以上`;
  const grows = (g?.buckets || []).map(b => `<tr class="${few(b.all)}"><td>${bk(b)}</td><td>${b.all?.n ?? 0}</td><td>${pr(b.all)}</td><td class="mh">${pr(b.up)}</td><td class="mh">${pr(b.down)}</td></tr>`);
  const s2 = `<h2 class="sec">跳空與回補（${g?.from ? md(g.from) + "～" + md(g.to) : "-"}，n=${g?.n ?? 0}）</h2><div class="sc">
    <div class="sr vs"><div><h3>開盤相對前一日收盤</h3><p class="big">${g?.abs_gap ? num(g.abs_gap.mean, 0) + " 點" : "-"}</p><p class="mute">跳空絕對值平均${g?.abs_gap?.se != null ? ` ±${num(g.abs_gap.se, 0)}` : ""}</p></div>
    <div><h3>開盤相對夜盤收盤</h3><p class="big">${g?.abs_gap_night ? num(g.abs_gap_night.mean, 0) + " 點" : "-"}</p><p class="mute">n=${g?.abs_gap_night?.n ?? 0}${g?.abs_gap_night?.se != null ? `・±${num(g.abs_gap_night.se, 0)}` : ""}</p></div></div>
    <table class="ft"><thead><tr><th>跳空幅度</th><th>n</th><th>當天回補</th><th class="mh">向上跳空</th><th class="mh">向下跳空</th></tr></thead><tbody>${grows.join("")}</tbody></table>
    ${fewNote}${fn("跳空＝台指期近月日盤開盤－前一個交易日日盤收盤（換月那天不算）。回補＝當天日盤最高到最低之間有碰到前一日收盤。夜盤收盤是同一個月份契約才比。資料：期交所每日行情，第一次回補約 13 個月，之後每天累積。")}</div>`;
  // 3 夜盤與美股連動
  const crow = (k, x) => x ? `<tr class="${few(x)}"><td>${k}</td><td>${x.n}</td><td>${num(x.r, 2)}${sub("±" + num(x.r_se, 2))}</td><td>${num(x.beta, 2)}${sub("±" + num(x.beta_se, 2))}</td></tr>` : `<tr><td>${k}</td><td colspan="3" class="mute">資料不到 5 筆</td></tr>`;
  const s3 = `<h2 class="sec">夜盤與美股連動</h2><div class="sc"><table class="ft"><thead><tr><th>美股</th><th>n</th><th>相關係數</th><th>beta</th></tr></thead><tbody>${nu?.error ? `<tr><td colspan="4" class="neg">${esc(nu.error)}</td></tr>` : crow("NQ 期貨", nu?.NQ) + crow("費城半導體", nu?.SOX)}</tbody></table>
    ${(() => { const sk = ["NQ", "SOX"].map(k => nu?.[k]).filter(Boolean); if (!sk.length || nu?.error) return ""; const a = nu.NQ || nu.SOX; const miss = [...new Set(sk.flatMap(x => x.missing_dates || []))];
      return `<p class="mute">跳過的夜盤：美股休市 ${a.us_closed ?? 0} 晚${sk.map(x => x.missing).some(Boolean) ? `；缺美股收盤 NQ ${nu.NQ?.missing ?? 0} 晚、費半 ${nu.SOX?.missing ?? 0} 晚（${miss.map(md).join("、")}）` : "；沒有缺美股收盤的夜盤"}。</p>`; })()}
    ${fn("夜盤報酬＝夜盤收盤÷前一個交易日日盤收盤－1；美股報酬＝夜盤那一晚（前一個交易日的紐約日期）美股收盤對前一個美股交易日收盤；那天美股休市就跳過，缺收盤也跳過、不往前找別天。beta＝美股漲 1% 時夜盤平均漲多少 %。美股交易日依紐約證交所休市日判斷（NQ 期貨休市日也有縮短的 K 棒，不拿來判斷）；日期以紐約時間為準，還在交易中的那天不存。美股收盤取自 Yahoo 圖表介面（公開但非官方）。相關不代表可以拿來交易：美股收盤時夜盤也差不多收了。")}</div>`;
  // 4 外資留倉成本（推估）
  const s4 = fc ? `<h2 class="sec">外資台指期留倉成本 <span class="gtag gs">推估</span></h2><div class="sc"><div class="sr vs">
      <div><h3>推估成本（${md(fc.last.date)}）</h3><p class="big">${num(fc.last.cost)}</p><p class="mute">淨部位 ${sg(fc.last.oi)} 口・結算價 ${num(fc.last.px)}</p>${spark(fc.series.map(x => x.cost))}</div>
      <div><h3>推估未實現損益</h3><p class="big ${cls(fc.pnl_pts)}">${sg(fc.pnl_pts)} 點</p><p class="mute">${fc.last.oi < 0 ? "空單" : fc.last.oi > 0 ? "多單" : "無部位"}：${fc.last.oi < 0 ? "成本－結算價" : "結算價－成本"}</p></div>
      <div><h3>起點敏感度</h3><p class="big">${fc.alt_last ? num(fc.alt_last.cost) : "-"}</p><p class="mute">${fc.alt_last ? `改從 ${md(fc.alt_from)} 起算；和上面差 ${num(Math.abs(fc.alt_last.cost - fc.last.cost))} 點，差越多數字越不穩` : "存檔不到 40 天，還不能算"}</p></div></div>
    ${fn(`推估方法：從 ${fc.from} 起（共 ${fc.n} 天），假設第一天的淨部位都以當天結算價建立；之後淨部位往同方向增加，新增口數用當天結算價加權平均進成本；減少視為平倉、成本不變；多空翻向時成本重設為當天結算價。外資每月轉倉的價差（約百點）沒有調整。這不是外資真實成本，只是用公開的淨未平倉推出來的參考線。`)}</div>` : "";
  // 5 量價分布（尚未製作）
  const s5 = `<h2 class="sec">量價分布（POC、價值區、大單比例）</h2><div class="sc">${fn("尚未製作：要用期交所逐筆成交資料，下載格式與檔案大小還沒確認。")}</div>`;
  return s1 + s2 + s3 + s4 + s5 + `<p class="fn">更新 ${st.generated_at.replace("T", " ").slice(5, 16)}。台指期日 K 存檔 ${st.tx_days} 天（${st.tx_from || "-"}～${st.tx_to || "-"}）。全部是描述性統計，不是預測，也不構成投資建議。</p>`;
}

const NEW_TABS = { intl: renderGlobal, econ: renderEcon, stat: renderStats, map: renderMap, sf: ndSfut, fh: ndForeign, bb: ndBuyback, cb: ndCb, pre: renderPre, news: renderNews, exr: renderExr, mgn: renderMgn, sbl: renderSbl, big: renderBig, trend: () => renderTrend(),
  macro: () => { need("macro", ["macro"]); return ndMacro() + ndMoney(); }, sitemap: () => renderSitemap(),
  map: () => { const m = need("map", ["map", "home"]), h = renderMap(); return m && !m.error && m.range && m.ref != null ? h.replace('<h2 class="sec">價位地圖</h2>', ladder2(m) + '<h2 class="sec">價位地圖（表格）</h2>') : h; } };

const MOB_ROWS = 30, moreOpen = new Set();   // moreOpen：已按過「顯示全部」的分頁
// 手機上很長的排行表先只顯示前 30 列，其餘按「顯示全部」才出現（展開的說明列跟著它的那一列）
function clampTables(box) {
  if (!isMob() || moreOpen.has(tab)) return;
  box.querySelectorAll("table.scr").forEach(t => {
    const rows = [...t.tBodies[0].rows], main = rows.filter(r => !r.classList.contains("vd"));
    if (main.length <= MOB_ROWS + 5) return;
    let n = 0;
    rows.forEach(r => { if (!r.classList.contains("vd")) n++; if (n > MOB_ROWS) r.classList.add("xr"); });
    const b = document.createElement("button");
    b.className = "more"; b.textContent = `顯示全部 ${main.length} 列（目前前 ${MOB_ROWS} 列）`;
    b.onclick = () => { moreOpen.add(tab); t.querySelectorAll("tr.xr").forEach(r => r.classList.remove("xr")); b.remove(); };
    t.after(b);
  });
}
function render() {
  renderTab();
  const box = document.querySelector(".scroll");
  clampTables(box);
  compactTables(box);
}
function renderTab() {
  const box = document.querySelector(".scroll");
  const cs = cols();
  document.getElementById("note").hidden = !(["cap", "stocks", "etfs"].includes(tab) || isFi(tab));
  if (tab === "home") {
    document.getElementById("view").hidden = true;
    box.innerHTML = renderHome();
    box.querySelectorAll("[data-go]").forEach(b => b.onclick = () => go(b.dataset.go));
    return;
  }
  document.getElementById("view").hidden = isFi(tab) || ["fut", "opt", "ob", "mkt", "sig", "scr", "val", "dt", "lt", "ss", ...Object.keys(NEW_TABS)].includes(tab);
  if (tab === "ss") { renderSS(box); return; }
  if (tab === "mkt") { box.innerHTML = renderMarket(data.market_breadth); return; }
  if (tab === "sig") { box.innerHTML = renderSignals(data.signals); return; }
  if (tab === "scr") { loadScreens(); box.innerHTML = renderScreens(); bindScreens(box); return; }
  if (tab === "val") { loadValue(); box.innerHTML = renderValue(); bindValue(box); return; }
  if (tab === "dt") { loadDaytrade(); box.innerHTML = renderDaytrade(); bindDaytrade(box); return; }
  if (tab === "lt") { loadLongterm(); box.innerHTML = renderLongterm(); bindLongterm(box); return; }
  if (tab in NEW_TABS) { box.innerHTML = NEW_TABS[tab](); bindNew(box); return; }
  if (tab === "opt") {
    box.innerHTML = renderVol() + (data.fut ? renderOpt(data.fut.opt, data.fut.pc, data.fut.date) : '<div class="empty">期交所資料尚未公布，之後排程會自動補上。</div>');
    const vr = volRows();
    if (vr) bindTrend(box, [VIX_CHART], vr);
    box.querySelectorAll("[data-opt]").forEach(b => b.onclick = () => { optSel = +b.dataset.opt; optOpen = null; render(); });
    box.querySelectorAll(".br[data-k]").forEach(el => {
      const tog = () => {
        const k = +el.dataset.k, y = el.getBoundingClientRect().top;
        optOpen = optOpen === k ? null : k;
        render();
        // 重畫後讓點的那一列留在原本的位置（上面的列收合時畫面不會跳）
        const now = document.querySelector(`.br[data-k="${k}"]`);
        if (now) window.scrollBy(0, now.getBoundingClientRect().top - y);
      };
      el.onclick = tog;
      el.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tog(); } };
    });
    return;
  }
  if (tab === "ob") {
    box.innerHTML = data.fut ? renderOB(data.fut.build) : '<div class="empty">期交所資料尚未公布，之後排程會自動補上。</div>';
    box.querySelectorAll("[data-ob]").forEach(b => b.onclick = () => { obSel = +b.dataset.ob; render(); });
    return;
  }
  if (tab === "fut") {
    box.innerHTML = data.fut ? renderFut(data.fut) : '<div class="empty">期交所資料尚未公布，之後排程會自動補上。</div>';
    const fr = need("trend", ["fut"]) && volRows();
    if (data.fut && fr) bindTrend(box, [RETAIL_CHART], fr);
    return;
  }
  if (isFi(tab)) {
    box.innerHTML = FI_SECTIONS[tab].map(([key, title, tot]) =>
      `<h2 class="sec">${title}</h2><div class="sc">` +
      tableHtml(key, data[key], cs, [["前20大合計", sumOf(data[key])], [tab === "fi" ? "全市場個股合計" : "全市場ETF合計", data[tot]]]) + "</div>").join("");
  } else {
    box.innerHTML = tableHtml(tab, data[tab], cs);
  }
  box.querySelectorAll("th[data-k]").forEach(el => el.onclick = () => {
    const k = el.dataset.k, sec = el.dataset.sec;
    sort = sort?.sec === sec && sort.k === k ? { sec, k, dir: -sort.dir } : { sec, k, dir: ["rank", "code", "name", "market"].includes(k) ? 1 : -1 };
    render();
  });
}

const siteSel = document.getElementById("site");
siteSel.innerHTML = Object.entries(SITES).map(([k, [t]]) => `<option value="${k}"${k === site ? " selected" : ""}>${t}</option>`).join("");
siteSel.onchange = () => {
  site = siteSel.value;
  try { localStorage.setItem("site", site); } catch (e) { /* 略過 */ }
  if (data) render();
};

// ---- 導覽：5 大類 × 子分頁；導覽、桌機側欄、網站地圖都由同一份設定（NAV）產生 ----
// 網址 #分頁 會記住目前位置（重新整理、分享、返回鍵都可用）；圖示用內嵌 SVG（文字符號在不同手機上長得不一樣）
// 分類依交易人使用的時機：今日（開盤前）、市場（盤後大盤與研究）、期權、籌碼、選股（含公司事件）
// 舊網址 #分頁 全部保留：分頁代號不變，只換所在的類別；新增 #macro（景氣與資金，從趨勢拆出）、#sitemap、#intl（國際行情）、#econ（總經與大事）
const ICON = p => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const NAV = [
  { k: "today", t: "今日", q: "開盤前要知道什麼", ic: ICON('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M5 19l1.4-1.4M17.6 6.4L19 5"/>'), subs: [
    { k: "home", t: "今日重點", d: "一句話摘要、明天 ±1σ 區間、關鍵籌碼在 60 日的位置", b: ["盤後摘要", "預期波動區間", "籌碼與情緒", "綜合判讀", "外資買賣超前 3 名", "夜盤與美股", "今天的事件"], f: "隨各班次更新（07:15、15:15、17:00、21:00）" },
    { k: "map", t: "交易地圖", d: "價位梯：σ 區間、選擇權壓力支撐、最大痛點、整數關卡排在同一根軸上", b: ["價位梯", "價位地圖（表格）", "基差與近遠月價差", "最大痛點", "未來幾天的總經事件"], f: "15:15 期貨班產生；07:15 補夜盤；17:00、21:00 重算" },
    { k: "pre", t: "盤前速覽", d: "夜盤、國際市場、匯率、今日結算與除權息、處置股、昨晚重大訊息", b: ["選擇權結算", "今日除權息", "處置中", "暫停先賣後買", "期貨夜盤", "匯率", "夜盤三大法人", "股票期貨夜盤", "期現價差留意", "國際市場與 ADR", "收盤後重大訊息"], f: "07:15" },
    { k: "sig", t: "綜合訊號", d: "短線與中期各面向的固定規則判讀與門檻", b: ["短線判讀", "中期判讀", "判讀門檻"], f: "17:00 先算一版；21:00 加入融資後定稿" },
    { k: "dt", t: "當沖觀察", d: "前一日上市櫃當沖比重，供今天盤前參考", b: ["上市當沖", "上櫃當沖"], f: "17:00 起（常在 17:30 後才公布）；21:00 確認" },
  ] },
  { k: "market", t: "市場", q: "盤後大盤怎麼了、大環境如何", ic: ICON('<path d="M3 20h18"/><path d="M4 16l5-5 4 3 7-8"/>'), subs: [
    { k: "mkt", t: "市場強弱", s: "盤後", d: "指數、漲跌家數、近 10 日量能與騰落、類股資金占比", b: ["加權與櫃買指數", "上市櫃漲跌家數", "近 10 日指數量能騰落", "上市類股漲跌與資金占比"], f: "17:00" },
    { k: "trend", t: "60 日走勢對照", s: "盤後", d: "指數、外資現貨與期貨、騰落、融資、P/C 同一條日期軸對照", b: ["6 張對照圖", "表格檢視"], f: "17:00；融資在 21:00 補上" },
    { k: "intl", t: "國際行情", s: "國際", d: "美債殖利率與利差、匯率、能源、金屬現在在近 60 日的高低位置", b: ["債券", "匯率", "能源", "金屬"], f: "每班都更新；07:15 是剛收盤的暫定值" },
    { k: "econ", t: "總經與大事", s: "國際", d: "本週美日中歐總經數據的時間、預期、前值，央行會議日與官方公告", b: ["本週總經數據", "央行會議日", "央行官方公告"], f: "每班都更新" },
    { k: "macro", t: "景氣與資金", s: "背景", d: "景氣對策信號、領先指標、PMI、外銷訂單、M1B、外匯存底（原本在「趨勢」下方）", b: ["景氣指標", "資金面"], f: "每月（每班都會檢查有沒有新的月資料）" },
    { k: "stat", t: "研究統計", s: "背景", d: "綜合訊號命中率、跳空回補、夜盤與美股連動、外資留倉成本（推估）", b: ["綜合訊號命中率", "跳空與回補", "夜盤與美股連動", "外資台指期留倉成本"], f: "21:00 補日 K 與美股收盤；其他班只重算" },
  ] },
  { k: "fo", t: "期權", q: "期貨選擇權籌碼與價位", ic: ICON('<path d="M7 20V5"/><path d="M3 9l4-4 4 4"/><path d="M17 4v15"/><path d="M13 15l4 4 4-4"/>'), subs: [
    { k: "fut", t: "台指期", d: "收盤行情、三大法人、散戶多空比、十大交易人、結算週期法人動向", b: ["收盤行情表", "三大法人籌碼變化", "散戶多空比", "散戶多空比走勢圖", "十大交易人", "結算週期法人動向"], f: "15:15；21:00 再確認" },
    { k: "opt", t: "選擇權支撐壓力", d: "台指 VIX 與歷史波動率、各到期系列壓力支撐、P/C 比", b: ["波動率", "支撐壓力", "全市場 P/C 比"], f: "15:15；VIX 跟股票資料（17:00）" },
    { k: "ob", t: "選擇權建倉", d: "三大法人買賣方未平倉與建倉熱區（含推測，已標示）", b: ["法人買賣方未平倉", "建倉熱區與推測"], f: "15:15；21:00 再確認" },
    { k: "sf", t: "股票期貨", d: "股票期貨成交、未平倉與價差", b: ["股票期貨排行"], f: "17:00" },
  ] },
  { k: "chip", t: "籌碼", q: "錢往哪裡去", ic: ICON('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/>'), subs: [
    { k: "cap", t: "權值股", s: "法人與排行", d: "市值前段個股的漲跌與三大法人", b: ["權值股表（外資／投信／自營／合計切換）"], f: "17:00" },
    { k: "stocks", t: "熱門個股", s: "法人與排行", d: "成交金額排行與法人買賣", b: ["熱門個股表"], f: "17:00" },
    { k: "etfs", t: "熱門 ETF", s: "法人與排行", d: "ETF 成交排行與法人買賣", b: ["熱門 ETF 表"], f: "17:00" },
    { k: "fi", t: "外資買賣超", s: "法人與排行", d: "外資買超、賣超前 20 大個股", b: ["買超前 20", "賣超前 20"], f: "17:00" },
    { k: "fi_etf", t: "ETF 外資", s: "法人與排行", d: "外資買超、賣超前 20 大 ETF", b: ["買超前 20", "賣超前 20"], f: "17:00" },
    { k: "fh", t: "外資持股", s: "法人與排行", d: "外資持股比率與變化", b: ["外資持股比率表"], f: "17:00" },
    { k: "mgn", t: "融資融券", s: "信用與大戶", d: "個股融資融券增減與使用率", b: ["融資融券表"], f: "21:00" },
    { k: "sbl", t: "借券賣出", s: "信用與大戶", d: "個股借券賣出餘額變化", b: ["借券賣出表"], f: "21:00" },
    { k: "big", t: "大戶持股", s: "信用與大戶", d: "集保千張大戶持股週變化", b: ["大戶持股表"], f: "每週（集保一週公布一次）" },
  ] },
  { k: "pick", t: "選股", q: "找標的、查個股、看公司事件", ic: ICON('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'), subs: [
    { k: "ss", t: "個股查詢", s: "篩選與查詢", d: "輸入代號看單一個股在各分頁的資料", b: ["個股資料卡"], f: "讀各分頁已存的資料" },
    { k: "val", t: "營收估值", s: "篩選與查詢", d: "營收成長 × 本益比 × 股價落後", b: ["營收估值表"], f: "21:00 確認（櫃買本益比常在 17:30 後）" },
    { k: "lt", t: "長期體質", s: "篩選與查詢", d: "長期財務體質篩選", b: ["長期體質表"], f: "21:00 確認" },
    { k: "scr", t: "籌碼篩選", s: "篩選與查詢", d: "依法人、融資、借券條件篩選個股", b: ["籌碼篩選表"], f: "17:00" },
    { k: "news", t: "重大訊息", s: "公司事件", d: "近 10 天重大訊息，可依日期、類別、熱門股篩選", b: ["重大訊息列表"], f: "每班都更新；休市日早上也會補抓" },
    { k: "exr", t: "除權息", s: "公司事件", d: "除權除息預告", b: ["除權息預告表"], f: "每班都更新" },
    { k: "bb", t: "庫藏股", s: "公司事件", d: "庫藏股買回進度", b: ["庫藏股表"], f: "17:00" },
    { k: "cb", t: "可轉債", s: "公司事件", d: "可轉債轉換價與溢價", b: ["可轉債表"], f: "17:00" },
  ] },
];
const SITEMAP = { k: "sitemap", t: "網站地圖" };
// go() 用 GROUPS 判斷分頁存在：由 NAV 產生；網站地圖掛在隱藏的「更多」（從頁首或側欄進入）
const GROUPS = NAV.map(g => [g.k, g.t, g.ic, g.subs.map(s => [s.k, s.t])]).concat([["more", "更多", "", [["sitemap", "網站地圖"]]]]);
const groupOf = t => GROUPS.find(g => g[3].some(([k]) => k === t)) || GROUPS[0];
const subOf = t => NAV.flatMap(g => g.subs.map(s => ({ ...s, g }))).find(s => s.k === t);

function drawNav() {
  const g = groupOf(tab), sub = subOf(tab), G = NAV.find(x => x.k === g[0]);
  document.getElementById("groups").innerHTML = NAV.map(x =>
    `<button data-g="${x.k}" class="${g[0] === x.k ? "on" : ""}" aria-current="${g[0] === x.k ? "page" : "false"}">${x.ic}<span>${x.t}</span></button>`).join("");
  // 子分頁：同一類裡依小標分段
  const tabs = document.getElementById("tabs");
  let last = null;
  tabs.innerHTML = G ? G.subs.map(s => { const head = s.s && s.s !== last ? `<span class="tg">${s.s}</span>` : ""; last = s.s; return head + `<button data-t="${s.k}" class="${tab === s.k ? "on" : ""}">${s.t}</button>`; }).join("") : "";
  tabs.hidden = !G;
  // 目前位置＋返回
  document.getElementById("crumb").innerHTML = tab === "sitemap"
    ? `<button class="bk" data-back>‹ 返回</button><b>網站地圖</b>`
    : `${tab === "home" ? "" : `<button class="bk" data-back>‹ 返回</button>`}<span>${G.t}</span>${sub.s ? `<span>${sub.s}</span>` : ""}<b>${sub.t}</b><span class="fq">更新：${sub.f}</span>`;
  // 桌機：左側整棵樹都展開
  document.getElementById("side").innerHTML = NAV.map(x => `<div class="sg"><p class="sgt">${x.t}<small>${x.q}</small></p>${x.subs.map(s => `<a href="#${s.k}" class="${tab === s.k ? "on" : ""}">${s.t}</a>`).join("")}</div>`).join("") +
    `<div class="sg"><a href="#sitemap" class="${tab === "sitemap" ? "on" : ""}">網站地圖</a></div>`;
  document.querySelectorAll("#groups button").forEach(b => b.onclick = () => go(NAV.find(x => x.k === b.dataset.g).subs[0].k));
  document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => go(b.dataset.t));
  document.querySelectorAll("[data-back]").forEach(b => b.onclick = () => history.length > 1 ? history.back() : go("home"));
  tabs.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" });
}

function renderSitemap() {
  return `<h2 class="sec">網站地圖</h2><div class="sc opt"><p class="mute">每一頁都能點過去。分類依使用時機：開盤前看「今日」，收盤後看「市場」，期貨選擇權看「期權」，資金流向看「籌碼」，找標的與公司事件看「選股」。</p>
  ${NAV.map(g => `<section class="smg"><h3>${g.t}<small>${g.q}</small></h3>${g.subs.map(s => `<a class="smi" href="#${s.k}"><span class="smt">${s.t}${s.s ? `<i>${s.s}</i>` : ""}</span><span class="smd">${s.d}</span><span class="smb">${s.b.join("・")}</span><span class="smf">更新：${s.f}</span></a>`).join("")}</section>`).join("")}
  <p class="fn">更新時間依自動更新的排程整理（台灣時間週一至五 07:15 盤前、15:15 期貨、17:00 股票、21:00 融資借券；15:15 以後每一班都會重抓全部盤後資料，資料來源公布後才會變成新的一天）。「確認」是指那一班會檢查資料是不是當天的，不是就大聲失敗。實際資料日期以頁面上方為準。導覽與這一頁由同一份設定產生，新增分頁只要改一個地方。</p></div>`;
}

function go(t, push = true) {
  // 個股查詢可以直接連到某一檔：#ss/6182
  const [t0, arg] = t.split("/");
  if (t0 === "ss" && arg) ssState.code = decodeURIComponent(arg);
  t = t0;
  if (!GROUPS.some(g => g[3].some(([k]) => k === t))) t = "home";
  const leaving = tab !== t;
  tab = t; sort = null;
  const h = t === "ss" && ssState.code ? "ss/" + ssState.code : t;
  if (push && location.hash.slice(1) !== h) history.pushState(null, "", "#" + h);
  if (leaving || arg) document.querySelector(".scroll").innerHTML = "";
  drawNav();
  if (data) { render(); window.scrollTo({ top: 0 }); }
}
window.addEventListener("popstate", () => go(location.hash.slice(1) || "home", false));

document.querySelectorAll("#view button").forEach(b => b.onclick = () => {
  document.querySelectorAll("#view button").forEach(x => x.classList.toggle("on", x === b));
  view = b.dataset.v; sort = null;
  if (data) render();
});

// 小走勢圖（交易地圖的基差、價差用）；缺值會斷開
function spark(vals, kind = "line") {
  const v = vals.map(x => x ?? null), n = v.length, ok = v.filter(x => x != null);
  if (ok.length < 2) return "";
  let lo = Math.min(...ok), hi = Math.max(...ok);
  if (kind === "bar") { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (lo === hi) { lo -= 1; hi += 1; }
  const W = 100, H = 28, y = x => H - 2 - (x - lo) / (hi - lo) * (H - 4), bw = W / n;
  let g = "";
  if (kind === "bar") {
    g = v.map((x, i) => x == null || x === 0 ? "" : `<rect class="${x > 0 ? "bu" : "bd2"}" x="${(i * bw + bw * 0.15).toFixed(2)}" width="${(bw * 0.7).toFixed(2)}" y="${Math.min(y(x), y(0)).toFixed(2)}" height="${Math.max(0.6, Math.abs(y(x) - y(0))).toFixed(2)}"/>`).join("");
  } else {
    let d = "", pen = false;
    v.forEach((x, i) => { if (x == null) { pen = false; return; } d += `${pen ? "L" : "M"}${(i * bw + bw / 2).toFixed(2)},${y(x).toFixed(2)}`; pen = true; });
    g = `<path class="sl2" d="${d}"/>`;
  }
  return `<svg class="spk" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${g}</svg>`;
}
// ---- 今日重點：一句話摘要、明天 ±1σ 價位軌、關鍵籌碼在近 60 日的位置（data/trend.json＋latest.json＋map.json）----
const sg2 = (v, d = 0) => v == null ? "-" : (v > 0 ? "+" : v < 0 ? "−" : "±") + num(Math.abs(v), d);
const ar2 = v => v > 0 ? "▲" : v < 0 ? "▼" : "";
// 小走勢圖：缺值（null）斷開並畫虛線，不連成假的急漲急跌（例如結算日沒有近遠月價差）
function spk2(arr, w = 88, h = 26) {
  const ok = arr.filter(v => v != null);
  if (ok.length < 2) return "";
  const lo = Math.min(...ok), hi = Math.max(...ok), n = arr.length;
  const X = i => (i / (n - 1)) * (w - 4) + 2, Y = v => h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6);
  const segs = []; let cur = [];
  arr.forEach((v, i) => { if (v == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push([X(i), Y(v)]); });
  if (cur.length) segs.push(cur);
  const zero = lo < 0 && hi > 0 ? `<line x1="0" x2="${w}" y1="${Y(0)}" y2="${Y(0)}" class="zl"/>` : "";
  const gaps = arr.map((v, i) => v == null ? `<line x1="${X(i)}" x2="${X(i)}" y1="2" y2="${h - 2}" class="gap"/>` : "").join("");
  const li = n - 1;
  return `<svg class="spk2" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${zero}${gaps}${segs.map(s => s.length > 1
    ? `<polyline points="${s.map(p => p.map(x => x.toFixed(1)).join(",")).join(" ")}"/>` : `<circle cx="${s[0][0]}" cy="${s[0][1]}" r="1.2"/>`).join("")}` +
    `${arr[li] != null ? `<circle class="last" cx="${X(li)}" cy="${Y(arr[li])}" r="2.6"/>` : ""}</svg>`;
}
// 百分位：近 60 筆（含今天）中小於等於今天的比例
const rank2 = (s, v) => Math.round(100 * s.filter(x => x <= v).length / s.length);
// 60 日位置條：點的位置＝百分位（0～100 等距），刻度也只標百分位；數值區間另外寫在下面一行（兩種刻度不混用）
function strip2(x) {
  const s = x.all, pct = rank2(s, x.val), prev = s.slice(-5, -1).filter(v => v != null).map(v => rank2(s, v));
  const hot = pct <= 10 || pct >= 90, f = x.fmt;
  const chg = x.chg != null ? `<small class="${cls(x.chg)}">${ar2(x.chg)} ${sg2(x.chg, x.chgd ?? f)}${x.chgu ? " " + x.chgu : ""}</small>` : x.note ? `<small class="mute">${x.note}</small>` : "";
  const v = (x.signed ? sg2(x.val, f) : num(x.val, f)) + (x.unit === "%" ? "%" : x.unit ? `<span class="u"> ${x.unit}</span>` : "");
  return `<a class="st2 ${hot ? "hot" : ""}" href="#${x.go}"><span class="nm">${x.name}<small>${md(x.date)}</small></span><span class="v ${x.colored ? cls(x.val) : ""}">${v}${chg}</span>
  <span class="rbar"><i class="rz" style="left:0;width:10%"></i><i class="rz" style="left:90%;width:10%"></i>${prev.map(p => `<i class="rpd" style="left:${p}%"></i>`).join("")}<i class="rdt" style="left:${pct}%"></i></span>
  <span class="rax"><span>0</span><span>${s.length} 日第 <b>${pct}</b> 百分位${hot ? "・極端" : ""}</span><span>100</span></span>
  <span class="rrg">${s.length} 日區間 ${num(Math.min(...s), f > 1 ? 1 : f)} ～ ${num(Math.max(...s), f > 1 ? 1 : f)}</span>${spk2(s.slice(-20))}</a>`;
}
// 首頁用的 6 個指標。期貨欄位（外資淨 OI、散戶多空比）在 15:15 就更新，可能比 trend.json（股票日）多一天：
// 這時把今天的期貨值接在序列後面，百分位與日期都用今天的（舊版首頁卡片把 12/23 的值配上 12/22 的百分位）
function homeItems(tr) {
  const d = data, f = d.fut, rows = tr.rows.slice(-60), last = rows.at(-1), col = k => rows.map(r => r[k]);
  const items = [];
  const futNewer = f && f.date > last.date;
  const withFut = (k, v) => { const s = col(k).filter(x => x != null); if (futNewer && v != null) s.push(v); return s.slice(-60); };
  const fx = f?.inst.find(r => r.name === "外資"), mtx = f?.retail?.rows.find(r => r.code === "MTX");
  if (fx) items.push({ name: "外資台指期淨未平倉", go: "fut", val: fx.fut, chg: fx.fut_d, chgu: "口", unit: "口", fmt: 0, signed: true, date: futNewer ? f.date : last.date, all: withFut("fi_oi", futNewer ? fx.fut : null) });
  if (mtx?.ratio != null) items.push({ name: "小台散戶多空比", go: "fut", val: mtx.ratio, chg: mtx.ratio_d, chgu: "點", unit: "%", fmt: 2, signed: true, date: futNewer ? f.date : last.date, all: withFut("MTX", futNewer ? mtx.ratio : null) });
  const fin = col("fin_amt"), fl = [...rows].reverse().find(r => r.fin_amt != null);
  if (fl) { const i = rows.indexOf(fl), p = rows.slice(0, i).reverse().find(r => r.fin_amt != null);
    items.push({ name: "融資餘額", go: "mgn", val: fl.fin_amt, chg: p ? fl.fin_amt - p.fin_amt : null, chgd: 2, chgu: "億", unit: "億", fmt: 0, date: fl.date, all: fin.filter(x => x != null) }); }
  // 股票端各欄公布時間不同（例如外資買賣超、融資晚於指數）：各自用最後一筆有值的那天，日期跟著標
  const lastOf = k => [...rows].reverse().find(r => r[k] != null);
  const fr = lastOf("fi"), fi = col("fi").filter(x => x != null);
  if (fr) items.push({ name: "外資現貨（上市）", go: "fi", val: fr.fi, unit: "億", fmt: 2, signed: true, colored: true, date: fr.date, all: fi,
    note: `20 日累計 ${sg2(fi.slice(-20).reduce((a, x) => a + x, 0), 0)} 億` });
  const vr = lastOf("vix");
  if (vr) items.push({ name: "台指 VIX", go: "opt", val: vr.vix, fmt: 2, date: vr.date, all: col("vix").filter(x => x != null) });
  const ir = lastOf("index");
  if (ir) items.push({ name: "加權指數", go: "mkt", val: ir.index, fmt: 2, date: ir.date, all: col("index").filter(x => x != null),
    chg: ir.change != null ? ir.change / (ir.index - ir.change) * 100 : null, chgd: 2, chgu: "%" });
  return items;
}
// 明天的 ±1σ／±2σ 與最近的選擇權價位排在同一條軌上（data/map.json）
function rail2(mp) {
  const R = mp.range, lo = R.dn2 - R.sigma_pts * 0.2, hi = R.up2 + R.sigma_pts * 0.2, P = v => ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) * 100).toFixed(2) + "%";
  const nm = mp.night?.moved_pts != null ? mp.night.close : null;   // 夜盤收只標位置（超出軌道就貼邊），不當中心
  const opt = mp.levels.filter(l => l.kind === "opt" || l.kind === "pain");
  const res = opt.filter(l => l.kind === "opt" && l.price > mp.ref).at(-1), sup = opt.find(l => l.kind === "opt" && l.price < mp.ref), pain = opt.find(l => l.kind === "pain");
  const tag = l => l.kind === "pain" ? "痛點" : l.label.startsWith("壓力") ? "壓力" : "支撐";
  // 上方標籤：最近的壓力、支撐、痛點（太靠近的併成一個標籤）
  const lab = [res, sup, pain].filter(Boolean).sort((a, b) => a.price - b.price), groups = [];
  lab.forEach(l => { const g = groups.at(-1); if (g && l.price - g.at(-1).price < R.sigma_pts * 0.35) g.push(l); else groups.push([l]); });
  return `<a class="rail2" href="#map" aria-label="交易地圖"><span class="b2" style="left:${P(R.dn2)};width:calc(${P(R.up2)} - ${P(R.dn2)})"></span><span class="b1" style="left:${P(R.dn1)};width:calc(${P(R.up1)} - ${P(R.dn1)})"></span>
  ${[[R.dn2, "−2σ"], [R.dn1, "−1σ"], [R.up1, "+1σ"], [R.up2, "+2σ"]].map(([v, t]) => `<span class="tk" style="left:${P(v)}"></span><span class="rlb rbot" style="left:${P(v)}">${t}</span>`).join("")}
  ${lab.map(l => `<span class="tk o" style="left:${P(l.price)}"></span>`).join("")}
  ${groups.map((g, i) => `<span class="rlb rtop${i % 2 ? " r2" : ""}" style="left:${P(g.reduce((a, l) => a + l.price, 0) / g.length)}">${g.map(l => `${tag(l)} ${num(l.price)}`).join("・")}</span>`).join("")}
  ${nm != null ? `<span class="ngt" style="left:${P(nm)}"></span><span class="ngtl" style="left:${P(nm)}">夜 ${num(mp.night.close)}</span>` : ""}
  <span class="now" style="left:${P(mp.ref)}"></span><span class="nowl" style="left:${P(mp.ref)}">${num(mp.ref)}</span></a>`;
}
const pill2 = lean => lean == null ? `<span class="mute">—</span>` : lean > 0 ? `<span class="leanpill up">▲ 多</span>` : lean < 0 ? `<span class="leanpill down">▼ 空</span>` : `<span class="leanpill mid">● 中</span>`;
function renderHome() {
  const d = data, f = d.fut, s = d.signals;
  const tr = need("trend", ["home"]), ev = need("events_brief", ["home"]), pre = need("pre", ["home", "pre"]), mp = need("map", ["map", "home"]);
  const okMap = mp && !mp.error && mp.ref != null && mp.range;
  const items = tr && !tr.error && tr.rows?.length ? homeItems(tr) : null;
  // 一句話摘要：全部由固定規則組成
  const t = s?.terms, fx = f?.inst.find(r => r.name === "外資"), fin = items?.find(x => x.name === "融資餘額");
  const verdict = t ? (t.short.verdict === t.mid.verdict ? `短線與中期判讀都是${t.short.verdict}` : `短線判讀${t.short.verdict}、中期判讀${t.mid.verdict}`) : "";
  const fxs = fx && fx.fut_d ? `外資台指期淨${fx.fut < 0 ? "空" : "多"}單${(fx.fut < 0) === (fx.fut_d < 0) ? "增加" : "減少"} ${num(Math.abs(fx.fut_d))} 口` : "";
  const finP = fin ? rank2(fin.all, fin.val) : null, fins = finP == null ? "" : `融資餘額在近 ${fin.all.length} 日的第 ${finP} 百分位${finP <= 20 ? "（低檔）" : finP >= 80 ? "（高檔）" : ""}`;
  const deck = [verdict, fxs, fins].filter(Boolean).join("；");
  const lead = okMap ? `台指期結算 <em>${num(mp.ref)}</em>，預估明天一個標準差落在 ${num(mp.range.dn1)} 到 ${num(mp.range.up1)}。`
    : f ? `台指期收 <em>${num(f.index?.close ?? f.market?.[0]?.close)}</em>。` : `加權指數 <em>${num(d.market_breadth?.twse.index, 2)}</em>。`;
  const lede = `<div class="lede"><p class="kick">盤後摘要・依固定規則組句・股票 ${md(d.date)}${f ? `・期貨 ${md(f.date)}` : ""}</p><h1 class="lead">${lead}</h1>
    ${deck ? `<p class="deck">${deck}。</p>` : ""}<p class="how">這段文字由固定規則把當天數字組成句子，不是預測，也不構成投資建議。</p>
    ${okMap ? rail2(mp) + `<p class="side2"><span>灰帶：以 ${md(mp.fut_date)} 日盤結算價為中心的 ±1σ／±2σ（台指 VIX ${num(mp.range.vix, 2)} 換算）${mp.night ? `；${nightTxt(mp.night)}` : ""}</span><span>藍：選擇權價位・點進去看交易地圖</span></p>` : ""}</div>`;
  const strips = items ? `<div class="sts">${items.map(strip2).join("")}</div><p class="fn">位置條：點＝今天在近 60 個交易日的百分位（等距 0～100），淡點＝前 4 天；兩端深色是前後 10%。數值區間寫在條下方，右邊小圖是近 20 日。</p>`
    : `<div class="empty">${tr?.error ? "趨勢資料尚未產生" : "載入中…"}</div>`;
  const names = ["現貨籌碼", "期權籌碼", "市場廣度", "情緒槓桿", "指數位置"];
  const lean = (term, n) => t?.[term].dims.find(x => x.name === n)?.lean;
  const sig = t ? `<table class="sig2"><thead><tr><th>面向</th><th>短線</th><th>中期</th></tr></thead><tbody>${names.filter(n => lean("short", n) != null || lean("mid", n) != null)
    .map(n => `<tr><td>${n}</td><td>${pill2(lean("short", n))}</td><td>${pill2(lean("mid", n))}</td></tr>`).join("")}</tbody></table>` : `<p class="mute">綜合分析尚未產生</p>`;
  const top = (rs, c) => rs.slice(0, 3).map(r => `<li><span>${esc(r.name)}</span><span class="${cls(r.fi_today)}">${sg2(r.fi_today)}</span></li>`).join("") || `<li class="mute">無</li>`;
  const fiTop = `<div class="two2"><ol class="tp2">${top(d.fi_buy)}</ol><ol class="tp2">${top(d.fi_sell)}</ol></div>`;
  let night = "";
  if (pre && !pre.error) {
    const n = pre.night?.find(x => x.code === "TX"), w = (pre.world?.markets || []).filter(x => ["^GSPC", "^IXIC", "^SOX", "TSM"].includes(x.sym));
    night = pre.date === twToday() && n
      ? `<ol class="tp2"><li><span>台指期夜盤</span><span><b>${num(n.close)}</b> <span class="${cls(n.change)}">${ar2(n.change)} ${num(Math.abs(n.change))}（${sg(n.pct, 2)}%）</span></span></li>${w.map(x => `<li><span>${esc(x.name)}</span><span class="${cls(x.pct)}">${ar2(x.pct)} ${sg2(x.pct, 2)}%</span></li>`).join("")}</ol>`
      : `<p class="mute">目前是 ${md(pre.date)} 的盤前資料；交易日早上 07:15 更新</p>`;
  }
  let evs = `<p class="mute">${ev?.error ? "尚未產生" : "載入中…"}</p>`;
  const o = f?.opt?.series?.[0], late = o && o.exp < twToday();
  if (ev && !ev.error) {
    const today = twToday(), hot = hotCodes(), nd = ev.news_date, nHot = ev.news_codes.filter(c => hot.has(c)).length;
    const nextEx = ev.exright.find(x => x.d > today)?.d, exN = nextEx ? ev.exright.filter(x => x.d === nextEx).length : 0;
    const nextHi = okMap ? mp.calendar?.events?.find(e => e.impact === "高" && new Date(e.at) > Date.now()) : null;
    evs = `<ol class="tp2"><li><span>重大訊息${nd ? `（${nd === today ? "今天" : md(nd)}）` : ""}</span><span>${ev.news_codes.length} 則・熱門股 ${nHot} 則</span></li>
      <li><span>下次除權息</span><span>${nextEx ? `${md(nextEx)} ${exN} 檔` : "-"}</span></li>${o ? `<li><span>下次結算</span><span>${late ? "延後・" : ""}${esc(o.label.split("（")[0])}</span></li>` : ""}
      ${nextHi ? `<li><span>下個高重要度事件</span><span>${esc(nextHi.at.slice(5, 16).replace("T", " "))}</span></li>` : ""}</ol>`;
  }
  const sb = s?.sbl;
  const sbl = sb ? `<ol class="tp2"><li><span>全市場餘額變化</span><span class="${cls(sb.chg)}">${sg2(sb.chg)} 張</span></li>${sb.top.length ? `<li><span>增加最多</span><span>${sb.top.map(x => esc(x.name)).join("、")}</span></li>` : ""}</ol>` : `<p class="mute">約晚上 9 點後公布</p>`;
  const hh = (t, sub, to, lk) => `<h2 class="hh">${t}${sub ? `<small>${sub}</small>` : ""}${to ? `<a href="#${to}">${lk} ›</a>` : ""}</h2>`;
  return `<div class="h2w">${lede}
  <div>${hh("籌碼與情緒", "點一列看細節")}${strips}</div>
  <div>${hh("綜合判讀", "", "sig", "看門檻")}${sig}
  ${hh("外資買賣超前 3 名", `張・${md(d.date)}`, "fi", "全部")}${fiTop}
  ${pre && !pre.error ? hh("夜盤與美股", pre.updated_at ? pre.updated_at.slice(5, 16).replace("T", " ").replace("-", "/") : "", "pre", "盤前速覽") + night : ""}
  ${hh("今天的事件", "", "news", "重大訊息")}${evs}
  ${hh("借券賣出", sb ? md(sb.date) : "", "sbl", "全部")}${sbl}</div></div>`;
}
// 交易地圖：價位梯放在原本內容的最上面，原本的價位表留作精確數字
function ladder2(M) {
  const R = M.range, H = 540, lo = R.dn2 - R.sigma_pts * 0.2, hi = R.up2 + R.sigma_pts * 0.2, y = v => (hi - v) / (hi - lo) * H;
  const L = M.levels.filter(l => l.price >= lo && l.price <= hi), left = L.filter(l => ["sigma", "round"].includes(l.kind)), right = L.filter(l => ["opt", "pain"].includes(l.kind));
  const place = arr => { let last = -99; return arr.slice().sort((a, b) => b.price - a.price).map(l => { const t = Math.max(y(l.price) - 9, last + 30); last = t; return [l, t]; }); };
  const lab = l => l.label.replace(/（.*/, "").replace("整數關卡", "整數").replace(/^壓力/, "壓力 ").replace(/^支撐/, "支撐 ").replace("最大痛點", "痛點");
  const ex = l => (l.label.match(/（(.*)）/) || [, ""])[1];
  const dd = l => `<i>${sg2(l.price - M.ref)}</i>`;
  const cl = L.filter(l => l.cluster).map(l => l.price);
  const h = Math.max(H, ...place(left).concat(place(right)).map(([, t]) => t + 34));
  return `<h2 class="sec">價位梯</h2><div class="sc opt"><div class="lad2" style="height:${h}px">
   <span class="rbd" style="top:${y(R.up2)}px;height:${y(R.dn2) - y(R.up2)}px;opacity:.55"></span><span class="rbd" style="top:${y(R.up1)}px;height:${y(R.dn1) - y(R.up1)}px"></span><span class="rax"></span>
   ${cl.map(p => `<span class="rcl" style="top:${y(p) - 6}px"></span>`).join("")}
   ${left.map(l => `<span class="lv l" style="top:${y(l.price)}px"></span>`).join("")}${right.map(l => `<span class="lv r" style="top:${y(l.price)}px"></span>`).join("")}
   ${place(left).map(([l, t]) => `<span class="tx l" style="top:${t}px"><b>${num(l.price)}</b>${lab(l)} ${dd(l)}</span>`).join("")}
   ${place(right).map(([l, t]) => `<span class="tx r" style="top:${t}px"><b>${num(l.price)}</b>${lab(l)} ${ex(l) ? `<i>${esc(ex(l))}</i>` : ""} ${dd(l)}</span>`).join("")}
   ${M.night?.moved_pts != null && M.night.close >= lo && M.night.close <= hi ? `<span class="rngt" style="top:${y(M.night.close)}px"></span><span class="rngtl" style="top:${y(M.night.close)}px">夜 ${num(M.night.close)}</span>` : ""}
   <span class="rref" style="top:${y(M.ref)}px"></span><span class="rrefl" style="top:${y(M.ref)}px">基準 ${num(M.ref)}</span></div>
   <p class="side2"><span>← σ 區間・整數關卡（黃＝60 點內有不同種類價位）</span><span>選擇權壓力支撐・痛點 →</span></p></div>`;
}

// ---- 手機寬表格：只顯示放得下的關鍵欄，其餘欄位按該列的「＋」展開；表格上方寫明收起了哪些欄 ----
// 保留順序：排名／名稱欄、目前排序的欄，接著由左到右放到滿為止。表頭有跨欄的列（例如「外資及陸資（張）」）手機上隱藏。
function compactTables(box) {
  if (!isMob()) return;
  box.querySelectorAll("table").forEach(t => {
    if (t.closest(".lad2") || t.classList.contains("sig2") || t.dataset.cp) return;
    const wrap = t.parentElement, avail = (wrap?.clientWidth || innerWidth) - 2;
    // 表格寬 100%：放得下時 offsetWidth 等於容器寬，放不下才會更寬
    const over = () => { const cw = (wrap?.clientWidth || innerWidth) + 1; return Math.max(t.offsetWidth, t.scrollWidth) > cw || (wrap && wrap.scrollWidth > cw); };
    if (!over()) return;
    // 外資買賣超的兩張表用固定欄寬對齊：手機收合時拿掉，否則收起的欄還佔著寬度
    if (t.querySelector("colgroup")) { t.querySelector("colgroup").remove(); t.classList.remove("fx"); }
    const hr = t.tHead ? [...t.tHead.rows] : [], head = hr.at(-1);
    const body = [...(t.tBodies[0]?.rows || [])].filter(r => !r.classList.contains("vd") && !r.classList.contains("xd") && r.cells.length > 1);
    if (!head || !body.length) return;
    const n = head.cells.length;
    if (n < 3 || [...head.cells].some(c => c.colSpan > 1) || body.some(r => r.cells.length !== n || [...r.cells].some(c => c.colSpan > 1))) return;
    const w = [...head.cells].map((c, i) => Math.max(c.offsetWidth, ...body.slice(0, 20).map(r => r.cells[i].offsetWidth)));
    const ni = [...body[0].cells].findIndex(c => c.classList.contains("name"));
    const si = [...head.cells].findIndex(c => c.classList.contains("asc") || c.classList.contains("desc"));
    const keep = [], btnW = 34;   // keep：依優先順序
    let used = btnW;
    const add = i => { if (i >= 0 && i < n && !keep.includes(i) && (used + w[i] <= avail || keep.length < 2)) { keep.push(i); used += w[i]; } };
    if (ni >= 0) { for (let i = 0; i < ni; i++) if (w[i] < 48) add(i); add(ni); } else add(0);
    add(si);
    // 每組法人欄的第一欄（例如「當日」）是這張表的重點
    [...head.cells].forEach((c, i) => { if (c.classList.contains("gl")) add(i); });
    for (let i = 0; i < n; i++) add(i);
    if (keep.length === n) return;
    t.dataset.cp = "1"; t.classList.add("cp");
    hr.slice(0, -1).forEach(r => r.classList.add("xh"));
    const rowsAll = [head, ...body];
    // 合計列等有跨欄的列：跨欄數扣掉被收起的欄（原本的跨欄數記在 data-os）
    const others = [...(t.tFoot?.rows || []), ...[...(t.tBodies[0]?.rows || [])].filter(r => !body.includes(r) && !r.classList.contains("vd"))];
    others.forEach(r => [...r.cells].forEach(c => c.dataset.os = c.colSpan));
    const apply = () => {
      rowsAll.forEach(r => [...r.cells].forEach((c, i) => c.classList.toggle("xc", i < n && !keep.includes(i))));
      others.forEach(r => { let col = 0; [...r.cells].forEach(c => { if (c.classList.contains("xb")) return; const span = +c.dataset.os, hid = [...Array(span).keys()].filter(k => col + k < n && !keep.includes(col + k)).length; col += span;
        c.classList.toggle("xc", hid >= span); if (hid < span) c.colSpan = span - hid; }); });
    };
    apply();
    const th = document.createElement("th"); th.className = "xb"; th.setAttribute("aria-label", "展開"); head.appendChild(th);
    const btns = body.map(r => { const td = document.createElement("td"); td.className = "xb"; r.appendChild(td); return td; });
    const obtns = others.map(r => { const td = document.createElement("td"); td.className = "xb"; r.appendChild(td); return td; });
    // 欄位收起後其他欄會變寬（原本換行的字變成一行）：還是太寬就再從優先順序最後面收一欄，最少留 2 欄
    while (over() && keep.length > 2) { keep.pop(); apply(); }
    const hide = [...Array(n).keys()].filter(i => !keep.includes(i)), label = i => head.cells[i].textContent.trim();
    // 每列的「＋」：列出這一列被收起的欄（合計列也一樣，欄名用它起始的那一欄）
    const cellsOf = r => { if (body.includes(r)) return hide.map(i => [label(i), r.cells[i]]);
      let col = 0; return [...r.cells].filter(c => !c.classList.contains("xb")).map(c => { const at = col; col += +c.dataset.os; return [at, c]; })
        .filter(([, c]) => c.classList.contains("xc") && c.textContent.trim()).map(([at, c]) => [label(at), c]); };
    [...body.map((r, ri) => [r, btns[ri]]), ...others.map((r, ri) => [r, obtns[ri]])].forEach(([r, td]) => {
      if (!cellsOf(r).length) return;
      const b = document.createElement("button"); b.type = "button"; b.textContent = "＋"; b.setAttribute("aria-label", "看其餘欄位"); b.setAttribute("aria-expanded", "false");
      b.onclick = e => {
        e.stopPropagation();
        const nx = r.nextElementSibling;
        if (nx?.classList.contains("xd")) { nx.remove(); b.textContent = "＋"; b.setAttribute("aria-expanded", "false"); return; }
        const d = document.createElement("tr"); d.className = "xd";
        d.innerHTML = `<td colspan="${keep.length + 1}"><dl>${cellsOf(r).map(([lb, c]) => `<dt>${esc(lb)}</dt><dd class="${c.className.replace("xc", "")}">${c.innerHTML}</dd>`).join("")}</dl></td>`;
        r.after(d); b.textContent = "－"; b.setAttribute("aria-expanded", "true");
      };
      td.appendChild(b);
    });
    const note = document.createElement("p"); note.className = "cpn";
    note.textContent = `手機只顯示 ${keep.length} 欄；按每列右邊的 ＋ 看其餘 ${hide.length} 欄：${hide.map(label).join("、")}`;
    (t.closest(".sc") || t).before(note);
  });
}

// ---- 警告：股票資料沒更新、自動更新失敗或太久沒跑，合併成一行（可展開看全文），每個分頁都在頁首 ----
let stockMsg = "", healthMsgs = [];
function drawAlerts() {
  const el = document.getElementById("alerts");
  if (!el) return;
  const all = [...healthMsgs, ...(stockMsg ? [stockMsg] : [])];
  if (!all.length) { el.hidden = true; el.innerHTML = ""; return; }
  const open = el.querySelector("details")?.open;
  const short = all.map(m => m.short).join("・");
  el.hidden = false;
  el.innerHTML = `<details class="alert ${all.some(m => m.lv === "err") ? "err" : "info"}"${open ? " open" : ""}><summary><b>⚠</b><span>${short}</span><i>${all.length > 1 || all.some(m => m.long !== m.short) ? "詳情" : ""}</i></summary>${all.map(m => `<p>${m.long}</p>`).join("")}</details>`;
}

tab = location.hash.slice(1) || "home";
drawNav();

// 自動更新健康狀態（data/status.json，每次排程結束都會寫）：最近一次失敗，或太久沒執行（cron-job.org 停擺）就大聲顯示
let health = null;
const HEALTH_MAX_HOURS = 12;   // 兩班排程最長間隔約 10～11 小時（21:00 → 隔天 07:15），同 scripts/check_fresh.py
function showHealth() {
  if (!health) return;
  const at = new Date(health.at), hours = (Date.now() - at) / 3600e3, when = health.at.replace("T", " ").slice(5, 16);
  healthMsgs = [];
  if (hours > HEALTH_MAX_HOURS) healthMsgs.push({ lv: "err", short: `已 ${Math.floor(hours)} 小時沒自動更新`, long: `自動更新已 ${Math.floor(hours)} 小時沒有執行（最後一次 ${when}），以下資料可能過期` });
  else if (health.ok === false) healthMsgs.push({ lv: "err", short: `${when.slice(6)} 自動更新失敗`, long: `最近一次自動更新（${when}）失敗：${esc((health.error || "").replace(/https?:\/\/([^/\s]+)\S*/g, "$1").slice(0, 120))}${health.run ? `　<a href="${esc(health.run)}" target="_blank" rel="noopener">執行紀錄</a>` : ""}` });
  drawAlerts();
}
fetch("data/status.json", { cache: "no-cache" })
  .then(r => r.ok ? r.json() : null)
  .then(j => { health = j; showHealth(); })
  .catch(() => {});

fetch("data/latest.json", { cache: "no-cache" })
  .then(r => { if (!r.ok) throw 0; return r.json(); })
  .then(j => {
    data = j;
    const hm = t => t.replace("T", " ").slice(0, 16);
    // 股票與期貨各自更新，日期分開標示；股票還沒更新時顯示的是前一交易日
    let meta = `股票資料日期 ${j.date}（${j.market}）・更新 ${hm(j.updated_at)}`;
    if (j.fut) meta += `　期貨資料日期 ${j.fut.date}${j.fut.updated_at ? `・更新 ${hm(j.fut.updated_at)}` : ""}`;
    const behind = j.fut && j.fut.date > j.date;
    const last = [j.updated_at, j.fut?.updated_at].filter(Boolean).sort().at(-1);
    const short = `股票 ${md(j.date)}${j.fut ? `・期貨 ${md(j.fut.date)}` : ""}・更新 ${md(last.slice(0, 10))} ${last.slice(11, 16)}`;
    // 股票資料沒更新：分清楚「尚未公布」與「抓取失敗」（後者舊版也顯示成尚未公布）
    const ss = j.stock_status;
    stockMsg = ss?.state === "error"
      ? { lv: "err", short: `股票資料抓取失敗，顯示 ${md(j.date)}`, long: `股票資料抓取失敗（${hm(ss.at).slice(5)}），目前顯示 ${j.date}；下一班排程會再抓` }
      : behind ? { lv: "info", short: `股票資料是 ${md(j.date)}（尚未公布）`, long: `股票盤後資料尚未公布，目前顯示前一交易日（${j.date}）；期貨已更新至 ${j.fut.date}` } : "";
    document.getElementById("meta").innerHTML = `<span class="mfull">${meta}</span><span class="mshort">${short}</span>`;
    drawAlerts();
    showHealth();
    go(location.hash.slice(1) || "home", false);
  })
  .catch(() => {
    document.getElementById("meta").textContent = "";
    document.querySelector(".scroll").innerHTML =
      '<div class="empty">尚無資料。請先執行 scripts/fetch_data.py，或等待排程第一次更新。</div>';
  });
