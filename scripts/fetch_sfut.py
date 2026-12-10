"""股票期貨：期現貨價差（含扣除預期現金股利）、未平倉增減、成交量與期現量比、近遠月價差。

來源：
  - 期交所「股票期貨、選擇權商品標的」cht/2/stockLists：商品代碼（期貨契約＝代碼＋F）、標的證券、每口股數。
    同一檔股票可能有一般型（2,000 股）與小型（100 股）等多個商品，彙總時一律換算成「張」（1,000 股）。
    清單快取在 data/sfut/products.json，超過 PRODUCT_DAYS 天才重抓。
  - 期交所每日行情 cht/3/futDataDown（commodity_id=all，一次下載全部期貨）。
  - 現貨收盤價、成交量用 fetch_data 已抓好的 quotes；除權息預告用 data/events.json。
每天把各標的「未平倉（換算張）」快取在 data/sfut/YYYYMMDD.json，算 1 日、5 日增減；缺的交易日會回頭向期交所補抓。
輸出 data/sfut.json。
"""
import html
import json
import re
from datetime import date, timedelta
from pathlib import Path

import fetch_fut
from fetch_fut import fnum, rng

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "sfut"
OUT = ROOT / "data" / "sfut.json"
PRODUCTS = CACHE / "products.json"
STOCK_LISTS = "https://www.taifex.com.tw/cht/2/stockLists"
CONTRACT_ADJ = "https://www.taifex.com.tw/data_gov/taifex_open_data.asp?data_name=ContractAdj"
PRODUCT_DAYS = 7
KEEP = 8               # 未平倉快取保留幾個交易日（算 5 日增減）
MAX_BACKFILL = 6       # 一次最多回頭補抓幾天

# 期現貨套利粗估（%）：用期貨收盤時的最後最佳買賣價（實際掛得到的價格）對現貨收盤價，扣掉來回成本後還有價差才標示
STOCK_FEE = 0.1425     # 現股手續費（每邊，未打折，保守估計）
TAX_STOCK, TAX_ETF = 0.3, 0.1   # 證交稅（賣出時）
FUT_TAX = 0.002        # 股票期貨交易稅（每邊，十萬分之二）
FUNDING = 2.0          # 正價差：買現股的資金成本（年利率）
SHORT_FEE = 0.08       # 逆價差：融券手續費（借券費另計，未含）
MIN_FUT_LOTS = 100     # 近月代表契約成交至少這麼多張
MIN_SPOT_LOTS = 500    # 現貨成交至少這麼多張
MAX_SPREAD = 0.5       # 期貨最後買賣價差占股價超過這麼多，視為報價不可靠
LIMIT = 9.5            # 現貨漲跌幅達這麼多（接近漲跌停）時買不到／賣不掉，不判斷


def third_wed(ym):
    """股票期貨最後交易日：到期月份第三個星期三（遇假日順延，這裡不處理）"""
    d = date(int(ym[:4]), int(ym[4:]), 1)
    d += timedelta(days=(2 - d.weekday()) % 7)
    return d + timedelta(days=14)


def products(get_text, today):
    """{商品代碼: (標的代號, 標的簡稱, 每口股數)}"""
    try:
        c = json.loads(PRODUCTS.read_text(encoding="utf-8"))
        if (today - date.fromisoformat(c["date"])).days < PRODUCT_DAYS and len(c["products"]) >= 200:
            return {k: tuple(v) for k, v in c["products"].items()}
    except (OSError, ValueError, KeyError):
        pass
    t = get_text(STOCK_LISTS)
    m = {}
    for r in re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S):
        c = [html.unescape(re.sub(r"<[^>]+>", "", x)).strip() for x in re.findall(r"<td[^>]*>(.*?)</td>", r, re.S)]
        if len(c) >= 12 and re.fullmatch(r"[A-Z0-9]{2,3}", c[0]) and "股票期貨" in c[4]:
            sh = fnum(c[11])
            if c[2] and sh:
                m[c[0]] = (c[2], c[3], int(sh))
    if len(m) < 200:
        raise RuntimeError(f"期交所股票期貨標的清單只解析到 {len(m)} 個商品，網頁格式可能改了")
    CACHE.mkdir(parents=True, exist_ok=True)
    PRODUCTS.write_text(json.dumps({"date": today.isoformat(), "products": m}, ensure_ascii=False), encoding="utf-8")
    return m


