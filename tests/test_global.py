# 國際行情（scripts/fetch_global.py）的測試：python3 tests/test_global.py（全部 OK 時結束碼 0）。不連線。
# XML 結構、Yahoo 時間戳與時區照 2026-12-30 實際讀到的回應；數字除了標明的以外是為了測試編的。
import datetime as dt, json, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from zoneinfo import ZoneInfo
import fetch_global as g
time.sleep = lambda *_: None
TPE, NY, LON = ZoneInfo("Asia/Taipei"), ZoneInfo("America/New_York"), ZoneInfo("Europe/London")
bad = 0


def ok(name, cond, detail=""):
    global bad
    print(("OK  " if cond else "FAIL") + " " + name + (f"：{detail}" if not cond else ""))
    bad += not cond


def at(s, tz=TPE):
    return dt.datetime.fromisoformat(s).replace(tzinfo=tz)


def res(tz, bars, name="Crude Oil Feb 27"):
    return {"meta": {"exchangeTimezoneName": tz.key, "shortName": name}, "timestamp": [int(at(d, tz).timestamp()) for d, _ in bars],
            "indicators": {"quote": [{"close": [c for _, c in bars]}]}}


# ---------- 日 K：已收盤判斷與日期 ----------
fut = [("2026-12-23T00:00", 81.29), ("2026-12-24T09:30", 80.93), ("2026-12-28T00:00", 79.89), ("2026-12-29T00:00", 78.93), ("2026-12-30T00:00", 76.92)]
s, prov = g.closed_bars(res(NY, fut), "fut", at("2026-12-30T19:34"), 2)
ok("期貨盤中（台灣 19:34）：12/30 還在交易，最新是 12/29，不是暫定", s[-1] == ("2026-12-29", 78.93) and not prov, s[-1])
ok("聖誕夜提早收盤那根（09:30 時間戳）算 12/24", ("2026-12-24", 80.93) in s)
s, prov = g.closed_bars(res(NY, fut[:3] + [("2026-12-29T00:00", 78.75)]), "fut", at("2026-12-30T07:16"), 2)
ok("期貨 07:15 班：12/29 已收盤但標暫定（Yahoo 可能混進 18:00 後的價）", s[-1] == ("2026-12-29", 78.75) and prov, (s[-1], prov))
s, prov = g.closed_bars(res(NY, fut[:3] + [("2026-12-29T18:06", 78.75)]), "fut", at("2026-12-30T07:16"), 2)
ok("期貨 07:15 班：18:06 的即時 K 算下一個交易日、丟掉，不冒充 12/29", s[-1][0] == "2026-12-28", s[-1])
s, prov = g.closed_bars(res(NY, fut[:4]), "fut", at("2026-12-30T15:20"), 2)
ok("期貨 15:15 班：12/29 定案", s[-1] == ("2026-12-29", 78.93) and not prov)
fx = [("2026-12-24T00:00", 33.054), ("2026-12-25T00:00", None), ("2026-12-28T00:00", 32.985), ("2026-12-29T00:00", 33.061), ("2026-12-30T00:00", 33.083)]
s, prov = g.closed_bars(res(LON, fx), "fx", at("2026-12-30T19:34"), 3)
ok("匯率盤中：最新是 12/29；聖誕節空值跳過、不補", s[-1] == ("2026-12-29", 33.061) and "2026-12-25" not in dict(s))
s, prov = g.closed_bars(res(LON, fx[:4]), "fx", at("2026-12-30T07:16"), 3)
ok("匯率冬令 07:15（倫敦 23:15）：12/29 標暫定", s[-1][0] == "2026-12-29" and prov)
s, prov = g.closed_bars(res(LON, [("2026-07-06T00:00", 1.0), ("2026-07-07T00:00", 2.0), ("2026-07-08T00:00", 3.0)]), "fx", at("2026-07-08T07:16"), 3)
ok("匯率夏令 07:15（倫敦已隔天 00:16）：7/8 剛開盤丟掉，7/7 定案", s[-1] == ("2026-07-07", 2.0) and not prov, (s, prov))
dx = [("2026-12-24T09:30", 106.06), ("2026-12-27T00:00", None), ("2026-12-28T00:00", 106.4)]
s, _ = g.closed_bars(res(NY, dx), "idx", at("2026-12-29T15:20"), 2)
ok("美元指數週日空值那根跳過", [d for d, _ in s] == ["2026-12-24", "2026-12-28"], s)
s, _ = g.closed_bars(res(NY, dx[:1] + [("2026-12-27T00:00", 106.2)]), "idx", at("2026-12-28T07:16"), 2)
ok("週一 07:15：週日晚上剛開盤的即時 K 丟掉", s[-1][0] == "2026-12-24", s)
try:
    g.closed_bars(res(NY, [("2026-12-27T00:00", 1.0), ("2026-12-28T00:00", 1.1)]), "idx", at("2026-12-29T15:20"), 2)
    ok("過去的週末日期有值要報錯", False)
