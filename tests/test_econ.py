# 總經與大事（scripts/fetch_econ.py）的測試：python3 tests/test_econ.py（全部 OK 時結束碼 0）。不連線。
# 頁面文字、RSS 與週曆的格式照 2026-12-30 實際讀到的內容（同一天在 GitHub Actions 上用正式程式抓過一次，七個來源都成功）。
import datetime as dt, json, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import fetch_econ as e
import fetch_data
time.sleep = lambda *_: None
TPE = dt.timezone(dt.timedelta(hours=8))
bad = 0


def ok(name, cond, detail=""):
    global bad
    print(("OK  " if cond else "FAIL") + " " + name + (f"：{detail}" if not cond else ""))
    bad += not cond


def at(s):
    return dt.datetime.fromisoformat(s).replace(tzinfo=TPE)


def raises(fn, word):
    try:
        fn()
    except Exception as x:  # noqa: BLE001
        return word in str(x)
    return False


NOW = at("2026-12-30T21:10")
FED = """<script>var x="January 1-2";</script><h4>2026 FOMC Meetings</h4><strong>January</strong><div>27-28</div><a>Statement on Longer-Run Goals and Monetary Policy Strategy</a>(Released February 18, 2026)
<strong>December</strong><div>8-9*</div><h4>2025 FOMC Meetings</h4><strong>August</strong><div>22 (notation vote)</div><strong>Apr/May</strong><div>30-1</div>
<h4>2027 FOMC Meetings</h4><strong>January</strong><div>26-27</div><strong>March</strong><div>16-17*</div><strong>April</strong><div>27-28</div><strong>June</strong><div>8-9*</div>
<strong>July</strong><div>27-28</div><strong>September</strong><div>14-15*</div><strong>October</strong><div>26-27</div><p>Monetary Policy Strategy Meeting</p><strong>November</strong><div>16-17*</div>
<div>* The March, June, September, and November meetings are associated with a Summary of Economic Projections.</div><p>Note: A two-day meeting is scheduled for January 25-26, 2028. Each date is tentative.</p>"""
ECB = """<dl><dt>03/02/2027</dt><dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 1)</dd>
<dt>04/02/2027</dt><dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 2), followed by press conference</dd>
<dt>24/02/2027</dt><dd>Governing Council of the ECB: non-monetary policy meeting (virtual)</dd>
<dt>27/10/2027</dt><dd>Governing Council of the ECB: monetary policy meeting in Frankfurt (Day 1)</dd>
<dt>28/10/2027</dt><dd>Governing Council of the ECB: monetary policy meeting hosted by Central Bank of Bulgaria, followed by press conference</dd>
<dt>25/11/2027</dt><dd>General Council meeting of the ECB in Frankfurt</dd></dl>"""
BOJ = """<table><caption>Table : 2026</caption><tr><td><a>Dec. 17 (Thurs.), 18 (Fri.) [PDF 218KB]</a></td><td>-</td><td>Dec. 28 (Mon.) [PDF 210KB]</td><td>Jan. 27 (Wed.), 2027</td></tr></table>
<table><caption>Table : 2027</caption><tr><td>Jan. 21 (Thurs.), 22 (Fri.)</td><td>Jan. 22 (Fri.)</td><td>Feb. 1 (Mon.)</td><td>Mar. 24 (Wed.)</td></tr>
<tr><td>Mar. 17 (Wed.), 18 (Thurs.)</td><td>-</td><td>Mar. 29 (Mon.)</td><td>May 7 (Fri.)</td></tr></table>"""

# ---------- 會議日 ----------
f = e.meetings("FED", FED, NOW)
ok("聯準會：只留未來，2027 年 8 次", [x["end"] for x in f] == ["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-10-27", "2027-11-17"], [x["end"] for x in f])
ok("聯準會：冬令 03:00、夏令 02:00（台北，隔天）", f[0]["at"] == "2027-01-28T03:00+08:00" and f[1]["at"] == "2027-03-18T02:00+08:00", (f[0]["at"], f[1]["at"]))
ok("聯準會：10 月是策略會議，不給決議時間；其他次沒有這個標記", f[6]["tags"] == ["strategy"] and f[6]["at"] is None and all("strategy" not in x["tags"] for x in f[:6] + f[7:]), f[6])
ok("聯準會：星號＝附經濟預測", [i for i, x in enumerate(f) if "sep" in x["tags"]] == [1, 3, 5, 7])
ok("聯準會：頁尾 2028 年那句不會混進 2027 年", not any(x["start"] == "2027-01-25" for x in f))
c = e.meetings("ECB", ECB, NOW)
ok("歐洲央行：只算有記者會的那天，非貨幣政策會議與總理事會不算", [x["end"] for x in c] == ["2027-02-04", "2027-10-28"], c)
ok("歐洲央行：冬令 21:15、夏令 20:15（台北）", [x["at"][11:16] for x in c] == ["21:15", "20:15"], c)
b = e.meetings("BOJ", BOJ, NOW)
ok("日本央行：兩次、沒有時間、1 月附展望報告", [(x["start"], x["end"], x["at"], x["tags"]) for x in b] == [("2027-01-21", "2027-01-22", None, ["outlook"]), ("2027-03-17", "2027-03-18", None, [])], b)
ok("日本央行：星期對不上（年份讀錯）就報錯", raises(lambda: e.meetings("BOJ", BOJ.replace("Table : 2027", "Table : 2028"), NOW), ""))
for k, page, a, z in (("FED", FED, "FOMC Meetings", "FOMC Sessions"), ("ECB", ECB, "/2027", " 2027"), ("BOJ", BOJ, "Table :", "Schedule")):
    ok(f"{k}：頁面格式改了就報錯，不回傳空清單", raises(lambda: e.meetings(k, page.replace(a, z), NOW), "格式可能改了"))
