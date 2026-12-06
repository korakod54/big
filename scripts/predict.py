import os
import json
import math
import time
from datetime import datetime, timedelta, timezone
import requests

API_KEY = os.environ.get("FOOTBALL_API_KEY")
BASE_URL = "https://api.football-data.org/v4"
HEADERS = {"X-Auth-Token": API_KEY}

FREE_COMPETITIONS = {"PL", "PD", "BL1", "SA", "FL1", "CL", "BSA", "DED", "PPL", "ELC"}

PRIOR_GAMES = 6      # ถ่วงค่าเฉลี่ยลีก ลดตัวเลขสุดโต่ง
DC_RHO = -0.08       # Dixon-Coles correlation (สกอร์ต่ำ)
MAX_GOALS = 8


def api_get(endpoint, params=None):
    url = f"{BASE_URL}{endpoint}"
    resp = requests.get(url, headers=HEADERS, params=params, timeout=20)
    if resp.status_code == 429:
        print("Rate limit hit, waiting 65s...")
        time.sleep(65)
        resp = requests.get(url, headers=HEADERS, params=params, timeout=20)
    resp.raise_for_status()
    return resp.json()


def poisson_prob(k, lam):
    return (math.exp(-lam) * (lam ** k)) / math.factorial(k)


def dc_tau(h, a, lam_h, lam_a, rho=DC_RHO):
    if h == 0 and a == 0:
        return 1 - lam_h * lam_a * rho
    if h == 0 and a == 1:
        return 1 + lam_h * rho
    if h == 1 and a == 0:
        return 1 + lam_a * rho
    if h == 1 and a == 1:
        return 1 - rho
    return 1.0


def build_team_stats(standings_data):
    tables = {s["type"]: s["table"] for s in standings_data.get("standings", []) if s.get("table")}
    home_table = tables.get("HOME") or tables.get("TOTAL") or []
    away_table = tables.get("AWAY") or tables.get("TOTAL") or []

    def parse_table(table, default_gf, default_ga):
        total_games = sum(row.get("playedGames", 0) for row in table)
        total_gf = sum(row.get("goalsFor", 0) for row in table)
        total_ga = sum(row.get("goalsAgainst", 0) for row in table)

        avg_gf = (total_gf / total_games) if total_games > 0 else default_gf
        avg_ga = (total_ga / total_games) if total_games > 0 else default_ga
        avg_gf = max(avg_gf, 0.5)
        avg_ga = max(avg_ga, 0.5)

        teams = {}
        for row in table:
            tid = row["team"]["id"]
            played = row.get("playedGames", 0)
            gf = row.get("goalsFor", 0)
            ga = row.get("goalsAgainst", 0)

            adj_gf = (gf + PRIOR_GAMES * avg_gf) / (played + PRIOR_GAMES)
            adj_ga = (ga + PRIOR_GAMES * avg_ga) / (played + PRIOR_GAMES)

            teams[tid] = {"attack": adj_gf / avg_gf, "defense": adj_ga / avg_ga}
        return teams, avg_gf

    home_stats, avg_home_gf = parse_table(home_table, 1.48, 1.18)
    away_stats, avg_away_gf = parse_table(away_table, 1.18, 1.48)
    return home_stats, away_stats, avg_home_gf, avg_away_gf


