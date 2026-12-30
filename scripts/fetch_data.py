#!/usr/bin/env python3
"""盤後資料更新：抓證交所(上市)與櫃買中心(上櫃)資料，產出 data/latest.json。

資料來源（皆為證交所公開資料）：
  - 每日收盤行情   www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY_ALL
  - 三大法人買賣超 www.twse.com.tw/rwd/zh/fund/T86
  - 已發行股數     openapi.twse.com.tw/v1/opendata/t187ap03_L（上市市值用）
  - 上櫃行情/法人  www.tpex.org.tw/www/zh-tw/afterTrading/otc、insti/dailyTrade

只用標準函式庫。法人每日資料會快取在 data/inst/，之後每天只需補抓新的一天。
"""
import csv
import gzip
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
INST_DIR = DATA / "inst"

TOP_CAP = 20      # 權值股數量
TOP_STOCK = 20    # 成交量前 N 大個股
TOP_ETF = 15      # 成交量前 N 大 ETF
TOP_FI = 20       # 外資買超 / 賣超前 N 大
INST_DAYS = 10    # 法人合計天數
HISTORY_DAYS = 30  # data/history/ 保留的日曆天數（約一個月）
REQUEST_GAP = 3.0  # 證交所會限流，請求之間間隔秒數

UA = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
    "Accept-Encoding": "gzip",
    "Referer": "https://www.twse.com.tw/zh/",
}


CTX = {}   # build() 抓到、後面步驟還要用的資料（例如 FMTQIK 交易日清單）
DAYTRADE_DEADLINE = 0.0   # 21:00（margin）由 main() 設成等待期限：當沖觀察遇到網路暫時錯誤時在期限內每 10 分鐘重試
# 來源抓取失敗、改沿用舊資料的項目（(名稱, 原因, 是否每班都要失敗)）。最後讓這次執行失敗並發失敗通知：
# 舊版手動執行不檢查任何資料，2026-12-25 期交所 403 把 60 天期貨趨勢蓋成空白，執行卻顯示成功
DEGRADED = []


def degraded(label, e, always=True):
    """記一筆「來源失敗、沿用舊資料」。always=False：只有一般手動執行才讓流程失敗
    （排程的股票／期貨資料另由 check_required 依該班負責的項目判斷，15:15 股票本來就還沒出）"""
    warn(label, e)
    DEGRADED.append((label, f"{type(e).__name__}: {e}" if isinstance(e, BaseException) else str(e), always))


class NotReady(RuntimeError):
    """資料尚未公布（不是程式或網路錯誤）：提早的排程遇到時略過，不讓整個執行失敗。"""


def transient(e):
    """網路暫時錯誤：get_text／get_json 重試 4 次後仍失敗（逾時、DNS、HTTP 403／5xx、Cloudflare 522／525 等）。
    排程負責的資料遇到時，在該排程的等待時間內再試，不要 2～4 分鐘就讓整班失敗（2026-11～12 月 15 次失敗中有 6 次是這種）。"""
    return not isinstance(e, NotReady) and "fetch failed" in str(e)


def get_text(url, retries=4):
    """回傳文字內容；HTTP 失敗或例外時重試，最後丟出含狀態碼與回應開頭的錯誤。"""
    return get_bytes(url, retries).decode("utf-8-sig")


def get_bytes(url, retries=4):
    """回傳原始內容（ZIP 等二進位檔用）；重試規則同 get_text。"""
    last = None
    for i in range(retries):
        status, body = None, b""
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=40) as r:
                status, body = r.status, r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
            return body
        except Exception as e:  # noqa: BLE001
            if isinstance(e, urllib.error.HTTPError):
                status, body = e.code, e.read()
            snippet = body[:200].decode("utf-8", "replace").replace("\n", " ")
            last = f"{type(e).__name__}: {e} | HTTP {status} | 回應開頭: {snippet!r}"
            print(f"[retry {i + 1}/{retries}] {url} -> {last}", file=sys.stderr)
            time.sleep(2 ** (i + 1))
    raise RuntimeError(f"fetch failed: {url}: {last}")


def get_json(url, retries=4):
    last = None
    for i in range(retries):
        try:
            text = get_text(url, retries=1)
            return json.loads(text)
        except (ValueError, RuntimeError) as e:
            last = str(e) if isinstance(e, RuntimeError) else f"{e} | 回應開頭: {text[:200]!r}"
            print(f"[retry {i + 1}/{retries}] {url} -> {last}", file=sys.stderr)
            time.sleep(2 ** (i + 1))
    raise RuntimeError(f"fetch failed: {url}: {last}")