ok("聯準會：整頁沒有未來會議就報錯", raises(lambda: e.meetings("FED", FED.split("<h4>2027")[0], NOW), "不合理"))
ok("聯準會：日期不是連續兩個工作日就報錯", raises(lambda: e.meetings("FED", FED.replace("26-27</div><p>", "26-29</div><p>"), NOW), "不合理"))
ok("決議隔天凌晨才公布：會議第二天過後一天內還留著", e.meetings("FED", FED, at("2027-01-28T01:00"))[0]["end"] == "2027-01-27")
ok("跨月會議", e.two_days(2024, 4, 30, 5, 1) == (dt.date(2024, 4, 30), dt.date(2024, 5, 1)))

# ---------- 週曆 ----------
def ev(t, c, d, i, fc="", pv=""):
    return {"title": t, "country": c, "date": d, "impact": i, "forecast": fc, "previous": pv}


RAW = [ev("Bank Holiday", "NZD", "2026-12-27T15:00:00-05:00", "Holiday"), ev("BOJ Summary of Opinions", "JPY", "2026-12-27T18:50:00-05:00", "Low"),
       ev("FOMC Meeting Minutes", "USD", "2026-12-30T14:00:00-05:00", "High"), ev("Unemployment Claims", "USD", "2026-12-31T08:30:00-05:00", "Low", "188K", "181K"),
       ev("Nationwide HPI m/m", "GBP", "2026-12-30T02:00:00-05:00", "Low", "-0.1%", "-0.2%"), ev("Unemployment Claims", "USD", "2026-12-31T08:30:00-05:00", "Low", "188K", "181K")]
v = e.calendar(RAW)
ok("週曆：涵蓋週日到週六，台北週日 13:00 到期", (v["from"], v["to"], v["until"]) == ("2026-12-27", "2027-01-02", "2027-01-03T13:00+08:00"), v)
ok("週曆：只留美日中歐、去重、換成台北時間", [(x["at"], x["cc"], x["impact"]) for x in v["events"]] == [("2026-12-28T07:50+08:00", "日", "低"), ("2026-12-31T03:00+08:00", "美", "高"), ("2026-12-31T21:30+08:00", "美", "低")], v["events"])
ok("週曆：預期、前值；沒有就是 None", (v["events"][2]["forecast"], v["events"][2]["previous"], v["events"][1]["forecast"]) == ("188K", "181K", None))
ok("週曆：這週只有別國的數據＝真的沒有，不是錯誤", e.calendar([RAW[4]])["events"] == [])
ok("週曆：完全空的當成沒抓到", raises(lambda: e.calendar([]), "不當成"))
ok("週曆：出現沒看過的重要度就報錯", raises(lambda: e.calendar(RAW + [ev("X", "USD", "2026-12-31T08:30:00-05:00", "Critical")]), "格式可能改了"))
ZH = {"Prelim Industrial Production m/m": "工業生產月增率（初值）", "Spanish Flash CPI y/y": "西班牙 CPI 年增率（初值）", "S&P/CS Composite-20 HPI y/y": "20 大城市房價指數年增率",
      "German ifo Business Climate": "德國 ifo 商業景氣指數", "Core PCE Price Index m/m": "核心 PCE 物價指數月增率", "Flash Manufacturing PMI": "製造業 PMI（初值）", "President Trump Speaks": None, "German Factory Tours m/m": None}
ok("中文名稱：對照表拼得出來才翻，拼不出來顯示原文", all(e.zh_title(k) == z for k, z in ZH.items()), {k: e.zh_title(k) for k in ZH})

# ---------- 公告 ----------
def rss(items):
    return "<rss version='2.0'><channel><title>x</title>" + "".join(f"<item><title> {t}</title><link><![CDATA[{u}]]></link><pubDate>{p}</pubDate></item>" for t, u, p in items) + "</channel></rss>"


