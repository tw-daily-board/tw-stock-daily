# 來源抓取失敗時「沿用舊資料、標示過期、讓執行失敗」的測試：python3 tests/test_source_fail.py（全部 OK 時結束碼 0）
# 重現 2026-12-25 手動補跑：期交所 403、證交所 DNS 失敗、櫃買 525。網路全部用假的（不連線），資料是 repo 裡的真實檔案複本。
import copy, json, os, shutil, socket, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="twsd-"))
shutil.copytree(SRC, TMP / "repo", ignore=shutil.ignore_patterns(".git", "__pycache__", "_site"))
ROOT = TMP / "repo"
sys.path.insert(0, str(ROOT / "scripts"))
DATA = ROOT / "data"
time.sleep = lambda *_: None   # 重試間隔不真的等

HOST_FAIL = {}   # host 片段 → 例外


def fake_urlopen(req, *a, **k):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    for frag, exc in HOST_FAIL.items():
        if frag in url:
            raise exc(url)
    raise urllib.error.URLError(socket.gaierror(-3, "Temporary failure in name resolution"))   # 其他網站一律連不上


def http(code):
    return lambda url: urllib.error.HTTPError(url, code, {403: "Forbidden", 525: "SSL handshake failed"}.get(code, "x"), {}, None)


DNS = lambda url: urllib.error.URLError(socket.gaierror(-3, "Temporary failure in name resolution"))   # noqa: E731
DEC25 = {"taifex.com.tw": http(403), "twse.com.tw": DNS, "tpex.org.tw": http(525)}
urllib.request.urlopen = fake_urlopen

import fetch_data, fetch_fut, fetch_map, fetch_pre, fetch_trend  # noqa: E402

bad = 0


def ok(name, cond, detail=""):
    global bad
    print(("OK  " if cond else "FAIL") + " " + name + (f"：{detail}" if detail and not cond else ""))
    bad += not cond


def load(p):
    return json.loads((DATA / p).read_text())


def snapshot():
    return {p: (DATA / p).read_bytes() for p in ["trend.json", "map.json", "latest.json", "archive/daily.csv", "history/20261224.json", "pre.json"]}


FUTK = ("fi_oi", "MTX", "TMF", "pc_oi", "pc_vol", "vix")
ORIG = snapshot()
T0 = json.loads(ORIG["trend.json"])
TURNOVER = [{"date": r["date"], "index": r["index"], "change": r["change"], "value": r["value"]} for r in T0["rows"]]

# ---------- 1. 重現 12/25：股票行情抓到 12/24（build 成功）、期交所 403、證交所其他端點 DNS 失敗、櫃買 525，一般手動執行 ----------
HOST_FAIL.clear(); HOST_FAIL.update(DEC25)
os.environ.update({"REQUIRE": "", "MODE": "full"})
for k in ("FUT_WAIT_MINUTES", "STOCK_WAIT_MINUTES", "MARGIN_WAIT_MINUTES", "PRE_WAIT_MINUTES"):
    os.environ.pop(k, None)


def fake_build():
    fetch_data.CTX["turnover"] = TURNOVER
    out = json.loads(ORIG["latest.json"])
    out.pop("signals", None)
    return out


fetch_data.build = fake_build
fetch_data.DEGRADED.clear()
err = None
try:
    fetch_data.main()
except RuntimeError as e:
    err = str(e)
t1 = load("trend.json")
ok("12/25 重現：執行失敗（不再顯示成功）", err is not None and "來源抓取失敗" in err, err)
ok("錯誤訊息點名期交所三組", err and all(x in err for x in ("外資台指淨未平倉", "P/C 比", "台指 VIX")), err)
ok("錯誤訊息含 HTTP 403", err and "403" in err, err)
same = all(a.get(k) == b.get(k) for a, b in zip(T0["rows"], t1["rows"]) for k in FUTK)
ok("趨勢 60 天期貨／P/C／VIX 欄位和原本一模一樣（沒被蓋成空值）", same and len(t1["rows"]) == 60)
ok("趨勢寫明 failed 三組、沿用到 12/24、沒有空白日", set(t1.get("failed", {})) == {"fut", "pc", "vix"}
   and all(f["filled_to"] == "2026-12-24" and f["missing"] == [] for f in t1["failed"].values()), json.dumps(t1.get("failed"), ensure_ascii=False)[:300])
m1, m0 = load("map.json"), json.loads(ORIG["map.json"])
ok("交易地圖 σ 區間保留", m1.get("range") and m1["range"]["sigma_pts"] == m0["range"]["sigma_pts"] and m1["range"]["vix"] == 37.88, str(m1.get("range"))[:200])
sig = load("latest.json")["signals"]
ok("綜合訊號 28 項、中期 5 個面向（含期權籌碼）", len(sig["items"]) == 28 and len(sig["terms"]["mid"]["dims"]) == 5, f"{len(sig['items'])} 項")
h0, h1 = json.loads(ORIG["history/20261224.json"])["signals"], load("history/20261224.json")["signals"]
ok("12/24 歷史存檔的訊號和原本相同（28 項、判讀一樣）", len(h1["items"]) == 28 and h1["terms"]["mid"]["verdict"] == h0["terms"]["mid"]["verdict"]
   and [i["bias"] for i in h1["items"]] == [i["bias"] for i in h0["items"]])