except ValueError as e:
    ok("過去的週末日期有值要報錯", "週末" in str(e))

# ---------- 財政部 XML（12/28、12/29 為實際數字） ----------
PROP = '<m:properties><d:Id m:type="Edm.Int32">1</d:Id><d:NEW_DATE m:type="Edm.DateTime">{}T00:00:00</d:NEW_DATE>{}</m:properties>'
F = lambda k, v: f'<d:{k} m:type="Edm.Double">{v}</d:{k}>'
def feed(rows):
    return ('<?xml version="1.0" encoding="utf-8"?><feed xmlns:d="http://schemas.microsoft.com/ado/2007/08/dataservices" '
            'xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata" xmlns="http://www.w3.org/2005/Atom">'
            + "".join(f'<entry><content type="application/xml">{PROP.format(d, "".join(F(k, v) for k, v in r.items()))}</content></entry>' for d, r in rows) + "</feed>")
Y = [("2026-12-28", {"BC_2YEAR": "4.85", "BC_10YEAR": "5.04", "BC_30YEAR": "5.44"}), ("2026-12-29", {"BC_2YEAR": "4.85", "BC_10YEAR": "5.07", "BC_30YEAR": "5.46"})]
r = g.ust_rows(feed(Y))
ok("財政部 XML 解析", r["2026-12-29"] == {"BC_2YEAR": 4.85, "BC_10YEAR": 5.07, "BC_30YEAR": 5.46}, r)
ok("利差同一天相減、單位 bp", g.ust_series(r, "BC_10YEAR-BC_2YEAR") == [("2026-12-28", 19), ("2026-12-29", 22)], g.ust_series(r, "BC_10YEAR-BC_2YEAR"))
r2 = g.ust_rows(feed(Y[:1] + [("2026-12-29", {"BC_10YEAR": "5.07"})]))
ok("缺 2 年期那天不算利差（不拿前一天頂替）", g.ust_series(r2, "BC_10YEAR-BC_2YEAR") == [("2026-12-28", 19)])
ok("月初還沒有資料的空 XML", g.ust_rows(feed([])) == {})

# ---------- 變化與位置 ----------
D = lambda n, end="2026-12-29": [(dt.date.fromisoformat(end) - dt.timedelta(n - 1 - i)).isoformat() for i in range(n)]
S = lambda vals: list(zip(D(len(vals)), vals))
x = g.stats(S([100 + i for i in range(70)]), "fut", 2)
ok("1／5／20 日變化用 %", (x["d1"], x["d5"], x["d20"]) == (round((169 / 168 - 1) * 100, 2), round((169 / 164 - 1) * 100, 2), round((169 / 149 - 1) * 100, 2)), x["d20"])
ok("位置只看最近 60 筆", (x["n"], x["pct"], x["lo"], x["hi"], len(x["series"])) == (60, 100, 110, 169, 60))
ok("最新值在最低時不是第 0 百分位（含自己 1／60）", g.stats(S([100 - i for i in range(60)]), "fut", 2)["pct"] == 2)
x = g.stats(S([4.85, 5.04, 5.07]), "yield", 2)
ok("殖利率變化用 bp，不用漲跌百分比；不足 5 日留空", (x["d1"], x["d5"], x["pct"]) == (3, None, None), x)
ok("利差變化用 bp、可以是負值", g.stats(S([19, -3]), "spread", 0)["d1"] == -22)
ok("連續相同收盤的天數", g.stats(S([1, 2, 2, 2]), "fx", 4)["same"] == 3)

