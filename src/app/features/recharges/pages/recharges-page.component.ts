import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { API } from '../../../core/api/api.config';
import { AuthService } from '../../../core/auth/auth.service';
import {
  BillingData, CheckoutStart, DOCUMENT_TYPES, LAST_CHECKOUT_KEY, LastCheckout, MOVEMENT_LABEL, Recharge, STATUS_LABEL,
  SubscriptionCatalog, SubscriptionMovement, SubscriptionStatus, entries, entriesDelta
} from '../../../core/models/subscription';
import { ParkingContextService } from '../../../core/state/parking-context.service';
import { ToastService } from '../../../core/ui/toast.service';
import { apiErrorMessage, money, tenantHeaders, tenantIdFromRoute, writeStorage } from '../../../core/utils';
import { IconComponent } from '../../../shared/components/icon/icon.component';

const BASE = `${API.subscription}/subscription`;
/** Estados de SP-Pagos en los que el cobro ya no se puede pagar. */
const FINAL_CHECKOUT = ['APPROVED', 'REJECTED', 'EXPIRED'];

/** Saldo de entradas del parqueadero: comprar recargas (pago en linea con SP-Pagos), canjear codigos e historial. */
@Component({
  selector: 'recharges-page',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, RouterLink],
  templateUrl: './recharges-page.component.html',
  styleUrl: './recharges-page.component.css'
})
export class RechargesPageComponent {
  private http = inject(HttpClient);
  private toast = inject(ToastService);
  private auth = inject(AuthService);
  private context = inject(ParkingContextService);
  tenantId = tenantIdFromRoute(inject(ActivatedRoute));
  money = money;
  entries = entries;
  entriesDelta = entriesDelta;
  statusLabel = STATUS_LABEL;
  documentTypes = DOCUMENT_TYPES;

  loading = signal(true);
  saving = signal(false);
  status = signal<SubscriptionStatus | null>(null);
  catalog = signal<SubscriptionCatalog | null>(null);
  movements = signal<SubscriptionMovement[]>([]);
  pending = computed(() => this.movements().filter(m => m.status === 'PENDING'));

  buying = signal<Recharge | null>(null);
  discountCode = '';
  redeemCode = '';
  billing: BillingData = this.emptyBilling();
  billingError = signal('');

  constructor() {
    this.load();
  }

  load() {
    this.loading.set(true);
    const options = tenantHeaders(this.tenantId);
    forkJoin({
      status: this.http.get<SubscriptionStatus>(`${BASE}/status`, options),
      catalog: this.http.get<SubscriptionCatalog>(`${BASE}/catalog`, options),
      movements: this.http.get<SubscriptionMovement[]>(`${BASE}/movements`, options)
    }).subscribe({
      next: data => {
        this.setStatus(data.status);
        this.catalog.set(data.catalog);
        this.movements.set(data.movements);
        this.loading.set(false);
      },
      error: err => {
        this.loading.set(false);
        this.toast.err(apiErrorMessage(err, 'No se pudo cargar el saldo del parqueadero'));
      }
    });
  }

  /** Cuantas entradas de vehiculos o meses de mensualidad alcanzan con un saldo. */
  coverage(credits: number) {
    const cost = this.catalog()?.monthlyCostEntries || this.status()?.monthlyCostEntries || 0;
    const months = cost ? Math.floor(credits / cost) : null;
    return months == null
      ? `${credits.toLocaleString('es-CO')} entradas de vehículos`
      : `${credits.toLocaleString('es-CO')} entradas de vehículos o ${months.toLocaleString('es-CO')} ${months === 1 ? 'mes' : 'meses'} de mensualidad`;
  }

  pricePerEntry(r: Recharge) { return r.entries ? money(Number(r.price) / r.entries) : '—'; }
  typeLabel(m: SubscriptionMovement) { return MOVEMENT_LABEL[m.type] || m.type; }

  /** El cobro pendiente todavia se puede pagar en SP-Pagos (no vencio ni termino). */
  canContinue(m: SubscriptionMovement) {
    if (!m.checkoutUrl || FINAL_CHECKOUT.includes(m.checkoutStatus || '')) return false;
    return !m.checkoutExpiresAt || new Date(m.checkoutExpiresAt).getTime() > Date.now();
  }

  openBuy(recharge: Recharge) {
    this.discountCode = '';
    this.billingError.set('');
    this.buying.set(recharge);
    // Se proponen los datos del ultimo pago; la primera vez, el nombre y correo del usuario.
    this.http.get<BillingData>(`${BASE}/billing`, tenantHeaders(this.tenantId)).subscribe({
      next: saved => this.billing = this.withDefaults(saved),
      error: () => this.billing = this.withDefaults(this.emptyBilling())
    });
  }

