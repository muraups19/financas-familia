# Finanças da Família — project conventions

Family finance web app (pt-BR UI, code in English). Desktop-first (1366/1440/1920), full iPhone support, installable PWA.

## Stack (keep it — no framework swaps without a strong reason)
- **Server**: Node ≥ 22.18 running TypeScript directly (native type stripping — no build step, no tsx). Plain `node:http` router (`server/http.ts`), **`node:sqlite`** (built-in, no native deps). Zero runtime dependencies on the server.
- **Client**: React 19 + Vite, hand-written CSS (`client/src/styles.css`), hand-written SVG charts and icons. Runtime deps: `react`, `react-dom` only.
- **Shared**: `shared/` is imported by both sides (money, dates, billing cycle, validation, constants). Use `.ts` extensions in imports.
- TS must stay *erasable* (`erasableSyntaxOnly`): no `enum`, no parameter properties, no namespaces.

## Commands
- `npm run dev` — API on :3000 (watch) + Vite on :5173 (proxies `/api`)
- `npm test` — unit + integration tests (`node --test tests/*.test.ts`, in-memory SQLite)
- `npm run typecheck` / `npm run build` (typecheck + Vite build to `dist/`)
- `npm start` — production server, serves `dist/` + API (needs `npm run build` first)
- `npm run test:e2e` — Playwright UI walkthrough of the acceptance scenario (needs build; uses the globally installed Playwright)
- `npm run seed:demo` — demo household (`demo@familia.app` / `demo12345`)
- Env: `PORT`, `DATABASE_FILE` (default `data/finance.db`), `ALLOW_SIGNUP=true` (default: only the first user may sign up), `COOKIE_SECURE` (default secure in production).

## Layout
- `server/db.ts` — append-only `MIGRATIONS` array (never edit a released migration), `tx()` helper (nested calls join), `v_flows` view.
- `server/services/*` — all business rules; each function takes `(db, householdId, input)` and validates input itself with `V` from `shared/validation.ts`. Routes (`server/routes.ts`) are thin.
- `client/src/lib/store.tsx` — reference data (people, accounts, categories, cards) + `version` bump; call `store.refresh()` after every mutation. `useLoad()` reloads on version change.
- `client/src/lib/entry.tsx` — global quick-entry sheet (`openNew(preset)` / `openEdit(movement)`).

## Core business rules (tests in `tests/` enforce them — keep them green)
- **Money is integer cents everywhere.** Never use floats for arithmetic. Dates are `YYYY-MM-DD` strings.
- **Ownership ≠ usage ≠ responsibility**: `accounts.owner_person_id` (legal owner), `account_users` (who uses it; `usage_mode` exclusive/shared/none, optional default user), `responsible_person_id` on each record (who spent). Default user is *suggested* in the UI, never enforced. Person may be null.
- **Balances** = `initial_balance` + confirmed `transactions` rows only (pending → "projected"; cancelled ignored). Transactions may not predate the account's `initial_balance_date`.
- **Transfers** live in `transfers` and own exactly two legs in `transactions` (`transfer_out`, `transfer_in`), written only by `services/transfers.ts` inside a DB transaction. Legs cannot be edited through the transactions API.
- **Income/expense reporting comes only from the `v_flows` view** (dashboard, reports, settlements, list totals). It excludes transfers and card payments. Never compute income/expense from `transactions` directly.
- **Credit cards**: purchases → installments assigned to invoices by `shared/billing.ts` (invoice = due month; purchase on/after closing day goes to next invoice). Expense is recognised per installment on the invoice **due date**. Paying an invoice creates a `card_payment` row (moves money, NOT an expense). Purchases with installments on invoices that have payments cannot change amount/date/installments, be cancelled or deleted.
- **Settlements ("Quem deve a quem?")** are derived in `services/settlements.ts`: expense by P on an account/card owned by O≠P ⇒ P owes O; expense-coverage transfers count as funding only when the destination account is NOT owned by the funder (otherwise informational, to avoid double counting); `reimbursement` transfers and `settlement_adjustments` settle.
- Delete is blocked (FK RESTRICT → friendly message) for people/accounts/categories/cards with history — deactivate instead.
- Every query is scoped by `household_id`; use `owned()` from `services/common.ts` to load rows by id.

## Security
scrypt password hashes; random session tokens stored as SHA-256; HttpOnly SameSite=Lax cookie; mutating requests require `X-Requested-With: fetch` (CSRF); login rate limiting; CSP and security headers in `server/http.ts`. Service worker never caches `/api`.

## Future Open Finance
`accounts.external_provider/external_id` and `transactions.external_id` are reserved for imports; an importer should create rows through the existing services so all rules apply.

## UI conventions
Portuguese copy; `Sheet` = side panel on desktop / bottom sheet on phones; tables use `className="table responsive"` with `data-m` cell roles (`icon|main|meta|amount|actions|hide`) to become cards on mobile. Chart colours come from `--viz-*` CSS variables (validated for colour-blind separation in light and dark). Every list has loading, empty and error states.
