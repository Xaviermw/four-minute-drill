import { useEffect, useState } from "react";
import { useManifest } from "../data/dataContext";
import { useLeaderboardUI } from "../leaderboard/LeaderboardUI";
import { SubmitScorePanel } from "../leaderboard/SubmitScorePanel";
import { SharePanel } from "../share/SharePanel";
import { rosterFromIdList } from "../share/sharedLineup";
import { LINEUP_SLOT_ORDER } from "../share/lineupCode";
import { getPricing } from "../draft/pricing";
import { fetchDailyFieldSummary } from "../leaderboard/leaderboardApi";
import { useMode } from "../state/ModeProvider";
import { DailyStreakBadge } from "../components/result/StreakBanners";
import { SeasonStrip } from "../components/result/SeasonStrip";
import { FieldDraftPanel } from "../components/result/FieldDraftPanel";
import { DriveRecap } from "../components/result/DriveRecap";
import { PlayerCard } from "../components/draft/PlayerCard";
import { formatBallOn, formatClock } from "../utils/formatting";
import { formatChallengeDate, secondsUntilNextChallenge } from "./dailyChallenge";
import { dailyStreakDisplay } from "./dailyStreak";
import { momentTitle, scenarioFromEnding, verdictLine } from "./endings";
import { useDailyEnding } from "./useDailyEnding";
import type { DailyRecord } from "./dailyState";
import "../components/result/result.css";
import "./daily.css";

function formatCountdown(total: number): string {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

/** Shown when the player has already used today's one shot: their result, a
 * chance to share / submit if they haven't, and a countdown to the next drill. */
export function DailyDone({ record }: { record: DailyRecord }) {
  const { manifest } = useManifest();
  const { challengeId, setMode, markSubmitted } = useMode();
  const { open: openLeaderboard } = useLeaderboardUI();
  const [remaining, setRemaining] = useState(() => secondsUntilNextChallenge());
  const [field, setField] = useState<{ total: number; scored: number } | null>(null);
  // The real moment behind today's drill; the record carries its scenario from
  // 2026-12-04 on, older records derive it from the date's assignment.
  const ending = useDailyEnding(challengeId);
  const scenario = record.scenario ?? (ending ? scenarioFromEnding(ending) : undefined);

  useEffect(() => {
    const t = setInterval(() => setRemaining(secondsUntilNextChallenge()), 1000);
    return () => clearInterval(t);
  }, []);

  // How the rest of today's field did -- context for your own result.
  useEffect(() => {
    let cancelled = false;
    fetchDailyFieldSummary(challengeId)
      .then((f) => !cancelled && setField(f))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [challengeId]);

  const { driveLog } = record;
  const roster = manifest ? rosterFromIdList(record.rosterIds, manifest) : null;
  const streak = dailyStreakDisplay(challengeId, driveLog.won);
  const lastPlay = driveLog.plays[driveLog.plays.length - 1];
  const finalFieldPosition = lastPlay ? Math.max(0, lastPlay.fieldPosition - lastPlay.outcome.yards) : 50;
  const verdict = ending ? verdictLine(ending, driveLog.won) : null;

  return (
    <div className="screen result-screen">
      <div className={`result-hero ${driveLog.won ? "win" : "loss"}`}>
        <span className="eyebrow">Today's Drill · {ending ? momentTitle(ending) : formatChallengeDate(challengeId)}</span>
        <h1 className="result-headline">{driveLog.won ? "That's a wrap for today" : "Better luck tomorrow"}</h1>
        <p className="result-sub">{verdict ?? "You get one shot at the daily."}</p>
        <div className="result-score">
          <span className={`result-score-num ${driveLog.score > 0 ? "" : "zero"}`}>
            {driveLog.score > 0 ? `+${driveLog.score}` : "0"}
          </span>
          <span className="result-score-unit">points</span>
        </div>
      </div>

      <DailyStreakBadge days={streak.days} best={streak.best} state={streak.state} />
      <SeasonStrip challengeId={challengeId} refreshKey={0} onView={openLeaderboard} />
      {roster && (
        <FieldDraftPanel challengeId={challengeId} myIds={LINEUP_SLOT_ORDER.map((s) => roster[s].gsisId)} />
      )}

      <p className="daily-final-spot">
        {driveLog.won
          ? `Scored with ${formatClock(driveLog.clockSecondsRemaining)} on the clock`
          : `Your drive stalled at ${formatBallOn(finalFieldPosition)}${
              driveLog.score > 0 ? ` · +${driveLog.score} pts for the march` : ""
            }`}
      </p>

      {field && field.total >= 5 && (
        <p className="daily-field-line">
          Today's field: <strong>{field.total}</strong> drive{field.total === 1 ? "" : "s"} ·{" "}
          <strong>{Math.round((field.scored / field.total) * 100)}%</strong> scored
        </p>
      )}

      {roster ? (
        <>
          <div className="daily-lineup">
            {LINEUP_SLOT_ORDER.map((slot) => (
              <PlayerCard
                key={slot}
                player={roster[slot]}
                selected
                readOnly
                price={manifest ? getPricing(manifest.players).priceFor(roster[slot]) : undefined}
              />
            ))}
          </div>
          {!record.submitted && (
            <SubmitScorePanel
              driveLog={driveLog}
              roster={roster}
              onView={openLeaderboard}
              challengeId={challengeId}
              onSubmitted={markSubmitted}
            />
          )}
          <SharePanel driveLog={driveLog} roster={roster} scenario={scenario} verdict={verdict} />
        </>
      ) : (
        <p className="hint">This lineup can no longer be displayed.</p>
      )}

      <p className="daily-countdown">
        Next drill in <strong>{formatCountdown(remaining)}</strong>
      </p>

      <div className="daily-freeplay">
        <p className="daily-freeplay-hook">Daily's done — keep the streak going with unlimited drives.</p>
        <button type="button" className="cta-button daily-freeplay-cta" onClick={() => setMode("free")}>
          Play Free Mode →
        </button>
      </div>

      <div className="result-actions">
        <button type="button" className="ghost-button" onClick={openLeaderboard}>
          Today's Leaderboard
        </button>
      </div>

      <DriveRecap driveLog={driveLog} />
    </div>
  );
}
