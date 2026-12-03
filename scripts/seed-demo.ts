/**
 * Creates a demo household with the Grasielli / mother scenario plus some extra history.
 * Usage: npm run seed:demo   (login: demo@familia.app / demo12345)
 * Refuses to run if the demo e-mail already exists.
 */
import { openDb, get } from '../server/db.ts';
import { register } from '../server/auth.ts';
import { createPerson } from '../server/services/people.ts';
import { createAccount } from '../server/services/accounts.ts';
import { createTransaction } from '../server/services/transactions.ts';
import { createTransfer } from '../server/services/transfers.ts';
import { createCard, createPurchase, payInvoice, listInvoices } from '../server/services/cards.ts';
import { addMonths, todayISO, monthStart, makeDate } from '../shared/dates.ts';

const db = openDb(process.env.DATABASE_FILE ?? 'data/finance.db');
const EMAIL = 'demo@familia.app';
if (get(db, 'SELECT 1 FROM users WHERE email = ?', EMAIL)) { console.log('Demo já existe.'); process.exit(0); }
process.env.ALLOW_SIGNUP = 'true';
const uid = register(db, { email: EMAIL, password: 'demo12345', name: 'Grasielli', householdName: 'Família Demo' });
const hh = get<{ household_id: number }>(db, 'SELECT household_id FROM users WHERE id = ?', uid)!.household_id;
const cat = (name: string) => get<{ id: number }>(db, 'SELECT id FROM categories WHERE household_id = ? AND name = ?', hh, name)!.id;

const gra = createPerson(db, hh, { name: 'Grasielli', color: '#7c3aed', description: 'Titular das contas' });
const mom = createPerson(db, hh, { name: 'Mãe', color: '#db2777', avatar: '👩‍🦳', description: 'Usa a conta Bradesco' });
const rafa = createPerson(db, hh, { name: 'Rafael', color: '#0891b2', description: 'Marido' });

const start = addMonths(monthStart(todayISO()), -13, 1);
const sicredi = createAccount(db, hh, { institution: 'Sicredi', name: 'Conta pessoal', type: 'checking', ownerPersonId: gra, usageMode: 'exclusive', userIds: [gra], initialBalance: 1_850_000, initialBalanceDate: start, color: '#16a34a', icon: 'SI' });
const bradesco = createAccount(db, hh, { institution: 'Bradesco', name: 'Conta da mãe', type: 'checking', ownerPersonId: gra, usageMode: 'exclusive', userIds: [mom], initialBalance: 50_000, initialBalanceDate: start, color: '#cc092f', icon: 'BR' });
const nubank = createAccount(db, hh, { institution: 'Nubank', name: 'Conta conjunta', type: 'digital_wallet', ownerPersonId: rafa, usageMode: 'shared', userIds: [gra, rafa], defaultUserId: rafa, initialBalance: 420_000, initialBalanceDate: start, color: '#8a05be', icon: 'NU' });
createAccount(db, hh, { institution: 'Carteira', name: 'Dinheiro', type: 'cash', usageMode: 'none', initialBalance: 30_000, initialBalanceDate: start, color: '#ca8a04', icon: '💵' });

const card = createCard(db, hh, { name: 'Visa Bradesco', institution: 'Bradesco', ownerPersonId: gra, defaultUserPersonId: mom, accountId: bradesco, creditLimit: 800_000, closingDay: 25, dueDay: 5, color: '#cc092f' });

for (let i = 0; i <= 13; i++) {
  const m = addMonths(start, i, 1);
  const d = (day: number) => makeDate(Number(m.slice(0, 4)), Number(m.slice(5, 7)), day);
  if (d(5) > todayISO()) break;
  const vary = (base: number) => base + ((i * 7919) % 9) * 1_500;
  createTransaction(db, hh, { kind: 'income', accountId: sicredi, amount: 980_000, date: d(5), description: 'Salário', categoryId: cat('Salário'), responsiblePersonId: gra });
  createTransaction(db, hh, { kind: 'income', accountId: nubank, amount: 720_000, date: d(6), description: 'Salário', categoryId: cat('Salário'), responsiblePersonId: rafa });
  createTransaction(db, hh, { kind: 'expense', accountId: nubank, amount: 260_000, date: d(8), description: 'Aluguel', categoryId: cat('Moradia'), responsiblePersonId: rafa });
  createTransaction(db, hh, { kind: 'expense', accountId: sicredi, amount: vary(95_000), date: d(12), description: 'Supermercado', categoryId: cat('Alimentação'), responsiblePersonId: gra });
  createTransaction(db, hh, { kind: 'expense', accountId: nubank, amount: vary(42_000), date: d(18), description: 'Combustível', categoryId: cat('Transporte'), responsiblePersonId: rafa });
  createTransaction(db, hh, { kind: 'expense', accountId: sicredi, amount: vary(18_000), date: d(22), description: 'Restaurante', categoryId: cat('Lazer'), responsiblePersonId: gra });
  // mother: R$5.000 of expenses on Bradesco, covered by Grasielli's transfer from Sicredi
  createTransaction(db, hh, { kind: 'expense', accountId: bradesco, amount: 200_000, date: d(7), description: 'Mercado e farmácia', categoryId: cat('Alimentação'), responsiblePersonId: mom });
  createTransaction(db, hh, { kind: 'expense', accountId: bradesco, amount: 250_000, date: d(14), description: 'Plano de saúde e consultas', categoryId: cat('Saúde'), responsiblePersonId: mom });
  createTransaction(db, hh, { kind: 'expense', accountId: bradesco, amount: 50_000, date: d(20), description: 'Contas da casa', categoryId: cat('Contas e serviços'), responsiblePersonId: mom });
  createTransfer(db, hh, { fromAccountId: sicredi, toAccountId: bradesco, amount: 500_000, date: d(6), purpose: 'expense_coverage', responsiblePersonId: gra, beneficiaryPersonId: mom, description: 'Cobertura das despesas da mãe' });
}
createPurchase(db, hh, { cardId: card, description: 'Óculos novos', totalAmount: 180_000, installmentsCount: 6, purchaseDate: addMonths(todayISO(), -2), categoryId: cat('Saúde'), responsiblePersonId: mom });
createPurchase(db, hh, { cardId: card, description: 'Presente de aniversário', totalAmount: 35_000, purchaseDate: addMonths(todayISO(), -1), categoryId: cat('Compras'), responsiblePersonId: mom });
for (const inv of listInvoices(db, hh, card)) {
  if (inv.dueDate < todayISO() && inv.remaining > 0) payInvoice(db, hh, inv.id!, { date: inv.dueDate, accountId: bradesco, responsiblePersonId: gra });
}
createTransaction(db, hh, { kind: 'expense', accountId: nubank, amount: 8_990, date: addMonths(todayISO(), 0), description: 'Streaming', categoryId: cat('Lazer'), responsiblePersonId: gra, recurrence: { frequency: 'monthly', occurrences: 6 } });
console.log(`Demo criada. Login: ${EMAIL} / demo12345`);
