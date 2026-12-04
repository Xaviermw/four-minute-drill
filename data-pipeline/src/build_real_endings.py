"""Real late-game endings for the daily (docs/outreach-plan.md, Step 0 #2):
"Bears at Packers, Week 13: down 3 with 2:40 left from your own 25. Chicago
stalled. Could your $25 roster have saved them?"

Writes app/public/data/endings.json: every qualifying drive start of the
season plus a DATE -> ending assignment table the client reads directly.

A drive qualifies when its first scrimmage snap is in the 4th quarter with
1:40-4:30 left, the offense is tied or trails by 1-3 (the engine treats a made
field goal as a win, so a kick must tie or win), 1st down, starting between
the own 5 and the opponent 45. That is the game's own situation, drawn from a
real Sunday.

Assignments: each date from tomorrow (ET) through +14 days gets an ending
chosen from games played in the 7 days before it (falling back to the whole
season), avoiding repeats. EXISTING ASSIGNMENTS ARE NEVER REWRITTEN -- the
daily must be identical for everyone regardless of when this file last
updated. The client never picks; it only reads the table.

Run:  venv/Scripts/python.exe src/build_real_endings.py [--season 2026]
"""
import argparse
import hashlib
import json
import os
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import nfl_data_py as nfl
import pandas as pd

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "app", "public", "data", "endings.json")
ET = ZoneInfo("America/New_York")
HORIZON_DAYS = 14
WINDOW_DAYS = 7
MIN_CLOCK, MAX_CLOCK = 100, 270  # 1:40 .. 4:30 -- the first cut (2:00-4:00) yielded ~1 drive a week
MIN_FP, MAX_FP = 45, 95  # yardline_100: opponent 45 .. own 5

COLUMNS = [
    "season", "week", "game_id", "game_date", "home_team", "away_team", "posteam", "defteam",
    "home_coach", "away_coach", "play_id", "qtr", "down", "ydstogo", "yardline_100",
    "game_seconds_remaining", "score_differential", "play_type", "qb_kneel",
    "fixed_drive", "fixed_drive_result", "home_score", "away_score",
]


def stable_index(key: str, n: int) -> int:
    return int(hashlib.sha256(key.encode()).hexdigest(), 16) % n


def find_endings(season: int) -> list[dict]:
    df = nfl.import_pbp_data(years=[season], columns=COLUMNS, downcast=True, cache=False)
    missing = [c for c in COLUMNS if c not in df.columns]
    if missing:
        raise SystemExit(f"pbp is missing columns {missing}")
    scrim = df[df["play_type"].isin(["pass", "run"]) & df["posteam"].notna() & (df["qb_kneel"] != 1)]
    first = scrim.sort_values("play_id").groupby(["game_id", "fixed_drive"], as_index=False).first()
    q = first[
        (first["qtr"] == 4)
        & first["game_seconds_remaining"].between(MIN_CLOCK, MAX_CLOCK)
        & first["score_differential"].between(-3, 0)  # tied counts: a kick still wins
        & (first["down"] == 1)
        & first["yardline_100"].between(MIN_FP, MAX_FP)
    ].copy()
    out = []
    for r in q.itertuples(index=False):
        is_home = r.posteam == r.home_team
        coach = r.home_coach if is_home else r.away_coach
        team_final = r.home_score if is_home else r.away_score
        opp_final = r.away_score if is_home else r.home_score
        result = str(r.fixed_drive_result) if pd.notna(r.fixed_drive_result) else "Unknown"
        out.append({
            "id": f"{r.game_id}_{int(r.fixed_drive)}",
            "season": int(r.season),
            "week": int(r.week),
            "gameday": str(r.game_date)[:10],
            "posteam": str(r.posteam),
            "defteam": str(r.defteam),
            "home": str(r.home_team),
            "coach": str(coach) if pd.notna(coach) else "",
            "scoreDiff": int(r.score_differential),
            "clockSeconds": int(r.game_seconds_remaining),
            "fieldPosition": int(r.yardline_100),
            "down": 1,
            "distance": int(r.ydstogo),
            "realResult": result,
            "realScored": result in ("Touchdown", "Field goal"),
            "teamWon": bool(team_final > opp_final),
            "finalScore": f"{r.posteam} {int(team_final)}, {r.defteam} {int(opp_final)}",
        })
    out.sort(key=lambda e: (e["gameday"], e["id"]))
    return out


def assign(endings: list[dict], existing: dict, today: date) -> dict:
    by_day = {}
    for e in endings:
        by_day.setdefault(date.fromisoformat(e["gameday"]), []).append(e)
    assignments = dict(existing)
    start = today if not assignments else today + timedelta(days=1)  # bootstrap includes today
    for n in range((today + timedelta(days=HORIZON_DAYS) - start).days + 1):
        d = start + timedelta(days=n)
        key = d.isoformat()
        if key in assignments:
            continue
        pool = [e for day, es in by_day.items() if d - timedelta(days=WINDOW_DAYS) <= day <= d - timedelta(days=1) for e in es]
        if not pool:
            pool = [e for day, es in by_day.items() if day <= d - timedelta(days=1) for e in es]
        if not pool:
            continue  # nothing played yet -- the client falls back to the default scenario
        recent = {assignments.get((d - timedelta(days=k)).isoformat()) for k in range(1, HORIZON_DAYS + 1)}
        fresh = [e for e in pool if e["id"] not in recent] or pool
        assignments[key] = fresh[stable_index(key, len(fresh))]["id"]
    return assignments


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", type=int, default=datetime.now(ET).year if datetime.now(ET).month >= 8 else datetime.now(ET).year - 1)
    args = ap.parse_args()

    existing = {}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            prev = json.load(f)
        if prev.get("season") == args.season:
            existing = prev.get("assignments", {})

    endings = find_endings(args.season)
    ids = {e["id"] for e in endings}
    kept = {k: v for k, v in existing.items() if v in ids}
    dropped = len(existing) - len(kept)
    if dropped:
        print(f"warning: {dropped} prior assignment(s) point at endings no longer in the data -- reassigned")
    today = datetime.now(ET).date()
    assignments = assign(endings, kept, today)

    doc = {
        # No timestamp: the file must be byte-identical when nothing changed, or the
        # daily refresh Action commits (and redeploys) every morning for nothing.
        "latestGameday": max((e["gameday"] for e in endings), default=None),
        "season": args.season,
        "rule": {"clockSeconds": [MIN_CLOCK, MAX_CLOCK], "scoreDiff": [-3, 0], "fieldPosition": [MIN_FP, MAX_FP], "down": 1},
        "endings": endings,
        "assignments": dict(sorted(assignments.items())),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, separators=(",", ":"))

    print(f"{len(endings)} qualifying endings in {args.season}; {len(assignments)} dates assigned -> {os.path.normpath(OUT)}")
    print(pd.DataFrame(endings)[["gameday", "week", "posteam", "defteam", "scoreDiff", "clockSeconds", "fieldPosition", "realResult", "teamWon"]].tail(12).to_string(index=False))
    print("-- next assignments --")
    for k in sorted(assignments)[-6:]:
        e = next(x for x in endings if x["id"] == assignments[k])
        print(f"  {k}: {e['posteam']} at {e['home'] if e['home'] != e['posteam'] else e['defteam']} wk{e['week']} down {-e['scoreDiff']} {e['clockSeconds']}s own {100 - e['fieldPosition']} -> {e['realResult']}")


if __name__ == "__main__":
    main()
