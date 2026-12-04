import { useEffect, useState } from "react";
import { loadEndings } from "../data/loadEndings";
import { endingFor, type EndingsFile, type RealEnding } from "./endings";

/** The real ending behind a daily, for display. Null while loading, when the
 * date has no assignment, or when `challengeId` is null (free play). */
export function useDailyEnding(challengeId: string | null): RealEnding | null {
  const [file, setFile] = useState<EndingsFile | null>(null);
  useEffect(() => {
    if (!challengeId) return;
    let cancelled = false;
    loadEndings().then((f) => !cancelled && setFile(f));
    return () => {
      cancelled = true;
    };
  }, [challengeId]);
  return challengeId ? endingFor(file, challengeId) : null;
}
