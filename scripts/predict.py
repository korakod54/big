import os, json, math, time, re, unicodedata, difflib
from datetime import datetime, timedelta, timezone
import requests

API_KEY = os.environ.get("FOOTBALL_API_KEY")
BASE = "https://api.football-data.org/v4"
HEADERS = {"X-Auth-Token": API_KEY}
# ลีกทั้งหมดที่แพ็กฟรีของ football-data.org ให้ใช้ (WC/EC จะมีข้อมูลเฉพาะช่วงแข่งทัวร์นาเมนต์)
LEAGUES = {"PL", "ELC", "PD", "SA", "BL1", "FL1", "DED", "PPL", "BSA", "CL", "WC", "EC"}
FUTURE_DAYS, PAST_DAYS = 3, 3
DC_RHO, MAX_G = -0.08, 8
HALF_LIFE, PRIOR_W = 120, 6        # น้ำหนักผลเก่าลดลงครึ่งหนึ่งทุก 120 วัน
ELO_K, ELO_HOME = 20, 60
HISTORY_FILE, OUT_FILE = "data/history.json", "data/predictions.json"

# ---- API-Football (ลีกเสริม + รายชื่อผู้บาดเจ็บ) ----
AF_KEY = os.environ.get("APIFOOTBALL_KEY")
AF_BASE = "https://v3.football.api-sports.io"
AF_RESERVE = 12          # เหลือโควตาไว้เสมอ ไม่ใช้จนหมด (แพ็กฟรี 100 ครั้ง/วัน)
AF_STATE = {"remaining": None}
CACHE_DIR = "data/cache"
# ลีกเสริม (ลีกที่ football-data ไม่มี) แก้รายการนี้ได้เอง ดูชื่อ/ไอดีลีกวันนี้ได้จาก log ของ Actions
EXTRA_LEAGUES = {3, 848, 13, 11, 179, 144, 203, 98, 292, 296, 307, 253, 262, 128, 188, 169}


def api_get(path, params=None):
    r = requests.get(BASE + path, headers=HEADERS, params=params, timeout=20)
    if r.status_code == 429:
        print("Rate limit, waiting 65s")
        time.sleep(65)
        r = requests.get(BASE + path, headers=HEADERS, params=params, timeout=20)
    r.raise_for_status()
    return r.json()


