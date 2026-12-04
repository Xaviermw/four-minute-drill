import { createDriveSession, type DriveSession } from "../engine";
import type { Manifest } from "../types/player";
import type { DraftedRoster, DraftedRosterData } from "../types/roster";
import type { DriveScenario } from "../types/scenario";
import { loadKicker } from "./loadKicker";
import { loadPlayer } from "./loadPlayer";

// The classic do-or-die situation: 4:00 left, own 20, down by 3. Free play
// always uses it; the daily uses a real ending from the week's games when one
// is assigned (daily/endings.ts) and falls back to this.
export const DEFAULT_SCENARIO: DriveScenario = {
  down: 1,
  distance: 10,
  fieldPosition: 80,
  clockSeconds: 240,
  scoreDiff: -3,
};

/**
 * Loads the full per-player datasets for a drafted roster (cached by gsisId,
 * so re-running this for the same roster -- e.g. "play again, same lineup"
 * -- doesn't re-fetch) and creates a fresh DriveSession against the given
 * scenario (default: the classic one) with a new random seed.
 */
export async function startDrive(
  roster: DraftedRoster,
  manifest: Manifest,
  seed?: number,
  scenario: DriveScenario = DEFAULT_SCENARIO
): Promise<{ scenario: DriveScenario; session: DriveSession; seed: number }> {
  const [qb, rb, wr1, wr2, te, k] = await Promise.all([
    loadPlayer(roster.qb.gsisId),
    loadPlayer(roster.rb.gsisId),
    loadPlayer(roster.wr1.gsisId),
    loadPlayer(roster.wr2.gsisId),
    loadPlayer(roster.te.gsisId),
    loadKicker(roster.k.gsisId),
  ]);
  const rosterData: DraftedRosterData = { qb, rb, wr1, wr2, te, k };
  const resolvedSeed = seed ?? Math.floor(Math.random() * 2 ** 31);
  const session = createDriveSession(
    rosterData,
    scenario,
    manifest.leagueAverageRates,
    manifest.leagueAverageKickerRates,
    resolvedSeed
  );
  return { scenario, session, seed: resolvedSeed };
}