# ---------- 落後天數 ----------
d_ = dt.date.fromisoformat
ok("聖誕節休市不算落後", g.lag_days(d_("2026-12-24"), d_("2026-12-28"), g.us_off) == 1 and g.lag_days(d_("2026-12-24"), d_("2026-12-25"), g.us_off) == 0)
ok("最近已收盤日：台灣週一早上是上週五", g.last_done(at("2026-12-28T07:16")) == d_("2026-12-25"))

# ---------- 整體：沿用、失敗、換月 ----------
NOW = at("2026-12-30T15:20")
def seq(n=70, base=100.0, end="2026-12-29"):
    out, d = [], d_(end)
    while len(out) < n:
        if d.weekday() < 5:
            out.append((d.isoformat(), round(base + (len(out) * 7) % 11 * 0.1, 4)))
        d -= dt.timedelta(1)
    return out[::-1]
FAIL, CONTRACT, SER = set(), {}, {}
def fy(sym, kind, dec, now):
    if sym in FAIL or "yahoo" in FAIL:
        raise RuntimeError(f"{sym}: HTTPError: HTTP Error 429")
    return SER.get(sym, seq()), False, CONTRACT.get(sym, "X Jan 27") if kind == "fut" else None
def fu(now):
    if "ust" in FAIL:
        raise RuntimeError("財政部逾時")
    return {d: {"BC_2YEAR": 4.8, "BC_10YEAR": v / 20, "BC_30YEAR": 5.4} for d, v in seq()}
def ft(now):
    if "taifex" in FAIL:
        raise RuntimeError("期交所 403")
    return {d: {"美元／人民幣": v} for d, v in seq(base=6.6)}
g.yahoo, g.ust, g.taifex = fy, fu, ft
W = []
warn = lambda t, e: W.append(t)
a, errs = g.build(NOW, None, warn)
by = lambda o: {i["k"]: i for i in o["items"]}
ok("16 項都有值、沒有錯誤", len(a["items"]) == 16 and all(i.get("date") == "2026-12-29" and i["lag"] == 0 for i in a["items"]) and not errs and not W, (errs, W))
FAIL = {"CL=F"}
b, errs = g.build(at("2026-12-31T15:20"), a, warn)
i = by(b)["wti"]
ok("單項失敗：整組沿用（值、日期、百分位、序列都不變）、寫明原因", {k: i[k] for k in ("value", "date", "pct", "d20", "series")} == {k: by(a)["wti"][k] for k in ("value", "date", "pct", "d20", "series")} and "429" in i["err"])
ok("單項失敗只警告、不讓流程失敗", not errs and any("WTI" in t for t in W), errs)
FAIL = {"yahoo", "ust"}
c, errs = g.build(NOW, b, warn)
ok("整個來源失敗：流程要失敗，點名來源", len(errs) == 2 and "美國財政部全部抓不到" in errs[0] and "Yahoo全部抓不到" in errs[1], errs)
ok("來源失敗時其他來源照常更新", not by(c)["usdcny"].get("err") and by(c)["gold"]["value"] == by(a)["gold"]["value"])
FAIL = set()
ok("恢復後錯誤標記消失", not any(i.get("err") for i in g.build(NOW, c, warn)[0]["items"]))
FAIL = {"KRW=X"}
e, errs = g.build(NOW, None, warn)
ok("第一次就失敗：沒有值也不編值", by(e)["usdkrw"].get("value") is None and by(e)["usdkrw"]["err"])
FAIL = set()
_, errs = g.build(at("2027-01-06T15:20"), a, warn)
ok("來源有回應但資料停住：落後 3 個交易日以上要失敗", len(errs) == 3 and all("落後" in x for x in errs), errs)
SER["TWD=X"] = seq(end="2026-12-23")
i = by(g.build(NOW, a, warn)[0])["usdtwd"]
ok("來源倒退：沿用較新的舊值並標示", i["date"] == "2026-12-29" and "還舊" in i["err"])
SER.clear(); W.clear()
SER["KRW=X"] = seq()[:-4] + [(d, 6.7052) for d, _ in seq()[-4:]]
g.build(NOW, None, warn)
ok("連續 4 天收盤完全相同要警告", any("韓元 可能沒更新" in t for t in W), W)
SER.clear()
CONTRACT["CL=F"] = "X Feb 27"
f, _ = g.build(NOW, a, warn)
ok("換月：記下日期與舊合約", by(f)["wti"]["roll"] == {"from": "X Jan 27", "date": "2026-12-29", "ago": 0} and by(f)["gold"]["roll"] is None, by(f)["wti"]["roll"])
SER["CL=F"] = seq(end="2026-12-31")
h, _ = g.build(at("2027-01-01T15:20"), f, warn)
ok("換月後過 2 個交易日", by(h)["wti"]["roll"]["ago"] == 2, by(h)["wti"]["roll"])

