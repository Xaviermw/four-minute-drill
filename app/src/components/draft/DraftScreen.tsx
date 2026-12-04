import { useEffect, useMemo, useRef, useState } from "react";
import { trackEvent } from "../../analytics/track";
import { useManifest } from "../../data/dataContext";
import { startDrive } from "../../data/startDrive";
import { dailyDraftRng, dailyDriveSeed, seedFromString } from "../../daily/dailyChallenge";
import { drawSlotOptions } from "../../draft/draftPool";
import { getPricing } from "../../draft/pricing";
import { capForChallenge } from "../../draft/capConfig";
import { makeRng } from "../../engine";
import { useGameDispatch } from "../../state/GameStateProvider";
import { useMode } from "../../state/ModeProvider";
import { isRookie, rookieGateChoice, setRookieGateChoice } from "../../state/rookie";
import { useGhost } from "../../share/GhostProvider";
import { RookieGate } from "./RookieGate";
import type { ManifestPlayerEntry, Position } from "../../types/player";
import type { DraftedRoster, RosterSlotKey } from "../../types/roster";
import { DailyDone } from "../../daily/DailyDone";
import { countDailyStart } from "../../daily/dailyState";
import { endingFor, momentLine, momentTitle, scenarioFromEnding } from "../../daily/endings";
import { useDailyEnding } from "../../daily/useDailyEnding";
import { loadEndings } from "../../data/loadEndings";
import { RosterSlotPicker } from "./RosterSlotPicker";
import { BudgetTracker, TeamPanel } from "./TeamPanel";
import "./draft.css";

const SLOTS: { key: RosterSlotKey; label: string; position: Position }[] = [
  { key: "qb", label: "Quarterback", position: "QB" },
  { key: "rb", label: "Running Back", position: "RB" },
  { key: "wr1", label: "Wide Receiver 1", position: "WR" },
  { key: "wr2", label: "Wide Receiver 2", position: "WR" },
  { key: "te", label: "Tight End", position: "TE" },
  { key: "k", label: "Kicker", position: "K" },
];