def day(d, prods):
    """回傳 {商品代碼F: {月份: {vol, oi, settle, close, chg_pct}}}，只留股票期貨的月契約"""
    rows = fetch_fut.day_rows("futDataDown", f"down_type=1&commodity_id=all&commodity_id2=&{rng(d)}", d, "全部期貨行情")
    out = {}
    for r in rows:
        k, m = r.get("契約", "").strip(), r.get("到期月份(週別)", "").strip()
        if not k.endswith("F") or k[:-1] not in prods or not (m.isdigit() and len(m) == 6):
            continue
        q = out.setdefault(k, {}).setdefault(m, {"vol": 0, "night": 0, "oi": 0, "settle": None, "close": None, "chg_pct": None})
        v = int(fnum(r.get("成交量")) or 0)
        q["vol"] += v                                          # 一般＋盤後（前一晚夜盤記在今天）
        if r.get("交易時段", "").strip() == "盤後":
            q["night"] += v
        else:
            q["day"] = True
            q["oi"] = int(fnum(r.get("未沖銷契約數")) or 0)
            q["settle"] = fnum(r.get("結算價")) or None
            q["close"] = fnum(r.get("收盤價")) or None
            q["chg_pct"] = fnum(r.get("漲跌%"))
            q["bid"] = fnum(r.get("最後最佳買價")) or None
            q["ask"] = fnum(r.get("最後最佳賣價")) or None
    if len(out) < 100:
        raise RuntimeError(f"期交所 {d} 股票期貨行情只有 {len(out)} 個商品，格式可能改了")
    return out


def aggregate(data, prods):
    """各標的合計：未平倉、成交量、其中夜盤成交量（換算張）。
    當天沒有任何日盤資料列的商品不算（例如國外成分 ETF 期貨一般時段收得較晚，15:15 時還沒公布），
    以免把未平倉當成 0，造成假的大幅減少（隔天又變成假的大幅增加）。"""
    agg = {}
    for k, months in data.items():
        if not any(q.get("day") for q in months.values()):
            continue
        code, _, sh = prods[k[:-1]]
        a = agg.setdefault(code, [0.0, 0.0, 0.0])
        a[0] += sum(q["oi"] for q in months.values()) * sh / 1000
        a[1] += sum(q["vol"] for q in months.values()) * sh / 1000
        a[2] += sum(q["night"] for q in months.values()) * sh / 1000
    return {c: [round(x, 1) for x in a] for c, a in agg.items()}


def rep(data, prods, today):
    """每個標的挑近月成交量最大的商品當代表（價格用它），一般型與小型價格相同。
    回傳 {代號: (商品, 近月, 次月, 近月成交口數, 每口股數)}"""
    by = {}
    for k, months in data.items():
        code, _, sh = prods[k[:-1]]
        near, nxt = pick(months, today)
        if not near:
            continue
        v = months[near]["vol"]
        b = by.get(code)
        if b is None or (v, sh) > (b[3], b[4]):
            by[code] = (k, near, nxt, v, sh)
    return by


def arb(q, sh, code, spot, pct, svol, dte):
    """期現貨套利粗估。不符合判斷條件回傳 None；符合條件但沒有價差回傳 {"dir": 0}。
    正價差（dir 1）：買現股、賣期貨（賣在最後最佳買價），持有到期；逆價差（dir -1）：融券賣現股、買期貨（買在最後最佳賣價）。"""
    b, a = q.get("bid"), q.get("ask")
    if not b or not a or not spot or q["vol"] * sh / 1000 < MIN_FUT_LOTS or (svol or 0) < MIN_SPOT_LOTS \
            or pct is None or abs(pct) >= LIMIT or (a - b) / spot * 100 > MAX_SPREAD:
        return None
    base = STOCK_FEE * 2 + (TAX_ETF if code.startswith("00") else TAX_STOCK) + FUT_TAX * 2
    cc, rv = (b - spot) / spot * 100, (a - spot) / spot * 100
    c1, c2 = base + FUNDING * dte / 365, base + SHORT_FEE
    if cc > c1:
        return {"dir": 1, "gap": round(cc, 2), "cost": round(c1, 2), "edge": round(cc - c1, 2)}
    if -rv > c2:
        return {"dir": -1, "gap": round(rv, 2), "cost": round(c2, 2), "edge": round(-rv - c2, 2)}
    return {"dir": 0}


