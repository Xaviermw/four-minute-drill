# Leaderboard setup (Supabase)

The global leaderboard is **optional**. With no Supabase env vars the app runs
exactly as before — all leaderboard UI simply hides itself (`isLeaderboardEnabled`
is `false`). Follow this once to turn it on.

## 1. Create a project

1. Sign up at <https://supabase.com> (free tier is plenty).
2. Create a new project. Note its **Project URL** and **anon public** API key
   (Project Settings → API). The anon key is safe to ship in the client bundle
   **as long as RLS is enabled** (step 3). Never put the `service_role` key in
   client env.

## 2. Create the `scores` table

Open the SQL editor and run:

```sql
create table public.scores (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  score int not null,
  outcome text not null,
  team_ovr int not null,
  time_remaining int not null default 0,  -- clock (s) left when they scored
  final_field_position int not null default 100,  -- yards to end zone at drive's end (0 = scored)
  spend int,               -- cap-draft team salary (null on pre-cap legacy rows)
  challenge_date text,     -- Daily Challenge date (UTC), or null for free play
  roster jsonb not null,   -- array of { gsisId, name, position, rating }
  seed bigint not null,
  choices jsonb not null   -- ordered [{ call: {...}, tempoSeconds? }]
);
create index scores_daily_idx on public.scores (challenge_date, score desc);
create index scores_daily_drive_idx on public.scores (challenge_date, final_field_position asc);

create index scores_score_idx on public.scores (score desc);
```

`seed` + `choices` + `roster` make every entry deterministically replayable by
the engine, so scores are auditable even though a static client can't fully
prevent a forged submission.

## 3. Enable Row-Level Security + policies

The app signs each player in as a Supabase **anonymous user** (no email/password
— invisible to the player) so every score is owned by a stable `user_id`. That
enables "your scores" highlighting and keeps submissions tied to an identity.

```sql
alter table public.scores enable row level security;

-- Own each row by the (anonymous) auth user who inserted it.
alter table public.scores add column if not exists user_id uuid default auth.uid();

-- Anyone may read the leaderboard.
create policy "scores are public"
  on public.scores for select
  using (true);

-- Severe-name filter, mirrored from src/leaderboard/nameFilter.ts: normalize
-- (lowercase, fold leetspeak, strip non-letters) then reject severe terms.
-- Deliberately excludes terms that occur inside innocent names (Scunthorpe).
create or replace function public.name_ok(p_name text)
returns boolean language sql immutable as $$
  select regexp_replace(
           translate(lower(coalesce(p_name, '')), '013457$@!', 'oieastsai'),
           '[^a-z]', '', 'g'
         ) !~ '(nigger|nigga|faggot|chink|kike|retard|nazi|hitler|fuck|shit)'
$$;
grant execute on function public.name_ok(text) to anon, authenticated;

-- Only a signed-in (incl. anonymous) session may insert, its row must be
-- owned by that user, and the payload must be well-formed within sane bounds.
create policy "authed can submit bounded scores"
  on public.scores for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and score >= 0 and score <= 1000
    and final_field_position >= 0 and final_field_position <= 100
    and (spend is null or (spend >= 0 and spend <= 100))
    and char_length(name) between 1 and 20
    and public.name_ok(name)
    and jsonb_typeof(roster) = 'array'
    and jsonb_array_length(roster) = 6
  );
```

`spend` is the cap-draft team salary (of the $25 cap). Null on legacy rows
submitted before the cap; the board renders those with the old payout chip.

The Daily accepts **every completed drive** (a loss submits score 0), so
`final_field_position` powers a "Longest drives" board and a percentile — a
scoreless-but-deep drive still has something to show. Free play still only takes
winning scores.

There is intentionally **no** update/delete policy, so entries are append-only.

### Enable anonymous sign-ins

In the dashboard: **Authentication → Sign In / Providers → Anonymous sign-ins → Enable**.
Without this, submitting a score fails with "Anonymous sign-ins are disabled".

### Win-streak leaderboard