def num(s):
    """'1,234.5' -> 1234.5；'--'、空值、'X0.00' -> None"""
    if s is None:
        return None
    s = str(s).replace(",", "").replace("+", "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def is_etf(code):
    return code.startswith("00")


def is_common_stock(code):
    return bool(re.fullmatch(r"\d{4}", code)) and not is_etf(code)


# ---------- 行情 ----------
def parse_quote(code, name, close, chg_raw, shares, value, issued, market, high=None, low=None):
    close, shares = num(close), num(shares)
    if close is None or not shares:
        return None  # 當日無成交
    chg = num(chg_raw)
    if chg is None:
        chg = 0.0
    elif str(chg_raw).strip().startswith("-"):
        chg = -abs(chg)
    prev = close - chg
    return {
        "code": code, "name": name, "market": market,
        "close": close,
        "change": round(chg, 4),
        "pct": round(chg / prev * 100, 2) if prev else 0.0,
        "volume": round(shares / 1000),              # 張
        "value": num(value) or 0.0,                  # 元
        "issued": num(issued),                       # 已發行股數（上櫃行情內含）
        "high": num(high), "low": num(low),          # 最高、最低（算振幅）
    }


def parse_date(v):
    """'1151019'(民國) 或 '20261019' -> date"""
    v = str(v).strip().replace("/", "")
    if len(v) == 7:
        return date(int(v[:3]) + 1911, int(v[3:5]), int(v[5:7]))
    return datetime.strptime(v, "%Y%m%d").date()


def fetch_twse_quotes():
    # 這支 API 實際回傳 CSV（欄位：日期,證券代號,證券名稱,成交股數,成交金額,開盤價,最高價,最低價,收盤價,漲跌價差,成交筆數）
    text = get_text("https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY_ALL?response=csv")
    rows = list(csv.reader(io.StringIO(text)))
    head = next((i for i, r in enumerate(rows) if "證券代號" in [c.strip() for c in r]), None)
    if head is None:
        raise RuntimeError(f"STOCK_DAY_ALL 找不到表頭，回應開頭: {text[:200]!r}")
    f = [c.strip() for c in rows[head]]
    ix = {k: f.index(k) for k in ["日期", "證券代號", "證券名稱", "成交股數", "成交金額", "收盤價", "漲跌價差", "最高價", "最低價"]}
    out, trade_date = {}, None
    for r in rows[head + 1:]:
        if len(r) < len(f) or not r[ix["證券代號"]].strip():
            continue
        trade_date = trade_date or parse_date(r[ix["日期"]])
        code = r[ix["證券代號"]].strip()
        q = parse_quote(code, r[ix["證券名稱"]].strip(), r[ix["收盤價"]], r[ix["漲跌價差"]],
                        r[ix["成交股數"]], r[ix["成交金額"]], None, "上市", r[ix["最高價"]], r[ix["最低價"]])
        if q:
            out[code] = q
    if not out or trade_date is None:
        raise RuntimeError("STOCK_DAY_ALL 解析不到任何行情")
    return trade_date, out


def tpex_table(url):
    """櫃買新版網站的 JSON：{'tables':[{'fields':[..],'data':[..]}]}；無資料回傳 None"""
    j = get_json(url)
    t = (j.get("tables") or [None])[0]
    if not t or not t.get("data"):
        return None
    return t


def fetch_tpex_quotes(d):
    t = tpex_table(f"https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date={d:%Y/%m/%d}&type=EW&response=json")
    if t is None:
        raise NotReady(f"上櫃 {d} 行情無資料")
    f = [x.strip() for x in t["fields"]]

    def col(*keys):
        for i, x in enumerate(f):
            if any(x.startswith(k) for k in keys):
                return i
        raise RuntimeError(f"上櫃行情找不到欄位 {keys}；實際欄位：{f}")

    ic, inm, icl, ich = col("代號"), col("名稱"), col("收盤"), col("漲跌")
    ish, iva, iis = col("成交股數"), col("成交金額"), col("發行股數")
    ihi, ilo = col("最高"), col("最低")
    out = {}
    for r in t["data"]:
        code = str(r[ic]).strip()
        q = parse_quote(code, str(r[inm]).strip(), r[icl], r[ich], r[ish], r[iva], r[iis], "上櫃", r[ihi], r[ilo])
        if q:
            out[code] = q
    return out


# ---------- 市值（上市股數） ----------
def fetch_issued_shares():
    """回傳 (代號→已發行普通股數, 代號→產業別代碼)"""
    j = get_json("https://openapi.twse.com.tw/v1/opendata/t187ap03_L")
    out, ind = {}, {}
    for r in j:
        code = r.get("公司代號", "").strip()
        key = next((k for k in r if "已發行普通股數" in k), None)
        v = num(r.get(key)) if key else None
        if code and v:
            out[code] = v
        if code and r.get("產業別"):
            ind[code] = r["產業別"].strip()
    if not out:
        raise RuntimeError("t187ap03_L: 找不到已發行股數欄位")
    return out, ind


# ---------- 三大法人（外資 / 投信 / 自營商） ----------
# 每檔存 [外資, 投信, 自營商, 合計, 自營商(自行買賣), 自營商(避險)]（股）；
# 寫入前檢查 外資+投信+自營商 == 合計、自行買賣+避險 == 自營商
INST_FIELDS = 6


def check_sum(market, rows):
    bad = sum(1 for v in rows.values() if v[0] + v[1] + v[2] != v[3])
    if bad > max(3, len(rows) * 0.02):
        raise RuntimeError(f"{market} 法人欄位對不上：{bad}/{len(rows)} 檔 外資+投信+自營商≠合計，請檢查欄位定義")
    bad = sum(1 for v in rows.values() if v[4] + v[5] != v[2])
    if bad > max(3, len(rows) * 0.02):
        raise RuntimeError(f"{market} 自營商欄位對不上：{bad}/{len(rows)} 檔 自行買賣+避險≠自營商，請檢查欄位定義")


def fetch_twse_inst(d):
    j = get_json(f"https://www.twse.com.tw/rwd/zh/fund/T86?date={d:%Y%m%d}&selectType=ALL&response=json")
    if j.get("stat") != "OK" or not j.get("data"):
        return None
    f = [x.strip() for x in j["fields"]]
    ci = f.index("證券代號")
    i_for = next(i for i, x in enumerate(f) if x.startswith("外陸資買賣超股數"))
    i_fd = next(i for i, x in enumerate(f) if x.startswith("外資自營商買賣超股數"))
    i_it, i_dl, i_all = f.index("投信買賣超股數"), f.index("自營商買賣超股數"), f.index("三大法人買賣超股數")
    i_dls, i_dlh = f.index("自營商買賣超股數(自行買賣)"), f.index("自營商買賣超股數(避險)")
    out = {}
    for r in j["data"]:
        g = lambda i: int(num(r[i]) or 0)  # noqa: E731
        out[r[ci].strip()] = [g(i_for) + g(i_fd), g(i_it), g(i_dl), g(i_all), g(i_dls), g(i_dlh)]
    check_sum("上市", out)
    return out


def fetch_tpex_inst(d):
    t = tpex_table(f"https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=AL&date={d:%Y/%m/%d}&id=&response=json")
    if t is None:
        return None
    f = t["fields"]
    if len(f) != 24:
        raise RuntimeError(f"上櫃法人欄位數 {len(f)}≠24（格式改版？）：{f}")
    # 0代號 1名稱 | 外資(不含自營)2-4 外資自營5-7 外資合計8-10 | 投信11-13 | 自營(自行)14-16 自營(避險)17-19 自營合計20-22 | 三大法人23
    out = {}
    for r in t["data"]:
        g = lambda i: int(num(r[i]) or 0)  # noqa: E731
        out[str(r[0]).strip()] = [g(10), g(13), g(22), g(23), g(16), g(19)]
    check_sum("上櫃", out)
    return out


def fetch_inst(d):
    tw = fetch_twse_inst(d)
    if tw is None:
        return None
    time.sleep(REQUEST_GAP)
    tp = fetch_tpex_inst(d)
    if tp is None:
        raise NotReady(f"上櫃 {d} 法人資料無資料，但上市有（可能尚未公布）")
    return {**tp, **tw}


def load_inst_history(trade_date):
    """取得 trade_date(含)往前最近 INST_DAYS 個交易日的法人資料，依日期新→舊。"""
    INST_DIR.mkdir(parents=True, exist_ok=True)
    days = []
    d = trade_date
    for _ in range(45):
        if len(days) >= INST_DAYS:
            break
        p = INST_DIR / f"{d:%Y%m%d}.json"
        cached = json.loads(p.read_text()) if p.exists() else None
        if cached and len(next(iter(cached.values()))) != INST_FIELDS:
            cached = None  # 舊格式（自營商未拆自行買賣／避險）就重抓
        if cached:
            days.append((d, cached))
        elif d.weekday() < 5:
            time.sleep(REQUEST_GAP)
            data = fetch_inst(d)
            if data is not None:
                p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
                days.append((d, data))
            elif d == trade_date:
                raise NotReady(f"{d} 的三大法人資料尚未公布")
        d -= timedelta(days=1)
    keep = {f"{x:%Y%m%d}.json" for x, _ in days}
    for p in INST_DIR.glob("*.json"):
        if p.name not in keep and p.stem < f"{days[-1][0]:%Y%m%d}":
            p.unlink()
    return days


def inst_for(code, days):
    out = {"inst_days": len(days)}
    for i, key in enumerate(["fi", "it", "dl", "inst"]):  # 外資 / 投信 / 自營商 / 合計
        lots = lambda dd: round(dd.get(code, [0, 0, 0, 0])[i] / 1000)  # noqa: E731
        out[f"{key}_today"] = lots(days[0][1])
        out[f"{key}_prev"] = lots(days[1][1]) if len(days) > 1 else None
        out[f"{key}_10d"] = sum(lots(dd) for _, dd in days)
    return out


def update_daytrade(trade_date, quotes, qall, is_etf, is_common_stock, sleep=time.sleep):
    """當沖觀察：網路暫時錯誤在 DAYTRADE_DEADLINE 內每 10 分鐘重試；其他錯誤或期限到了只警告（21:00 的 check_required 會讓這班失敗）"""
    import fetch_daytrade
    while True:
        try:
            fetch_daytrade.write(fetch_daytrade.build(get_json, trade_date, quotes, qall, is_etf, is_common_stock, REQUEST_GAP))
            return True
        except Exception as e:  # noqa: BLE001
            if transient(e) and time.time() + 600 < DAYTRADE_DEADLINE:
                print(f"當沖觀察抓取失敗（網路），10 分鐘後重試：{e}", file=sys.stderr)
                sleep(600)
                continue
            warn("當沖觀察未更新", e)
            return False


def build():
    trade_date, quotes = fetch_twse_quotes()
    time.sleep(REQUEST_GAP)
    quotes.update({c: q for c, q in fetch_tpex_quotes(trade_date).items() if c not in quotes})
    time.sleep(REQUEST_GAP)
    shares, industry = fetch_issued_shares()
    for c, q in quotes.items():
        if q["market"] == "上市":
            q["issued"] = shares.get(c)
    days = load_inst_history(trade_date)
    if days[0][0] != trade_date:
        raise NotReady("法人資料日期與行情日期不一致")

    def enrich(q):
        q = {k: v for k, v in q.items() if k != "issued"}
        return {**q, **inst_for(q["code"], days)}

    # 權值股：市值 = 收盤價 × 已發行普通股數；占比以「該市場」全體普通股市值為分母
    caps = {c: q["close"] * q["issued"] for c, q in quotes.items() if q["issued"] and is_common_stock(c)}
    totals = {}
    for c, v in caps.items():
        totals[quotes[c]["market"]] = totals.get(quotes[c]["market"], 0) + v
    top_cap = sorted(caps, key=caps.get, reverse=True)[:TOP_CAP]
    cap_rows = [{**enrich(quotes[c]), "rank": i, "mktcap": round(caps[c] / 1e8),
                 "weight": round(caps[c] / totals[quotes[c]["market"]] * 100, 2)}
                for i, c in enumerate(top_cap, 1)]

    def top_by_volume(pred, n):
        cs = sorted((c for c in quotes if pred(c)), key=lambda c: quotes[c]["volume"], reverse=True)[:n]
        return [{**enrich(quotes[c]), "rank": i} for i, c in enumerate(cs, 1)]

    # 外資及陸資（含外資自營商）當日買超 / 賣超前 N 大，個股與 ETF 各自獨立排名；
    # 以股數排序；金額＝張數×1000×收盤價
    def fi_board(pred):
        net = {c: days[0][1][c][0] for c in quotes if pred(c) and c in days[0][1]}
        order = sorted(net, key=lambda c: (-net[c], c))

        def rows(codes):
            return [{**enrich(quotes[c]), "rank": i, "fi_amt": round(net[c] * quotes[c]["close"] / 1e8, 2)}
                    for i, c in enumerate(codes, 1)]

        total = {k: sum(inst_for(c, days)[k] for c in net) for k in ("fi_today", "fi_prev", "fi_10d")}
        total["fi_amt"] = round(sum(v * quotes[c]["close"] for c, v in net.items()) / 1e8, 2)
        return (rows([c for c in order if net[c] > 0][:TOP_FI]),
                rows([c for c in reversed(order) if net[c] < 0][:TOP_FI]), total)

    fi_buy, fi_sell, fi_total = fi_board(is_common_stock)
    fi_etf_buy, fi_etf_sell, fi_etf_total = fi_board(is_etf)

    # 交易日清單與 61 日行情（證交所 FMTQIK 近 4 個月）：籌碼篩選、市場強弱、營收估值共用
    import fetch_market
    import fetch_screens
    import fetch_value
    turnover, qall = None, None
    try:
        turnover = fetch_market.fetch_turnover(get_json, trade_date, REQUEST_GAP, months=4)
        CTX["turnover"] = turnover
        price_dates = [date.fromisoformat(r["date"]) for r in reversed(turnover)][:fetch_value.PRICE_DAYS]
        if price_dates[:len(days)] != [d for d, _ in days]:
            raise RuntimeError(f"交易日清單與法人快取日期不一致：{price_dates[:3]} vs {[d for d, _ in days][:3]}")
        qall = fetch_screens.load_quotes(get_json, fetch_tpex_quotes, price_dates, quotes, REQUEST_GAP)
    except Exception as e:  # noqa: BLE001
        warn("歷史行情未更新", e)

    # 籌碼篩選（連買連賣、背離、隔日沖）：寫到 data/screens.json；失敗不擋住其他股票資料
    try:
        if qall is None:
            raise RuntimeError("沒有歷史行情")
        fetch_screens.write(fetch_screens.build(days, qall[:len(days)], quotes, is_etf, is_common_stock, trade_date))
    except Exception as e:  # noqa: BLE001
        warn("籌碼篩選未更新", e)

    # 個股查詢：每檔 60 日收盤價、10 日三大法人（只用上面的快取，不另外連線）：寫到 data/stock.json
    import fetch_stock
    try:
        if qall is None:
            raise RuntimeError("沒有歷史行情")
        fetch_stock.write(fetch_stock.build(trade_date, days, price_dates, qall, quotes, is_etf, is_common_stock))
    except Exception as e:  # noqa: BLE001
        warn("個股查詢資料未更新", e)

    # 營收 × 估值 × 股價落後：寫到 data/value.json
    revenue, rev_ym, valuation = None, None, None
    try:
        if qall is None:
            raise RuntimeError("沒有歷史行情")
        revenue, rev_ym = fetch_value.load_revenue(get_json, REQUEST_GAP)
        time.sleep(REQUEST_GAP)
        valuation = fetch_value.load_valuation(get_json, trade_date, REQUEST_GAP)
        fetch_value.write(fetch_value.build(trade_date, quotes, days, qall, turnover, revenue, rev_ym, valuation, is_common_stock))
    except Exception as e:  # noqa: BLE001
        warn("營收估值篩選未更新", e)

    # 長期體質（由每月估值歷史反推 5 年 EPS、股利、ROE）：寫到 data/longterm.json
    import fetch_longterm
    try:
        if valuation is None or revenue is None:
            raise RuntimeError("沒有今日估值或營收資料")
        hist = fetch_longterm.load_history(get_json, fetch_tpex_quotes, trade_date, REQUEST_GAP, warn)
        fetch_longterm.write(fetch_longterm.build(trade_date, quotes, qall, valuation, revenue[rev_ym], hist, is_common_stock))
    except Exception as e:  # noqa: BLE001
        warn("長期體質篩選未更新", e)

    # 當沖觀察（當沖量值、振幅、注意／處置／暫停先賣後買）：寫到 data/daytrade.json
    # 21:00 由這班檢查當沖觀察；櫃買網站斷斷續續時（2026-12-24 21:00：逾時、525、連線被重設約 17 分鐘），
    # 舊版重試 4 次就放棄，整班失敗、當沖觀察停在前一天。現在網路暫時錯誤在 MARGIN_WAIT_MINUTES 內每 10 分鐘再試，仍失敗才放棄（照樣讓這班失敗）
    update_daytrade(trade_date, quotes, qall, is_etf, is_common_stock)

    # 重大訊息、除權息預告：寫到 data/events.json
    update_events()

    # 外資持股比率（上市＋上櫃全市場，每日快取 data/foreign）：寫到 data/foreign.json
    import fetch_foreign
    try:
        if not turnover:
            raise RuntimeError("沒有交易日清單")
        fetch_foreign.update(get_json, [date.fromisoformat(r["date"]) for r in reversed(turnover)],
                             quotes, is_common_stock, REQUEST_GAP, warn)
    except Exception as e:  # noqa: BLE001
        warn("外資持股比率未更新", e)

    # 庫藏股買回（解析上面累積的重大訊息，不另外連線）：寫到 data/buyback.json
    import fetch_buyback
    try:
        fetch_buyback.update(trade_date, quotes)
    except Exception as e:  # noqa: BLE001
        warn("庫藏股資料未更新", e)

    # 可轉債（櫃買轉換債發行資料：新發行、餘額減少、潛在稀釋）：寫到 data/cb.json
    import fetch_cb
    try:
        fetch_cb.update(get_json, quotes, trade_date)
    except Exception as e:  # noqa: BLE001
        warn("可轉債資料未更新", e)

    # 股票期貨（期交所每日行情：期現貨價差、未平倉增減、期現量比、近遠月價差）：寫到 data/sfut.json
    import fetch_sfut
    try:
        fetch_sfut.update(get_text, quotes, trade_date,
                          [date.fromisoformat(r["date"]) for r in reversed(turnover) if r["date"] < trade_date.isoformat()], warn)
    except Exception as e:  # noqa: BLE001
        warn("股票期貨資料未更新", e)

    # 景氣指標（國發會燈號、PMI、外銷訂單；央行 M1B／M2、外匯存底，每月）：寫到 data/macro.json
    import fetch_macro
    try:
        fetch_macro.update(get_text, get_bytes, get_json, warn)
    except Exception as e:  # noqa: BLE001
        warn("景氣指標未更新", e)

    # 千張大戶（集保股權分散表，每週一次）：寫到 data/holders.json
    import fetch_lending
    try:
        weeks = fetch_lending.load_tdcc(get_text, lambda c: c in quotes and (is_common_stock(c) or is_etf(c)))
        fetch_lending.write(fetch_lending.HOLDERS_OUT, fetch_lending.build_holders(
            weeks, quotes, price_dates if qall else [], qall, fetch_screens.period_pct, is_common_stock))
    except Exception as e:  # noqa: BLE001
        warn("千張大戶未更新", e)

    # 市場整體強弱：失敗不擋住其他股票資料
    try:
        market = fetch_market.build(get_json, trade_date, quotes, industry, [d for d, _ in days], REQUEST_GAP, turnover)
    except Exception as e:  # noqa: BLE001
        warn("市場強弱資料未更新", e)
        market = None

    return {
        "date": trade_date.isoformat(),
        "market_breadth": market,
        "updated_at": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
        "inst_dates": [d.isoformat() for d, _ in days],
        "market": "上市＋上櫃",
        "cap": cap_rows,
        "stocks": top_by_volume(is_common_stock, TOP_STOCK),
        "etfs": top_by_volume(is_etf, TOP_ETF),
        "fi_buy": fi_buy,
        "fi_sell": fi_sell,
        "fi_total": fi_total,
        "fi_etf_buy": fi_etf_buy,
        "fi_etf_sell": fi_etf_sell,
        "fi_etf_total": fi_etf_total,
    }


def update_events():
    """重大訊息只提供最近一天，每次執行（含盤前）都抓來累積；失敗不擋住其他資料"""
    import fetch_events
    try:
        fetch_events.write(fetch_events.build(get_json, datetime.now(timezone(timedelta(hours=8))).date(), REQUEST_GAP))
    except Exception as e:  # noqa: BLE001
        warn("重大訊息／除權息未更新", e)


def update_sbl(out, deadline, loud):
    """借券賣出餘額與個股融資融券（晚間公布）：當天還沒出就每 10 分鐘重試到 deadline，仍沒有就保留舊檔
    （晚間排程 loud=True 才發警告；下午的排程本來就還沒公布，只印訊息）"""
    import fetch_lending
    dates = [date.fromisoformat(x) for x in out.get("inst_dates", [])]
    jobs = [("借券賣出", fetch_lending.load_sbl, fetch_lending.build_sbl, fetch_lending.SBL_OUT),
            ("個股融資融券", fetch_lending.load_margin, fetch_lending.build_margin, fetch_lending.MARGIN_OUT)]
    for label, load, build_fn, path in jobs:
        while True:
            try:
                days = load(get_json, dates, REQUEST_GAP)
                fetch_lending.write(path, build_fn(days, dates, is_common_stock))
                break
            except fetch_lending.SblNotReady as e:
                if time.time() + 600 < deadline:
                    print(f"{label}尚未公布，10 分鐘後重試：{e}", file=sys.stderr)
                    time.sleep(600)
                    continue
                if loud:   # 21:00 那次還沒有，check_required 也會讓流程失敗
                    warn(f"{label}尚未公布（保留前一日）", e)
                else:
                    print(f"{label}尚未公布（保留前一日）：{e}", file=sys.stderr)
                break
            except Exception as e:  # noqa: BLE001
                if transient(e) and time.time() + 600 < deadline:
                    print(f"{label}抓取失敗（網路），10 分鐘後重試：{e}", file=sys.stderr)
                    time.sleep(600)
                    continue
                warn(f"{label}未更新", e)
                break
    # 董監融資篩選（估算融資維持率要用當天融資餘額）：融資融券更新到今天才算；失敗只影響這一頁
    if json_date("margin.json") == (dates[0].isoformat() if dates else None):
        import fetch_combo
        try:
            fetch_combo.update(get_json, dates, is_common_stock, REQUEST_GAP, warn,
                               datetime.now(timezone(timedelta(hours=8))).date())
        except Exception as e:  # noqa: BLE001
            msg = f"{type(e).__name__}: {e}"
            print(f"董監融資篩選失敗：{msg}", file=sys.stderr)
            print("::error title=董監融資篩選未產生::" + msg[:500].replace("\n", " "))
            fetch_combo.OUT.write_text(json.dumps({"date": None, "error": msg}, ensure_ascii=False))   # 網頁顯示「尚未產生」


def run_pre(today, require):
    """盤前（07:15，cron-job.org 觸發）：夜盤、匯率、今日事件與昨晚的重大訊息。夜盤還沒出就每 5 分鐘重試到 PRE_WAIT_MINUTES"""
    import fetch_fut
    import fetch_pre
    update_events()
    deadline = time.time() + 60 * int(os.environ.get("PRE_WAIT_MINUTES", "0"))
    now = lambda: datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")  # noqa: E731
    while True:
        try:
            p = fetch_pre.build(today, now(), warn, fallback="pre" not in require,
                                may_wait=lambda: time.time() + 300 < deadline, prev=fetch_pre.read("pre.json"))
            fetch_pre.write(p)
            for k, f in (p.get("failed") or {}).items():
                DEGRADED.append((f"盤前{fetch_pre.SECTION_NAME[k]}抓取失敗（網頁改顯示 {f.get('prev_night') or '-'} 的舊資料）", f["error"], True))
            print(f"OK 盤前 {today}")
            update_map(fetch_calendar=True)
            return
        except fetch_fut.NotPublished as e:
            if time.time() + 300 < deadline:
                print(f"夜盤資料尚未公布，5 分鐘後重試：{e}", file=sys.stderr)
                time.sleep(300)
                continue
            if "pre" in require:
                raise
            warn("夜盤資料尚未公布", e)
            return
        except Exception as e:  # noqa: BLE001
            if transient(e) and time.time() + 300 < deadline:
                print(f"盤前資料抓取失敗（網路），5 分鐘後重試：{e}", file=sys.stderr)
                time.sleep(300)
                continue
            raise


def update_map(fetch_calendar=False):
    """今日交易地圖（data/map.json）：用已寫好的 latest.json、pre.json、trend.json 等計算；失敗只警告"""
    import fetch_map
    msg = fetch_map.update(warn, calendar_json if fetch_calendar else None)
    if msg:
        DEGRADED.append(("今日交易地圖沿用舊版", msg, True))


_CALENDAR = {}


def calendar_json(url):
    """總經週曆：交易地圖和總經與大事共用，一次執行只抓一次（成功或失敗都記住，不重複去敲來源）"""
    if url not in _CALENDAR:
        try:
            _CALENDAR[url] = get_json(url)
        except Exception as e:  # noqa: BLE001
            _CALENDAR[url] = e
    if isinstance(_CALENDAR[url], Exception):
        raise _CALENDAR[url]
    return _CALENDAR[url]


def update_econ():
    """總經與大事（data/econ.json）：每班都抓。單次失敗沿用上一版只警告，太久沒核對到才讓流程失敗"""
    import fetch_econ
    try:
        for msg in fetch_econ.update(warn, calendar_json):
            DEGRADED.append(("總經與大事", msg, True))
    except Exception as e:  # noqa: BLE001
        degraded("總經與大事未更新（沿用上一版）", e)


def update_global():
    """國際行情（data/global.json）：每班都抓。失敗不擋住其他資料，整個來源抓不到或落後太久時讓流程失敗"""
    import fetch_global
    try:
        for msg in fetch_global.update(warn):
            DEGRADED.append(("國際行情", msg, True))
    except Exception as e:  # noqa: BLE001
        degraded("國際行情未更新（沿用上一版）", e)


def warn(title, e):
    print(f"WARN {title}：{type(e).__name__}: {e}", file=sys.stderr)
    print(f"::warning title={title}::" + str(e)[:500].replace("\n", " "))


def attach_fut(out, old):
    """台指期盤後快訊（期交所約 15:20 公布，比股票法人資料早）。以台灣今天的日期查；
    15:15 期貨（slot=fut）時設 FUT_WAIT_MINUTES，還沒公布就每 5 分鐘重試。沒有資料或失敗時沿用舊的 fut，
    網頁會顯示它自己的日期，不會擋住股票資料。"""
    import fetch_fut
    today = datetime.now(timezone(timedelta(hours=8))).date()
    deadline = time.time() + 60 * int(os.environ.get("FUT_WAIT_MINUTES", "0"))
    while True:
        try:
            time.sleep(REQUEST_GAP)
            out["fut"] = fetch_fut.build(get_json, today, REQUEST_GAP)
            out["fut"]["updated_at"] = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
            # 股票期貨重點（15:30 推播用，只用期交所資料）：失敗不影響台指期
            import fetch_sfut
            try:
                out["fut"]["sfut"] = fetch_sfut.brief(get_text, today, warn)
            except Exception as e:  # noqa: BLE001
                warn("股票期貨重點未更新", e)
            # 結算週期法人動向（台指期每月結算日之間三大法人淨未平倉變化）：失敗不影響台指期
            import fetch_cycle
            try:
                fetch_cycle.update(get_json, out["fut"], warn, REQUEST_GAP)
            except Exception as e:  # noqa: BLE001
                warn("結算週期法人動向未更新", e)
            return
        except fetch_fut.NotPublished as e:
            if time.time() + 300 < deadline:
                print(f"期貨資料尚未公布，5 分鐘後重試：{e}", file=sys.stderr)
                time.sleep(300)
                continue
            warn(f"台指期資料未更新（保留 {old and old['date']}）", e)
        except Exception as e:  # noqa: BLE001
            if transient(e) and time.time() + 300 < deadline:
                # 例：2026-12-16 15:15 期交所回 403，舊版 2 分鐘就放棄（等待時間 45 分鐘沒用到）
                print(f"期貨資料抓取失敗（網路），5 分鐘後重試：{e}", file=sys.stderr)
                time.sleep(300)
                continue
            degraded(f"台指期資料抓取失敗（保留 {old and old['date']}）", e, always=False)
        out["fut"] = old
        return


def save_history(out):
    """每個交易日存一份完整輸出到 data/history/YYYYMMDD.json（同一天重跑會覆蓋，所以晚間補到的資料也會進去），並刪除超過保留天數的舊檔。
    期貨資料日期與該日不同時不放進去，避免把別天的資料存錯日期。"""
    hist = DATA / "history"
    hist.mkdir(exist_ok=True)
    d = date.fromisoformat(out["date"])
    rec = dict(out)
    if not rec.get("fut") or rec["fut"]["date"] != out["date"]:
        rec["fut"] = None
    (hist / f"{d:%Y%m%d}.json").write_text(json.dumps(rec, ensure_ascii=False, separators=(",", ":")))
    cutoff = f"{d - timedelta(days=HISTORY_DAYS):%Y%m%d}"
    for p in hist.glob("*.json"):
        if p.stem < cutoff:
            p.unlink()


def is_trading_day(d):
    """證交所假日表（名稱含「開始交易」「最後交易」的是交易日，其餘為休市）"""
    if d.weekday() >= 5:
        return False
    import tw_holidays   # API 只給一個年度（年底會先換成下一年），存檔補前一年
    return not tw_holidays.is_off(get_json, d)


def market_closed(d):
    """臨時休市（颱風等，不在假日表上）：證交所大盤統計與期交所台指期行情都沒有當天資料"""
    import fetch_fut
    j = get_json(f"https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={d:%Y%m%d}&type=MS&response=json")
    if j.get("stat") == "OK" and j.get("tables"):
        return False
    try:
        fetch_fut.day_rows("futDataDown", f"down_type=1&commodity_id=TX&commodity_id2=&{fetch_fut.rng(d)}", d, "TX 行情")
        return False
    except fetch_fut.NotPublished:
        return True


def json_date(name):
    try:
        return json.loads((DATA / name).read_text()).get("date")
    except (OSError, ValueError):
        return None


def check_required(require, out, today):
    """排程負責的資料最後還是沒有今天的，就回傳錯誤訊息（流程會失敗並顯示在 Annotations）。
    17:00（stock）只要求三大法人、行情、市場強弱、籌碼篩選；櫃買本益比與當沖統計常到 17:30 以後才公布，
    所以營收估值、當沖觀察、長期體質改由 21:00（margin）那次檢查，那次也會再要求一次全部的股票資料。"""
    t = today.isoformat()
    errs = []
    # 21:00（margin）也檢查期貨：15:15 那班沒被觸發或失敗、17:00 也沒補到時，這裡會大聲失敗
    if ("fut" in require or "margin" in require) and (out.get("fut") or {}).get("date") != t:
        errs.append(f"期貨資料仍是 {(out.get('fut') or {}).get('date')}，沒有 {t}")
    if "stock" in require or "margin" in require:
        if out.get("date") != t:
            errs.append(f"股票資料仍是 {out.get('date')}，沒有 {t}")
        if (out.get("market_breadth") or {}).get("date") != t:
            errs.append("市場強弱資料沒有更新到今天")
        if json_date("screens.json") != t:
            errs.append(f"籌碼篩選資料仍是 {json_date('screens.json')}，沒有 {t}")
    if "margin" in require:
        for name, label in (("value.json", "營收估值篩選"), ("daytrade.json", "當沖觀察"), ("longterm.json", "長期體質篩選"),
                            ("sbl.json", "借券賣出"), ("margin.json", "個股融資融券")):
            if json_date(name) != t:
                errs.append(f"{label}資料仍是 {json_date(name)}，沒有 {t}")
        if (out.get("signals") or {}).get("chips_date") != t:
            errs.append(f"融資融券仍是 {(out.get('signals') or {}).get('chips_date')}，沒有 {t}")
    return errs


def main():
    DATA.mkdir(exist_ok=True)
    # 這次負責的資料（workflow 依 slot 設定 REQUIRE）：pre＝07:15、fut＝15:15、stock＝17:00、margin＝21:00；一般手動執行與 22:17 保險排程不設
    require = {x for x in os.environ.get("REQUIRE", "").split(",") if x}
    today = datetime.now(timezone(timedelta(hours=8))).date()
    if require and not is_trading_day(today):
        print(f"{today} 休市，不更新盤後資料")
        # 重大訊息的 OpenAPI 只給最近一天：週五（或連假前最後一個交易日）的訊息要到休市日早上才抓得到，
        # 舊版休市直接結束，週五的重大訊息幾乎都漏掉（2026-12-04 124 則、12-11 127 則、12-18 0 則，平日約 160～255 則）
        update_events()
        update_global()   # 台股休市時國外市場照常交易
        update_econ()
        raise_degraded(require)
        return
    # 盤前（07:15，cron-job.org 觸發）只更新 data/pre.json 與重大訊息，不重抓盤後資料
    mode = os.environ.get("MODE", "")
    if mode == "auto":   # 手動執行預設：台灣時間 09:00 前跑盤前，其他時間跑盤後完整更新
        mode = "pre" if datetime.now(timezone(timedelta(hours=8))).hour < 9 else "full"
        print(f"手動執行（auto）：這次跑 {'盤前' if mode == 'pre' else '盤後完整更新'}")
    if mode == "pre":
        try:
            run_pre(today, require)
        finally:   # 夜盤等不到、盤前失敗時，國際行情照樣更新
            update_global()
            update_econ()
        raise_degraded(require)
        return
    started = time.time()
    try:
        old = json.loads((DATA / "latest.json").read_text())
    except (OSError, ValueError):
        old = None
    fresh = True
    stock_error = None
    # 股票（17:00，slot=stock）設 STOCK_WAIT_MINUTES：資料還沒出時每 10 分鐘重試，最多等這麼久
    stock_wait = int(os.environ.get("STOCK_WAIT_MINUTES", "0"))
    deadline = time.time() + 60 * stock_wait
    # 網路暫時錯誤：負責股票資料的排程（17:00 stock、21:00 margin）在各自的等待時間內每 10 分鐘重試；
    # 其他時段（15:15 期貨、手動）不等，直接沿用舊的股票資料，不擋住期貨更新
    net_wait = stock_wait if "stock" in require else int(os.environ.get("MARGIN_WAIT_MINUTES", "0")) if "margin" in require else 0
    net_deadline = started + 60 * net_wait
    global DAYTRADE_DEADLINE
    DAYTRADE_DEADLINE = net_deadline if "margin" in require else 0.0
    while True:
        try:
            out = build()
            # 市場強弱這次抓失敗（例如晚間重跑時證交所斷線），但前一次已有同一天的資料：保留，不要用空值蓋掉
            if out.get("market_breadth") is None and old and (old.get("market_breadth") or {}).get("date") == out["date"]:
                print(f"市場強弱沿用本日稍早的資料（{out['date']}）", file=sys.stderr)
                out["market_breadth"] = old["market_breadth"]
            break
        except NotReady as e:
            if time.time() + 600 < deadline:
                print(f"股票資料尚未公布，10 分鐘後重試：{e}", file=sys.stderr)
                time.sleep(600)
                continue
            # 期貨（15:15）時股票法人資料通常還沒出：沿用舊的股票資料，只更新期貨
            if old is None:
                raise
            warn("股票資料尚未公布，沿用舊資料", e)
            out, fresh = old, False
            break
        except RuntimeError as e:
            if not transient(e):
                raise
            if time.time() + 600 < net_deadline:
                print(f"股票資料抓取失敗（網路），10 分鐘後重試：{e}", file=sys.stderr)
                time.sleep(600)
                continue
            # 舊版這裡整支程式直接結束、latest.json 不寫，網頁還寫「尚未公布」（2026-12-17 17:00 櫃買 522）
            if old is None:
                raise
            degraded("股票資料抓取失敗，沿用舊資料", e, always=False)
            out, fresh, stock_error = old, False, str(e)
            break
    # 網頁用：股票資料沒更新時，分清楚是「尚未公布」還是「抓取失敗」
    out.pop("stock_status", None)
    if not fresh:
        out["stock_status"] = {"state": "error" if stock_error else "pending",
                               "detail": (stock_error or "")[:300],
                               "at": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")}
    attach_fut(out, (old or {}).get("fut"))
    # 順序：融資融券（晚間公布，會等待）→ 趨勢（要用當天融資）→ 借券賣出 → 綜合訊號（短線＋中期都用到前面三項）
    import fetch_signals
    import fetch_trend
    margin_wait = int(os.environ.get("MARGIN_WAIT_MINUTES", "0"))
    chips_failed = []

    def chips_fail(t, e):
        chips_failed.append(t)
        degraded(t + "（短線訊號少了籌碼幾項）", e, always=False)
    chips, chips_err = fetch_signals.load(get_json, out, REQUEST_GAP, margin_wait, chips_fail)
    trend = None
    if fresh and CTX.get("turnover"):
        try:
            prev = json.loads(fetch_trend.OUT.read_text())
        except (OSError, ValueError):
            prev = None
        try:
            trend = fetch_trend.build(get_json, CTX["turnover"], today, REQUEST_GAP, warn, prev=prev,
                                      now=datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"))
            fetch_trend.write(trend)
            for g, f in (trend.get("failed") or {}).items():
                gap_txt = f"，{'、'.join(f['missing'])} 空白" if f["missing"] else ""
                DEGRADED.append((f"趨勢{fetch_trend.GROUP_NAME[g]}抓取失敗（沿用到 {f['filled_to']}{gap_txt}）", f["error"], True))
        except Exception as e:  # noqa: BLE001
            degraded("趨勢資料未更新（沿用上一版）", e)
    if trend is None:
        try:
            trend = json.loads(fetch_trend.OUT.read_text())
        except (OSError, ValueError):
            trend = None
    # 借券賣出餘額：和融資融券差不多時間公布，等待時間共用 MARGIN_WAIT_MINUTES
    if fresh:
        update_sbl(out, started + 60 * margin_wait, "margin" in require)
    try:
        out["signals"] = fetch_signals.compose(out, chips, chips_err, trend)
        # 今天這一列因來源失敗而空白的趨勢欄位：訊號照樣算（少那幾項），但標明缺了什麼，不把舊值當今天的資料
        miss = [fetch_trend.GROUP_NAME[g] for g, f in ((trend or {}).get("failed") or {}).items() if out["date"] in f["missing"]]
        if miss:
            out["signals"]["missing"] = miss
    except Exception as e:  # noqa: BLE001
        warn("綜合訊號未更新", e)
        out["signals"] = (old or {}).get("signals")
    (DATA / "latest.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    # 這一天的訊號因來源失敗而缺項、而這一天已經有存檔：不覆蓋（例：休市日手動補跑重算前一個交易日，來源壞掉時會把完整的存檔換成殘缺的）。
    # 失敗但舊值補齊、訊號沒缺項時照常寫（21:00 融資班要補上當天的融資資料）
    hurt = bool((out.get("signals") or {}).get("missing")) or bool(chips_failed)
    keep = fresh and not (hurt and (DATA / "history" / f"{out['date'].replace('-', '')}.json").exists())
    if fresh and not keep:
        print(f"這次有來源失敗，{out['date']} 的歷史存檔與每日存檔維持原樣", file=sys.stderr)
    if keep:
        save_history(out)
    update_map(fetch_calendar=True)
    # 研究統計與長期存檔：21:00 融資班與手動執行才連線補台指期日 K、美股收盤（一天一次就夠），其他班只重算
    import fetch_stats
    import fetch_trend
    stat_errs = fetch_stats.update(warn, fetch_trend.csv_rows, out if keep else None, today, fetch=("margin" in require or not require))
    print(f"OK {out['date']}{'' if fresh else '（沿用舊股票資料）'} fut={out['fut'] and out['fut']['date']}")
    update_global()
    update_econ()
    # 已抓到的資料照常寫入（workflow 仍會提交與部署），但排程負責的資料缺了就讓流程失敗
    errs = check_required(require, out, today)
    for e in stat_errs:   # 研究統計的資料錯誤（美股日期出現週末）：其他資料照常寫入，但讓流程失敗、發失敗通知
        print(f"::error title=研究統計資料錯誤::{e}")
    if errs and market_closed(today):
        print(f"::notice title=臨時休市::{today} 證交所與期交所都沒有資料，判定為臨時休市（不在假日表上），不視為錯誤")
        errs = []
    if errs or stat_errs:
        raise RuntimeError("；".join(errs + stat_errs + degraded_msgs(require)))
    raise_degraded(require)


def degraded_msgs(require):
    return [f"{label}：{why[:160]}" for label, why, always in DEGRADED if always or not require]


def raise_degraded(require):
    """資料照常寫入、提交、部署之後，有來源失敗就讓流程失敗（發失敗通知、網頁顯示最近一次更新失敗）"""
    msgs = degraded_msgs(require)
    if msgs:
        for m in msgs:
            print("::error title=來源失敗，沿用舊資料::" + m[:500].replace("\n", " "))
        raise RuntimeError("來源抓取失敗、已沿用舊資料：" + "；".join(msgs))


def write_status(ok, error=None):
    """每次執行結束都寫 data/status.json（心跳）：網頁據此顯示「最近一次自動更新失敗」或「已超過 N 小時沒執行」，
    看門狗（.github/workflows/watchdog.yml）也用它檢查 cron-job.org 是否還在觸發。寫入失敗不影響主流程。"""
    try:
        DATA.mkdir(exist_ok=True)
        (DATA / "status.json").write_text(json.dumps({
            "at": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
            "slot": os.environ.get("REQUIRE", ""), "ok": ok, "error": (error or None) and error[:500],
            "run": os.environ.get("RUN_URL") or None,
        }, ensure_ascii=False, indent=1))
    except OSError as e:
        print(f"status.json 未寫入：{e}", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
        write_status(True)
    except Exception as e:  # noqa: BLE001
        msg = f"{type(e).__name__}: {e}"
        write_status(False, msg)
        print(f"ERROR: {msg}", file=sys.stderr)
        # GitHub Actions 註解：讓錯誤原因直接顯示在執行頁面的 Annotations
        print("::error title=fetch_data 失敗::" + msg[:1500].replace("%", "%25").replace("\r", "").replace("\n", "%0A"))
        sys.exit(1)