ok("每日存檔 daily.csv 的 12/24 列不變", [l for l in (DATA / "archive/daily.csv").read_text().splitlines() if l.startswith("2026-12-24")]
   == [l for l in ORIG["archive/daily.csv"].decode().splitlines() if l.startswith("2026-12-24")])

# ---------- 1b. 今天的訊號因失敗缺項、這天已有存檔：存檔與每日存檔不覆蓋 ----------
(DATA / "history/20261224.json").write_bytes(ORIG["history/20261224.json"]); (DATA / "archive/daily.csv").write_bytes(ORIG["archive/daily.csv"])
tr_cut = json.loads(ORIG["trend.json"]); tr_cut["rows"][-1].update({k: None for k in FUTK}); (DATA / "trend.json").write_text(json.dumps(tr_cut))
fetch_data.DEGRADED.clear()
try:
    fetch_data.main()
except RuntimeError as e:
    err = str(e)
s1b = load("latest.json")["signals"]
ok("缺項：訊號標明缺了期貨三組（12/24 那列上一版也沒有）", set(s1b.get("missing", [])) == {"外資台指淨未平倉／散戶多空比", "P/C 比", "台指 VIX"}, str(s1b.get("missing")))
ok("缺項：12/24 歷史存檔沒被覆蓋", (DATA / "history/20261224.json").read_bytes() == ORIG["history/20261224.json"])
ok("缺項：daily.csv 沒被改", (DATA / "archive/daily.csv").read_bytes() == ORIG["archive/daily.csv"])
(DATA / "trend.json").write_bytes(ORIG["trend.json"])

# ---------- 2. 只有部分來源失敗（期貨、P/C 正常，VIX 403），而且多了「今天」一列 ----------
today = "2026-12-28"
tv2 = TURNOVER + [{"date": today, "index": 38500.0, "change": 459.98, "value": 5e11}]
new_fut = {r["date"]: {"fi_oi": (r["fi_oi"] or 0) + 1, "MTX": r["MTX"], "TMF": r["TMF"]} for r in T0["rows"]}
new_fut[today] = {"fi_oi": -90000, "MTX": 1.0, "TMF": 2.0}
fetch_trend.load_spot = lambda *a, **k: {}
fetch_trend.fut_range = lambda s, e: new_fut
fetch_trend.pc_range = lambda s, e: {r["date"]: {"pc_oi": r["pc_oi"], "pc_vol": r["pc_vol"]} for r in T0["rows"]} | {today: {"pc_oi": 111.0, "pc_vol": 99.0}}


def vix_403(s, e):
    raise RuntimeError("期交所 VIX 202612 抓不到：HTTP Error 403: Forbidden")


fetch_trend.vix_range = vix_403
w = []
t2 = fetch_trend.build(None, tv2[-60:], __import__("datetime").date(2026, 12, 28), 0, lambda *a: w.append(a), prev=T0, now="2026-12-28T15:20:00+08:00")
r_today = t2["rows"][-1]
ok("部分失敗：期貨用新抓的值", r_today["fi_oi"] == -90000 and t2["rows"][-2]["fi_oi"] == T0["rows"][-1]["fi_oi"] + 1)
ok("部分失敗：P/C 用新抓的值", r_today["pc_oi"] == 111.0)
ok("部分失敗：VIX 舊日期沿用上一版同一天", all(a["vix"] == b["vix"] for a, b in zip(t2["rows"][:-1], T0["rows"][1:])))
ok("部分失敗：今天 VIX 空白，不拿 12/24 的 37.88 頂替", r_today["vix"] is None)
ok("部分失敗：failed 只有 vix，空白日期＝今天", list(t2.get("failed", {})) == ["vix"] and t2["failed"]["vix"]["missing"] == [today], str(t2.get("failed")))

# ---------- 3. 來源正常但今天本來就沒有值（尚未公布）：不算失敗 ----------
fetch_trend.fut_range = lambda s, e: {k: v for k, v in new_fut.items() if k != today}
fetch_trend.vix_range = lambda s, e: {r["date"]: r["vix"] for r in T0["rows"]}
t3 = fetch_trend.build(None, tv2[-60:], __import__("datetime").date(2026, 12, 28), 0, lambda *a: None, prev=T0)
ok("尚未公布：今天期貨空白、沒有 failed（不誤報）", t3["rows"][-1]["fi_oi"] is None and "failed" not in t3)