FEED = rss([("Isabel Schnabel: Interview", "https://www.ecb.europa.eu//press/inter/date/2026/html/a.en.html", "Thu, 24 Dec 2026 08:00:00 +0100"),
            ("Monetary policy statement (with Q&amp;A)", "https://www.ecb.europa.eu//press/press_conference/x.en.html", "Thu, 17 Dec 2026 15:00:00 +0100"),
            ("Monetary policy decisions", "https://www.ecb.europa.eu//press/pr/date/2026/html/ecb.mp261217~9.en.html", "Thu, 17 Dec 2026 14:15:00 +0100"),
            ("外站", "https://www.ecb.europa.eu.evil.example/press/pr/x.html", "Thu, 17 Dec 2026 14:15:00 +0100")])
PATHS = ("/press/pr/", "/press/press_conference/")
xs, newest = e.news(FEED, "ecb.europa.eu", PATHS, NOW)
ok("公告：不列專訪、不連到外站、網址去掉雙斜線", [x["url"] for x in xs] == ["https://www.ecb.europa.eu/press/press_conference/x.en.html", "https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp261217~9.en.html"], xs)
ok("公告：台北時間、標題照原文", xs[1]["at"] == "2026-12-17T21:15+08:00" and xs[0]["title"] == "Monetary policy statement (with Q&A)", xs)
ok("公告：來源新舊看整份 RSS 的最新一則（含沒列出來的）", newest == "2026-12-24T15:00+08:00", newest)
old = [{"at": "2026-12-05T10:00+08:00", "title": "舊", "url": "https://www.ecb.europa.eu/press/pr/old"}, {"at": "2026-11-01T10:00+08:00", "title": "太舊", "url": "https://www.ecb.europa.eu/press/pr/older"}]
ok("公告：RSS 已經擠掉、但 30 天內的舊公告留著；超過 30 天的拿掉", [x["title"] for x in e.news(FEED, "ecb.europa.eu", PATHS, NOW, old)[0]][2:] == ["舊"])
ok("公告：30 天內都沒有時留最近一則", len(e.news(FEED, "ecb.europa.eu", PATHS, at("2027-03-01T10:00"))[0]) == 1)
boj = e.news(rss([("Minutes", "http://www.boj.or.jp/en/mopo/g.pdf", "Wed, 23 Dec 2026 08:50:00 +0900"), ("Loans", "http://www.boj.or.jp/en/statistics/l.pdf", "Tue, 29 Dec 2026 08:50:00 +0900")]), "boj.or.jp", ("/en/mopo/",), NOW)[0]
ok("日本央行：只列貨幣政策，連結改 https", [(x["at"], x["url"]) for x in boj] == [("2026-12-23T07:50+08:00", "https://www.boj.or.jp/en/mopo/g.pdf")], boj)
ok("公告：RSS 空的就報錯", raises(lambda: e.news(rss([]), "boj.or.jp", (), NOW), "格式可能改了"))

# ---------- 沿用舊資料、變動、失敗 ----------
BF = rss([("Minutes", "http://www.boj.or.jp/en/mopo/g.pdf", "Wed, 23 Dec 2026 08:50:00 +0900")])
FF = rss([("Federal Reserve issues FOMC statement", "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm", "Wed, 9 Dec 2026 19:00:00 GMT")])
WEB = {e.BANKS[0][2]: FED, e.BANKS[0][3]: FF, e.BANKS[1][2]: ECB, e.BANKS[1][3]: FEED, e.BANKS[2][2]: BOJ, e.BANKS[2][3]: BF}


def run(now, prev, web=WEB, cal=RAW):
    w = []

    def get(u, _accept):
        if u not in web:
            raise RuntimeError(f"fetch failed: {u}")
        return web[u]

    def get_json(_u):
        if cal is None:
            raise RuntimeError("fetch failed: 週曆")
        return cal
    out, errs = e.build(now, prev, lambda t, x: w.append(t), get_json, get)
    return json.loads(json.dumps(out)), errs, w


o1, errs, w = run(NOW, None)
ok("全部成功：沒有錯誤、沒有警告", not errs and not w and all(not g.get("err") for b in o1["banks"] for g in (b["meet"], b["news"])), (errs, w))
o2, errs, w = run(at("2026-12-31T07:20"), o1, {}, None)
ok("隔天全部失敗：整組沿用、寫明原因與上次時間，只警告", not errs and len(w) == 7 and o2["cal"]["events"] == o1["cal"]["events"] and o2["cal"]["checked_at"] == o1["cal"]["checked_at"] and o2["cal"]["err_at"][:10] == "2026-12-31"
   and all(b["meet"]["items"] == a["meet"]["items"] and b["meet"]["err"] for a, b in zip(o1["banks"], o2["banks"])), (errs, w))
