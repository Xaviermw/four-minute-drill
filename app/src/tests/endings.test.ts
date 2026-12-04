import { describe, expect, it } from "vitest";
import { endingFor, momentLine, momentShort, momentTitle, scenarioFromEnding, verdictLine, type EndingsFile, type RealEnding } from "../daily/endings";

const bears: RealEnding = {
  id: "2026_13_CHI_GB_7",
  season: 2026,
  week: 13,
  gameday: "2026-11-29",
  posteam: "CHI",
  defteam: "GB",
  home: "GB",
  coach: "Ben Johnson",
  scoreDiff: -3,
  clockSeconds: 160,
  fieldPosition: 75,
  down: 1,
  distance: 10,
  realResult: "Punt",
  realScored: false,
  teamWon: false,
  finalScore: "CHI 21, GB 24",
};
const bills: RealEnding = { ...bears, id: "2026_13_BUF_MIA_9", posteam: "BUF", defteam: "MIA", home: "BUF", scoreDiff: -1, realResult: "Field goal", realScored: true, teamWon: true };

const file: EndingsFile = {
  generatedAt: "2026-12-04T09:00:00Z",
  season: 2026,
  endings: [bears, bills],
  assignments: { "2026-12-05": bears.id, "2026-12-06": bills.id, "2026-12-07": "gone" },
};

describe("real endings", () => {
  it("reads the date's assignment and nothing else", () => {
    expect(endingFor(file, "2026-12-05")?.id).toBe(bears.id);
    expect(endingFor(file, "2026-12-06")?.id).toBe(bills.id);
    expect(endingFor(file, "2026-12-08")).toBeNull(); // unassigned -> classic
    expect(endingFor(file, "2026-12-07")).toBeNull(); // assignment points nowhere -> classic
    expect(endingFor(null, "2026-12-05")).toBeNull();
  });

  it("maps an ending onto the engine's scenario", () => {
    expect(scenarioFromEnding(bears)).toEqual({ down: 1, distance: 10, fieldPosition: 75, clockSeconds: 160, scoreDiff: -3 });
  });

  it("writes the moment the way a fan would say it", () => {
    expect(momentTitle(bears)).toBe("Bears at Packers · Week 13");
    expect(momentTitle(bills)).toBe("Bills vs Dolphins · Week 13");
    expect(momentLine(bears)).toBe("Down 3, 2:40 left, ball on OWN 25. The Bears punted. Could your $25 roster have saved them?");
    expect(momentLine(bills, 15)).toBe("Down 1, 2:40 left, ball on OWN 25. The Bills kicked the field goal. Could your $15 roster have done it too?");
    expect(momentShort(bears)).toBe("Bears at Packers — down 3 with 2:40 left from OWN 25, and they punted.");
    const pickSix: RealEnding = { ...bears, realResult: "Opp touchdown" };
    expect(momentLine(pickSix)).toContain("The Bears turned it over.");
    const tied: RealEnding = { ...bears, scoreDiff: 0, realResult: "Turnover on downs" };
    expect(momentLine(tied)).toBe("Tied, 2:40 left, ball on OWN 25. The Bears turned it over on downs. Could your $25 roster have saved them?");
    expect(momentShort(tied)).toContain("— tied with 2:40 left");
  });

  it("judges the player's drive against the real one, never the real team", () => {
    expect(verdictLine(bears, true)).toBe("Saved the Bears — they couldn't");
    expect(verdictLine(bears, false)).toBe("Stalled, same as the Bears");
    expect(verdictLine(bills, true)).toBe("Scored, like the Bills did");
    expect(verdictLine(bills, false)).toBe("The Bills got it done; this drive didn't");
  });
});
