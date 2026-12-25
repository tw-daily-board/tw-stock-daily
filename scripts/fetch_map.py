#!/usr/bin/env python3
"""今日交易地圖（data/map.json）：開盤前要看的台指期價位、預期波動、基差價差、最大痛點、總經事件。

除了總經行事曆，全部從網站已經產生的檔案計算（data/latest.json、data/pre.json、data/trend.json、data/fut/、data/history/），
不另外向交易所抓資料，所以數字和台指期、選擇權頁一致。只用標準函式庫。

- 價位地圖：近月台指期日盤高低收與結算價、夜盤高低收（只在夜盤接在日盤之後時列入）、選擇權最近系列支撐壓力、
  最大痛點、±1σ／±2σ 預期波動、整數關卡（500 點），依價位排序並標出 ±CLUSTER 點內有其他價位的「密集區」
- 預期波動：台指 VIX（年化 %）÷√252 換成一天的標準差；附近 60 日實際落在 ±1σ 內的比例（加權指數收盤對收盤，n 與標準誤）
- 基差：近月台指期收盤－加權指數收盤；近遠月價差：次月－近月（data/history/ 每日存檔，最多約 30 天）
- 最大痛點：讓買方到期總價值（各履約價未平倉 × 價內點數）最小的結算價
- 總經行事曆：ForexFactory 週曆 JSON（非官方，nfs.faireconomy.media），只留 High／Medium、USD／JPY／CNY／EUR；失敗沿用上次
"""
import json
import math
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "map.json"
CAL = DATA / "calendar.json"
TW = timezone(timedelta(hours=8))

ROUND_STEP = 500       # 整數關卡間距（點）
CLUSTER = 60           # 價位相距這麼多點內算「密集」（約 0.15%）
MAXPAIN_SERIES = 3     # 算最大痛點的最近幾個到期系列
CAL_URLS = ["https://nfs.faireconomy.media/ff_calendar_thisweek.json"]
CAL_COUNTRIES = {"USD": "美", "JPY": "日", "CNY": "中", "EUR": "歐"}
CAL_IMPACT = {"High": "高", "Medium": "中"}


def wilson(k, n, z=1.96):
    """比例 k/n 的 Wilson 信賴區間（預設 95%），回傳 (下限 %, 上限 %)；n=0 回傳 (None, None)。
    小樣本或全中／全不中時不會像 √(p(1−p)/n) 那樣算出 ±0（例：3/3 → 43.9%～100%）"""
    if not n:
        return None, None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return round(max(0.0, c - h) * 100, 1), round(min(1.0, c + h) * 100, 1)


def load(name):
    try:
        return json.loads((DATA / name).read_text())
    except (OSError, ValueError):
        return None


def near_far(market):
    """fut.market 的「台指01」「台指02」……：回傳 (近月, 次月) 各為 (名稱, 收盤)"""
    tx = [(m["name"], m["close"]) for m in market or [] if m["name"].startswith("台指") and (m.get("close") or 0) > 0]  # 結算日到期契約收盤記成 0（例：2026-12-16 台指12），略過
    return (tx[0] if tx else None), (tx[1] if len(tx) > 1 else None)


def max_pain(series):
    """series：{"c": {履約價: OI}, "p": {...}}。回傳 (結算價, 買方總價值[點×口])；只在有未平倉的履約價中找"""
    strikes = sorted({int(k) for side in "cp" for k in series[side]})
    if not strikes:
        return None, None
    c = {int(k): v for k, v in series["c"].items()}
    p = {int(k): v for k, v in series["p"].items()}
    best = None
    for s in strikes:
        pay = sum(oi * (s - k) for k, oi in c.items() if s > k) + sum(oi * (k - s) for k, oi in p.items() if k > s)
        if best is None or pay < best[1]:
            best = (s, pay)
    return best


def maxpain_view(snap, fut_date):
    if not snap or not snap.get("opt"):
        return []
    after = sorted([(k, v) for k, v in snap["opt"].items() if v["exp"] > fut_date.replace("-", "")], key=lambda kv: kv[1]["exp"])
    out = []
    for code, s in after[:MAXPAIN_SERIES]:
        strike, _ = max_pain(s)
        e = date(int(s["exp"][:4]), int(s["exp"][4:6]), int(s["exp"][6:8]))
        out.append({"code": code, "exp": e.isoformat(), "strike": strike,
                    "kind": "週選" if any(x in code[6:] for x in "WF") else "月選",
                    "oi": sum(s["c"].values()) + sum(s["p"].values())})
    return out