def dt(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def pois(k, lam):
    return math.exp(-lam) * lam ** k / math.factorial(k)


def tau(h, a, lh, la):
    if h == 0 and a == 0: return 1 - lh * la * DC_RHO
    if h == 0 and a == 1: return 1 + lh * DC_RHO
    if h == 1 and a == 0: return 1 + la * DC_RHO
    if h == 1 and a == 1: return 1 - DC_RHO
    return 1.0


def calc(lh, la):
    lh = max(0.25, min(lh, 3.6)); la = max(0.25, min(la, 3.6))
    grid, total = [], 0.0
    for h in range(MAX_G + 1):
        for a in range(MAX_G + 1):
            p = max(pois(h, lh) * pois(a, la) * tau(h, a, lh, la), 0.0)
            grid.append((h, a, p)); total += p
    hw = dr = o15 = o25 = o35 = bt = 0.0
    for h, a, p in grid:
        if h > a: hw += p
        elif h == a: dr += p
        g = h + a
        if g > 1.5: o15 += p
        if g > 2.5: o25 += p
        if g > 3.5: o35 += p
        if h and a: bt += p
    pc = lambda x: round(x / total * 100, 1)
    H, D = pc(hw), pc(dr)
    ou = lambda x: {"over": pc(x), "under": round(100 - pc(x), 1)}
    top = sorted(grid, key=lambda x: x[2], reverse=True)[:3]
    return {
        "xg_home": round(lh, 2), "xg_away": round(la, 2),
        "win_probs": {"home": H, "draw": D, "away": round(100 - H - D, 1)},
        "over_under_15": ou(o15), "over_under_25": ou(o25), "over_under_35": ou(o35),
        "btts": {"yes": pc(bt), "no": round(100 - pc(bt), 1)},
        "top_scores": [{"score": f"{h}-{a}", "pct": pc(p)} for h, a, p in top],
        "max_confidence": max(H, round(100 - H - D, 1)),
    }


# ---------- ข้อมูลจากผลการแข่งขันจริง ----------
def short(t):
    return t.get("shortName") or t.get("name") or "?"


def team(t):
    return {"name": short(t), "crest": t.get("crest") or ""}


def goals(x):
    ft = x["score"]["fullTime"]
    return ft["home"], ft["away"]


def fin(ms):
    out = [x for x in ms if x.get("status") == "FINISHED"
           and (x.get("score") or {}).get("fullTime", {}).get("home") is not None
           and (x.get("score") or {}).get("fullTime", {}).get("away") is not None]
    return sorted(out, key=lambda x: x["utcDate"], reverse=True)


def row_for(x, tid):
    h, a = goals(x)
    mine, oth = (h, a) if x["homeTeam"]["id"] == tid else (a, h)
    return {"date": x["utcDate"], "home": short(x["homeTeam"]), "away": short(x["awayTeam"]),
            "hs": h, "as": a, "r": "W" if mine > oth else "L" if mine < oth else "D"}


def recent(done, tid, side=None, n=5):
    rows = []
    for x in done:
        ish, isa = x["homeTeam"]["id"] == tid, x["awayTeam"]["id"] == tid
        if not (ish or isa) or (side == "home" and not ish) or (side == "away" and not isa):
            continue
        rows.append(row_for(x, tid))
        if len(rows) == n:
            break
    return rows


def next_game(sched, tid, skip_id, now_iso):
    for x in sched:
        if x["id"] != skip_id and x["utcDate"] >= now_iso and tid in (x["homeTeam"]["id"], x["awayTeam"]["id"]):
            return {"date": x["utcDate"], "home": short(x["homeTeam"]), "away": short(x["awayTeam"]),
                    "side": "H" if x["homeTeam"]["id"] == tid else "A"}
    return None


def h2h_rows(done, hid, aid):
    return [row_for(x, hid) for x in done if {x["homeTeam"]["id"], x["awayTeam"]["id"]} == {hid, aid}][:5]


# ---------- โมเดลหลายปัจจัย ----------
def fit(done, now):
    """ประเมินพลังรุก/รับ (ถ่วงน้ำหนักตามเวลา) + เรตติ้ง Elo จากผลทั้งหมดของลีก"""
    sw = sh = sa = 0.0
    gf, ga, gw, cnt = {}, {}, {}, {}
    for x in done:
        age = max((now - dt(x["utcDate"])).days, 0)
        wt = 0.5 ** (age / HALF_LIFE)
        h, a = goals(x)
        sw += wt; sh += wt * h; sa += wt * a
        for tid, f, g in ((x["homeTeam"]["id"], h, a), (x["awayTeam"]["id"], a, h)):
            gf[tid] = gf.get(tid, 0) + wt * f
            ga[tid] = ga.get(tid, 0) + wt * g
            gw[tid] = gw.get(tid, 0) + wt
            if age <= 365:
                cnt[tid] = cnt.get(tid, 0) + 1
    if sw < 20:
        return None
    avg_h, avg_a = max(sh / sw, 0.5), max(sa / sw, 0.4)
    base = (avg_h + avg_a) / 2
    att = {t: ((gf[t] + PRIOR_W * base) / (gw[t] + PRIOR_W)) / base for t in gw}
    dfn = {t: ((ga[t] + PRIOR_W * base) / (gw[t] + PRIOR_W)) / base for t in gw}
    elo = {}
    for x in sorted(done, key=lambda x: x["utcDate"]):
        hid, aid = x["homeTeam"]["id"], x["awayTeam"]["id"]
        h, a = goals(x)
        rh, ra = elo.get(hid, 1500.0), elo.get(aid, 1500.0)
        exp_h = 1 / (1 + 10 ** (-(rh - ra + ELO_HOME) / 400))
        s = 1.0 if h > a else 0.0 if h < a else 0.5
        mult = math.log(abs(h - a) + 1) + 1 if h != a else 1.0
        d = ELO_K * mult * (s - exp_h)
        elo[hid], elo[aid] = rh + d, ra - d
    return {"avg_h": avg_h, "avg_a": avg_a, "att": att, "dfn": dfn, "elo": elo, "cnt": cnt}


FORM_W = [1.0, 0.85, 0.7, 0.55, 0.4]


def form_info(done, tid):
    rows = recent(done, tid)
    if not rows:
        return None, 0, 0
    val = {"W": 1.0, "D": 0.5, "L": 0.0}
    s = sum(FORM_W[i] * val[r["r"]] for i, r in enumerate(rows)) / sum(FORM_W[:len(rows)])
    pts = sum({"W": 3, "D": 1, "L": 0}[r["r"]] for r in rows)
    return s, pts, len(rows)


def rest_days(done, tid, match_date):
    for x in done:
        if tid in (x["homeTeam"]["id"], x["awayTeam"]["id"]):
            return min((dt(match_date) - dt(x["utcDate"])).days, 14)
    return None


def predict_lams(model, m, done, h2h, miss=(0, 0)):
    hid, aid = m["homeTeam"]["id"], m["awayTeam"]["id"]
    att, dfn, elo = model["att"], model["dfn"], model["elo"]
    lh = model["avg_h"] * att.get(hid, 1.0) * dfn.get(aid, 1.0)
    la = model["avg_a"] * att.get(aid, 1.0) * dfn.get(hid, 1.0)

    rh, ra = elo.get(hid, 1500.0), elo.get(aid, 1500.0)
    edge = (rh - ra) / 400
    lh *= math.exp(0.12 * edge); la *= math.exp(-0.12 * edge)

    fh, ph, nh = form_info(done, hid)
    fa, pa, na = form_info(done, aid)
    if fh is not None: lh *= math.exp(0.10 * (fh - 0.5))
    if fa is not None: la *= math.exp(0.10 * (fa - 0.5))

    resth, resta = rest_days(done, hid, m["utcDate"]), rest_days(done, aid, m["utcDate"])
    if resth is not None and resth <= 3: lh *= 0.96
    if resta is not None and resta <= 3: la *= 0.96

    lh *= 1 - 0.01 * min(miss[0], 6); la *= 1 - 0.01 * min(miss[1], 6)

    if len(h2h) >= 3:
        d = sum({"W": 1.0, "D": 0.5, "L": 0.0}[r["r"]] for r in h2h) / len(h2h) - 0.5
        lh *= math.exp(0.06 * d); la *= math.exp(-0.06 * d)

    nmin = min(model["cnt"].get(hid, 0), model["cnt"].get(aid, 0))
    factors = {
        "elo": [round(rh), round(ra)],
        "attack": [round(att.get(hid, 1.0) * 100), round(att.get(aid, 1.0) * 100)],
        "defense": [round(100 / dfn.get(hid, 1.0)), round(100 / dfn.get(aid, 1.0))],
        "form": [[ph, nh], [pa, na]],
        "rest": [resth, resta],
        "missing": list(miss),
        "quality": "high" if nmin >= 25 else "mid" if nmin >= 12 else "low",
    }
    return lh, la, factors


def build_detail(m, meta, done, sched, now_iso, h2h, factors, inj=None):
    hid, aid = m["homeTeam"]["id"], m["awayTeam"]["id"]
    def side(tid, which):
        mt = meta.get(tid, {})
        return {"pos": mt.get("pos"), "pts": mt.get("pts"),
                "form": [r["r"] for r in recent(done, tid)],
                "last": recent(done, tid, which),
                "next": next_game(sched, tid, m["id"], now_iso)}
    return {"matchday": m.get("matchday"), "venue": m.get("venue"), "factors": factors, "injuries": inj,
            "home": side(hid, "home"), "away": side(aid, "away"),
            "h2h": {"rows": h2h, "hw": sum(r["r"] == "W" for r in h2h),
                    "d": sum(r["r"] == "D" for r in h2h), "aw": sum(r["r"] == "L" for r in h2h)}}


def standings_meta(data):
    rows = []
    for s in data.get("standings", []):
        if s.get("type") == "TOTAL":
            rows += s.get("table") or []
    return {r["team"]["id"]: {"pos": r.get("position"), "pts": r.get("points")} for r in rows}



# ---------- API-Football ----------
def iso_z(s):
    return dt(s).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def af_get(path, params=None):
    if not AF_KEY:
        return None
    rem = AF_STATE["remaining"]
    if rem is not None and rem <= AF_RESERVE:
        print("AF quota low, skip", path, params)
        return None
    time.sleep(6.5)  # ลิมิตแพ็กฟรี 10 ครั้ง/นาที
    try:
        r = requests.get(AF_BASE + path, headers={"x-apisports-key": AF_KEY}, params=params, timeout=30)
        v = r.headers.get("x-ratelimit-requests-remaining")
        if v is not None:
            AF_STATE["remaining"] = int(v)
        j = r.json()
    except Exception as e:
        print("AF error", path, e)
        return None
    if j.get("errors"):
        print("AF api error", path, j["errors"])
        return None
    return j.get("response", [])


AF_LIVE = {"1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT"}
AF_DONE = {"FT", "AET", "PEN"}
AF_NS = {"NS", "TBD"}


def adapt(fx):
    """แปลงรูปแบบ API-Football ให้เหมือน football-data เพื่อใช้โมเดลชุดเดียวกัน"""
    s = fx["fixture"]["status"]["short"]
    status = "FINISHED" if s in AF_DONE else "IN_PLAY" if s in AF_LIVE else "TIMED" if s in AF_NS else "OTHER"
    g = fx.get("goals") or {}
    ft = (fx.get("score") or {}).get("fulltime") or {}
    h, a = (ft.get("home"), ft.get("away")) if status == "FINISHED" else (g.get("home"), g.get("away"))
    if status == "FINISHED" and h is None:
        h, a = g.get("home"), g.get("away")
    lg, tm = fx["league"], fx["teams"]
    mt = re.search(r"(\d+)\s*$", lg.get("round") or "")
    def t(x):
        return {"id": x["id"], "name": x["name"], "shortName": x["name"], "crest": x.get("logo") or ""}
    return {"id": f"af{fx['fixture']['id']}", "utcDate": iso_z(fx["fixture"]["date"]), "status": status,
            "minute": fx["fixture"]["status"].get("elapsed"),
            "competition": {"code": f"AF{lg['id']}", "name": lg["name"], "emblem": lg.get("logo") or ""},
            "matchday": int(mt.group(1)) if mt else None, "venue": (fx["fixture"].get("venue") or {}).get("name"),
            "homeTeam": t(tm["home"]), "awayTeam": t(tm["away"]),
            "score": {"fullTime": {"home": h, "away": a}},
            "_league": lg["id"], "_season": lg.get("season")}


def cache_load(name):
    try:
        with open(f"{CACHE_DIR}/{name}.json", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def cache_save(name, obj):
    os.makedirs(CACHE_DIR, exist_ok=True)
    obj["fetched_at"] = datetime.now(timezone.utc).isoformat()
    with open(f"{CACHE_DIR}/{name}.json", "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def age_hours(c, now):
    return (now - dt(c["fetched_at"])).total_seconds() / 3600


def af_day(d, today, now):
    """โปรแกรม/ผลของทุกลีกในวันนั้น 1 request แล้วกรองเฉพาะลีกเสริม"""
    c = cache_load(f"day_{d}")
    if c:
        end = datetime.fromisoformat(d).replace(tzinfo=timezone.utc) + timedelta(days=1, hours=6)
        if d < today and dt(c["fetched_at"]) >= end:
            return c["fx"]                      # วันที่จบแล้วและเก็บผลสุดท้ายแล้ว
        if d > today and age_hours(c, now) < 11:
            return c["fx"]
    resp = af_get("/fixtures", {"date": d})
    if resp is None:
        return c["fx"] if c else []
    if d == today:
        seen = {}
        for x in resp:
            k = (x["league"]["id"], x["league"]["name"], x["league"].get("country"))
            seen[k] = seen.get(k, 0) + 1
        print("ลีกที่มีแข่งวันนี้ (id:ชื่อ):", "; ".join(f"{k[0]}:{k[1]}({k[2]})x{n}" for k, n in sorted(seen.items())[:80]))
    fx = [adapt(x) for x in resp if x["league"]["id"] in EXTRA_LEAGUES]
    cache_save(f"day_{d}", {"fx": fx})
    return fx


def enc(ms):
    teams, rows = {}, []
    for m in ms:
        for k in ("homeTeam", "awayTeam"):
            teams[m[k]["id"]] = [m[k]["name"], m[k]["crest"]]
        ft = m["score"]["fullTime"]
        rows.append([m["id"], m["utcDate"], m["homeTeam"]["id"], m["awayTeam"]["id"], ft["home"], ft["away"], m["status"], m["matchday"]])
    c = ms[0]["competition"] if ms else {}
    return {"teams": teams, "rows": rows, "lname": c.get("name"), "lemb": c.get("emblem")}


def dec(c, lid, season):
    def t(i):
        n, cr = c["teams"][str(i)]
        return {"id": i, "name": n, "shortName": n, "crest": cr}
    return [{"id": r[0], "utcDate": r[1], "status": r[6], "matchday": r[7], "venue": None, "minute": None,
             "competition": {"code": f"AF{lid}", "name": c.get("lname"), "emblem": c.get("lemb")},
             "homeTeam": t(r[2]), "awayTeam": t(r[3]), "score": {"fullTime": {"home": r[4], "away": r[5]}},
             "_league": lid, "_season": season} for r in c["rows"]]


def af_season(lid, season, ttl, now):
    name = f"season_{lid}_{season}"
    c = cache_load(name)
    if c and (ttl is None or age_hours(c, now) < ttl):
        return dec(c, lid, season)
    resp = af_get("/fixtures", {"league": lid, "season": season})
    if resp is None:
        return dec(c, lid, season) if c else []
    ms = [adapt(x) for x in resp]
    ms = [m for m in ms if m["status"] in ("FINISHED", "TIMED")]
    cache_save(name, enc(ms))
    return ms


def af_injuries(d):
    resp = af_get("/injuries", {"date": d}) or []
    out = []
    for x in resp:
        try:
            out.append({"fid": x["fixture"]["id"], "date": iso_z(x["fixture"]["date"]), "tid": x["team"]["id"],
                        "team": x["team"]["name"], "p": x["player"]["name"],
                        "t": "out" if x["player"].get("type") == "Missing Fixture" else "doubt",
                        "r": x["player"].get("reason") or ""})
        except Exception:
            continue
    return out


STOP = {"fc", "cf", "afc", "sc", "ac", "as", "ss", "ssc", "us", "fk", "sk", "club", "de", "the", "cd", "ud", "rc", "sv", "vfb", "vfl", "fsv", "1"}


def norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return [t for t in re.findall(r"[a-z0-9]+", s) if t not in STOP]


def same_team(name, cands):
    ta = norm(name)
    if not ta:
        return False
    for c in cands:
        tb = norm(c)
        if not tb:
            continue
        sa, sb = set(ta), set(tb)
        if sa == sb:
            return True
        common = sa & sb
        if (sa <= sb or sb <= sa) and common and max(len(t) for t in common) >= 4:
            return True
        if difflib.SequenceMatcher(None, " ".join(ta), " ".join(tb)).ratio() >= 0.78:
            return True
    return False


def attach_injuries(matches, items):
    """จับคู่รายชื่อผู้บาดเจ็บเข้ากับแต่ละแมตช์ (ลีกเสริมใช้ไอดีตรง ๆ ลีกหลักใช้ชื่อทีม + เวลาเตะ)"""
    out = {}
    for m in matches:
        names = {s: [m[k].get("name"), m[k].get("shortName"), m[k].get("tla")] for s, k in (("home", "homeTeam"), ("away", "awayTeam"))}
        mt = dt(m["utcDate"])
        res = {"home": {}, "away": {}}
        for it in items:
            side = None
            if str(m["id"]).startswith("af"):
                if f"af{it['fid']}" != m["id"]:
                    continue
                side = "home" if it["tid"] == m["homeTeam"]["id"] else "away" if it["tid"] == m["awayTeam"]["id"] else None
            else:
                if abs((dt(it["date"]) - mt).total_seconds()) > 3 * 3600:
                    continue
                side = "home" if same_team(it["team"], names["home"]) else "away" if same_team(it["team"], names["away"]) else None
            if side:
                res[side][it["p"]] = {"p": it["p"], "t": it["t"], "r": it["r"]}
        out[m["id"]] = {s: sorted(v.values(), key=lambda e: e["t"] != "out") for s, v in res.items()}
    return out


def run_apifootball(now, today, d_from, d_to, DONE, SCHED, MODEL):
    dates, d = [], datetime.fromisoformat(d_from)
    while d.strftime("%Y-%m-%d") <= d_to:
        dates.append(d.strftime("%Y-%m-%d")); d += timedelta(days=1)
    fx = []
    for d in dates:
        fx += af_day(d, today, now)
    now_z = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    up = [x for x in fx if x["status"] == "TIMED" and x["utcDate"] >= now_z]
    live = [x for x in fx if x["status"] == "IN_PLAY"]
    fin_ = [x for x in fx if x["status"] == "FINISHED"]

    inj = []
    for d in dates:
        if today <= d <= (now + timedelta(days=2)).strftime("%Y-%m-%d"):
            inj += af_injuries(d)

    for lid in sorted({x["_league"] for x in up}):
        code = f"AF{lid}"
        season = next(x["_season"] for x in up if x["_league"] == lid)
        try:
            allm = af_season(lid, season, 20, now) + af_season(lid, season - 1, None, now)
            if allm:
                DONE[code] = fin(allm)
                SCHED[code] = sorted([x for x in allm if x["status"] == "TIMED"], key=lambda x: x["utcDate"])
                MODEL[code] = fit(DONE[code], now)
        except Exception as e:
            print("skip AF league", lid, e)
    ready = [x for x in up if MODEL.get(f"AF{x['_league']}")]
    print(f"AF: upcoming={len(ready)}/{len(up)} injuries={len(inj)} quota_left={AF_STATE['remaining']}")
    return ready, live, fin_, inj


# ---------- ประวัติการทำนาย ----------
def load_history():
    try:
        with open(HISTORY_FILE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def evaluate(snap, h, a):
    w = snap["win_probs"]
    pick = max(w, key=w.get)
    actual = "home" if h > a else "away" if h < a else "draw"
    return {
        "pick": pick, "pick_ok": pick == actual,
        "ou_ok": (snap["over_under_25"]["over"] >= 50) == (h + a > 2.5),
        "btts_ok": (snap["btts"]["yes"] >= 50) == (h > 0 and a > 0),
    }


def main():
    if not API_KEY:
        raise ValueError("Missing FOOTBALL_API_KEY")
    now = datetime.now(timezone.utc)
    today = now.strftime("%Y-%m-%d")
    d_from = (now - timedelta(days=PAST_DAYS)).strftime("%Y-%m-%d")
    d_to = (now + timedelta(days=FUTURE_DAYS)).strftime("%Y-%m-%d")
    raw = api_get("/matches", {"dateFrom": d_from, "dateTo": d_to}).get("matches", [])
    raw = [m for m in raw if m.get("competition", {}).get("code") in LEAGUES]

    upcoming = [m for m in raw if m["status"] in ("SCHEDULED", "TIMED")]
    live = [m for m in raw if m["status"] in ("IN_PLAY", "PAUSED")]
    finished = [m for m in raw if m["status"] == "FINISHED"]

    META, DONE, SCHED, MODEL = {}, {}, {}, {}
    for code in sorted({m["competition"]["code"] for m in upcoming}):
        try:
            time.sleep(6.5)
            print("standings", code)
            META[code] = standings_meta(api_get(f"/competitions/{code}/standings"))
        except Exception as e:
            print("skip standings", code, e)
            META[code] = {}
        try:
            yr = int(next(x["season"]["startDate"] for x in upcoming if x["competition"]["code"] == code)[:4])
            allm = []
            for y in (yr, yr - 1):
                time.sleep(6.5)
                print("matches", code, y)
                allm += api_get(f"/competitions/{code}/matches", {"season": y}).get("matches", [])
            DONE[code] = fin(allm)
            SCHED[code] = sorted([x for x in allm if x["status"] in ("SCHEDULED", "TIMED")], key=lambda x: x["utcDate"])
            MODEL[code] = fit(DONE[code], now)
        except Exception as e:
            print("skip matches", code, e)

    af_up, af_live, af_fin, INJ = [], [], [], []
    if AF_KEY:
        try:
            af_up, af_live, af_fin, INJ = run_apifootball(now, today, d_from, d_to, DONE, SCHED, MODEL)
        except Exception as e:
            print("API-Football part failed:", e)
    else:
        print("ไม่มี APIFOOTBALL_KEY: ข้ามลีกเสริมและรายชื่อผู้บาดเจ็บ")

    all_up = upcoming + af_up
    INJMAP = attach_injuries(all_up, INJ) if INJ else {}

    history = load_history()
    matches = []
    for m in all_up:
        code = m["competition"]["code"]
        hid, aid = m["homeTeam"]["id"], m["awayTeam"]["id"]
        done, model = DONE.get(code), MODEL.get(code)
        h2h = h2h_rows(done, hid, aid) if done else []
        inj = INJMAP.get(m["id"]) if INJ else None
        miss = (sum(e["t"] == "out" for e in inj["home"]), sum(e["t"] == "out" for e in inj["away"])) if inj else (0, 0)
        if model:
            lh, la, factors = predict_lams(model, m, done, h2h, miss)
        else:
            lh, la, factors = 1.45, 1.15, None
        pred = calc(lh, la)
        info = {"id": m["id"], "utcDate": m["utcDate"], "league_code": code,
                "league_name": m["competition"]["name"], "league_emblem": m["competition"].get("emblem") or "",
                "home_team": team(m["homeTeam"]), "away_team": team(m["awayTeam"])}
        detail = build_detail(m, META.get(code, {}), done, SCHED[code], now.isoformat(), h2h, factors, inj) if done else None
        matches.append({**info, "prediction": pred, "detail": detail})
        key = str(m["id"])
        if key not in history:
            history[key] = {**info, "pred": pred, "result": None}

    results = []
    for m in finished + af_fin:
        ft = m.get("score", {}).get("fullTime", {})
        h, a = ft.get("home"), ft.get("away")
        if h is None or a is None:
            continue
        rec = history.get(str(m["id"]))
        ev = None
        if rec:
            rec["result"] = {"h": h, "a": a, **evaluate(rec["pred"], h, a)}
            ev = rec["result"]
        results.append({
            "id": m["id"], "utcDate": m["utcDate"], "league_name": m["competition"]["name"],
            "league_emblem": m["competition"].get("emblem") or "",
            "home_team": team(m["homeTeam"]), "away_team": team(m["awayTeam"]),
            "score": {"h": h, "a": a},
            "check": ({k: ev[k] for k in ("pick", "pick_ok", "ou_ok", "btts_ok")} if ev else None),
        })
    results.sort(key=lambda x: x["utcDate"], reverse=True)

    live_list = [{
        "id": m["id"], "league_name": m["competition"]["name"], "minute": m.get("minute"),
        "home_team": team(m["homeTeam"]), "away_team": team(m["awayTeam"]),
        "score": {"h": m["score"]["fullTime"].get("home") or 0, "a": m["score"]["fullTime"].get("away") or 0},
    } for m in live + af_live]

    cutoff = (now - timedelta(days=90)).isoformat()
    history = {k: v for k, v in history.items() if v["utcDate"] >= cutoff}
    done_h = [v["result"] for v in history.values() if v.get("result")]
    n = len(done_h)
    rate = lambda f: round(sum(1 for r in done_h if r[f]) / n * 100, 1) if n else None
    stats = {"sample": n, "pick": rate("pick_ok"), "ou25": rate("ou_ok"), "btts": rate("btts_ok")}

    # ล้างแคชรายวันที่เก่ากว่า 8 วัน
    try:
        for fn in os.listdir(CACHE_DIR):
            mt = re.match(r"day_(\d{4}-\d{2}-\d{2})\.json", fn)
            if mt and mt.group(1) < (now - timedelta(days=8)).strftime("%Y-%m-%d"):
                os.remove(os.path.join(CACHE_DIR, fn))
    except Exception:
        pass

    matches.sort(key=lambda x: x["utcDate"])
    os.makedirs("data", exist_ok=True)
    with open(HISTORY_FILE, "w", encoding="utf-8") as f:
        json.dump(history, f, ensure_ascii=False)
    with open(OUT_FILE, "w", encoding="utf-8") as f:
        json.dump({"last_updated": now.isoformat(), "total_matches": len(matches),
                   "matches": matches, "live": live_list, "results": results, "stats": stats},
                  f, ensure_ascii=False, indent=1)
    print(f"upcoming={len(matches)} results={len(results)} live={len(live_list)} tracked={n}")


if __name__ == "__main__":
    main()