A second leaderboard ranks the points banked across a run of consecutive
winning drives (a loss resets the run). One row per user, updated after every
drive by an atomic server function so the aggregation can't race.

```sql
create table public.streaks (
  user_id uuid primary key default auth.uid(),
  name text not null default 'Anonymous',
  current_points int not null default 0,
  current_wins int not null default 0,
  best_points int not null default 0,
  best_wins int not null default 0,
  updated_at timestamptz not null default now()
);
create index streaks_best_idx on public.streaks (best_points desc);

alter table public.streaks enable row level security;
create policy "streaks are public" on public.streaks for select using (true);
create policy "own streak insert" on public.streaks for insert
  to authenticated with check (auth.uid() = user_id);
create policy "own streak update" on public.streaks for update
  to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Atomic per-drive update: a win extends the run and banks points, anything
-- else resets it; best_* tracks the high-water run. Points are clamped as a
-- light anti-cheat bound.
create or replace function public.record_drive(p_won boolean, p_points int, p_name text)
returns void language plpgsql security invoker as $$
declare
  pts int := greatest(0, least(coalesce(p_points, 0), 2000));
  nm  text := left(nullif(trim(coalesce(p_name, '')), ''), 20);
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if nm is not null and not public.name_ok(nm) then
    nm := null;  -- keep prior/Anonymous rather than failing the streak update
  end if;
  insert into public.streaks (user_id, name, current_points, current_wins, best_points, best_wins)
  values (
    auth.uid(), coalesce(nm, 'Anonymous'),
    case when p_won then pts else 0 end, case when p_won then 1 else 0 end,
    case when p_won then pts else 0 end, case when p_won then 1 else 0 end
  )
  on conflict (user_id) do update set
    current_points = case when p_won then public.streaks.current_points + pts else 0 end,
    current_wins   = case when p_won then public.streaks.current_wins + 1 else 0 end,
    best_points = greatest(public.streaks.best_points,
                    case when p_won then public.streaks.current_points + pts else 0 end),
    best_wins = case when p_won and (public.streaks.current_points + pts) > public.streaks.best_points
                     then public.streaks.current_wins + 1 else public.streaks.best_wins end,
    name = coalesce(nm, public.streaks.name),
    updated_at = now();
end;
$$;
grant execute on function public.record_drive(boolean, int, text) to authenticated;
```

> **Note:** migration `007_record_drive_returns.sql` later changes `record_drive`
> to **return the updated streak as json** (so the result screen can show
> "you're on an N-win streak"). Use that version — it's otherwise identical.
> The Wordle-style *daily* streak is tracked device-locally (no table).

## 4. Point the app at it

Create `app/.env.local` (gitignored — `*.local`):

```
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR-ANON-PUBLIC-KEY
```

Restart `npm run dev`. The leaderboard button appears in the header and the
submit panel appears on a winning result. Set the same two vars in your deploy
host's environment for production.

See `.env.local.example` for the template.
## 5. Free-tier auto-pause (leaderboard suddenly dead?)

Free Supabase projects **pause after ~7 idle days**. A paused project's DNS is
removed entirely, so every client call fails with `ERR_NAME_NOT_RESOLVED` and
the leaderboard modal shows its "unreachable right now" line. The game itself
keeps working — scores just can't load or submit.

