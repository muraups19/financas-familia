export const ACCOUNT_TYPES = ['checking', 'savings', 'digital_wallet', 'cash', 'investment', 'other'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Conta corrente',
  savings: 'Poupança',
  digital_wallet: 'Carteira digital',
  cash: 'Dinheiro',
  investment: 'Investimento',
  other: 'Outra',
};

export const USAGE_MODES = ['exclusive', 'shared', 'none'] as const;
export type UsageMode = (typeof USAGE_MODES)[number];
export const USAGE_MODE_LABELS: Record<UsageMode, string> = {
  exclusive: 'Uso exclusivo',
  shared: 'Uso compartilhado',
  none: 'Sem usuário fixo',
};

export const TX_STATUSES = ['pending', 'confirmed', 'cancelled'] as const;
export type TxStatus = (typeof TX_STATUSES)[number];
export const TX_STATUS_LABELS: Record<TxStatus, string> = {
  pending: 'Pendente',
  confirmed: 'Confirmado',
  cancelled: 'Cancelado',
};

/** Kinds of ledger rows. Only income/expense affect income & expense reports. */
export const TX_KINDS = ['income', 'expense', 'transfer_out', 'transfer_in', 'card_payment'] as const;
export type TxKind = (typeof TX_KINDS)[number];

export const TRANSFER_PURPOSES = ['internal', 'between_people', 'expense_coverage', 'reimbursement', 'general'] as const;
export type TransferPurpose = (typeof TRANSFER_PURPOSES)[number];
export const TRANSFER_PURPOSE_LABELS: Record<TransferPurpose, string> = {
  internal: 'Entre contas próprias',
  between_people: 'Entre pessoas',
  expense_coverage: 'Cobertura de despesas',
  reimbursement: 'Reembolso / acerto',
  general: 'Transferência geral',
};

export const RECURRENCE_FREQUENCIES = ['weekly', 'monthly', 'yearly'] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];
export const RECURRENCE_LABELS: Record<RecurrenceFrequency, string> = {
  weekly: 'Semanal',
  monthly: 'Mensal',
  yearly: 'Anual',
};
export const MAX_RECURRENCE = 60;
export const MAX_INSTALLMENTS = 48;

export const CATEGORY_KINDS = ['income', 'expense'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const DEFAULT_CATEGORIES: { name: string; kind: CategoryKind; color: string; icon: string }[] = [
  { name: 'Salário', kind: 'income', color: '#16a34a', icon: '💼' },
  { name: 'Reembolsos', kind: 'income', color: '#0d9488', icon: '↩️' },
  { name: 'Juros e rendimentos', kind: 'income', color: '#0891b2', icon: '📈' },
  { name: 'Transferências de terceiros', kind: 'income', color: '#2563eb', icon: '🤝' },
  { name: 'Outras receitas', kind: 'income', color: '#64748b', icon: '➕' },
  { name: 'Alimentação', kind: 'expense', color: '#ea580c', icon: '🍽️' },
  { name: 'Moradia', kind: 'expense', color: '#7c3aed', icon: '🏠' },
  { name: 'Transporte', kind: 'expense', color: '#0284c7', icon: '🚗' },
  { name: 'Saúde', kind: 'expense', color: '#e11d48', icon: '🩺' },
  { name: 'Compras', kind: 'expense', color: '#db2777', icon: '🛍️' },
  { name: 'Educação', kind: 'expense', color: '#4f46e5', icon: '🎓' },
  { name: 'Lazer', kind: 'expense', color: '#ca8a04', icon: '🎬' },
  { name: 'Contas e serviços', kind: 'expense', color: '#475569', icon: '🧾' },
  { name: 'Outras despesas', kind: 'expense', color: '#78716c', icon: '•' },
];

export const PALETTE = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#16a34a', '#0891b2', '#ca8a04', '#e11d48', '#4f46e5', '#0d9488', '#475569', '#9333ea'];