export function DraftScreen() {
  const { manifest, error } = useManifest();
  const dispatch = useGameDispatch();
  const { mode, challengeId, dailyRecord, setMode, syncDaily } = useMode();
  const [roster, setRoster] = useState<Partial<Record<RosterSlotKey, ManifestPlayerEntry>>>({});
  const [currentSlotIndex, setCurrentSlotIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showIntro, setShowIntro] = useState(() => {
    try {
      return !localStorage.getItem("fmd_seen_intro");
    } catch {
      return false;
    }
  });
  const isDaily = mode === "daily";
  // The real moment behind today's drill, for the header (null = classic situation).
  const ending = useDailyEnding(isDaily ? challengeId : null);
  // Snapshotted per mount: a rookie is drafting their no-stakes practice drive.
  const [rookie] = useState(isRookie);
  // First-visit gate: rookies choose practice vs. daily instead of being
  // silently defaulted. Once per session; asks again next visit if ungraduated.
  const [gateOpen, setGateOpen] = useState(() => rookie && rookieGateChoice() === null);
  // A fresh draft is a new lineup -- any ghost from a shared link no longer applies.
  const { ghost, setGhost } = useGhost();
  useEffect(() => {
    if (ghost) setGhost(null);
  }, [ghost, setGhost]);

  // Top of funnel: count each time the player is actually shown a draft to build
  // (not the DailyDone recap). Once per mount, guarded so re-renders don't repeat.
  const draftTracked = useRef(false);
  useEffect(() => {
    if (draftTracked.current || !manifest || (isDaily && dailyRecord)) return;
    draftTracked.current = true;
    trackEvent("draft_started", { mode, rookie });
  }, [manifest, isDaily, dailyRecord, mode, rookie]);

  function dismissIntro() {
    try {
      localStorage.setItem("fmd_seen_intro", "1");
    } catch {
      /* ignore */
    }
    setShowIntro(false);
  }
  // In daily mode the pool is seeded by the date so everyone gets the same
  // three options per slot; free play redraws randomly on each new draft. Only
  // priced ($1+) players are dealt -- $0 scrubs are reachable only via the gamble.
  const slotOptions = useMemo(
    () =>
      manifest
        ? drawSlotOptions(getPricing(manifest.players).dealablePlayers, isDaily ? dailyDraftRng(challengeId) : Math.random)
        : null,
    [manifest, isDaily, challengeId]
  );

  if (error) return <div className="screen">Failed to load player data: {error.message}</div>;
  if (!manifest || !slotOptions) return <div className="screen">Loading players...</div>;
  const loadedManifest = manifest;

  // One shot per day: if today's drill is already done, show the recap instead.
  if (isDaily && dailyRecord) return <DailyDone record={dailyRecord} />;

  const pricing = getPricing(loadedManifest.players);
  const { cap, label: capLabel } = capForChallenge(isDaily ? challengeId : null);
  const spent = SLOTS.reduce((sum, s) => {
    const p = roster[s.key];
    return sum + (p ? pricing.priceFor(p) : 0);
  }, 0);
  const budget = cap - spent;

  function pick(slot: RosterSlotKey, player: ManifestPlayerEntry) {
    // Advance immediately -- the draft should feel snappy. The deliberate
    // beat lives in the drive (the ball gliding in with the play result).
    setRoster((prev) => ({ ...prev, [slot]: player }));
    setCurrentSlotIndex((i) => i + 1);
  }

  // The $0 gamble: assign a random scrub of this position (seeded per
  // challenge+slot in daily so everyone who gambles gets the same guy).
  function pickScrub(slot: RosterSlotKey, position: Position) {
    const drafted = new Set(
      Object.values(roster)
        .filter((p): p is ManifestPlayerEntry => Boolean(p))
        .map((p) => p.gsisId)
    );
    const pool = pricing.scrubPool(position).filter((p) => !drafted.has(p.gsisId));
    if (pool.length === 0) return;
    trackEvent("scrub_taken", { mode, position });
    const roll = isDaily ? makeRng(seedFromString(`${challengeId}:scrub:${slot}`)).next() : Math.random();
    pick(slot, pool[Math.floor(roll * pool.length)]);
  }

  async function handleContinue() {
    // Last line of the one-shot gate: another tab may have banked today's drill
    // since this draft loaded (and its storage event may never have arrived).
    // Syncing flips this screen to the recap instead of starting a second daily.
    if (isDaily && syncDaily()) return;
    // Count every daily drive this device STARTS -- posted with the score, so we
    // can see whether anyone bails mid-drive and re-drafts. Measurement only.
    if (isDaily) countDailyStart(challengeId);
    const finalRoster = roster as DraftedRoster;
    setLoading(true);
    setLoadError(null);
    try {
      const seed = isDaily ? dailyDriveSeed(challengeId) : undefined;
      // The daily plays the real ending assigned to today (same for everyone);
      // read it here rather than from the display hook so a slow load can't
      // start the drive in the wrong situation.
      const todays = isDaily ? endingFor(await loadEndings(), challengeId) : null;
      const { scenario, session } = await startDrive(
        finalRoster,
        loadedManifest,
        seed,
        todays ? scenarioFromEnding(todays) : undefined
      );
      dispatch({ type: "DRIVE_STARTED", roster: finalRoster, scenario, session });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    }
  }

  const draftComplete = currentSlotIndex >= SLOTS.length;

  return (
    <div className="screen draft-screen">
      {gateOpen && (
        <RookieGate
          onPractice={() => {
            setRookieGateChoice("practice");
            trackEvent("rookie_gate", { choice: "practice" });
            setGateOpen(false);
          }}
          onSkip={() => {
            setRookieGateChoice("daily");
            trackEvent("rookie_gate", { choice: "skip" });
            setGateOpen(false);
            setMode("daily");
          }}
        />
      )}
      <header className="draft-header">
        <span className="eyebrow">
          {capLabel
            ? `${capLabel} · $${cap}`
            : isDaily
              ? ending
                ? `${momentTitle(ending)} · one shot`
                : "Today's Drill · one shot"
              : rookie
                ? "Rookie Drive · no stakes"
                : "Build your team"}
        </span>
        <h1>
          Who can you <span className="headline-accent">win</span> with?
        </h1>
        <p className="hint">
          {isDaily
            ? ending
              ? momentLine(ending, cap)
              : "Everyone gets the same board today."
            : "Fresh board every draft."}
        </p>
      </header>
      {showIntro && (
        <div className="coach-strip">
          <button type="button" className="coach-dismiss" onClick={dismissIntro} aria-label="Dismiss">
            ✕
          </button>
          <ul>
            <li>
              <strong>$25 cap</strong> for all six picks — studs cost more, scrubs are free.
            </li>
            <li>
              <strong>You call every play</strong> — run, pass, or kick.
            </li>
            <li>
              <strong>Daily = one shot</strong>, with a new drill at midnight ET.
            </li>
          </ul>
        </div>
      )}
      {/* Budget above the picker: the cap must be on screen while choosing
          (owner layout call) -- the drafted-team grid trails below. */}
      <BudgetTracker cap={cap} spent={spent} />
      {!draftComplete && (
        <div className="draft-slot-transition">
          <div className="draft-progress">
            <span className="draft-progress-label">On the clock</span>
            <span className="draft-progress-count">
              Pick {currentSlotIndex + 1} <span className="draft-progress-total">/ {SLOTS.length}</span>
            </span>
          </div>
          <RosterSlotPicker
            key={SLOTS[currentSlotIndex].key}
            label={SLOTS[currentSlotIndex].label}
            options={slotOptions[SLOTS[currentSlotIndex].key]}
            selected={null}
            large
            onPick={(player) => pick(SLOTS[currentSlotIndex].key, player)}
            priceFor={pricing.priceFor}
            budget={budget}
            onScrub={() => pickScrub(SLOTS[currentSlotIndex].key, SLOTS[currentSlotIndex].position)}
            positionLabel={SLOTS[currentSlotIndex].position}
          />
        </div>
      )}
      {draftComplete && (
        <div className="draft-recap">
          <p className="draft-recap-note">Your roster is set. Time to take the field.</p>
          {loadError && <p className="error">{loadError}</p>}
          <button type="button" className="cta-button" disabled={loading} onClick={handleContinue}>
            {loading ? "Loading…" : "Run the Drive →"}
          </button>
        </div>
      )}
      <TeamPanel slots={SLOTS} roster={roster} />
    </div>
  );
}
