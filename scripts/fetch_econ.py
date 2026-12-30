"""總經與大事（市場 → 總經與大事）：本週總經數據、美日歐央行會議日、央行官方公告 → data/econ.json

資料來源：
  - 本週總經數據   ForexFactory 週曆 JSON（非官方，只有本週，沒有實際公布值）。和 fetch_map.py 的 data/calendar.json 是同一份，一次執行只抓一次；
                   這裡另外保留低重要度，並記下這份週曆涵蓋哪一週，才分得出「本週沒有」和「還沒抓到新的一週」
  - 央行會議日     聯準會、日本央行、歐洲央行自己的日程頁，每班重新解析，不寫死日期（聯準會 2026-11-12 就改過 2027 年日程）
  - 央行公告       三家央行自己的 RSS；標題照原文，不翻譯、不解讀

原則：
  - 抓不到或格式變了：整組沿用上一版並寫明原因；連續 STALE_DAYS 天沒有核對到就讓流程失敗
  - 不放突發新聞；實際公布值沒有來源就寫明沒有，不用新聞補
"""
import html
import json
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import fetch_map
import fetch_world

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "econ.json"
TW = timezone(timedelta(hours=8))
NY, FRA, TYO = ZoneInfo("America/New_York"), ZoneInfo("Europe/Berlin"), ZoneInfo("Asia/Tokyo")
STALE_DAYS = 7        # 會議日、公告連續這麼多天沒核對到就讓流程失敗
CAL_GRACE = 24        # 新的一週開始後這麼多小時還沒拿到新週曆就讓流程失敗
NEWS_DAYS = 30        # 公告列幾天內的
CHANGE_DAYS = 14      # 會議日程有變動時，標示幾天
IMPACT = {"High": "高", "Medium": "中", "Low": "低"}
KNOWN_IMPACT = {*IMPACT, "Holiday", "Non-Economic"}

# key, 名稱, 日程頁, RSS, 官方網域, 公告只留哪些路徑（空＝全部）, RSS 最新一則超過幾天算可疑（人為訂的：聯準會貨幣政策公告常隔兩三週，另外兩家幾乎每個工作日都有）
BANKS = [
    ("FED", "聯準會", "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
     "https://www.federalreserve.gov/feeds/press_monetary.xml", "federalreserve.gov", (), 45),
    ("ECB", "歐洲央行", "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html",
     "https://www.ecb.europa.eu/rss/press.html", "ecb.europa.eu", ("/press/pr/", "/press/press_conference/", "/press/govcdec/", "/press/accounts/"), 21),
    ("BOJ", "日本央行", "https://www.boj.or.jp/en/mopo/mpmsche_minu/index.htm",
     "https://www.boj.or.jp/en/rss/whatsnew.xml", "boj.or.jp", ("/en/mopo/",), 14),
]

MON = {m: i for i, m in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(), 1)}
DOW = {d: i for i, d in enumerate("Mon Tue Wed Thu Fri Sat Sun".split())}
MONTHS = r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?"

