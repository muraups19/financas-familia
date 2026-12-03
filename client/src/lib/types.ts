import type { InvoiceStatus } from '../../../shared/billing.ts';

export interface User { id: number; householdId: number; email: string; name: string; householdName: string }
export interface Person { id: number; name: string; avatar: string | null; color: string; description: string | null; active: boolean; ownedAccounts: number; usedAccounts: number }
export interface Category { id: number; name: string; kind: 'income' | 'expense'; color: string; icon: string | null; active: boolean }
export interface Account {
  id: number; institution: string; name: string; type: string; ownerPersonId: number | null;
  usageMode: 'exclusive' | 'shared' | 'none'; users: { personId: number; isDefault: boolean }[]; suggestedPersonId: number | null;
  initialBalance: number; initialBalanceDate: string; color: string; icon: string | null; active: boolean;
  balance: number; projectedBalance: number; transactionCount: number;
}
export interface Invoice { id: number | null; cardId: number; referenceMonth: string; closingDate: string; dueDate: string; total: number; paid: number; remaining: number; status: InvoiceStatus }
export interface Card {
  id: number; name: string; institution: string; ownerPersonId: number | null; defaultUserPersonId: number | null; accountId: number;
  creditLimit: number; closingDay: number; dueDay: number; color: string; active: boolean; usedLimit: number; availableLimit: number; currentInvoice: Invoice;
}
export interface Movement {
  source: 'tx' | 'transfer' | 'purchase'; id: number; kind: string; accountId: number | null; counterAccountId: number | null; cardId: number | null;
  amount: number; date: string; description: string; categoryId: number | null; personId: number | null; beneficiaryPersonId: number | null;
  funderPersonId: number | null; notes: string | null; status: string; seriesId: number | null; invoiceId: number | null; purpose: string | null; installments: number | null;
}
export interface Breakdown { key: number | string | null; income: number; expense: number; count: number }
export interface MonthPoint { month: string; income: number; expense: number; result: number; balance?: number }
export interface Dashboard {
  filters: { from: string; to: string };
  balance: { consolidated: number; projected: number; asOf: string; accounts: { accountId: number; balance: number; projected: number; active: boolean }[] };
  totals: { income: number; expense: number; result: number };
  pending: { income: number; expense: number };
  previous: { income: number; expense: number; result: number } | null;
  byCategory: Breakdown[]; byPerson: Breakdown[]; byFunder: Breakdown[];
  evolution: (MonthPoint & { balance: number })[];
  upcomingInvoices: Invoice[];
  topAccounts: { accountId: number; count: number; total: number }[];
}
export type { InvoiceStatus };
