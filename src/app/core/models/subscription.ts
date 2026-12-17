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
  /** Cobro en SP-Pagos (recargas pagadas en linea). */
  checkoutReference?: string | null; checkoutStatus?: string | null; checkoutUrl?: string | null;
  checkoutExpiresAt?: string | null; paymentMethod?: string | null;
};

/** Estados del cobro en SP-Pagos. Solo APPROVED suma las entradas. */
/** CANCELLED: el usuario elimino la solicitud de pago en SP Parqueaderos. */
export type CheckoutStatus = 'PENDING' | 'PROCESSING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
export type DocumentType = 'CC' | 'CE' | 'NIT' | 'PP' | 'TI';
export const DOCUMENT_TYPES: { value: DocumentType; label: string }[] = [
  { value: 'CC', label: 'Cédula de ciudadanía' },
  { value: 'NIT', label: 'NIT (sin dígito de verificación)' },
  { value: 'CE', label: 'Cédula de extranjería' },
  { value: 'PP', label: 'Pasaporte' },
  { value: 'TI', label: 'Tarjeta de identidad' }
];

export type BillingData = {
  documentType: DocumentType | null; document: string | null; name: string | null; email: string | null;
  phone: string | null; address: string | null; city: string | null;
};

export type CheckoutStart = { movement: SubscriptionMovement; checkoutUrl: string | null; reference: string | null; applied: boolean };
export type PaymentStatus = { reference: string; status: CheckoutStatus | string; message: string | null; paymentMethod: string | null; movement: SubscriptionMovement };

/** Ultimo pago iniciado en este navegador: la vista de retorno lo usa si SP-Pagos no devuelve la referencia en la URL. */
export const LAST_CHECKOUT_KEY = 'sp_last_checkout';
export type LastCheckout = { reference: string; tenantId: string; startedAt: string };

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