# ---------- 數據名稱中文對照：國別＋名稱＋（初值／終值）＋（年增／月增），拼不出來就回傳 None、網頁顯示原文 ----------
ZH_COUNTRY = {"German": "德國", "French": "法國", "Italian": "義大利", "Spanish": "西班牙"}
ZH_STAGE = {"Prelim": "初值", "Flash": "初值", "Advance": "初值", "Final": "終值", "Revised": "修正值"}
ZH_SUFFIX = {"m/m": "月增率", "q/q": "季增率", "y/y": "年增率", "ytd/y": "累計年增率"}
ZH = {
    "CPI": "CPI", "Core CPI": "核心 CPI", "PPI": "PPI", "Core PPI": "核心 PPI", "PCE Price Index": "PCE 物價指數", "Core PCE Price Index": "核心 PCE 物價指數",
    "CPI Flash Estimate": "CPI 初估", "Core CPI Flash Estimate": "核心 CPI 初估", "Tokyo Core CPI": "東京核心 CPI", "National Core CPI": "全國核心 CPI",
    "Non-Farm Employment Change": "非農就業人數增減", "ADP Non-Farm Employment Change": "ADP 民間就業人數增減", "Unemployment Rate": "失業率",
    "Unemployment Claims": "初領失業救濟金人數", "Average Hourly Earnings": "平均時薪", "JOLTS Job Openings": "JOLTS 職缺數", "Employment Cost Index": "僱用成本指數",
    "Average Cash Earnings": "平均現金薪資", "GDP": "GDP", "GDP Price Index": "GDP 物價指數", "Retail Sales": "零售銷售", "Core Retail Sales": "核心零售銷售",
    "Personal Income": "個人所得", "Personal Spending": "個人支出", "Household Spending": "家庭支出", "Industrial Production": "工業生產",
    "Capacity Utilization Rate": "產能利用率", "Durable Goods Orders": "耐久財訂單", "Core Durable Goods Orders": "核心耐久財訂單", "Factory Orders": "工廠訂單",
    "Core Machinery Orders": "核心機械訂單", "Business Inventories": "企業庫存", "Wholesale Inventories": "批發庫存", "Trade Balance": "貿易收支",
    "Goods Trade Balance": "商品貿易收支", "Current Account": "經常帳", "USD-Denominated Trade Balance": "貿易收支（美元計價）",
    "Building Permits": "建築許可", "Housing Starts": "新屋開工", "New Home Sales": "新屋銷售", "Existing Home Sales": "成屋銷售", "Pending Home Sales": "成屋待完成銷售",
    "HPI": "房價指數", "S&P/CS Composite-20 HPI": "20 大城市房價指數", "New Home Prices": "新屋價格",
    "Manufacturing PMI": "製造業 PMI", "Services PMI": "服務業 PMI", "Non-Manufacturing PMI": "非製造業 PMI", "ISM Manufacturing PMI": "ISM 製造業 PMI",
    "ISM Services PMI": "ISM 服務業 PMI", "ISM Manufacturing Prices": "ISM 製造業物價指數", "Chicago PMI": "芝加哥 PMI",
    "Empire State Manufacturing Index": "紐約州製造業指數", "Philly Fed Manufacturing Index": "費城製造業指數", "Richmond Manufacturing Index": "里奇蒙製造業指數",
    "CB Consumer Confidence": "經濟諮商會消費者信心指數", "UoM Consumer Sentiment": "密西根大學消費者信心指數", "UoM Inflation Expectations": "密西根大學通膨預期",
    "ZEW Economic Sentiment": "ZEW 景氣預期指數", "ifo Business Climate": "ifo 商業景氣指數", "Sentix Investor Confidence": "Sentix 投資人信心指數",
    "Tankan Manufacturing Index": "短觀大型製造業指數", "Tankan Non-Manufacturing Index": "短觀大型非製造業指數", "Fixed Asset Investment": "固定資產投資",
    "New Loans": "新增人民幣貸款", "M2 Money Supply": "M2 貨幣供給", "M3 Money Supply": "M3 貨幣供給", "Private Loans": "民間貸款",
    "1-y Loan Prime Rate": "1 年期 LPR", "5-y Loan Prime Rate": "5 年期 LPR", "Crude Oil Inventories": "原油庫存增減", "Natural Gas Storage": "天然氣庫存增減",
    "API Weekly Statistical Bulletin": "API 每週油品庫存報告", "Federal Funds Rate": "聯邦資金利率", "FOMC Statement": "FOMC 政策聲明",
    "FOMC Economic Projections": "FOMC 經濟預測", "FOMC Press Conference": "FOMC 記者會", "FOMC Meeting Minutes": "FOMC 會議紀錄",
    "Main Refinancing Rate": "歐洲央行主要再融資利率", "ECB Press Conference": "歐洲央行記者會", "BOJ Policy Rate": "日本央行政策利率",
    "BOJ Outlook Report": "日本央行展望報告", "BOJ Press Conference": "日本央行記者會", "BOJ Summary of Opinions": "日本央行會議意見摘要",
    "Monetary Policy Statement": "貨幣政策聲明",
}


def zh_title(t):
    if t in ZH:
        return ZH[t]
    w, pre, post, suf = t.split(), "", "", ""
    if w and w[-1] in ZH_SUFFIX:
        suf = ZH_SUFFIX[w.pop()]
    if w and w[0] in ZH_COUNTRY:
        pre = ZH_COUNTRY[w.pop(0)]
    if w and w[0] in ZH_STAGE:
        post = ZH_STAGE[w.pop(0)]
    base = ZH.get(" ".join(w))
    return base and f"{pre}{' ' if pre and base[0].isascii() else ''}{base}{' ' if suf and base[-1].isascii() else ''}{suf}{f'（{post}）' if post else ''}"


