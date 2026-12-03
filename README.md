# Finanças da Família

A web app for managing a family's money: people, bank accounts, credit cards, income, expenses, transfers, reports and a "Quem deve a quem?" (who owes whom) settlement view. It is built around one key distinction: the **account owner**, the **account user** and the **person responsible for each expense** are tracked separately.

## Quick start
```bash
npm install
npm run dev          # http://localhost:5173 (API on :3000)
```
The first person to open the app creates the family workspace. Other members are added in **Ajustes → Acessos da família**.

Production:
```bash
npm run build && npm start   # http://localhost:3000, data in data/finance.db
```
Demo data, including the Grasielli/mother scenario: `npm run seed:demo`, then log in with `demo@familia.app` / `demo12345`.

## Tests
```bash
npm test            # business rules, billing cycles, HTTP/auth, acceptance scenario
npm run test:e2e    # drives the real UI through the acceptance scenario (after npm run build)
```

## Architecture
- `shared/`: money (integer cents), dates, credit-card billing cycle, validation. Used by both server and client.
- `server/`: Node + built-in SQLite. Schema and migrations are in `db.ts`; business rules are in `services/`; the API is in `routes.ts`.
- `client/`: React + Vite PWA, with hand-written CSS and SVG charts.

See `CLAUDE.md` for conventions and the full list of business rules.

### Main decisions
| Decision | Why |
|---|---|
| Built-in `node:sqlite` and `node:http`, TypeScript run natively by Node | No native or compiled dependencies and no backend build step. The app is a single file-based database that is easy to back up. |
| Integer cents | No floating-point rounding errors. |
| `v_flows` view as the only source of income and expense figures | The dashboard, reports, settlements and list totals always agree. Transfers and card payments can never be counted as income or expense. |
| Transfers as one record that owns two linked rows (one per account) | Both sides change together in one database transaction, so they cannot drift apart. |
| Card expenses counted per installment on the invoice due date | The invoice payment only moves money, so the same expense is not counted twice. |
| Settlements calculated from the data rather than stored | Editing, cancelling or deleting any record keeps the "who owes whom" figures consistent. |
