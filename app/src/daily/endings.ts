import type { DriveScenario } from "../types/scenario";
import { formatBallOn, formatClock } from "../utils/formatting";
import { teamColors } from "../utils/teamColors";

/**
 * The daily as a real moment (docs/outreach-plan.md, Step 0 #2): "Bears at
 * Packers, Week 13 -- down 3 with 2:40 left from your own 25. They punted.
 * Could your $25 roster have saved them?"
 *
 * `public/data/endings.json` is written by data-pipeline/src/build_real_endings.py:
 * every qualifying real drive start this season, plus a DATE -> ending table.
 * The client only READS the table -- it never picks -- so everyone gets the
 * same situation for a date no matter when the file last refreshed, and a
 * date is never reassigned once written. Shared by the app and Coach Bot, so
 * this module stays free of browser and Vite imports.
 *
 * Only tied or 1-3 down qualifies: the engine counts a made field goal as a
 * win, which is only honest when a kick ties or wins.
 */
export interface RealEnding {
  id: string;
  season: number;
  week: number;
  /** Calendar date the game was played, YYYY-MM-DD. */
  gameday: string;
  posteam: string;
  defteam: string;
  home: string;
  coach: string;
  scoreDiff: number;
  clockSeconds: number;
  /** yardline_100: distance to the opponent's goal line. */
  fieldPosition: number;
  down: number;
  distance: number;
  /** nflverse fixed_drive_result: "Touchdown", "Field goal", "Punt", "Turnover", ... */
  realResult: string;
  realScored: boolean;
  teamWon: boolean;
  finalScore: string;
}

export interface EndingsFile {
  /** Most recent game day in the data (no build timestamp: an unchanged file
   * must stay byte-identical so the daily refresh only commits real changes). */
  latestGameday?: string | null;
  season: number;
  endings: RealEnding[];
  /** challenge id (ET date) -> ending id */
  assignments: Record<string, string>;
}

/** The real ending assigned to a daily, or null (no file, no assignment,
 * or an id the file no longer carries) -- callers fall back to the default
 * scenario and the classic copy. */
export function endingFor(file: EndingsFile | null | undefined, challengeId: string): RealEnding | null {
  const id = file?.assignments?.[challengeId];
  if (!id) return null;
  return file!.endings.find((e) => e.id === id) ?? null;
}

export function scenarioFromEnding(e: RealEnding): DriveScenario {
  return { down: e.down, distance: e.distance, fieldPosition: e.fieldPosition, clockSeconds: e.clockSeconds, scoreDiff: e.scoreDiff };
}

const nick = (abbr: string) => teamColors(abbr).name || abbr;

/** "Bears at Packers · Week 13" */
export function momentTitle(e: RealEnding): string {
  return `${nick(e.posteam)} ${e.posteam === e.home ? "vs" : "at"} ${nick(e.defteam)} · Week ${e.week}`;
}

/** What the real offense did with the same drive, as a past-tense verb phrase. */
function realVerb(e: RealEnding): string {
  if (e.realScored) return e.realResult === "Touchdown" ? "scored a touchdown" : "kicked the field goal";
  switch (e.realResult) {
    case "Punt":
      return "punted";
    case "Turnover":
    case "Opp touchdown": // nflverse's label for a turnover returned for a score
      return "turned it over";
    case "Turnover on downs":
      return "turned it over on downs";
    case "Missed field goal":
      return "missed the kick";
    case "End of half":
    case "End of game":
      return "ran out of time";
    default:
      return "came up empty";
  }
}

/** The situation in one breath, for the draft header and Coach Bot:
 * "Down 3, 2:40 left, ball on OWN 25. The Bears punted. Could your $25 roster have saved them?" */
export function momentLine(e: RealEnding, cap = 25): string {
  const ask = e.realScored ? "done it too" : "saved them";
  const score = e.scoreDiff === 0 ? "Tied" : `Down ${-e.scoreDiff}`;
  return `${score}, ${formatClock(e.clockSeconds)} left, ball on ${formatBallOn(e.fieldPosition)}. The ${nick(e.posteam)} ${realVerb(e)}. Could your $${cap} roster have ${ask}?`;
}

/** Shorter, for a post: "Bears at Packers — down 3 with 2:40 left from OWN 25, and they punted." */
export function momentShort(e: RealEnding): string {
  const score = e.scoreDiff === 0 ? "tied" : `down ${-e.scoreDiff}`;
  return `${nick(e.posteam)} ${e.posteam === e.home ? "vs" : "at"} ${nick(e.defteam)} — ${score} with ${formatClock(e.clockSeconds)} left from ${formatBallOn(e.fieldPosition)}, and they ${realVerb(e)}.`;
}

/** The card's verdict line: the player's drive against the real one. Framed
 * on the player's own result -- never a dig at the real team or coach. */
export function verdictLine(e: RealEnding, won: boolean): string {
  const n = nick(e.posteam);
  if (won) return e.realScored ? `Scored, like the ${n} did` : `Saved the ${n} — they couldn't`;
  return e.realScored ? `The ${n} got it done; this drive didn't` : `Stalled, same as the ${n}`;
}
