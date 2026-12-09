"""庫藏股買回：從已經在抓的重大訊息（data/news，分類「庫藏股」等）解析買回計畫，不另外連線。

三種公告：
  - 董事會決議買回：目的、預定期間、預定張數、價格區間、金額上限、占已發行股數比率
  - 買回達 3 億元或 2%：目前買回張數與均價（進度）
  - 執行完畢／期滿：實際買回張數、均價、未執行完畢原因
狀態累積在 data/buyback/state.json（重大訊息只保留 10 天，所以要自己記住計畫），
輸出 data/buyback.json：進行中的計畫（附今天收盤價相對價格區間的位置）與最近 30 天結束的計畫。
"""
import json
import re
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NEWS_DIR = ROOT / "data" / "news"
STATE = ROOT / "data" / "buyback" / "state.json"
OUT = ROOT / "data" / "buyback.json"
DONE_DAYS = 30        # 結束後還列出幾天
NEW_DAYS = 7          # 幾天內公告的算「新公告」


def roc(s):
    m = re.search(r"(\d{2,3})/(\d{1,2})/(\d{1,2})", s or "")
    return date(int(m[1]) + 1911, int(m[2]), int(m[3])).isoformat() if m else None


def span(s):
    ds = re.findall(r"\d{2,3}/\d{1,2}/\d{1,2}", s or "")
    return (roc(ds[0]), roc(ds[1])) if len(ds) >= 2 else (None, None)


def fnum(s):
    m = re.search(r"-?[\d,]+(?:\.\d+)?", s or "")
    return float(m[0].replace(",", "")) if m else None


def fields(desc):
    """'1.董事會決議日期:115/12/07\n2.買回股份目的:...' -> {'董事會決議日期': '115/12/07', ...}（多行的值接起來）"""
    out, key = {}, None
    for line in (desc or "").splitlines():
        m = re.match(r"\s*\d{1,2}\s*[.．、]\s*([^:：]+)[:：](.*)", line)
        if m:
            key = m[1].strip()
            out[key] = m[2].strip()
        elif key:
            out[key] += "\n" + line.strip()
    return out


def get(f, *keys):
    for k, v in f.items():
        if all(x in k for x in keys):
            return v
    return ""


def price_range(s):
    m = re.search(r"([\d.,]+)\s*[~～-]\s*([\d.,]+)", s or "")
    return (float(m[1].replace(",", "")), float(m[2].replace(",", ""))) if m else (None, None)


def kind(n):
    subj = n["subject"]
    if "買回" not in subj + n.get("desc", "") and n.get("cat") != "庫藏股":
        return None
    f = fields(n.get("desc"))
    if "執行完畢" in subj or "期滿" in subj or get(f, "本次已買回股份數量"):
        return "done", f
    if get(f, "董事會決議日期") and get(f, "預定買回之期間"):
        return "plan", f
    if get(f, "累積達公司已發行股份總額") or ("買回" in subj and ("三億" in subj or "百分之二" in subj or "2%" in subj)):
        return "progress", f
    return None


