import type { DraftedRoster } from "../types/roster";
import type { DriveScenario } from "../types/scenario";
import { finalFieldPosition, type DriveLog } from "../types/simResult";
import { CAP } from "../draft/pricing";
import { formatBallOn, formatClock } from "../utils/formatting";
import { encodeGhostParam, encodeScenarioParam } from "./ghost";
import { encodeLineup } from "./lineupCode";

/** Short outcome label for the share blurb (distinct from the on-screen copy). */
const OUTCOME_LABEL: Record<string, string> = {
  WIN_TOUCHDOWN: "🟢 Touchdown",
  WIN_FIELD_GOAL: "🟢 Field goal",
  LOSS_TURNOVER: "🔴 Turnover",
  LOSS_TURNOVER_ON_DOWNS: "🔴 Turnover on downs",
  LOSS_CLOCK_EXPIRED: "🔴 Time expired",
  LOSS_MISSED_FIELD_GOAL: "🔴 Missed FG",
};

export function outcomeLabel(endReason: string): string {
  return OUTCOME_LABEL[endReason] ?? endReason;
}

/**
 * The lines that make a card about the PERSON, not just the drive (the
 * Two-Minute Drill lesson, docs/outreach-plan.md): a daily number so it reads
 * as a ritual, where the score stands, whose play-calling it resembled, and
 * how it went against the real team. Every field is optional -- free play
 * and offline cards simply omit them. `scenario` rides on the link so the
 * receiver races the ghost in the same spot.
 */
export interface ShareExtras {
  /** Season daily number, "#41". */
  dayNumber?: number | null;
  /** "Better than 74% of today's field" (or this season's drives). */
  percentile?: { pct: number; scope: "today" | "season" } | null;
  /** "Called it like Dan Campbell". */
  coach?: string | null;
  /** "Saved the Bears — they couldn't". */
  verdict?: string | null;
  /** The situation the drive was played in (default when omitted). */
  scenario?: DriveScenario | null;
}

/**
 * Builds the `?team=` share URL for a roster against the current page origin.
 * When a drive log (and optionally the sharer's name) is provided, the link
 * also carries the ghost -- the exact (seed, choices) of that drive -- so the
 * receiver races it. Returns null when the lineup can't be encoded (no
 * shareable link, but text can still be copied). `origin` is injectable for tests.
 */