  /** Crea el cobro en SP-Pagos (a traves de nuestro backend) y lleva al usuario al checkout. */
  confirmBuy() {
    const recharge = this.buying();
    if (!recharge || this.saving()) return;
    const message = this.validateBilling();
    this.billingError.set(message);
    if (message) return;
    this.saving.set(true);
    const b = this.billing;
    this.http.post<CheckoutStart>(`${BASE}/checkout`, {
      rechargeUuid: recharge.uuid,
      discountCode: this.discountCode.trim() || null,
      customer: {
        documentType: b.documentType, document: (b.document || '').trim().toUpperCase(), name: (b.name || '').trim(),
        email: (b.email || '').trim(), phone: (b.phone || '').trim(), address: (b.address || '').trim(), city: (b.city || '').trim()
      }
    }, tenantHeaders(this.tenantId)).subscribe({
      next: result => {
        if (result.applied || !result.checkoutUrl) {
          // Descuento del 100%: no hay nada que pagar.
          this.saving.set(false);
          this.buying.set(null);
          this.toast.ok(`${entriesDelta(result.movement.entriesDelta)} sumadas a tu saldo`);
          this.load();
          this.context.refreshBalance();
          return;
        }
        writeStorage(LAST_CHECKOUT_KEY, { reference: result.reference!, tenantId: this.tenantId, startedAt: new Date().toISOString() } satisfies LastCheckout);
        this.toast.info('Te llevamos a SP-Pagos para completar el pago...', 'credit-card');
        window.location.href = result.checkoutUrl;
      },
      error: err => this.fail(err, 'No se pudo iniciar el pago')
    });
  }

  continuePayment(m: SubscriptionMovement) {
    if (!m.checkoutUrl || !m.checkoutReference) return;
    writeStorage(LAST_CHECKOUT_KEY, { reference: m.checkoutReference, tenantId: this.tenantId, startedAt: new Date().toISOString() } satisfies LastCheckout);
    window.location.href = m.checkoutUrl;
  }

  redeem() {
    const code = this.redeemCode.trim();
    if (code.length < 3) { this.toast.err('Ingresa el código'); return; }
    this.saving.set(true);
    this.http.post<SubscriptionStatus>(`${BASE}/redeem`, { code }, tenantHeaders(this.tenantId)).subscribe({
      next: status => {
        const added = status.entryCredits - (this.status()?.entryCredits ?? status.entryCredits);
        this.saving.set(false);
        this.redeemCode = '';
        this.toast.ok(added > 0 ? `Código canjeado: ${entriesDelta(added)}` : 'Código canjeado');
        this.load();
        this.context.refreshBalance();
      },
      error: err => this.fail(err, 'No se pudo canjear el código')
    });
  }

  /** Mismas reglas que valida SP-Pagos, para avisar antes de salir de la pagina. */
  private validateBilling() {
    const b = this.billing;
    if (!b.documentType) return 'Elige el tipo de documento.';
    if (!/^[A-Za-z0-9]{4,15}$/.test((b.document || '').trim())) return 'El documento debe tener de 4 a 15 letras o números, sin puntos ni guiones (NIT sin dígito de verificación).';
    if ((b.name || '').trim().length < 3) return 'Ingresa el nombre o la razón social.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((b.email || '').trim())) return 'Ingresa un correo válido.';
    if (!/^3\d{9}$/.test((b.phone || '').trim())) return 'El celular debe tener 10 dígitos y empezar por 3.';
    if ((b.address || '').trim().length < 5) return 'Ingresa la dirección (mínimo 5 caracteres).';
    if ((b.city || '').trim().length < 2) return 'Ingresa la ciudad.';
    return '';
  }

  private withDefaults(saved: BillingData): BillingData {
    const user = this.auth.user();
    return {
      documentType: saved.documentType || 'CC',
      document: saved.document || '',
      name: saved.name || user?.fullName || '',
      email: saved.email || user?.email || '',
      phone: saved.phone || '',
      address: saved.address || '',
      city: saved.city || 'Pasto'
    };
  }

  private emptyBilling(): BillingData {
    return { documentType: 'CC', document: '', name: '', email: '', phone: '', address: '', city: '' };
  }

  private setStatus(status: SubscriptionStatus) {
    this.status.set(status);
    this.context.balance.set(status);
  }

  private fail(err: unknown, fallback: string) {
    this.saving.set(false);
    this.toast.err(apiErrorMessage(err as Parameters<typeof apiErrorMessage>[0], fallback));
  }
}
