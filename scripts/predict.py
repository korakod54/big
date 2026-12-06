
import os
import json
import math
import time
from datetime import datetime, timedelta, timezone
import requests

API_KEY = os.environ.get("FOOTBALL_API_KEY")
BASE_URL = "https://api.football-data.org/v4"
HEADERS = {"X-Auth-Token": API_KEY}

# รหัสลีกที่รองรับในแพ็กเกจฟรีของ Football-Data.org
FREE_COMPETITIONS = {"PL", "PD", "BL1", "SA", "FL1", "CL", "BSA", "DED", "PPL", "ELC"}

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

def build_team_stats(standings_data):
    """ดึงสถิติเหย้า-เยือน หากลีกไหนไม่มีแยก (เช่น บอลถ้วย) ให้ใช้ตาราง TOTAL แทน"""
    tables = {s["type"]: s["table"] for s in standings_data.get("standings", []) if s.get("table")}
    
    home_table = tables.get("HOME") or tables.get("TOTAL") or []
    away_table = tables.get("AWAY") or tables.get("TOTAL") or []

    def parse_table(table, default_gf, default_ga):
        total_games = sum(row.get("playedGames", 0) for row in table)
        total_gf = sum(row.get("goalsFor", 0) for row in table)
        total_ga = sum(row.get("goalsAgainst", 0) for row in table)

        avg_gf = (total_gf / total_games) if total_games > 0 else default_gf
        avg_ga = (total_ga / total_games) if total_games > 0 else default_ga

        # ป้องกัน avg เป็น 0
        avg_gf = max(avg_gf, 0.5)
        avg_ga = max(avg_ga, 0.5)

        teams = {}
        prior_games = 3  # ถ่วงน้ำหนัก 3 นัดด้วยค่าเฉลี่ยลีก ป้องกันต้นฤดูกาลเพี้ยน
        for row in table:
            tid = row["team"]["id"]
            played = row.get("playedGames", 0)
            gf = row.get("goalsFor", 0)
            ga = row.get("goalsAgainst", 0)

            adj_gf_per_game = (gf + prior_games * avg_gf) / (played + prior_games)
            adj_ga_per_game = (ga + prior_games * avg_ga) / (played + prior_games)

            teams[tid] = {
                "attack": adj_gf_per_game / avg_gf,
                "defense": adj_ga_per_game / avg_ga,
            }
        return teams, avg_gf

    home_stats, avg_home_gf = parse_table(home_table, 1.48, 1.18)
    away_stats, avg_away_gf = parse_table(away_table, 1.18, 1.48)
    return home_stats, away_stats, avg_home_gf, avg_away_gf

def calculate_poisson(lam_home, lam_away, max_goals=6):
    # จำกัดขอบเขต Lambda ไม่ให้สุดโต่งเกินไป
    lam_home = max(0.25, min(lam_home, 4.2))
    lam_away = max(0.25, min(lam_away, 4.2))

    home_win = draw = away_win = 0.0
    over_25 = btts_yes = 0.0
    score_probs = []
    total_prob = 0.0

    for h in range(max_goals + 1):
        p_h = poisson_prob(h, lam_home)
        for a in range(max_goals + 1):
            p = p_h * poisson_prob(a, lam_away)
            total_prob += p
            score_probs.append({"score": f"{h}-{a}", "prob": p})

            if h > a:
                home_win += p
            elif h == a:
                draw += p
            else:
                away_win += p

            if (h + a) > 2.5:
                over_25 += p
            if h > 0 and a > 0:
                btts_yes += p

    # Normalize ให้ผลรวมเท่ากับ 100% พอดี
    home_pct = round((home_win / total_prob) * 100, 1)
    draw_pct = round((draw / total_prob) * 100, 1)
    away_pct = round(100.0 - home_pct - draw_pct, 1)

    over_pct = round((over_25 / total_prob) * 100, 1)
    under_pct = round(100.0 - over_pct, 1)

    btts_yes_pct = round((btts_yes / total_prob) * 100, 1)
    btts_no_pct = round(100.0 - btts_yes_pct, 1)

    score_probs.sort(key=lambda x: x["prob"], reverse=True)
    top_scores = [
        {"score": item["score"], "pct": round((item["prob"] / total_prob) * 100, 1)}
        for item in score_probs[:3]
    ]

    return {
        "xg_home": round(lam_home, 2),
        "xg_away": round(lam_away, 2),
        "win_probs": {"home": home_pct, "draw": draw_pct, "away": away_pct},
        "over_under_25": {"over": over_pct, "under": under_pct},
        "btts": {"yes": btts_yes_pct, "no": btts_no_pct},
        "top_scores": top_scores,
        "max_confidence": max(home_pct, away_pct, over_pct, under_pct),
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

    # กรองเฉพาะแมตช์ที่ยังไม่เตะ และอยู่ในลีกฟรี
    upcoming = [
        m for m in raw_matches
        if m.get("status") in ("SCHEDULED", "TIMED")
        and m.get("competition", {}).get("code") in FREE_COMPETITIONS
    ]

    # ดึงตารางคะแนนเฉพาะลีกที่มีแข่งในช่วงนี้ เพื่อประหยัดโควตา API
    needed_leagues = sorted({m["competition"]["code"] for m in upcoming})
    league_cache = {}

    for code in needed_leagues:
        time.sleep(6.5)  # หน่วงเวลาไม่ให้เกิน 10 req/min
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