def calculate_poisson(lam_home, lam_away, max_goals=MAX_GOALS):
    lam_home = max(0.25, min(lam_home, 3.6))
    lam_away = max(0.25, min(lam_away, 3.6))

    grid = []
    total = 0.0
    for h in range(max_goals + 1):
        p_h = poisson_prob(h, lam_home)
        for a in range(max_goals + 1):
            p = p_h * poisson_prob(a, lam_away) * dc_tau(h, a, lam_home, lam_away)
            p = max(p, 0.0)
            grid.append((h, a, p))
            total += p

    home_win = draw = over15 = over25 = over35 = btts = 0.0
    for h, a, p in grid:
        if h > a:
            home_win += p
        elif h == a:
            draw += p
        g = h + a
        if g > 1.5:
            over15 += p
        if g > 2.5:
            over25 += p
        if g > 3.5:
            over35 += p
        if h > 0 and a > 0:
            btts += p

    def pct(x):
        return round(x / total * 100, 1)

    home_pct = pct(home_win)
    draw_pct = pct(draw)
    away_pct = round(100.0 - home_pct - draw_pct, 1)

    o15, o25, o35 = pct(over15), pct(over25), pct(over35)
    btts_yes = pct(btts)

    top = sorted(grid, key=lambda x: x[2], reverse=True)[:3]
    top_scores = [{"score": f"{h}-{a}", "pct": pct(p)} for h, a, p in top]

    return {
        "xg_home": round(lam_home, 2),
        "xg_away": round(lam_away, 2),
        "win_probs": {"home": home_pct, "draw": draw_pct, "away": away_pct},
        "over_under_15": {"over": o15, "under": round(100 - o15, 1)},
        "over_under_25": {"over": o25, "under": round(100 - o25, 1)},
        "over_under_35": {"over": o35, "under": round(100 - o35, 1)},
        "btts": {"yes": btts_yes, "no": round(100 - btts_yes, 1)},
        "top_scores": top_scores,
        "max_confidence": max(home_pct, away_pct),
    }


def main():
    if not API_KEY:
        raise ValueError("Missing FOOTBALL_API_KEY environment variable")

    now_utc = datetime.now(timezone.utc)
    date_from = now_utc.strftime("%Y-%m-%d")
    date_to = (now_utc + timedelta(days=2)).strftime("%Y-%m-%d")

    print(f"Fetching matches from {date_from} to {date_to}...")
    matches_resp = api_get("/matches", params={"dateFrom": date_from, "dateTo": date_to})
    raw_matches = matches_resp.get("matches", [])

    upcoming = [
        m for m in raw_matches
        if m.get("status") in ("SCHEDULED", "TIMED")
        and m.get("competition", {}).get("code") in FREE_COMPETITIONS
    ]

    needed_leagues = sorted({m["competition"]["code"] for m in upcoming})
    league_cache = {}

    for code in needed_leagues:
        time.sleep(6.5)
        try:
            print(f"Fetching standings for {code}...")
            standings = api_get(f"/competitions/{code}/standings")
            league_cache[code] = build_team_stats(standings)
        except Exception as e:
            print(f"Skipping standings for {code}: {e}")

    predictions = []
    for m in upcoming:
        comp = m["competition"]
        code = comp["code"]
        home = m["homeTeam"]
        away = m["awayTeam"]

        if code in league_cache:
            home_stats, away_stats, avg_h, avg_a = league_cache[code]
            h_stat = home_stats.get(home["id"], {"attack": 1.0, "defense": 1.0})
            a_stat = away_stats.get(away["id"], {"attack": 1.0, "defense": 1.0})
            lam_home = h_stat["attack"] * a_stat["defense"] * avg_h
            lam_away = a_stat["attack"] * h_stat["defense"] * avg_a
        else:
            lam_home, lam_away = 1.45, 1.15

        pred = calculate_poisson(lam_home, lam_away)
        predictions.append({
            "id": m["id"],
            "utcDate": m["utcDate"],
            "league_code": code,
            "league_name": comp["name"],
            "home_team": {"name": home.get("shortName") or home["name"], "crest": home.get("crest") or ""},
            "away_team": {"name": away.get("shortName") or away["name"], "crest": away.get("crest") or ""},
            "prediction": pred,
        })

    predictions.sort(key=lambda x: x["utcDate"])

    os.makedirs("data", exist_ok=True)
    output = {
        "last_updated": now_utc.isoformat(),
        "total_matches": len(predictions),
        "matches": predictions,
    }
    with open("data/predictions.json", "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Saved {len(predictions)} predictions to data/predictions.json")


if __name__ == "__main__":
    main()