# ---------- 寫檔 ----------
g.OUT = Path(tempfile.mkdtemp()) / "global.json"
SER.clear()
ok("寫檔成功、回傳空清單", g.update(warn, NOW) == [] and len(json.loads(g.OUT.read_text())["items"]) == 16)

# ---------- fetch_data.py 接線：盤前失敗、台股休市時照樣更新；來源失敗會讓流程失敗 ----------
import os
import fetch_data as fd
import fetch_econ
fetch_econ.update = lambda *_: []   # 總經與大事另有 tests/test_econ.py，這裡不連線、不寫檔
calls = []
g.update = lambda warn: calls.append(1) or ["美國財政部全部抓不到：測試"]
fd.update_events = lambda: None
def boom(*_):
    raise RuntimeError("夜盤抓不到")
fd.run_pre = boom
def run(**env):
    os.environ.update({"REQUIRE": "", "MODE": "", **env}); fd.DEGRADED.clear(); calls.clear()
    try:
        fd.main()
        return None
    except RuntimeError as e:
        return str(e)
e = run(MODE="pre")
ok("盤前失敗時國際行情照樣更新，錯誤仍是盤前的", calls == [1] and e == "夜盤抓不到", (calls, e))
fd.run_pre = lambda *_: None
e = run(MODE="pre")
ok("國際行情整個來源失敗：流程失敗並點名", calls == [1] and "國際行情：美國財政部全部抓不到" in (e or ""), e)
fd.is_trading_day = lambda d: False
e = run(REQUIRE="fut", MODE="full")
ok("台股休市日也更新國際行情", calls == [1] and "國際行情" in (e or ""), (calls, e))
g.update = boom
fd.is_trading_day = lambda d: True
e = run(MODE="pre")
ok("程式例外也不會安靜略過", "國際行情未更新" in (e or ""), e)

# ---------- 台股休市日：期交所參考匯率已是最新就不連線（2027-01-01 元旦 07:15 班期交所回 403 整班失敗） ----------
import copy as _copy
real = json.loads((Path(__file__).resolve().parent.parent / "data" / "global.json").read_text(encoding="utf-8"))
_orig = (g.taifex, g.ust, g.yahoo)
hits = []


def _tx403(now):
    hits.append(now)
    raise RuntimeError("fetch failed: https://www.taifex.com.tw/cht/3/dailyFXRateDown: HTTPError: HTTP Error 403: Forbidden")


def _no_ust(now):
    raise RuntimeError("測試不抓財政部")