# ---------- 本週總經數據 ----------
def week_of(raw):
    """這份週曆涵蓋的一週（紐約時間週日到週六）：由最早一筆推算，回傳 (週日, 週六)"""
    first = min(datetime.fromisoformat(e["date"]) for e in raw).astimezone(NY).date()
    sun = first - timedelta(days=(first.weekday() + 1) % 7)
    return sun, sun + timedelta(days=6)


def calendar(raw):
    if not isinstance(raw, list) or not raw:
        raise RuntimeError("週曆是空的（連低重要度與假日都沒有），不當成「本週沒有數據」")
    unknown = {e.get("impact") for e in raw} - KNOWN_IMPACT
    if unknown:
        raise RuntimeError(f"週曆出現沒看過的重要度 {sorted(map(str, unknown))}（格式可能改了）")
    sun, sat = week_of(raw)
    ev, seen = [], set()
    for e in raw:
        if e["country"] not in fetch_map.CAL_COUNTRIES or e["impact"] not in IMPACT:
            continue
        at = datetime.fromisoformat(e["date"]).astimezone(TW).isoformat(timespec="minutes")
        if (e["country"], e["title"], at) in seen:
            continue
        seen.add((e["country"], e["title"], at))
        ev.append({"at": at, "cc": fetch_map.CAL_COUNTRIES[e["country"]], "title": e["title"], "zh": zh_title(e["title"]), "impact": IMPACT[e["impact"]],
                   "forecast": e.get("forecast") or None, "previous": e.get("previous") or None})
    ev.sort(key=lambda x: x["at"])
    until = datetime.combine(sat + timedelta(days=1), datetime.min.time(), NY)
    return {"from": sun.isoformat(), "to": sat.isoformat(), "until": until.astimezone(TW).isoformat(timespec="minutes"), "events": ev}


# ---------- 央行會議日 ----------
class _Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.out, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        self.skip += tag in ("script", "style")

    def handle_endtag(self, tag):
        self.skip -= tag in ("script", "style") and self.skip > 0

    def handle_data(self, d):
        if not self.skip:
            self.out.append(d)


def page_text(h):
    """HTML → 只剩文字、空白縮成一格。解析只看文字，不依賴 class 名稱"""
    p = _Text()
    p.feed(h)
    return re.sub(r"\s+", " ", " ".join(p.out)).strip()


def two_days(y, m1, d1, m2, d2):
    a = date(y, m1, d1)
    b = date(y + (m2 < m1), m2, d2)
    if (b - a).days != 1 or a.weekday() >= 5 or b.weekday() >= 5:
        raise RuntimeError(f"會議日期不合理：{a}～{b}（應該是連續兩個工作日）")
    return a, b


def mtg(a, b, at=None, tags=()):
    return {"start": a.isoformat(), "end": b.isoformat(), "at": at and at.astimezone(TW).isoformat(timespec="minutes"), "tags": list(tags)}


def fed_meetings(text, today):
    parts = re.split(r"(20\d\d) FOMC Meetings", text)
    if len(parts) < 3:
        raise RuntimeError("聯準會日程頁找不到「20XX FOMC Meetings」（格式可能改了）")
    out = []
    for y, blk in zip(parts[1::2], parts[2::2]):
        if int(y) < today.year:
            continue
        ms = list(re.finditer(rf"\b({MONTHS})(?:/({MONTHS}))? (\d\d?)\s?[-–]\s?(\d\d?)\b(?!,? 20\d\d)( ?\*)?", blk))
        for i, m in enumerate(ms):
            m1 = MON[m[1][:3]]
            m2 = MON[m[2][:3]] if m[2] else m1
            a, b = two_days(int(y), m1, int(m[3]), m2, int(m[4]))
            seg = blk[m.end():ms[i + 1].start() if i + 1 < len(ms) else m.end() + 200]
            strat = "Strategy Meeting" in seg
            # 決議時間：美東 14:00（RSS 上歷次聲明的發布時間）。策略會議官方說是例外，不給決議時間
            out.append(mtg(a, b, None if strat else datetime(b.year, b.month, b.day, 14, tzinfo=NY), (["strategy"] if strat else []) + (["sep"] if m[5] else [])))
    return out