**To revive**: supabase.com dashboard → this project → **Restore project**.
Takes a minute or two; all data is preserved. (Projects paused more than ~90
days can be deleted, so don't sit on it.)

**Prevention**: the `daily-bot` GitHub Action pings the REST API once a day
("Keep Supabase awake" step), which counts as activity and prevents the pause.
The step also fails the workflow when Supabase is unreachable, so GitHub
emails you the day the backend goes dark instead of a player finding out
first. It scrapes the project URL + publishable key from the live site bundle
(both public by design) — no secrets needed.

## 6. Source attribution (migration 010)

`scores.source` and `streaks.source` carry the player's first-touch
`utm_source` ("reddit", "meta", null = organic), captured client-side on
first visit and sticky thereafter. `record_drive` gained `p_source` (the old
3-arg signature was dropped -- defaulted params overload, they don't
replace). The streak row keeps its FIRST source forever. Cohort question it
answers: `select source, count(*), avg(best_wins) from streaks group by 1`.

## 7. Season Score (migration 011)

`season_totals` is a read-only view: per user, the sum of their daily score
per day within the season window (constants in the view: 2026-09-10 ..
2027-01-05 -- update both the view and `SEASON_START/END` in
leaderboardApi.ts together for a new season), days played, latest name.
Losses count their marginal points. Public select via security_invoker.

**One entry per device per day (migration 015).** Every daily surface --
today's board, rank, field summary, pick rates, the season table, the recap
bot -- reads `daily_entries`, which keeps each device's FIRST daily post of
the day. A second post (a stale tab could make one before the Sep 11 client
fix) stays in `scores` but counts nowhere. The view's `*` is fixed when it is
created: after adding a column to `scores`, re-run its `create or replace
view` or daily surfaces won't see the column.

**Attempt counting (migration 016).** `scores.daily_attempt` records which
daily drive of the day the device was posting (1 = its first; null = free
play, a pre-2026-09-12 client, or unusable storage). The one-shot rule counts
FINISHED drives, so bailing mid-drive re-opens the draft -- deliberately left
open (owner, 2026-09-12); this measures how often that becomes a second
posted attempt. Client-reported: a metric, never an enforcement input.

## 8. Opening-day reminders (migration 013)

`reminders` holds emails typed into the pre-season countdown strip. It is
WRITE-ONLY from the client (insert policy; select/update/delete revoked from
anon/authenticated) -- addresses are never readable with the publishable key.
The contract shown to players: ONE email on opening day, nothing else.

**Sending (Sep 9 evening or Sep 10 morning ET, owner):** pull the list via
the pooler, BCC from the brand Gmail (well under Gmail's daily cap):

```
psql "<pooler conn string>" -At -c "select string_agg(email, ', ') from reminders;"
```

Subject/body suggestion lives in docs/launch-kit.md (one email: the season
starts today, every daily counts, link). After sending, delete the rows --
that's the promise: `delete from reminders;`

## 9. Weekly winners (migration 017)

`weekly_totals` is a read-only view: per (player, NFL week) inside the season
window, the sum of each day's first post (`daily_entries`), days played, total
cap spend and latest name. Weeks run Thursday to Wednesday from opening night;
`week_start` is the Thursday as an ISO date -- lockstep with `weekStartFor()`
in `app/src/daily/season.ts`. `weekly_winners` is the #1 named row of each
week (points, then lower total spend, then earliest); the client hides the
week in progress. Coach Bot's `weekly` mode (Thursday cron) reads
`weekly_totals` for the week that just ended. In the app the "This Week" tab
replaced the all-time free-play tab (owner call 2026-09-16).

## 10. Integrity hardening (migration 018)

Everything below is enforced in the database, because the publishable key lets
anyone talk to the REST API directly:

- `scores.challenge_date` must be a real ISO date (`is_iso_date`, check
  constraint) -- `weekly_totals` casts it, and one malformed row used to break
  that view for everyone.
- A daily post must be for the current Eastern date
  (`challenge_date_is_current`, with a 3-hour look-back for drives that cross
  midnight). No backdating into the season or weekly tables. A device whose
  clock is a day off can still play but its daily post is refused.
- `score <= 200`, the cap-era maximum (TD 100 x clutch 2.0).
- `streaks` has NO client write access: the 004 insert/update policies are
  dropped and the grants revoked. `record_drive` is `security definer` and is
  the only writer; it clamps each drive to 200 and applies `name_ok`.

**The insert policy on `scores` as of 018** (sections above show earlier
versions; recreate it from the migration file, never from this document's older
snippets).

Still client-reported after 018: a forged post of up to 200 on today's daily.
Closing that needs a server-side replay of `(roster, seed, choices)`. Coach Bot
refuses to announce totals above `days_played * 200` and strips `@ # / :` and
link-forming dots from names it posts.

After applying, run the audit query at the bottom of the migration to find
streak rows written through the old hole.
