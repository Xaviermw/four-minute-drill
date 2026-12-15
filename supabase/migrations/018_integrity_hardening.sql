-- Leaderboard integrity hardening (code review, 2026-12-15). Four holes, all
-- reachable by anyone holding the publishable key:
--
--   1. challenge_date was free text. weekly_totals (017) casts it ::date, so a
--      single row dated '2026-12-99' made the This Week tab and Coach Bot's
--      weekly read throw for everyone.
--   2. Nothing tied a daily post to TODAY: one user could post a score for
--      every past day of the season (or a future one) and take the season and
--      weekly tables.
--   3. The score bound was 1000; the cap-era maximum is 200 (TD 100 x clutch
--      2.0 -- scoring.ts / driveSimulator.ts). A scoreless drive tops out ~50.
--   4. streaks kept its 004 "own streak insert/update" policies, so a user
--      could PATCH their own row to any best_points and any name, bypassing
--      name_ok (which only ran inside record_drive).
--
-- Scores are still CLIENT-REPORTED after this: a forger can post up to 200 on
-- today's daily. Closing that needs a server-side replay of (roster, seed,
-- choices) -- not built yet.

-- ---- 1. challenge_date must be a real ISO date ------------------------------

create or replace function public.is_iso_date(p text)
returns boolean language plpgsql immutable as $$
begin
  return p ~ '^\d{4}-\d{2}-\d{2}$' and to_char(p::date, 'YYYY-MM-DD') = p;
exception when others then
  return false;
end;
$$;

-- NOT VALID first so new rows are protected even if an old row is malformed;
-- the VALIDATE below then fails loudly in that case. If it does, find the rows
-- with:  select id, challenge_date from scores
--        where challenge_date is not null and not is_iso_date(challenge_date);
-- delete them, and re-run the validate line.
alter table public.scores
  add constraint scores_challenge_date_iso
  check (challenge_date is null or public.is_iso_date(challenge_date)) not valid;
alter table public.scores validate constraint scores_challenge_date_iso;

-- ---- 2 + 3. Daily posts are for today (ET); scores fit the cap era ---------

-- A daily post must carry the current Eastern date -- the same "today" as
-- todaysChallengeId() in app/src/daily/dailyChallenge.ts. The 3-hour look-back
-- lets a drive that started before midnight ET still post after it.
create or replace function public.challenge_date_is_current(p text)
returns boolean language sql stable as $$
  select p in (
    to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD'),
    to_char((now() - interval '3 hours') at time zone 'America/New_York', 'YYYY-MM-DD')
  )
$$;
grant execute on function public.is_iso_date(text), public.challenge_date_is_current(text) to anon, authenticated;

-- Recreated in full: the 005 name filter and the 008/009 bounds silently
-- regress if any line is dropped here.
drop policy "authed can submit bounded scores" on public.scores;

create policy "authed can submit bounded scores"
  on public.scores for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and score >= 0 and score <= 200
    and (challenge_date is null or public.challenge_date_is_current(challenge_date))
    and final_field_position >= 0 and final_field_position <= 100
    and (spend is null or (spend >= 0 and spend <= 100))
    and char_length(name) between 1 and 20
    and public.name_ok(name)
    and jsonb_typeof(roster) = 'array'
    and jsonb_array_length(roster) = 6
  );

-- ---- 4. streaks: written only by record_drive ------------------------------

-- record_drive becomes SECURITY DEFINER (it still keys every write on
-- auth.uid()), so the client roles no longer need -- or get -- any direct
-- write access to the table. Same signature and return type as 010; the
-- per-drive clamp drops from 2000 to the real 200 maximum.
create or replace function public.record_drive(p_won boolean, p_points int, p_name text, p_source text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  pts int := greatest(0, least(coalesce(p_points, 0), 200));
  nm  text := left(nullif(trim(coalesce(p_name, '')), ''), 20);
  src text := left(nullif(trim(coalesce(p_source, '')), ''), 24);
  prev_points int := 0;
  prev_wins int := 0;
  new_points int;
  new_wins int;
  r public.streaks;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;
  if nm is not null and not public.name_ok(nm) then
    nm := null;
  end if;

  select s.current_points, s.current_wins into prev_points, prev_wins
    from public.streaks s where s.user_id = uid;
  prev_points := coalesce(prev_points, 0);
  prev_wins := coalesce(prev_wins, 0);

  new_points := case when p_won then prev_points + pts else 0 end;
  new_wins   := case when p_won then prev_wins + 1 else 0 end;

  insert into public.streaks as s (user_id, name, current_points, current_wins, best_points, best_wins, source)
  values (uid, coalesce(nm, 'Anonymous'), new_points, new_wins, new_points, new_wins, src)
  on conflict (user_id) do update set
    current_points = new_points,
    current_wins   = new_wins,
    best_points = greatest(s.best_points, new_points),
    best_wins   = case when new_points > s.best_points then new_wins else s.best_wins end,
    name = coalesce(nm, s.name),
    source = coalesce(s.source, src), -- first touch wins
    updated_at = now()
  returning * into r;

  return json_build_object(
    'won', p_won,
    'streak_points', case when p_won then r.current_points else prev_points end,
    'streak_wins',   case when p_won then r.current_wins else prev_wins end,
    'best_points', r.best_points,
    'best_wins', r.best_wins
  );
end;
$$;
revoke execute on function public.record_drive(boolean, int, text, text) from public, anon;
grant execute on function public.record_drive(boolean, int, text, text) to authenticated;

drop policy "own streak insert" on public.streaks;
drop policy "own streak update" on public.streaks;
revoke insert, update, delete on public.streaks from anon, authenticated;

-- Rows written through the old hole are still there. Audit before trusting the
-- streak board (a legitimate run adds at most 200 per win):
--   select user_id, name, best_points, best_wins from streaks
--   where best_points > best_wins * 200 or not name_ok(name)
--   order by best_points desc;
