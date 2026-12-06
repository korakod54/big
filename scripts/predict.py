import os, json, math, time
from datetime import datetime, timedelta, timezone
import requests

API_KEY = os.environ.get("FOOTBALL_API_KEY")
BASE = "https://api.football-data.org/v4"
HEADERS = {"X-Auth-Token": API_KEY}
LEAGUES = {"PL", "PD", "BL1", "SA", "FL1", "CL", "BSA", "DED", "PPL", "ELC"}
PRIOR_GAMES, DC_RHO, MAX_G = 6, -0.08, 8
HISTORY_FILE, OUT_FILE = "data/history.json", "data/predictions.json"


def api_get(path, params=None):
    r = requests.get(BASE + path, headers=HEADERS, params=params, timeout=20)
    if r.status_code == 429:
        print("Rate limit, waiting 65s")
        time.sleep(65)
        r = requests.get(BASE + path, headers=HEADERS, params=params, timeout=20)
    r.raise_for_status()
    return r.json()


def pois(k, lam):
    return math.exp(-lam) * lam ** k / math.factorial(k)


def tau(h, a, lh, la):
    if h == 0 and a == 0: return 1 - lh * la * DC_RHO
    if h == 0 and a == 1: return 1 + lh * DC_RHO
    if h == 1 and a == 0: return 1 + la * DC_RHO
    if h == 1 and a == 1: return 1 - DC_RHO
    return 1.0


def build_stats(data):
    t = {s["type"]: s["table"] for s in data.get("standings", []) if s.get("table")}
    def parse(table, dgf, dga):
        g = sum(r.get("playedGames", 0) for r in table)
        gf = sum(r.get("goalsFor", 0) for r in table)
        ga = sum(r.get("goalsAgainst", 0) for r in table)
        agf = max(gf / g if g else dgf, 0.5)
        aga = max(ga / g if g else dga, 0.5)
        teams = {}
        for r in table:
            p = r.get("playedGames", 0)
            teams[r["team"]["id"]] = {
                "attack": ((r.get("goalsFor", 0) + PRIOR_GAMES * agf) / (p + PRIOR_GAMES)) / agf,
                "defense": ((r.get("goalsAgainst", 0) + PRIOR_GAMES * aga) / (p + PRIOR_GAMES)) / aga,
            }
        return teams, agf
    hs, ah = parse(t.get("HOME") or t.get("TOTAL") or [], 1.48, 1.18)
    aw, aa = parse(t.get("AWAY") or t.get("TOTAL") or [], 1.18, 1.48)
    meta = {r['team']['id']: {'pos': r.get('position'), 'pts': r.get('points')} for r in t.get('TOTAL', [])}
    return hs, aw, ah, aa, meta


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


def team(t):
    return {"name": t.get("shortName") or t.get("name") or "?", "crest": t.get("crest") or ""}


def short(t):
    return t.get("shortName") or t.get("name") or "?"


def fin(ms):
    out = [x for x in ms if x.get("status") == "FINISHED"
           and (x.get("score") or {}).get("fullTime", {}).get("home") is not None
           and (x.get("score") or {}).get("fullTime", {}).get("away") is not None]
    return sorted(out, key=lambda x: x["utcDate"], reverse=True)


def row_for(x, tid):
    ft = x["score"]["fullTime"]
    h, a = ft["home"], ft["away"]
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


def build_detail(m, meta, done, sched, now_iso):
    hid, aid = m["homeTeam"]["id"], m["awayTeam"]["id"]
    def side(tid, which):
        mt = meta.get(tid, {})
        return {"pos": mt.get("pos"), "pts": mt.get("pts"),
                "form": [r["r"] for r in recent(done, tid)],
                "last": recent(done, tid, which),
                "next": next_game(sched, tid, m["id"], now_iso)}
    h2h = [row_for(x, hid) for x in done if {x["homeTeam"]["id"], x["awayTeam"]["id"]} == {hid, aid}][:5]
    return {"matchday": m.get("matchday"), "venue": m.get("venue"),
            "home": side(hid, "home"), "away": side(aid, "away"),
            "h2h": {"rows": h2h, "hw": sum(r["r"] == "W" for r in h2h),
                    "d": sum(r["r"] == "D" for r in h2h), "aw": sum(r["r"] == "L" for r in h2h)}}


