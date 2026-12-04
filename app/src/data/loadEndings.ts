import type { EndingsFile } from "../daily/endings";

let cached: Promise<EndingsFile | null> | null = null;

/** The real-endings table (see daily/endings.ts). Fails soft: a missing or
 * broken file resolves to null and the daily runs the classic scenario. */
export function loadEndings(): Promise<EndingsFile | null> {
  if (!cached) {
    cached = fetch("/data/endings.json")
      .then((res) => (res.ok ? (res.json() as Promise<EndingsFile>) : null))
      .catch(() => null);
  }
  return cached;
}