g.taifex = _tx403
g.ust = _no_ust
g.yahoo = lambda sym, kind, dec, now: (_ for _ in ()).throw(RuntimeError("測試不抓 Yahoo"))
prev = _copy.deepcopy(real)
for it in prev["items"]:
    if it["src"] == "期交所參考匯率":
        it["date"] = "2026-12-31"
        it["err"] = "RuntimeError: 上一班的 403"
warn_log = []
g.BUDGET = 0
out, errs = g.build(at("2027-01-01T07:16"), prev, lambda *a: warn_log.append(a))
cny = next(x for x in out["items"] if x["k"] == "usdcny")
ok("元旦（12/31 之後沒有台股交易日）：不連期交所", hits == [], len(hits))
ok("元旦：美元／人民幣沿用 12/31、拿掉上一班的錯誤、落後 0 天", cny["date"] == "2026-12-31" and "err" not in cny and cny["lag"] == 0, {k: cny.get(k) for k in ("date", "err", "lag")})
ok("元旦：不因期交所讓流程失敗", not any("期交所" in e for e in errs), errs)
out, errs = g.build(at("2027-01-03T21:00"), prev, lambda *a: None)
ok("週日也不連期交所", hits == [])
out, errs = g.build(at("2027-01-04T17:00"), prev, lambda *a: None)
cny = next(x for x in out["items"] if x["k"] == "usdcny")
ok("1/4 交易日：照常連期交所", len(hits) == 1)
ok("1/4 交易日期交所 403：照樣大聲失敗、數值沿用 12/31", any("期交所參考匯率全部抓不到" in e for e in errs) and cny.get("err") and cny["date"] == "2026-12-31", errs)
prev2 = _copy.deepcopy(prev)
for it in prev2["items"]:
    if it["src"] == "期交所參考匯率":
        it["date"] = "2026-12-30"
hits.clear()
out, errs = g.build(at("2027-01-01T07:16"), prev2, lambda *a: None)
ok("上一版停在 12/30（少了 12/31）：休市日也要去抓，抓不到照樣失敗", len(hits) == 1 and any("期交所" in e for e in errs), errs)
g.taifex, g.ust, g.yahoo = _orig

# ---------- 財政部月初：當月檔案還不存在（2027-01-01 15:15 班一月檔案 404，舊版整組中斷、連十二月也沒讀） ----------
import importlib as _il
import urllib.error as _ue
g = _il.reload(g)   # 前面的測試把 g.ust、g.yahoo 等換成假的，這裡要測真的 ust() 與 get_text()
_ust_orig = (g.get_text, g.ust)
DEC = [("2026-12-30", {"BC_2YEAR": "4.97", "BC_10YEAR": "5.20", "BC_30YEAR": "5.58"}), ("2026-12-31", {"BC_2YEAR": "4.98", "BC_10YEAR": "5.21", "BC_30YEAR": "5.59"})]
asked = []


def fake_ust(answers):
    def f(url, tries=3):
        m = url.rsplit("=", 1)[1]
        asked.append(m)
        a = answers.get(m, feed([]))
        if isinstance(a, Exception):
            raise a
        return a
    return f


def h(code, m="202701"):
    return g.HttpError(f"{g.UST}{m}: HTTPError: HTTP Error {code}", code)


def try_ust(now, answers):
    asked.clear()
    g.get_text = fake_ust(answers)
    try:
        return g.ust(now), None
    except Exception as e:  # noqa: BLE001
        return None, e