def load_history():
    try:
        with open(HISTORY_FILE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def evaluate(snap, h, a):
    """snap = prediction snapshot, h/a = final score"""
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
    d_from = (now - timedelta(days=3)).strftime("%Y-%m-%d")
    d_to = (now + timedelta(days=2)).strftime("%Y-%m-%d")
    raw = api_get("/matches", {"dateFrom": d_from, "dateTo": d_to}).get("matches", [])
    raw = [m for m in raw if m.get("competition", {}).get("code") in LEAGUES]

    upcoming = [m for m in raw if m["status"] in ("SCHEDULED", "TIMED")]
    live = [m for m in raw if m["status"] in ("IN_PLAY", "PAUSED")]
    finished = [m for m in raw if m["status"] == "FINISHED"]

    cache = {}
    for code in sorted({m["competition"]["code"] for m in upcoming}):
        time.sleep(6.5)
        try:
            print("standings", code)
            cache[code] = build_stats(api_get(f"/competitions/{code}/standings"))
        except Exception as e:
            print("skip", code, e)

    DONE, SCHED = {}, {}
    for code in cache:
        try:
            yr = int(next(x["season"]["startDate"] for x in upcoming if x["competition"]["code"] == code)[:4])
            allm = []
            for y in (yr, yr - 1):
                time.sleep(6.5)
                print("matches", code, y)
                allm += api_get(f"/competitions/{code}/matches", {"season": y}).get("matches", [])
            DONE[code] = fin(allm)
            SCHED[code] = sorted([x for x in allm if x["status"] in ("SCHEDULED", "TIMED")], key=lambda x: x["utcDate"])
        except Exception as e:
            print("skip matches", code, e)

    history = load_history()
    matches = []
    for m in upcoming:
        code = m["competition"]["code"]
        hid, aid = m["homeTeam"]["id"], m["awayTeam"]["id"]
        if code in cache:
            hs, aw, ah, aa, meta = cache[code]
            hst = hs.get(hid, {"attack": 1.0, "defense": 1.0})
            ast = aw.get(aid, {"attack": 1.0, "defense": 1.0})
            lh, la = hst["attack"] * ast["defense"] * ah, ast["attack"] * hst["defense"] * aa
        else:
            lh, la = 1.45, 1.15
            meta = {}
        pred = calc(lh, la)
        info = {"id": m["id"], "utcDate": m["utcDate"], "league_code": code,
                "league_name": m["competition"]["name"],
                "home_team": team(m["homeTeam"]), "away_team": team(m["awayTeam"])}
        detail = build_detail(m, meta, DONE[code], SCHED[code], now.isoformat()) if code in DONE else None
        matches.append({**info, "prediction": pred, "detail": detail})
        key = str(m["id"])
        if key not in history:  # เก็บคำทำนายก่อนเตะไว้ครั้งเดียว
            history[key] = {**info, "pred": pred, "result": None}

    # อัปเดตผลจริงเข้า history
    results = []
    for m in finished:
        ft = m.get("score", {}).get("fullTime", {})
        h, a = ft.get("home"), ft.get("away")
        if h is None or a is None:
            continue
        key = str(m["id"])
        rec = history.get(key)
        ev = None
        if rec:
            rec["result"] = {"h": h, "a": a, **evaluate(rec["pred"], h, a)}
            ev = rec["result"]
        results.append({
            "id": m["id"], "utcDate": m["utcDate"], "league_name": m["competition"]["name"],
            "home_team": team(m["homeTeam"]), "away_team": team(m["awayTeam"]),
            "score": {"h": h, "a": a},
            "check": ({k: ev[k] for k in ("pick", "pick_ok", "ou_ok", "btts_ok")} if ev else None),
        })
    results.sort(key=lambda x: x["utcDate"], reverse=True)

    live_list = [{
        "id": m["id"], "league_name": m["competition"]["name"],
        "home_team": team(m["homeTeam"]), "away_team": team(m["awayTeam"]),
        "score": {"h": m["score"]["fullTime"].get("home") or 0, "a": m["score"]["fullTime"].get("away") or 0},
    } for m in live]

    # ตัดประวัติเก่ากว่า 90 วัน
    cutoff = (now - timedelta(days=90)).isoformat()
    history = {k: v for k, v in history.items() if v["utcDate"] >= cutoff}

    done = [v["result"] for v in history.values() if v.get("result")]
    n = len(done)
    rate = lambda f: round(sum(1 for r in done if r[f]) / n * 100, 1) if n else None
    stats = {"sample": n, "pick": rate("pick_ok"), "ou25": rate("ou_ok"), "btts": rate("btts_ok")}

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