def with_arb(agg, data, prods, d, spot):
    """在每日彙總後面加上當天的套利方向（1／-1／0；不符合判斷條件為 None），算連續天數用。
    spot：{代號: (收盤價, 漲跌幅, 成交張數)}"""
    for code, (k, near, _, _, sh) in rep(data, prods, d).items():
        if code in agg:
            s = spot.get(code)
            x = arb(data[k][near], sh, code, *s, (third_wed(near) - d).days) if s else None
            agg[code] = agg[code][:3] + [x["dir"] if x else None]
    return agg


def spot_cache(d):
    """fetch_data 的每日行情快取 data/quotes/YYYYMMDD.json：{代號: [收盤價, 漲跌, 成交張數]}"""
    try:
        q = json.loads((ROOT / "data" / "quotes" / f"{d:%Y%m%d}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {c: (v[0], round(v[1] / (v[0] - v[1]) * 100, 2) if v[0] - v[1] else 0, v[2]) for c, v in q.items() if v and v[0]}


def cached(d):
    try:
        return json.loads((CACHE / f"{d:%Y%m%d}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def save(d, agg):
    CACHE.mkdir(parents=True, exist_ok=True)
    (CACHE / f"{d:%Y%m%d}.json").write_text(json.dumps(agg, separators=(",", ":")), encoding="utf-8")


def history(dates, prods, warn):
    """dates：近期交易日（新到舊，不含今天）。回傳 [(日期, 彙總)]，缺的回頭補抓"""
    out, fetched = [], 0
    for d in dates[:KEEP - 1]:
        a = cached(d)
        if a is None and fetched < MAX_BACKFILL:
            fetched += 1
            try:
                data = day(d, prods)
                a = with_arb(aggregate(data, prods), data, prods, d, spot_cache(d))
                save(d, a)
            except Exception as e:  # noqa: BLE001
                warn("股票期貨未平倉補抓失敗", f"{d}：{e}")
        if a is not None:
            out.append((d, a))
    return out


def contract_adj(get_text, today, until):
    """期交所「股票期貨/選擇權契約調整一覽」：{標的代號: (每股現金股利或減資退還現金, 每股股票股利, 調整生效日)}，生效日在 (today, until]。
    期交所遇現金股利會調整股票期貨（除息日起每口未平倉多單加、空單減「股利×每口股數」的權益數），
    所以有調整公告的契約，期貨價格不必預先扣掉股利。"""
    import csv
    import io
    rows = list(csv.reader(io.StringIO(get_text(CONTRACT_ADJ))))
    if not rows or len(rows[0]) < 7 or "代號" not in rows[0][2]:
        raise RuntimeError(f"期交所契約調整清單格式不對：{rows[:1]}")
    out = {}
    for r in rows[1:]:
        if len(r) < 7 or not re.fullmatch(r"\d{8}", r[6].strip()):
            continue
        d = date(int(r[6][:4]), int(r[6][4:6]), int(r[6][6:8]))
        cash, stock = fnum(r[3]), fnum(r[4])
        if today < d <= until and (cash or stock):
            out[r[2].strip()] = (cash or 0, stock or 0, d.isoformat())
    return out


def dividends(today, until):
    """{代號: (現金股利合計, 最早除息日)}：除息日在 (today, until] 之間的現金股利（證交所／櫃買除權息預告）"""
    try:
        ex = json.loads((ROOT / "data" / "events.json").read_text(encoding="utf-8"))["exright"]
    except (OSError, ValueError, KeyError):
        return {}, None
    out = {}
    for r in ex:
        d = date.fromisoformat(r["d"])
        if today < d <= until and r.get("cash"):
            c, dd = out.get(r["code"], (0, r["d"]))
            out[r["code"]] = (c + r["cash"], min(dd, r["d"]))
    return out, max((r["d"] for r in ex), default=None)


def pick(months, today):
    """近月＝最後交易日在今天之後的最近月份；次月＝下一個月份"""
    ms = sorted(m for m in months if third_wed(m) > today)
    return (ms[0] if ms else None), (ms[1] if len(ms) > 1 else None)


def px(q):
    return q["settle"] or q["close"]


def update(get_text, quotes, today, prev_dates, warn):
    """quotes：{代號: {name, market, close, pct, volume}}；prev_dates：今天以前的交易日（新到舊）"""
    prods = products(get_text, today)
    data = day(today, prods)
    agg = with_arb(aggregate(data, prods), data, prods, today,
                   {c: (q["close"], q.get("pct"), q.get("volume")) for c, q in quotes.items() if q.get("close")})
    save(today, agg)
    hist = history(prev_dates, prods, warn)
    keep = {f"{d:%Y%m%d}.json" for d, _ in hist} | {f"{today:%Y%m%d}.json", "products.json"}
    for f in CACHE.glob("*.json"):
        if f.name not in keep:
            f.unlink()
    a1 = hist[0][1] if hist else {}
    a5 = hist[4][1] if len(hist) >= 5 else {}

    by = rep(data, prods, today)
    near_all = sorted({b[1] for b in by.values()})
    if not near_all:
        raise RuntimeError("股票期貨找不到近月契約")
    exp = third_wed(near_all[0])
    div, div_to = dividends(today, exp)
    adj = contract_adj(get_text, today, exp)

    rows = []
    for code, (k, near, nxt, nvol, sh) in by.items():
        q = quotes.get(code)
        months = data[k]
        f = months[near]
        fp = px(f)
        if not q or not q.get("close") or not fp or code not in agg:
            continue
        spot = q["close"]
        basis = fp - spot
        cash, dd, ca = None, None, None
        if third_wed(near) == exp:
            cash, dd = div.get(code, (None, None))
            if code in adj and adj[code][0]:
                ca, _, ad = adj[code]
                cash, dd = cash or ca, dd or ad
        oi, vol, nt = agg[code][:3]
        n = months.get(nxt) if nxt else None
        np_ = px(n) if n else None
        r = {
            "code": code, "name": q["name"], "market": q["market"], "close": spot, "pct": q["pct"], "volume": q["volume"],
            "fut": k, "mult": sh, "near": near, "exp": third_wed(near).isoformat(), "dte": (third_wed(near) - today).days,
            "fpx": fp, "fpct": f["chg_pct"], "nvol": nvol, "noi": f["oi"],
            "basis": round(basis, 2), "bpct": round(basis / spot * 100, 2),
            "cash": round(cash, 4) if cash else None, "ex_d": dd, "cadj": code in adj if cash else None,
            "oi": oi, "vol": vol, "nt": nt or None,
            "vs": round(vol / q["volume"] * 100, 1) if q.get("volume") else None,
            "d1": round(oi - a1[code][0], 1) if code in a1 else None,
            "d5": round(oi - a5[code][0], 1) if code in a5 else None,
            "next": nxt, "npx": np_, "nvol2": n["vol"] if n else None, "noi2": n["oi"] if n else None,
            "cal": round(np_ - fp, 2) if np_ else None, "cpct": round((np_ - fp) / spot * 100, 2) if np_ else None,
        }
        x = arb(f, sh, code, spot, q.get("pct"), q.get("volume"), r["dte"])
        if x and x["dir"]:
            # 連續幾個交易日同方向（今天算 1 天）；收盤時間差造成的假價差通常隔天就消失
            n = 1
            for _, a in hist:
                if code in a and len(a[code]) > 3 and a[code][3] == x["dir"]:
                    n += 1
                else:
                    break
            r.update({"arb": x["dir"], "gap": x["gap"], "cost": x["cost"], "edge": x["edge"], "arb_days": n,
                      "bid": f["bid"], "ask": f["ask"]})
            if code in adj:
                c, st, ad = adj[code]
                r["ca"] = f"{ad[5:].replace('-', '/')} " + "、".join(
                    ([f"現金 {c:g} 元"] if c else []) + ([f"股票 {st:g}"] if st else [])) + "（期交所契約調整）"
        if cash and code not in adj:     # 沒有契約調整公告，期貨價格才會反映股利
            r["adj"] = round(basis + cash, 2)
            r["apct"] = round((basis + cash) / spot * 100, 2)
        if r["d1"] is not None and a1[code][0]:
            r["d1p"] = round(r["d1"] / a1[code][0] * 100, 1)
        rows.append(r)
    if len(rows) < 150:
        raise RuntimeError(f"股票期貨只對到 {len(rows)} 檔標的，資料可能不完整")
    OUT.write_text(json.dumps({
        "date": today.isoformat(), "near": near_all[0], "exp": exp.isoformat(), "div_to": div_to,
        "prev": hist[0][0].isoformat() if hist else None, "prev5": hist[4][0].isoformat() if len(hist) >= 5 else None,
        "arb_rule": {"stock_fee": STOCK_FEE, "tax_stock": TAX_STOCK, "tax_etf": TAX_ETF, "fut_tax": FUT_TAX, "funding": FUNDING,
                     "short_fee": SHORT_FEE, "min_fut": MIN_FUT_LOTS, "min_spot": MIN_SPOT_LOTS, "max_spread": MAX_SPREAD, "limit": LIMIT},
        "rows": rows,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"股票期貨期現價差標示：{sum(1 for r in rows if r.get('arb'))} 檔（連續 2 天以上 {sum(1 for r in rows if r.get('arb_days', 0) >= 2)} 檔）")
    print(f"股票期貨：{len(rows)} 檔標的，近月 {near_all[0]}（{exp} 到期），前一日 {hist[0][0] if hist else '無'}")


def brief(get_text, d, warn, top=5):
    """15:15 台指期推播用的股票期貨重點：只用期交所資料（現貨收盤價 17:00 才抓）。
    未平倉增減與成交量都換算成張、所有月份合計；比較對象是 data/quotes 快取裡的前一個交易日（沒有快取會回頭補抓）。"""
    prods = products(get_text, d)
    data = day(d, prods)
    agg = aggregate(data, prods)
    days = sorted((f.stem for f in (ROOT / "data" / "quotes").glob("*.json") if f.stem < f"{d:%Y%m%d}"), reverse=True)
    prev = [date(int(x[:4]), int(x[4:6]), int(x[6:])) for x in days[:1]]
    hist = history(prev, prods, warn)
    if not hist:
        raise RuntimeError(f"找不到前一個交易日 {prev[0] if prev else '-'} 的股票期貨未平倉")
    a1 = hist[0][1]
    names = {v[0]: v[1] for v in prods.values()}
    rows = []
    for code, (k, near, _, _, _) in rep(data, prods, d).items():
        if code in a1 and code in agg:
            oi, vol = agg[code][0], agg[code][1]
            rows.append({"code": code, "name": names[code], "oi": round(oi), "d1": round(oi - a1[code][0]),
                         "vol": round(vol), "fpct": data[k][near]["chg_pct"]})
    if len(rows) < 150:
        raise RuntimeError(f"股票期貨重點只對到 {len(rows)} 檔標的，資料可能不完整")
    up = sorted((r for r in rows if r["d1"] > 0), key=lambda r: -r["d1"])[:top]
    down = sorted((r for r in rows if r["d1"] < 0), key=lambda r: r["d1"])[:top]
    return {"date": d.isoformat(), "prev": hist[0][0].isoformat(), "up": up, "down": down,
            "vol": sorted(rows, key=lambda r: -r["vol"])[:3]}