r, e = try_ust(at("2027-01-01T15:16"), {"202701": h(404), "202612": feed(DEC)})
ok("元旦 15:15（紐約 1/1）：一月 404 放行，照樣讀十二月", e is None and r and max(r) == "2026-12-31" and asked[:2] == ["202701", "202612"], (e, asked))
r, e = try_ust(at("2027-01-05T07:15"), {"202701": h(404), "202612": feed(DEC)})
ok("台北 1/5 07:15（紐約 1/4 18:15，本月第一個交易日當天）：一月 404 放行", e is None and max(r) == "2026-12-31", e)
r, e = try_ust(at("2027-01-05T15:15"), {"202701": h(404), "202612": feed(DEC)})
ok("台北 1/5 15:15（紐約 1/5，1/4 已過）：一月 404 照樣失敗", isinstance(e, g.HttpError) and e.code == 404, e)
r, e = try_ust(at("2027-01-01T15:16"), {"202701": h(404), "202612": h(404, "202612")})
ok("上個月的檔案 404：照樣失敗", isinstance(e, g.HttpError) and "202612" in str(e), e)
r, e = try_ust(at("2027-01-01T15:16"), {"202701": h(500), "202612": feed(DEC)})
ok("當月 500：照樣失敗", isinstance(e, g.HttpError) and e.code == 500, e)
r, e = try_ust(at("2027-01-01T15:16"), {"202701": RuntimeError("URLError: timed out"), "202612": feed(DEC)})
ok("當月連線逾時：照樣失敗", isinstance(e, RuntimeError) and "timed out" in str(e), e)
bad_xml = feed([]).replace("<feed", "<feed").replace("</feed>", '<entry><content type="application/xml"><m:properties><d:X>1</d:X></m:properties></content></entry></feed>')
r, e = try_ust(at("2027-01-01T15:16"), {"202701": bad_xml, "202612": feed(DEC)})
ok("當月格式改了（沒有 NEW_DATE）：照樣失敗", e is not None and "NEW_DATE" in str(e), e)
r, e = try_ust(at("2027-01-01T15:16"), {"202612": feed(DEC)})
ok("當月是空 XML（200）：照舊接受", e is None and max(r) == "2026-12-31", e)


def real_get_text_404(url, tries=3):
    raise _ue.HTTPError(url, 404, "Not Found", {}, None)


g.urllib.request.urlopen, _uo = (lambda req, timeout=40: (_ for _ in ()).throw(_ue.HTTPError(req.full_url, 404, "Not Found", {}, None))), g.urllib.request.urlopen
try:
    _ust_orig[0](g.UST + "202701", tries=1)
    e = None
except Exception as ex:  # noqa: BLE001
    e = ex
g.urllib.request.urlopen = _uo
ok("get_text 遇到 HTTP 404：丟出帶狀態碼的 HttpError", isinstance(e, g.HttpError) and e.code == 404, e)

g.get_text = fake_ust({"202701": h(404), "202612": feed(DEC)})
prev = json.loads((Path(__file__).resolve().parent.parent / "data" / "global.json").read_text(encoding="utf-8"))
_sv = (g.yahoo, g.taifex, g.BUDGET)
g.yahoo = lambda sym, kind, dec, now: (_ for _ in ()).throw(RuntimeError("測試不抓 Yahoo"))
g.taifex = lambda now: (_ for _ in ()).throw(RuntimeError("測試不抓期交所"))
g.BUDGET = 0
out, errs = g.build(at("2027-01-01T15:16"), prev, lambda *a: None)
us10 = next(x for x in out["items"] if x["k"] == "us10y")
ok("元旦 15:15 整體：美債沒有錯誤、日期 12/31、落後 0 天、不讓流程失敗", "err" not in us10 and us10["date"] == "2026-12-31" and us10["lag"] == 0 and not any("財政部" in x for x in errs), ({k: us10.get(k) for k in ("date", "lag", "err")}, errs))
out, errs = g.build(at("2027-01-05T07:15"), prev, lambda *a: None)
us10 = next(x for x in out["items"] if x["k"] == "us10y")
ok("台北 1/5 07:15 整體：放行、標落後 1 天、不失敗", "err" not in us10 and us10["lag"] == 1 and not any("財政部" in x for x in errs), ({k: us10.get(k) for k in ("date", "lag")}, errs))
g.yahoo, g.taifex, g.BUDGET = _sv
g.get_text, g.ust = _ust_orig
sys.exit(bad)