def range_view(trend, ref):
    """台指 VIX 換算一天 ±1σ；近 60 日命中率：前一天的 VIX 對當天加權指數收盤漲跌"""
    rows = [r for r in (trend or {}).get("rows", []) if r.get("index") and r.get("vix")]
    if not rows or not ref:
        return None
    last = rows[-1]
    sig = last["vix"] / 100 / math.sqrt(252)
    hits = [abs(b["index"] / a["index"] - 1) <= a["vix"] / 100 / math.sqrt(252) for a, b in zip(rows, rows[1:])]
    n = len(hits)
    p = sum(hits) / n if n else None
    return {
        "vix": last["vix"], "vix_date": last["date"], "sigma_pct": round(sig * 100, 2), "sigma_pts": round(ref * sig),
        "up1": round(ref * (1 + sig)), "dn1": round(ref * (1 - sig)), "up2": round(ref * (1 + 2 * sig)), "dn2": round(ref * (1 - 2 * sig)),
        "hit": None if not n else {"n": n, "within": sum(hits), "pct": round(p * 100, 1),
                                   "lo": wilson(sum(hits), n)[0], "hi": wilson(sum(hits), n)[1], "from": rows[0]["date"], "to": last["date"]},
    }


def settle_date(snap, fut_date):
    """下一個月選（契約代號只有年月，例如 202701）的到期日＝台指期近月結算日"""
    ms = sorted(v["exp"] for k, v in ((snap or {}).get("opt") or {}).items() if len(k) == 6 and v["exp"] > fut_date.replace("-", ""))
    return f"{ms[0][:4]}-{ms[0][4:6]}-{ms[0][6:]}" if ms else None


def basis_view(fut, snap):
    near, far = near_far(fut.get("market"))
    idx = (fut.get("index") or {}).get("close")
    hist = []
    for p in sorted((DATA / "history").glob("*.json")):
        try:
            h = json.loads(p.read_text())
        except ValueError:
            continue
        f = h.get("fut")
        if not f:
            continue
        n, fr = near_far(f.get("market"))
        i = (f.get("index") or {}).get("close")
        if n and i:
            hist.append({"date": f["date"], "near": n[0], "basis": round(n[1] - i, 1), "spread": fr and round(fr[1] - n[1], 1)})
    # 當天（data/history/ 只在股票資料更新後才存，15:15 期貨先到時補上當天這一筆）
    if near and idx and (not hist or hist[-1]["date"] < fut["date"]):
        hist.append({"date": fut["date"], "near": near[0], "basis": round(near[1] - idx, 1), "spread": far and round(far[1] - near[1], 1)})
    settle = settle_date(snap, fut["date"])
    return {
        "date": fut["date"], "near": near and {"name": near[0], "close": near[1]}, "far": far and {"name": far[0], "close": far[1]},
        "index": idx, "basis": near and idx and round(near[1] - idx, 1), "spread": near and far and round(far[1] - near[1], 1),
        "settle": settle, "days_to_settle": settle and (date.fromisoformat(settle) - date.fromisoformat(fut["date"])).days,
        "hist": hist[-30:],
        "note": "台指期日盤 13:45 收盤、加權指數 13:30 收盤，單日基差含這 15 分鐘的走勢，看趨勢比看單日準",
    }


def near_month(snap):
    """逐月行情裡的近月：結算價大於 0 的最小月份。結算日當天到期契約的結算價記成 0（例：2026-12-16 的 202612），要跳過，
    否則基準會變成已到期的契約"""
    q = (snap or {}).get("quotes", {}).get("TX", {})
    return min((m for m in q if (q[m].get("settle") or 0) > 0), default=None)


