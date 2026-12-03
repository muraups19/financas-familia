# Finanças da Família — project conventions

Family finance app (pt-BR UI, code in English). Desktop-first (1366/1440/1920), full iPhone support, installable PWA.
Delivered three ways from ONE static build: **GitHub Pages** (phone/PWA), **Windows .exe** (Electron) and any static host.
All data and business rules live in **Supabase** (Postgres + Auth).

## Stack (keep it — no framework swaps without a strong reason)
- **Database/API**: Supabase. Schema + rules are SQL in `supabase/migrations/*.sql` (append-only: never edit a released migration, add `0005_…`). `supabase/setup.sql` is generated (`npm run sql:bundle`) for a one-paste setup; CI fails if it is stale.
- **Client**: React 19 + Vite, `@supabase/supabase-js`, hand-written CSS (`client/src/styles.css`), hand-written SVG charts/icons. Vite `base: './'` + hash router so the build works under `/<repo>/` and `file://`.
- **Desktop**: `desktop/main.cjs` (Electron, sandboxed, loads `dist/index.html`); packaged by electron-builder in GitHub Actions on `windows-latest` (`.github/workflows/desktop.yml`).
- **Shared**: `shared/` (money, dates, billing cycle, constants) is used by the client for previews/formatting. The SQL is the source of truth; `tests/db/parity.test.ts` keeps `shared/billing.ts` and SQL billing identical.
- TS must stay *erasable* (`erasableSyntaxOnly`): no `enum`, no parameter properties, no namespaces. Node ≥ 22.18 runs `.ts` scripts/tests directly.

## Commands
- `npm run dev` — Vite on :5173 against a real Supabase project (`client/.env.local` with `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`; or type them on the first-run screen).
- `npm run dev:local` — no Supabase needed: resets local Postgres DB, runs `scripts/local-supabase.ts` (minimal GoTrue + PostgREST-RPC stand-in, dev/test only) on :54321 + Vite.
- `npm test` — unit tests for `shared/`. `npm run test:db` — resets the local Postgres test DB (`scripts/sql-reset.sh`: `tests/sql/supabase_stub.sql` + migrations) and runs `tests/db/*.test.ts` through the RPCs exactly as PostgREST would (role `authenticated`, JWT `sub`).
- `npm run test:e2e` — Playwright walkthrough of the acceptance scenario on `dist/` + local stand-in (needs `npm run build`, local Postgres, global Playwright).
- `npm run build` (typecheck + Vite build to `dist/`), `npm run desktop` (Electron on the build), `npm run dist:win` (Windows only / CI).
- Local Postgres defaults: `postgres://tester:tester@localhost:5432/fin_test` (`TEST_DATABASE_URL`, `PGHOST/PGUSER/PGPASSWORD`).

## Layout
- `supabase/migrations/0001_schema.sql` tables, composite FKs `(id, household_id)`, RLS, `private.v_flows`; `0002_helpers.sql` validation/billing/recurrence/balance helpers (schema `private`, not exposed); `0003_write_api.sql` mutations; `0004_read_api.sql` lists, dashboard, reports, settlements, grants.
- Every public RPC is `SECURITY DEFINER set search_path = public, private`, resolves the household with `private.require_hh()` from `auth.uid()`, validates with `private.j_*` readers and raises `private.err(message, field)` (errcode P0001, `hint` = form field). Tables are SELECT-only for `authenticated` (RLS `household_id = private.hh()`), nothing for `anon`; all writes go through RPCs.
- `client/src/lib/api.ts` maps the REST-style paths the pages use (`GET('/api/accounts')`, `POST('/api/transfers', body)`…) to RPC calls; add a route there when adding an RPC. Errors → `ApiError` with `fields` from the hint.
- `client/src/lib/supabase.ts` (config from env or localStorage), `lib/auth.ts` (session → household state), `pages/Auth.tsx` (config screen, login/sign-up, create/join family by invite code).
- `client/src/lib/store.tsx` — reference data + `version` bump; call `store.refresh()` after every mutation. `useLoad()` reloads on version change. `client/src/lib/entry.tsx` — global quick-entry sheet.

## Core business rules (tests in `tests/db/` enforce them — keep them green)
- **Money is integer cents everywhere** (`bigint` in SQL, `private.j_cents` rejects fractions). Dates are `YYYY-MM-DD`; "today" is America/Sao_Paulo.
- **Ownership ≠ usage ≠ responsibility**: `accounts.owner_person_id` (legal owner), `account_users` (usage_mode exclusive/shared/none, optional default user), `responsible_person_id` per record (who spent). Default user is *suggested* (`suggestedPersonId`), never enforced. Person may be null.
- **Balances** = `initial_balance` + confirmed `transactions` only (pending → projected; cancelled ignored). Transactions may not predate `initial_balance_date`.
- **Transfers** live in `transfers` and own exactly two legs (`transfer_out`, `transfer_in`) written only by `private.write_legs`; legs cannot be edited/deleted as transactions.
- **Income/expense figures come only from `private.flows()` / `v_flows`** (dashboard, reports, settlements, list totals). Transfers and card payments are excluded.
- **Credit cards**: purchase → installments on invoices (invoice = due month; purchase on/after closing day → next invoice). Expense recognised per installment on the invoice **due date**. Paying an invoice = `card_payment` row (moves money, not an expense; no overpayment). Purchases with installments on invoices that have payments cannot change amount/date/installments, be cancelled or deleted.
- **Settlements** (`public.settlements`): expense by P on account/card owned by O≠P ⇒ P owes O; expense-coverage transfers count as funding only when the destination account is NOT owned by the funder (else informational, no double counting); `reimbursement` transfers and `settlement_adjustments` settle (adjustment ≤ outstanding).
- Delete is blocked for people/accounts/categories/cards with history — deactivate instead.
- Multi-user: one household per auth user (`household_members`); others join with an 8-char invite code (7 days, single use).

## Security
Supabase Auth (email + password). RLS on every table; no table writes for clients; RPCs check household on every id (composite FKs make cross-household references impossible). CSP meta tag injected at build (`vite.config.ts`). Service worker never caches cross-origin (Supabase) requests. The anon key is public by design; never put the service_role key in the client or the repo.

## UI conventions
Portuguese copy; `Sheet` = side panel on desktop / bottom sheet on phones; tables use `className="table responsive"` with `data-m` cell roles (`icon|main|meta|amount|actions|hide`) to become cards on mobile. Chart colours come from `--viz-*` CSS variables (validated for colour-blind separation in light and dark). Every list has loading, empty and error states.

## Future Open Finance
`accounts.external_provider/external_id` and `transactions.external_id` are reserved for imports; an importer should write through the existing RPCs (or the same `private` helpers) so all rules apply.
