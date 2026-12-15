"""結算週期法人動向：以台指期每月結算日為分界，看三大法人台指期淨未平倉在每個週期內的變化，對照同期加權指數漲跌。

來源：
  - 期交所 futContractsDateDown（commodityId=TXF，可查日期區間）：外資、投信、自營商的「多空未平倉口數淨額」
    （所有月份合計；三大法人資料沒有分月份，所以算不出只看近月那一口合約）
  - 加權指數：今天用 fetch_fut 已抓到的收盤；缺的歷史日期用證交所 FMTQIK（每月一次）補
結算日：每月第三個星期三，遇休市順延到下一個交易日（以快取裡有資料的日子判斷）。
每日快取 data/cycle_hist.json（{日期: [外資, 投信, 自營商, 加權指數]}，保留 HIST_DAYS 天），第一次執行會回頭補抓。
輸出 data/cycle.json：最近 CYCLES 個完整週期＋本週期（到今天）。
這是描述性資料：2024/01～2026/11 共 34 個週期的回測，三家的變化都無法穩定預測同期或下一週期的指數方向。
"""
import json
import time
from datetime import date, timedelta
from pathlib import Path

import fetch_fut
from fetch_fut import fnum

ROOT = Path(__file__).resolve().parent.parent
HIST = ROOT / "data" / "cycle_hist.json"
OUT = ROOT / "data" / "cycle.json"
HIST_DAYS = 430        # 約 14 個月，足夠算 12 個完整週期
CYCLES = 12
CHUNK = 180            # 期交所一次查詢的天數上限內
IDS = {"外資及陸資": 0, "投信": 1, "自營商": 2}
NAMES = ["fi", "it", "dl"]


def third_wed(y, m):
    d = date(y, m, 1)
    d += timedelta(days=(2 - d.weekday()) % 7)
    return d + timedelta(days=14)


def fetch_inst(a, b):
    """{日期: [外資, 投信, 自營商]}，a～b 之間（含）"""
    out = {}
    s = a
    while s <= b:
        e = min(b, s + timedelta(days=CHUNK))
        rows = fetch_fut.get_csv("futContractsDateDown", f"queryStartDate={s:%Y/%m/%d}&queryEndDate={e:%Y/%m/%d}&commodityId=TXF", gap=2)
        for r in rows:
            r = fetch_fut.clean(r)
            if r.get("商品名稱") != "臺股期貨" or r.get("身份別") not in IDS:
                continue
            d = r["日期"].replace("/", "-")
            out.setdefault(d, [None, None, None])[IDS[r["身份別"]]] = int(fnum(r["多空未平倉口數淨額"]))
        s = e + timedelta(days=1)
    return {d: v for d, v in out.items() if None not in v}


def month_index(get_json, m):
    """證交所 FMTQIK：{日期: 加權指數收盤}，m 那個月"""
    j = get_json(f"https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date={m:%Y%m}01&response=json")
    out = {}
    for r in j.get("data") or []:
        y, mo, dd = r[0].split("/")
        out[date(int(y) + 1911, int(mo), int(dd)).isoformat()] = fnum(r[4])
    return out


def load():
    try:
        return json.loads(HIST.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def update(get_json, fut, warn, gap=3.0):
    """fut：fetch_fut.build 的輸出（用 date 與 index.close）"""
    today = date.fromisoformat(fut["date"])
    t = today.isoformat()
    hist = {d: v for d, v in load().items() if d >= (today - timedelta(days=HIST_DAYS)).isoformat()}
    # 法人：從快取最後一天的隔天補到今天（第一次執行補 HIST_DAYS 天）
    last = max(hist) if hist else None
    start = date.fromisoformat(last) + timedelta(days=1) if last else today - timedelta(days=HIST_DAYS)
    if start <= today:
        for d, v in fetch_inst(start, today).items():
            hist[d] = v + [None]
    if t not in hist:
        raise fetch_fut.NotPublished(f"期交所 {t} 臺股期貨三大法人未平倉尚未公布")
    hist[t][3] = fut["index"]["close"]
    # 指數：缺的月份向證交所補（每月一次）
    months = sorted({d[:7] for d, v in hist.items() if v[3] is None})
    for m in months:
        time.sleep(gap)
        ix = month_index(get_json, date.fromisoformat(m + "-01"))
        for d, v in hist.items():
            if d[:7] == m and v[3] is None and d in ix:
                v[3] = ix[d]
    miss = [d for d, v in hist.items() if v[3] is None]
    if miss:
        warn("結算週期：部分日期沒有加權指數", "、".join(sorted(miss)[:5]))
        for d in miss:
            del hist[d]
    HIST.write_text(json.dumps(dict(sorted(hist.items())), separators=(",", ":")), encoding="utf-8")

    days = sorted(hist)
    settle = []
    y, m = date.fromisoformat(days[0]).year, date.fromisoformat(days[0]).month
    while (y, m) <= (today.year, today.month):
        w = third_wed(y, m).isoformat()
        s = next((d for d in days if d >= w), None)
        if s:
            settle.append(s)
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    settle = sorted(set(s for s in settle if s >= days[0]))
    if len(settle) < 2:
        raise RuntimeError(f"結算週期：快取只有 {len(days)} 天，找不到兩個結算日")

    def seg(a, b):
        va, vb = hist[a], hist[b]
        r = {"from": a, "to": b, "days": days.index(b) - days.index(a),
             "ret": round((vb[3] / va[3] - 1) * 100, 2), "pts": round(vb[3] - va[3], 2)}
        for i, k in enumerate(NAMES):
            r[k] = vb[i] - va[i]
            r[k + "_lv"] = vb[i]
        return r

    cycles = [seg(a, b) for a, b in zip(settle, settle[1:])][-CYCLES:]
    # 下一個結算日（預估，遇休市會順延）
    ny, nm = (today.year, today.month) if third_wed(today.year, today.month) > today else \
        ((today.year + 1, 1) if today.month == 12 else (today.year, today.month + 1))
    cur = seg(settle[-1], t) if settle[-1] < t else None
    OUT.write_text(json.dumps({
        "date": t, "settle_today": settle[-1] == t, "next_settle": third_wed(ny, nm).isoformat(),
        "current": cur, "cycles": cycles,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"結算週期：{len(cycles)} 個完整週期，本週期 {cur and cur['from']}～{t}")