def levels_view(fut, snap, night, rng, pains, ref, month):
    lv = []

    def add(price, label, kind):
        if price is not None:
            lv.append({"price": round(price), "label": label, "kind": kind})

    q = (snap or {}).get("quotes", {}).get("TX", {}).get(month, {}) if month else {}
    add(q.get("high"), "日盤高", "day")
    add(q.get("low"), "日盤低", "day")
    add(q.get("close"), "日盤收", "day")
    add(q.get("settle"), "結算價（σ 基準）", "day")
    if night:
        add(night.get("high"), "夜盤高", "night")
        add(night.get("low"), "夜盤低", "night")
        add(night.get("close"), "夜盤收（參考）", "night")
    s0 = ((fut.get("opt") or {}).get("series") or [None])[0]
    if s0:
        for i, x in enumerate(s0["resist"]):
            add(x["strike"], f"壓力{i + 1}（買權 {x['oi']:,} 口）", "opt")
        for i, x in enumerate(s0["support"]):
            add(x["strike"], f"支撐{i + 1}（賣權 {x['oi']:,} 口）", "opt")
    if pains and pains[0]["strike"]:
        add(pains[0]["strike"], f"最大痛點（{pains[0]['exp'][5:].replace('-', '/')}）", "pain")
    if rng:
        add(rng["up1"], "+1σ", "sigma")
        add(rng["dn1"], "−1σ", "sigma")
        add(rng["up2"], "+2σ", "sigma")
        add(rng["dn2"], "−2σ", "sigma")
    if ref:
        b = math.floor(ref / ROUND_STEP) * ROUND_STEP
        for x in (b - ROUND_STEP, b, b + ROUND_STEP, b + 2 * ROUND_STEP):
            if x != ref:
                add(x, "整數關卡", "round")
    # 太遠的價位（超過 ±3σ，沒有 VIX 時 ±5%）對今天沒有參考性，不列
    if ref:
        far = 3 * rng["sigma_pts"] if rng else ref * 0.05
        lv = [x for x in lv if abs(x["price"] - ref) <= far]
    lv.sort(key=lambda x: -x["price"])
    for x in lv:
        x["dist"] = ref and x["price"] - round(ref)
        x["dist_pct"] = ref and round((x["price"] - ref) / ref * 100, 2)
        # 密集區：±CLUSTER 點內有其他「種類」的價位（同種類的不算，例如 +1σ 與 +2σ）
        x["cluster"] = sum(1 for y in lv if y is not x and y["kind"] != x["kind"] and abs(y["price"] - x["price"]) <= CLUSTER)
    return lv


def calendar_view(now):
    cal = load("calendar.json")
    if not cal:
        return None
    lo, hi = now - timedelta(hours=12), now + timedelta(days=7)
    ev = [e for e in cal["events"] if lo <= datetime.fromisoformat(e["at"]) <= hi]
    return {"updated_at": cal["updated_at"], "source": cal["source"], "events": ev}


def update_calendar(get_json, warn):
    """ForexFactory 週曆（非官方 JSON）；抓不到就保留上次的 data/calendar.json 並警告"""
    events, seen = [], set()
    try:
        for url in CAL_URLS:
            for e in get_json(url):
                if e.get("country") not in CAL_COUNTRIES or e.get("impact") not in CAL_IMPACT:
                    continue
                at = datetime.fromisoformat(e["date"]).astimezone(TW)
                key = (e["country"], e["title"], at.isoformat())
                if key in seen:
                    continue
                seen.add(key)
                events.append({"at": at.isoformat(timespec="minutes"), "country": e["country"], "cc": CAL_COUNTRIES[e["country"]],
                               "title": e["title"], "impact": CAL_IMPACT[e["impact"]],
                               "forecast": e.get("forecast") or None, "previous": e.get("previous") or None})
        if not events:
            raise RuntimeError("週曆沒有任何 High／Medium 事件（格式可能改了）")
    except Exception as e:  # noqa: BLE001
        warn("總經行事曆未更新（沿用上次）", e)
        return
    events.sort(key=lambda x: x["at"])
    CAL.write_text(json.dumps({"updated_at": datetime.now(TW).isoformat(timespec="seconds"), "source": "ForexFactory 週曆（非官方）",
                               "events": events}, ensure_ascii=False, separators=(",", ":")))