def ecb_meetings(text, today):
    rows = re.findall(r"(\d\d)/(\d\d)/(20\d\d) (.*?)(?=\d\d/\d\d/20\d\d |$)", text)
    if not rows:
        raise RuntimeError("歐洲央行日程頁找不到 DD/MM/YYYY 的日期（格式可能改了）")
    out = []
    for d, m, y, desc in rows:   # 記者會那天＝公布決議那天；「non-monetary policy meeting」不算
        if ": monetary policy meeting" in desc and "press conference" in desc[:200]:
            b = date(int(y), int(m), int(d))
            a, b = two_days((b - timedelta(days=1)).year, (b - timedelta(days=1)).month, (b - timedelta(days=1)).day, b.month, b.day)
            out.append(mtg(a, b, datetime(b.year, b.month, b.day, 14, 15, tzinfo=FRA)))
    return out


def boj_meetings(text, today):
    out = []
    dow = r"\((Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\.?\)"
    parts = re.split(r"Table : (20\d\d)", text)
    if len(parts) < 3:
        raise RuntimeError("日本央行日程頁找不到「Table : 20XX」（格式可能改了）")
    for y, blk in zip(parts[1::2], parts[2::2]):
        for m in re.finditer(rf"\b({MONTHS}) (\d\d?) {dow}, (?:({MONTHS}) )?(\d\d?) {dow}", blk):
            m1 = MON[m[1][:3]]
            m2 = MON[m[4][:3]] if m[4] else m1
            a, b = two_days(int(y), m1, int(m[2]), m2, int(m[5]))
            if (a.weekday(), b.weekday()) != (DOW[m[3]], DOW[m[6]]):
                raise RuntimeError(f"日本央行 {m[0]} 的星期和 {a} 對不上（年份可能讀錯）")
            # 展望報告欄和會議第二天同一天；沒有的那幾次是「-」
            out.append(mtg(a, b, None, ["outlook"] if re.match(rf"(?: ?\[[^\]]*\])? ?{MONTHS} {b.day} \(", blk[m.end():]) else []))
    return out


PARSE = {"FED": fed_meetings, "ECB": ecb_meetings, "BOJ": boj_meetings}


def meetings(k, page, now):
    today = now.astimezone(TW).date()
    ms = sorted((x for x in PARSE[k](page_text(page), today)), key=lambda x: x["end"])
    fut = [x for x in ms if x["end"] >= (today - timedelta(days=1)).isoformat()]   # 美歐決議在台北隔天凌晨或晚上，留到隔天
    if len({x["end"] for x in fut}) != len(fut):
        raise RuntimeError("日程頁解析出重複的會議日（格式可能改了）")
    years = {}
    for x in fut:
        years[x["end"][:4]] = years.get(x["end"][:4], 0) + 1
    if not fut or max(years.values()) > 12:
        raise RuntimeError(f"日程頁解析出 {len(fut)} 次未來會議，不合理（格式可能改了，或明年日程還沒公布）")
    return fut


def diff(old, new, today):
    """兩版都涵蓋的期間內，會議日多了或少了哪幾次"""
    lo, hi = today.isoformat(), min(old[-1]["end"], new[-1]["end"])
    a, b = ({x["end"] for x in s if lo <= x["end"] <= hi} for s in (old, new))
    return [f"{'取消' if d in a else '新增'} {d}" for d in sorted(a ^ b)]


# ---------- 央行公告 ----------
def news(feed, host, paths, now, prev=()):
    items, newest = {}, None
    for it in ET.fromstring(feed).iterfind("channel/item"):
        t, link, pub = (" ".join((it.findtext(x) or "").split()) for x in ("title", "link", "pubDate"))
        if not (t and link and pub):
            raise RuntimeError("RSS 有一則缺標題、連結或時間（格式可能改了）")
        at = parsedate_to_datetime(pub).astimezone(TW)
        newest = max(newest or at, at)
        u = urlsplit(link)
        if not (u.hostname == host or (u.hostname or "").endswith("." + host)):
            continue   # 只連到央行自己的網域
        path = re.sub(r"/{2,}", "/", u.path)
        if paths and not any(p in path for p in paths):
            continue
        url = f"https://{u.hostname}{path}"
        items[url] = {"at": at.isoformat(timespec="minutes"), "title": html.unescape(t), "url": url}
    if newest is None:
        raise RuntimeError("RSS 沒有任何項目（格式可能改了）")
    for x in prev:   # RSS 只給最近十幾則：之前抓到、還在期限內的留著
        items.setdefault(x["url"], x)
    xs = sorted(items.values(), key=lambda x: x["at"], reverse=True)
    lo = (now.astimezone(TW) - timedelta(days=NEWS_DAYS)).isoformat(timespec="minutes")
    return [x for x in xs if x["at"] >= lo] or xs[:1], newest.isoformat(timespec="minutes")