o3, errs, w = run(at("2026-12-31T15:20"), o2)
ok("恢復後錯誤標記清掉", not errs and not w and "err" not in o3["cal"] and "err" not in o3["banks"][0]["meet"])
_, errs, _ = run(at("2027-01-07T07:20"), o1, {}, None)
ok("超過 7 天沒核對到：會議日、公告、週曆都讓流程失敗", len(errs) == 7, errs)
_, errs, _ = run(at("2027-01-04T07:20"), o1)
ok("週一 07:15 來源還沒換週：不失敗", not errs, errs)
_, errs, _ = run(at("2027-01-04T15:20"), o1)
ok("週一 15:15 還停在上一週：讓流程失敗（就算抓取本身成功）", len(errs) == 1 and "2026-12-27" in errs[0], errs)
o, errs, _ = run(NOW, None, {}, None)
ok("第一次就全部失敗：7 項都報錯，不寫出假的空清單", len(errs) == 7 and "events" not in o["cal"] and "items" not in o["banks"][0]["meet"], errs)
o4, errs, w = run(at("2027-01-04T07:20"), o1, {**WEB, e.BANKS[0][2]: FED.replace("<strong>June</strong><div>8-9*", "<strong>June</strong><div>15-16*")})
ok("官方改日程：採用新日期，標示取消與新增並警告", o4["banks"][0]["meet"]["change"]["text"] == "取消 2027-06-09、新增 2027-06-16" and any("變動" in x for x in w), o4["banks"][0]["meet"]["change"])
ok("沒有變動時不標示；公布更後面的日程不算變動", o3["banks"][0]["meet"]["change"] is None and e.diff(o1["banks"][2]["meet"]["items"], o1["banks"][2]["meet"]["items"] + [{"end": "2027-04-28"}], NOW.date()) == [])
o5, _, _ = run(at("2027-01-20T07:20"), o4, {**WEB, e.BANKS[0][2]: FED.replace("<strong>June</strong><div>8-9*", "<strong>June</strong><div>15-16*")})
ok("日程變動標示 14 天後拿掉", o5["banks"][0]["meet"]["change"] is None)
_, _, w = run(at("2027-01-13T07:20"), o1)
ok("RSS 太久沒有新的一則：警告可能沒更新", "日本央行公告可能沒更新" in w and "聯準會公告可能沒更新" not in w, w)

# ---------- 和交易地圖共用週曆 ----------
hits = []


def fake(url):
    hits.append(url)
    raise RuntimeError("fetch failed")


fetch_data.get_json, fetch_data._CALENDAR = fake, {}
r = [raises(lambda: fetch_data.calendar_json("u"), "fetch failed") for _ in range(2)]
fetch_data.get_json, fetch_data._CALENDAR = (lambda url: hits.append(url) or [1]), {}
g = [fetch_data.calendar_json("u") for _ in range(2)]
ok("週曆一次執行只抓一次：成功、失敗都不重抓", hits == ["u", "u"] and r == [True, True] and g == [[1], [1]], hits)
e.OUT = Path(tempfile.mkdtemp()) / "econ.json"
e.get_text = lambda u, a: WEB[u]
ok("update() 寫出檔案", e.update(lambda *_: None, lambda u: RAW, NOW) == [] and json.loads(e.OUT.read_text())["cal"]["from"] == "2026-12-27")

# ---------- fetch_data.py 接線：盤前失敗、台股休市時照樣更新；太久沒核對到會讓流程失敗 ----------
import os
import fetch_global
calls = []


def boom(*_):
    raise RuntimeError("夜盤抓不到")


def main(**env):
    os.environ.update({"REQUIRE": "", "MODE": "", **env})
    fetch_data.DEGRADED.clear()
    calls.clear()
    try:
        fetch_data.main()
    except RuntimeError as x:
        return str(x)
    return None


fetch_global.update = lambda *_: []
fetch_data.update_events = lambda: None
e.update = lambda *_: calls.append(1) or ["聯準會會議日已超過 7 天沒有核對到"]
fetch_data.run_pre = boom
r = main(MODE="pre")
ok("盤前失敗時照樣更新，錯誤仍是盤前的", calls == [1] and r == "夜盤抓不到", (calls, r))
fetch_data.is_trading_day = lambda d: False
r = main(REQUIRE="fut", MODE="full")
ok("台股休市日也更新；太久沒核對到讓流程失敗並點名", calls == [1] and "總經與大事：聯準會會議日已超過 7 天" in (r or ""), (calls, r))
e.update = boom
ok("程式例外也不會安靜略過", "總經與大事未更新" in (main(REQUIRE="fut", MODE="full") or ""))
print("全部通過" if not bad else f"{bad} 項失敗")
sys.exit(bool(bad))