def apply(state, n):
    k = kind(n)
    if not k:
        return
    typ, f = k
    progs, c = state["programs"], n["code"]
    base = {"code": c, "name": n["name"], "market": n["market"]}
    if typ == "plan":
        start, end = span(get(f, "預定買回之期間"))
        if not start:
            return
        decided = roc(get(f, "董事會決議日期"))
        for key in [k for k, p in progs.items() if p["code"] == c and p.get("decided") == decided]:
            del progs[key]          # 同一次決議的更正公告：以新的為準
        lo, hi = price_range(get(f, "買回區間價格"))
        key = f"{c}|{start}"
        p = progs.get(key, {})
        p.update(base, decided=decided, announced=n["d"], purpose=get(f, "買回股份目的"),
                 share_kind=get(f, "買回股份種類"), start=start, end=end,
                 qty=round((fnum(get(f, "預定買回之數量")) or 0) / 1000), lo=lo, hi=hi,
                 cap=fnum(get(f, "買回股份總金額上限")), ratio=fnum(get(f, "預定買回股份占公司已發行股份總數之比率")))
        p.setdefault("progress", [])
        progs[key] = p
        return
    if typ == "done":
        start, end = span(get(f, "原預定買回之期間"))
        a0, a1 = span(get(f, "本次實際買回期間"))
        key = f"{c}|{start}" if f"{c}|{start}" in progs else None
        if key is None:
            opens = sorted((k for k, p in progs.items() if p["code"] == c and not p.get("done")), key=lambda k: progs[k]["start"])
            key = opens[-1] if opens else f"{c}|{start or n['d']}"
        p = progs.setdefault(key, {})
        if not p:   # 計畫公告在開始累積之前：用執行完畢公告裡的原計畫補上
            lo, hi = price_range(get(f, "原預定買回區間價格"))
            p.update(base, decided=None, announced=None, purpose="", share_kind="", start=start, end=end,
                     qty=round((fnum(get(f, "原預定買回之數量")) or 0) / 1000), lo=lo, hi=hi,
                     cap=fnum(get(f, "原預定買回股份總金額上限")), ratio=None, progress=[])
        reason = get(f, "未執行完畢之原因").strip()
        p["done"] = {"d": n["d"], "start": a0, "end": a1, "qty": round((fnum(get(f, "本次已買回股份數量")) or 0) / 1000),
                     "amount": fnum(get(f, "本次已買回股份總金額")), "avg": fnum(get(f, "本次平均每股買回價格")),
                     "reason": "" if reason in ("", "無", "不適用", "NA") else reason}
        return
    # 進度
    opens = sorted((k for k, p in progs.items() if p["code"] == c and not p.get("done")), key=lambda k: progs[k]["start"])
    if not opens:
        return
    p = progs[opens[-1]]
    q = fnum(get(f, "本次買回股份數量"))
    if q is None:
        return
    item = {"d": n["d"], "qty": round(q / 1000), "avg": fnum(get(f, "本次平均每股買回價格"))}
    if item not in p["progress"]:
        p["progress"].append(item)


def update(today, quotes):
    """today：date；quotes：{代號: {close, pct, volume, ...}}（今天的行情）"""
    state = json.loads(STATE.read_text()) if STATE.exists() else {"seen": [], "programs": {}}
    seen = set(state["seen"])
    news = []
    for p in sorted(NEWS_DIR.glob("*.json")):
        news += json.loads(p.read_text())
    if not news:
        raise RuntimeError("沒有重大訊息快取（data/news）")
    news.sort(key=lambda n: (n["d"], n.get("t", "")))
    for n in news:
        sig = f"{n['d']}|{n.get('t', '')}|{n['code']}|{n['subject']}"
        if sig in seen:
            continue
        seen.add(sig)
        apply(state, n)
    t = today.isoformat()
    cut = (today - timedelta(days=DONE_DAYS)).isoformat()
    progs = state["programs"]
    for k in [k for k, p in progs.items() if max((p.get("done") or {}).get("d") or "", p.get("end") or "") < cut]:
        del progs[k]
    keep_sig = (today - timedelta(days=20)).isoformat()
    state["seen"] = sorted(s for s in seen if s[:10] >= keep_sig)
    state["since"] = min(state.get("since") or t, min(n["d"] for n in news))
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(state, ensure_ascii=False, separators=(",", ":")))

    active, ended = [], []
    for p in progs.values():
        q = quotes.get(p["code"]) or {}
        r = {**p, "close": q.get("close"), "pct": q.get("pct"), "volume": q.get("volume"),
             "new": int((p.get("announced") or "") >= (today - timedelta(days=NEW_DAYS)).isoformat())}
        last = (p["progress"] or [None])[-1]
        r["bought"] = (p.get("done") or {}).get("qty") if p.get("done") else (last or {}).get("qty")
        if p.get("done") or (p.get("end") and p["end"] < t):
            ended.append(r)
        else:
            active.append(r)
    active.sort(key=lambda r: r.get("announced") or "", reverse=True)
    ended.sort(key=lambda r: (r.get("done") or {}).get("d") or r.get("end") or "", reverse=True)
    out = {"date": t, "since": state["since"], "new_days": NEW_DAYS, "done_days": DONE_DAYS, "active": active, "ended": ended}
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    return out