# ---------- 組合 ----------
def get_text(url, accept):
    last = None
    for i in range(2):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={**fetch_world.UA, "Accept": accept}), timeout=20) as r:
                return r.read().decode("utf-8")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(2 * (i + 1))
    raise RuntimeError(f"{url}: {type(last).__name__}: {last}")


def build(now, prev, warn, get_json, get):
    """回傳 (輸出, 要讓流程失敗的訊息)"""
    prev, errs = prev or {}, []
    tpe = now.astimezone(TW)
    at = tpe.isoformat(timespec="seconds")

    def group(old, label, fn):
        """抓一組資料：成功記 checked_at；失敗整組沿用上一版並寫明原因"""
        try:
            return {**fn(), "checked_at": at}
        except Exception as e:  # noqa: BLE001
            warn(f"{label}未更新（沿用上次）", e)
            return {**{k: v for k, v in (old or {}).items() if k not in ("err", "err_at")}, "err": f"{type(e).__name__}: {e}"[:300], "err_at": at}

    def stale(g, label, days):
        if not g.get("checked_at"):
            errs.append(f"{label}從來沒抓到過：{g.get('err')}")
        elif now - datetime.fromisoformat(g["checked_at"]) > timedelta(days=days):
            errs.append(f"{label}已超過 {days} 天沒有核對到（最後一次 {g['checked_at'][:10]}）：{g.get('err')}")

    cal = group(prev.get("cal"), "本週總經數據", lambda: calendar(get_json(fetch_map.CAL_URLS[0])))
    if not cal.get("until"):
        errs.append(f"本週總經數據從來沒抓到過：{cal.get('err')}")
    elif now > datetime.fromisoformat(cal["until"]) + timedelta(hours=CAL_GRACE):
        errs.append(f"總經週曆還停在 {cal['from']}～{cal['to']} 那一週：{cal.get('err') or '來源還沒換新的一週'}")

    old = {b["k"]: b for b in prev.get("banks", [])}
    banks = []
    for k, name, page, feed, host, paths, quiet in BANKS:
        o = old.get(k, {})

        def meet():
            ms, om = meetings(k, get(page, "text/html"), now), o.get("meet", {})
            ch = om.get("change")
            d = diff(om["items"], ms, tpe.date()) if om.get("items") else []
            if d:
                ch = {"at": at, "text": "、".join(d)}
                warn(f"{name}會議日程有變動", RuntimeError(ch["text"]))
            if ch and now - datetime.fromisoformat(ch["at"]) > timedelta(days=CHANGE_DAYS):
                ch = None
            return {"items": ms, "change": ch}

        def announce():
            xs, newest = news(get(feed, "application/rss+xml, application/xml, text/xml"), host, paths, now, o.get("news", {}).get("items", []))
            old_feed = now - datetime.fromisoformat(newest) > timedelta(days=quiet)
            if old_feed:
                warn(f"{name}公告可能沒更新", RuntimeError(f"RSS 最新一則是 {newest[:10]}，超過 {quiet} 天"))
            return {"items": xs, "newest": newest, "quiet": old_feed}

        b = {"k": k, "name": name, "page": page, "meet": group(o.get("meet"), f"{name}會議日", meet), "news": group(o.get("news"), f"{name}公告", announce)}
        stale(b["meet"], f"{name}會議日", STALE_DAYS)
        stale(b["news"], f"{name}公告", STALE_DAYS)
        banks.append(b)
    return {"updated_at": at, "news_days": NEWS_DAYS, "cal": cal, "banks": banks}, errs


def update(warn, get_json, now=None):
    """fetch_data.py 每班呼叫；回傳要讓流程失敗的訊息清單"""
    try:
        prev = json.loads(OUT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        prev = None
    out, errs = build(now or datetime.now(timezone.utc), prev, warn, get_json, get_text)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return errs


if __name__ == "__main__":
    for e in update(lambda t, e: print("WARN", t, e, file=sys.stderr), fetch_world.get):
        print("ERROR", e)
