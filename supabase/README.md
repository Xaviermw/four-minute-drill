# Supabase migrations

Numbered SQL files capturing the leaderboard schema, in the order it was applied
to the live project. They are the source of truth for the DB shape; the app code
depends on it, and `app/SUPABASE_SETUP.md` is the narrative walkthrough.

**These are applied manually** — the Supabase CLI is not wired up. To provision a
fresh project, run every file in order in the SQL editor (or via a Postgres
client), and enable **Anonymous sign-ins** in the dashboard (see `002`).

| File | What it adds |
|------|--------------|
| `001_scores.sql` | `scores` table, RLS, public read + bounded anon insert |
| `002_anon_auth.sql` | `user_id` ownership, authed-only insert (needs anon sign-ins) |
| `003_time_remaining.sql` | `time_remaining` column |
| `004_streaks.sql` | `streaks` table + atomic `record_drive` RPC |
| `005_name_filter.sql` | `name_ok` filter, applied to score inserts + `record_drive` |
| `006_daily_challenge.sql` | `challenge_date` on scores (daily vs free play) |
| `007_record_drive_returns.sql` | `record_drive` returns the updated streak |
| `008_final_field_position.sql` | `final_field_position` + "Longest drives" index |
| `009_spend.sql` | `spend` (cap-era team salary) |
| `010_source_attribution.sql` | first-touch `source` on scores and streaks |
| `011_season_totals.sql` | `season_totals` view |
| `012_name_filter_words.sql` | second-tier terms in `name_ok` |
| `013_reminders.sql` | write-only `reminders` table |
| `014_daily_picks.sql` | `daily_picks` / `daily_entry_counts` views |
| `015_first_daily_post_counts.sql` | `daily_entries` view (first post per device per day) |
| `016_daily_attempt.sql` | `daily_attempt` metric column |
| `017_weekly_totals.sql` | `weekly_totals` / `weekly_winners` views |
| `018_integrity_hardening.sql` | ISO-date check and today-only rule on `challenge_date`, score bound 200, `streaks` writable only through `record_drive` |

Later files supersede earlier definitions of the same object (e.g. `005`
re-creates the `record_drive` from `004` and the insert policy from `002`); the
combined end state matches the live database.
