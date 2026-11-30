# Migration 290 - Case 34 (LOCAL-ONLY, not in staging proof)

This case is intentionally **not counted** in `db/tests/migration_290_proof.sql` because it requires two separate `psql` sessions and committed data outside the proof transaction.

## What it proves
Two real `public.pos_import_commit_chunk(...)` calls on two different batches, same inventory item/location, both `opening_stock=5`. Session 1 holds its transaction open after the commit call (`pg_sleep`); Session 2 starts while held and must block on the inventory balance lock. Expected: exactly one `opening` movement, quantity applied once, one row `stock_applied=true`, other `stock_skipped_existing=true`.

## Files (all placeholders, no real IDs)
- `db/tests/migration_290_case34_setup.sql`
- `db/tests/migration_290_case34_session1.sql`
- `db/tests/migration_290_case34_session2.sql`

## Runner (throwaway DB only)
1. Apply harness + 281/287/288/289/290 to a throwaway local DB.
2. `psql ... -f db/tests/migration_290_case34_setup.sql`
3. Start Session 1 in background: `psql ... -f db/tests/migration_290_case34_session1.sql`
4. After ~1s, start Session 2: `psql ... -f db/tests/migration_290_case34_session2.sql`
5. Wait for Session 1 to exit. Confirm Session 2 `s2_after_call - s2_before_call` spans Session 1 sleep/commit, and final query shows `opening_movement_count=1`, `total_opening_qty=5`, one applied / one skipped.

Raw evidence must be captured from both sessions; do not mark PASS without it.