# ---------- 4. 盤前：夜盤正常，夜盤三大法人 403、股票期貨夜盤 DNS 失敗、國際市場 525 ----------
import fetch_world  # noqa: E402
P0 = json.loads(ORIG["pre.json"])
fetch_pre.night = lambda d: P0["night"]
fetch_pre.fx = lambda d: P0["fx"]


def raise_(msg):
    def f(*a, **k):
        raise RuntimeError(msg)
    return f


fetch_pre.night_inst = raise_("fetch failed: https://www.taifex.com.tw/cht/3/futContractsDateAhDown -> HTTPError: HTTP Error 403: Forbidden")
fetch_pre.stock_night = raise_("fetch failed: URLError: <urlopen error [Errno -3] Temporary failure in name resolution>")
fetch_world.build = raise_("fetch failed: HTTP 525")
d28 = __import__("datetime").date(2026, 12, 28)
p4 = fetch_pre.build(d28, "2026-12-28T07:20:00+08:00", lambda *a: None, prev=P0)
ok("盤前：三段欄位都是 None（推播不會把舊的當今天）", p4["night_inst"] is None and p4["stock_night"] is None and p4["world"] is None)
ok("盤前：failed 三段，含舊資料與它的夜盤日期", set(p4.get("failed", {})) == {"night_inst", "stock_night", "world"}
   and p4["failed"]["night_inst"]["prev"] == P0["night_inst"] and p4["failed"]["world"]["prev_night"] == P0["night_date"])
p4b = fetch_pre.build(d28, "2026-12-28T07:50:00+08:00", lambda *a: None, prev=p4)
ok("盤前：連續失敗兩次，舊資料日期不會被改成較新的", p4b["failed"]["stock_night"]["prev_night"] == P0["night_date"] and p4b["failed"]["stock_night"]["prev"] == P0["stock_night"])


def not_pub(d):
    raise fetch_fut.NotPublished("期交所 夜盤三大法人尚未公布")


fetch_pre.night_inst = not_pub
fetch_pre.stock_night = lambda d: P0["stock_night"]
fetch_world.build = lambda *a, **k: P0["world"]
p5 = fetch_pre.build(d28, "2026-12-28T07:50:00+08:00", lambda *a: None, prev=P0)
ok("盤前：夜盤三大法人尚未公布不算失敗", p5["night_inst"] is None and "failed" not in p5)

# ---------- 5. 盤前手動執行：資料照寫，最後讓執行失敗 ----------
fetch_pre.night_inst = raise_("fetch failed: HTTP Error 403: Forbidden")
fetch_data.update_events = lambda: None
fetch_data.update_map = lambda fetch_calendar=False: None
os.environ.update({"REQUIRE": "", "MODE": "pre"})
fetch_data.DEGRADED.clear()
err = None
try:
    fetch_data.main()
except RuntimeError as e:
    err = str(e)
ok("盤前失敗：執行失敗且點名夜盤三大法人", err and "夜盤三大法人" in err, err)
ok("盤前失敗：pre.json 照樣寫入且帶 failed", "night_inst" in load("pre.json").get("failed", {}))

# ---------- 6. 推播：失敗寫「抓取失敗」，不是「尚未公布」 ----------
import notify  # noqa: E402
pj = load("pre.json")
notify.load = lambda name: pj
txt = notify.msg_pre(pj["date"])
ok("推播：夜盤三大法人寫抓取失敗", "夜盤三大法人】</b>⚠️ 抓取失敗" in txt and "尚未公布" not in txt, txt[:300])

# ---------- 7. 交易地圖：同一個期貨日原本有 σ 區間、這次算不出來就保留原本的 ----------
(DATA / "map.json").write_bytes(ORIG["map.json"])
tr = json.loads(ORIG["trend.json"])
for r in tr["rows"]:
    r["vix"] = None
(DATA / "trend.json").write_text(json.dumps(tr))
(DATA / "latest.json").write_bytes(ORIG["latest.json"])
msg = fetch_map.update(lambda *a: None)
ok("交易地圖：回傳原因、map.json 不變", msg and (DATA / "map.json").read_bytes() == ORIG["map.json"], str(msg))

# ---------- 8. 排程（15:15 fut）時股票抓取失敗不讓整班失敗；手動執行才會 ----------
fetch_data.DEGRADED.clear()
fetch_data.DEGRADED.append(("股票資料抓取失敗，沿用舊資料", "RuntimeError: fetch failed", False))
ok("排程：股票失敗交給 check_required，不重複失敗", fetch_data.degraded_msgs({"fut"}) == [])
ok("手動：股票失敗讓執行失敗", len(fetch_data.degraded_msgs(set())) == 1)

shutil.rmtree(TMP, ignore_errors=True)
print(f"\n{'全部通過' if not bad else f'{bad} 項失敗'}")
sys.exit(1 if bad else 0)