def build(now=None):
    now = now or datetime.now(TW)
    latest, pre, trend = load("latest.json"), load("pre.json"), load("trend.json")
    fut = (latest or {}).get("fut")
    if not fut:
        raise RuntimeError("latest.json 沒有期貨資料")
    snap = load(f"fut/{fut['date'].replace('-', '')}.json")
    # 夜盤接在這個日盤之後（pre.night_from＝日盤那天）才列入；否則是更早的夜盤
    night = None
    if pre and pre.get("night_from") == fut["date"]:
        night = next((x for x in pre.get("night", []) if x["code"] == "TX"), None)
    base, base_label, base_warn, month = day_base(fut, snap)
    rng = range_view(trend, base)
    pains = maxpain_view(snap, fut["date"])
    return {
        "generated_at": now.isoformat(timespec="seconds"), "fut_date": fut["date"], "month": month,
        # ref＝σ 區間的中心＝前一個日盤的近月結算價（期交所漲跌的基準，看盤軟體的漲跌也從這裡算）。夜盤收只當參考，不移動區間
        "ref": base, "ref_label": base_label, "ref_warn": base_warn,
        "night": night and night_view(night, month, base, rng, pre.get("night_date")),
        "range": rng, "basis": basis_view(fut, snap), "maxpain": pains,
        "levels": levels_view(fut, snap, night, rng, pains, base, month),
        "calendar": calendar_view(now),
    }


def day_base(fut, snap):
    """(基準價, 說明, 警告, 近月)：基準用逐月行情的近月結算價。行情表（fut.market）的近月要和它同一個月份；
    對不上或缺逐月行情時照樣給數字，但 ref_warn 寫明，網頁顯示出來，不默默用錯的數字"""
    month = near_month(snap)
    near = near_far(fut.get("market"))[0]
    md = fut["date"][5:].replace("-", "/")
    if month:
        settle = snap["quotes"]["TX"][month]["settle"]
        warn = None
        if near and near[0][-2:] != month[-2:]:
            warn = f"行情表近月是{near[0]}，逐月行情近月是 {month}，月份對不上，請以期交所資料為準"
        return settle, f"台指{month[-2:]} 結算價（{md} 日盤）", warn, month
    if near:
        return near[1], f"{near[0]} 行情表價格（{md}）", "逐月行情缺資料，無法確認這是結算價", None
    return None, None, "沒有近月台指期價格，無法計算 σ 區間", None


def night_view(night, month, base, rng, night_date):
    """夜盤只當參考：列出收盤與相對基準走了幾點、幾 σ。月份和基準不同（換月）就不比較"""
    v = {k: night[k] for k in ("month", "open", "high", "low", "close", "change")}
    v["date"] = night_date
    same = bool(month) and str(night.get("month")) == month
    v["same_month"] = same
    v["moved_pts"] = round(night["close"] - base) if same and base and night.get("close") is not None else None
    v["moved_sigma"] = round(v["moved_pts"] / rng["sigma_pts"], 2) if v["moved_pts"] is not None and rng and rng["sigma_pts"] else None
    if not same:
        v["note"] = f"夜盤是 {night.get('month')} 契約，σ 基準是 {month or '未知'}，月份不同不比較"
    return v


def write(v):
    OUT.write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")))


def update(warn, get_json=None):
    """fetch_data.py 呼叫：get_json 有給才更新總經行事曆；地圖本身失敗只警告，不影響其他資料"""
    if get_json:
        update_calendar(get_json, warn)
    try:
        v = build()
        old = load("map.json")
        # 同一個期貨日原本有 σ 區間、這次算不出來（趨勢的 VIX 缺了）：保留原本的地圖，不用空白蓋掉，回傳原因讓這次執行失敗
        if v["range"] is None and old and old.get("fut_date") == v["fut_date"] and old.get("range"):
            msg = f"{v['fut_date']} 的 σ 區間這次算不出來（趨勢資料缺台指 VIX），保留原本的交易地圖"
            warn("今日交易地圖未更新", msg)
            return msg
        write(v)
    except Exception as e:  # noqa: BLE001
        warn("今日交易地圖未更新", e)
    return None


if __name__ == "__main__":
    print(json.dumps(build(), ensure_ascii=False, indent=1)[:4000])
