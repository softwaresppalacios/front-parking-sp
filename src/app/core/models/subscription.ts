/** Modelo de recargas (subscription-service). La unidad del saldo es la "entrada". */

export type CodeKind = 'ENTRIES' | 'DISCOUNT_PERCENT';
export type MovementStatus = 'PENDING' | 'COMPLETED' | 'REJECTED';
export type MovementType = 'WELCOME' | 'RECHARGE' | 'CODE_REDEMPTION' | 'ENTRY_CONSUMED' | 'MONTHLY_CHARGE' | 'ADMIN_ADJUSTMENT';
export type BalanceMode = 'ACTIVE' | 'EMPTY' | 'SUSPENDED';

export type Recharge = { uuid: string; name: string; description: string | null; entries: number; price: number; active: boolean; sortOrder: number };

export type AccessCode = {
  uuid: string; code: string; description: string | null; kind: CodeKind; value: number;
  maxRedemptions: number | null; redemptions: number; validUntil: string | null; active: boolean; createdAt: string;
};

export type SubscriptionSettings = {
  monthlyCostEntries: number; welcomeEntries: number; lowBalanceThreshold: number;
  updatedAt: string | null; updatedBy: string | null;
};

export type SubscriptionStatus = {
  tenantId: string; mode: BalanceMode; entryCredits: number; entriesUsed: number; monthlyMonthsCharged: number;
  monthlyCostEntries: number; lowBalanceThreshold: number; lowBalance: boolean; suspended: boolean;
  canRegisterEntries: boolean; canSellMonthly: boolean; pendingRequests: number;
};

export type SubscriptionCatalog = { recharges: Recharge[]; monthlyCostEntries: number };

export type SubscriptionAccount = {
  tenantId: string; mode: BalanceMode; entryCredits: number; entriesUsed: number; monthlyMonthsCharged: number;
  lowBalance: boolean; suspended: boolean; adminNotes: string | null; pendingRequests: number; createdAt: string; updatedAt: string;
};

export type SubscriptionMovement = {
  uuid: string; tenantId: string; type: MovementType; status: MovementStatus; description: string | null; itemName: string | null;
  discountCode: string | null; discountPercent: number | null; listPrice: number | null; amount: number | null;
  entriesDelta: number | null; monthlyMonths: number | null; balanceAfter: number | null; reference: string | null;
  paymentReference: string | null; requestedByName: string | null; resolvedByName: string | null; createdAt: string; resolvedAt: string | null;
};

export const MOVEMENT_LABEL: Record<MovementType, string> = {
  WELCOME: 'Bienvenida', RECHARGE: 'Recarga', CODE_REDEMPTION: 'Código', ENTRY_CONSUMED: 'Entrada',
  MONTHLY_CHARGE: 'Mensualidad', ADMIN_ADJUSTMENT: 'Ajuste'
};

export const CODE_KIND_LABEL: Record<CodeKind, string> = { ENTRIES: 'Entradas gratis', DISCOUNT_PERCENT: '% de descuento' };

export const STATUS_LABEL: Record<MovementStatus, string> = { PENDING: 'Pendiente de pago', COMPLETED: 'Aplicado', REJECTED: 'Rechazado' };

export function entries(value: number | null | undefined) {
  const n = Number(value) || 0;
  return `${n.toLocaleString('es-CO')} ${Math.abs(n) === 1 ? 'entrada' : 'entradas'}`;
}

/** "+500 entradas" / "-30 entradas" para el historial. */
export function entriesDelta(value: number | null | undefined) {
  if (!value) return '';
  return `${value > 0 ? '+' : '−'}${entries(Math.abs(value))}`;
}
