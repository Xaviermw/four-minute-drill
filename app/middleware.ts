/**
 * Edge middleware: shared-drive links (?g=...) get per-link OG meta so the
 * unfurl shows the sharer's actual scoreline (via /api/og) instead of the
 * generic banner. Crawlers don't run JS, so this is the only place the SPA
 * can vary its meta per URL. Fails open: any error serves the static page
 * exactly as before -- share links must never break on OG polish.
 */

import { isNameAllowed } from "./src/leaderboard/nameFilter";

export const config = { matcher: "/" };

/** URL text bound for the unfurl title: dropped when it trips the leaderboard
 * name filter (anyone can type a share URL). Mirrors `clean` in api/og.ts. */
const allowed = (v: string | null, max: number): string => {
  const text = (v ?? "").slice(0, max);
  return text && isNameAllowed(text) ? text : "";
};

export default async function middleware(req: Request): Promise<Response | undefined> {
  try {
    const url = new URL(req.url);
    const ghost = url.searchParams.get("g");
    if (!ghost) return undefined; // plain visit: static page untouched

    // Score rides inside the ghost param (v1.<seed36>.<score36>....).
    const parts = ghost.split(".");
    const score = parts.length >= 3 ? String(parseInt(parts[2], 36)) : "";
    const og = new URL("/api/og", url.origin);
    if (score && score !== "NaN") og.searchParams.set("s", score);
    // Crumbs the share URL carries for the image: grid code, name, spend, and
    // the identity lines (day, standing, coach, verdict).
    for (const key of ["r", "by", "sp", "d", "p", "c", "v"] as const) {
      const v = url.searchParams.get(key);
      if (v) og.searchParams.set(key, v);
    }

    const html = await fetch(new URL("/index.html", url.origin)).then((r) => r.text());
    const by = allowed(url.searchParams.get("by"), 20);
    const verdict = allowed(url.searchParams.get("v"), 60);
    const title = verdict
      ? `${by ? `${by}: ` : ""}${verdict} — Four Minute Drill`
      : by
        ? `Beat ${by}'s drive — Four Minute Drill`
        : "Beat this drive — Four Minute Drill";
    const out = html
      .replaceAll("https://www.fourminutedrill.com/og.png", og.toString())
      .replaceAll(`content="Four Minute Drill"`, `content="${title.replaceAll('"', "")}"`);
    return new Response(out, { headers: { "content-type": "text/html; charset=utf-8" } });
  } catch {
    return undefined; // fail open
  }
}