export function buildShareUrl(
  roster: DraftedRoster,
  origin: string = typeof window !== "undefined" ? window.location.origin + window.location.pathname : "",
  driveLog?: DriveLog,
  sharerName?: string,
  spend?: number,
  extras: ShareExtras = {}
): string | null {
  const token = encodeLineup(roster);
  if (token === null) return null;
  const base = origin.replace(/[?#].*$/, "").replace(/\/$/, "");
  let url = `${base}/?team=${token}`;
  const ghost = driveLog ? encodeGhostParam(driveLog) : null;
  if (driveLog && ghost) {
    url += `&g=${ghost}`;
    const sc = extras.scenario ? encodeScenarioParam(extras.scenario) : null;
    if (sc) url += `&sc=${sc}`;
    const name = sharerName?.trim().slice(0, 20);
    if (name) url += `&by=${encodeURIComponent(name)}`;
    // Extra crumbs for the OG-image edge function (rendered without a replay);
    // ghost parsing ignores unknown params, so these are wire-compatible.
    const code = buildDriveCode(driveLog);
    if (code) url += `&r=${code}`;
    if (spend !== undefined) url += `&sp=${spend}`;
    if (extras.dayNumber) url += `&d=${extras.dayNumber}`;
    if (extras.percentile && extras.percentile.pct >= MIN_BRAG_PCT) url += `&p=${extras.percentile.pct}`;
    if (extras.coach) url += `&c=${encodeURIComponent(extras.coach)}`;
    if (extras.verdict) url += `&v=${encodeURIComponent(extras.verdict)}`;
  }
  return url;
}

/**
 * A Wordle-style emoji grid of the drive: one square per offensive snap, colored
 * by the yards gained, capped off by a marker for how it ended. Kicks/spikes are
 * folded into the terminal marker rather than shown as snaps.
 *
 *   🟩 15+ yds   🟨 4-14   ⬜ 1-3   🟥 stuffed   🏈 TD   ❌ turnover
 *   terminal: 🎯 FG good · 🚫 FG missed · 🛑 turnover on downs · 🏁 clock
 */
export function buildDriveGrid(driveLog: DriveLog): string {
  const squares: string[] = [];
  for (const p of driveLog.plays) {
    if (p.role === "kicker" || p.role === "special") continue; // kicks/spikes -> terminal marker
    if (p.outcome.isTouchdown) squares.push("🏈");
    else if (p.outcome.isTurnover) squares.push("❌");
    else if (p.outcome.yards >= 15) squares.push("🟩");
    else if (p.outcome.yards >= 4) squares.push("🟨");
    else if (p.outcome.yards >= 1) squares.push("⬜");
    else squares.push("🟥");
  }
  const terminal: Partial<Record<string, string>> = {
    WIN_FIELD_GOAL: "🎯",
    LOSS_MISSED_FIELD_GOAL: "🚫",
    LOSS_TURNOVER_ON_DOWNS: "🛑",
    LOSS_CLOCK_EXPIRED: "🏁",
  };
  const marker = terminal[driveLog.endReason];
  if (marker) squares.push(marker);
  return squares.join("");
}

/**
 * URL-safe letter form of the drive grid, carried on share links (`r=`) so the
 * OG-image edge function can render the squares without replaying the drive:
 *   t TD · x turnover · g 15+ · y 4-14 · w 1-3 · r stuffed
 *   terminal: F FG good · m FG missed · d downs · c clock
 * Same walk as buildDriveGrid -- keep the two in lockstep.
 */
export function buildDriveCode(driveLog: DriveLog): string {
  const letters: string[] = [];
  for (const p of driveLog.plays) {
    if (p.role === "kicker" || p.role === "special") continue;
    if (p.outcome.isTouchdown) letters.push("t");
    else if (p.outcome.isTurnover) letters.push("x");
    else if (p.outcome.yards >= 15) letters.push("g");
    else if (p.outcome.yards >= 4) letters.push("y");
    else if (p.outcome.yards >= 1) letters.push("w");
    else letters.push("r");
  }
  const terminal: Partial<Record<string, string>> = {
    WIN_FIELD_GOAL: "F",
    LOSS_MISSED_FIELD_GOAL: "m",
    LOSS_TURNOVER_ON_DOWNS: "d",
    LOSS_CLOCK_EXPIRED: "c",
  };
  const marker = terminal[driveLog.endReason];
  if (marker) letters.push(marker);
  return letters.join("");
}

/** Generational suffixes are not surnames -- "Odell Beckham Jr." is a
 * Beckham (owner-caught a chip reading just "Jr."). */
const NAME_SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;

/** Name split into [first, ..., last] with suffixes dropped. Always >= 1 part. */
export function nameParts(displayName: string): string[] {
  const parts = displayName.trim().split(/\s+/);
  while (parts.length > 1 && NAME_SUFFIX.test(parts[parts.length - 1])) parts.pop();
  return parts;
}

/** First initial + last name, e.g. "Lamar Jackson" -> "L.Jackson". */
function shortName(displayName: string): string {
  const parts = nameParts(displayName);
  if (parts.length < 2) return displayName;
  const last = parts[parts.length - 1];
  return `${parts[0][0]}.${last}`;
}

/** Below this, the standing line stays off the card: "Better than 2%" is a
 * self-own nobody posts, and the score line already tells the truth. */
export const MIN_BRAG_PCT = 10;

/** How the drive ended, with the detail that makes it a sentence: the clock
 * on a score, the spot on a stall. */
function outcomeDetail(driveLog: DriveLog): string {
  if (driveLog.won) return ` with ${formatClock(driveLog.clockSecondsRemaining)} left`;
  if (driveLog.plays.length === 0) return "";
  const spot = finalFieldPosition(driveLog);
  return spot > 0 ? ` at ${formatBallOn(spot)}` : "";
}

/**
 * Wordle/82-0-style shareable summary: a headline with the score, the outcome
 * and cap spend, the identity lines, the drive grid, the six-player lineup, and
 * (when encodable) a race-my-drive link carrying the ghost. `spend` is the
 * team's total salary; when omitted the cap line is dropped. Pass `url: null`
 * to omit the link.
 */
export function buildShareText(
  driveLog: DriveLog,
  roster: DraftedRoster,
  spend?: number,
  url: string | null | undefined = undefined,
  cap = CAP,
  sharerName?: string,
  extras: ShareExtras = {}
): string {
  if (url === undefined) url = buildShareUrl(roster, undefined, driveLog, sharerName, spend, extras);
  const scoreLine = driveLog.score > 0 ? `${driveLog.score} pts` : "no score";
  const grid = buildDriveGrid(driveLog);
  const title = extras.dayNumber ? `Four Minute Drill #${extras.dayNumber}` : "Four Minute Drill";
  const lines = [`🏈 ${title} — ${scoreLine}`];
  const outcome = `${outcomeLabel(driveLog.endReason)}${outcomeDetail(driveLog)}`;
  if (spend !== undefined) {
    lines.push(`${outcome} · built for $${spend} of $${cap}`);
    if (spend < cap) lines.push(`💰 $${cap - spend} under the cap`);
  } else {
    lines.push(outcome);
  }
  if (extras.percentile && extras.percentile.pct >= MIN_BRAG_PCT) {
    const { pct, scope } = extras.percentile;
    lines.push(`Better than ${pct}% of ${scope === "today" ? "today's field" : "this season's drives"}`);
  }
  if (extras.coach) lines.push(`Called it like ${extras.coach}`);
  if (extras.verdict) lines.push(extras.verdict);
  if (grid) lines.push(grid);
  lines.push(
    `QB ${shortName(roster.qb.displayName)}  RB ${shortName(roster.rb.displayName)}  WR ${shortName(
      roster.wr1.displayName
    )}`,
    `WR ${shortName(roster.wr2.displayName)}  TE ${shortName(roster.te.displayName)}  K ${shortName(
      roster.k.displayName
    )}`
  );
  if (url) lines.push(`${url.includes("&g=") ? "race my drive" : "beat it"} ▶ ${url}`);
  return lines.join("\n");
}
