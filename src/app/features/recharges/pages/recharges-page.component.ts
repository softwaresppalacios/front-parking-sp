import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, HostListener, computed, inject, signal } from '@angular/core';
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
  /** Pago en proceso del parqueadero, si hay uno (recarga pendiente con cobro en SP-Pagos). */
  inProgress = computed(() => this.pending().find(m => !!m.checkoutReference) ?? null);
  pending = computed(() => this.movements().filter(m => m.status === 'PENDING'));

  buying = signal<Recharge | null>(null);
  /**
   * Pago en proceso (solo se permite uno por parqueadero): el creado desde el formulario o uno anterior.
   * El formulario ofrece continuarlo en SP-Pagos o eliminarlo para iniciar otro.
   */
  started = signal<{ reference: string; checkoutUrl: string | null; itemName: string; amount: number } | null>(null);
  /** Referencia del cobro que se esta eliminando. */
  cancelling = signal<string | null>(null);
  discountCode = '';
  redeemCode = '';
  billing: BillingData = this.emptyBilling();
  billingError = signal('');

  constructor() {
    this.load();
  }

  /**
   * Al volver atras desde SP-Pagos el navegador puede restaurar la pagina tal como quedo (boton en
   * "Conectando..."): se libera el boton y se recargan las recargas pendientes.
   */
  @HostListener('window:pageshow', ['$event'])
  onPageShow(event: PageTransitionEvent) {
    if (!event.persisted) return;
    this.saving.set(false);
    this.load();
  }

  load(after?: () => void) {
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
        after?.();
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
    this.showInProgress();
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
        this.started.set({ reference: result.reference!, checkoutUrl: result.checkoutUrl, itemName: result.movement.itemName || recharge.name, amount: Number(result.movement.amount) || 0 });
        this.toast.info('Te llevamos a SP-Pagos para completar el pago...', 'credit-card');
        this.redirectToCheckout(result.checkoutUrl);
      },
      error: err => {
        this.fail(err, 'No se pudo iniciar el pago');
        // Ya hay un pago en proceso: el formulario lo muestra para continuarlo o eliminarlo.
        if ((err as { status?: number })?.status === 409) this.load(() => this.showInProgress());
      }
    });
  }

  /** Muestra en el formulario el pago en proceso (o ninguno). */
  private showInProgress() {
    const m = this.inProgress();
    this.started.set(m ? {
      reference: m.checkoutReference!, checkoutUrl: this.canContinue(m) ? m.checkoutUrl! : null,
      itemName: m.itemName || 'Recarga', amount: Number(m.amount) || 0
    } : null);
  }

  continuePayment(m: SubscriptionMovement) {
    if (!m.checkoutUrl || !m.checkoutReference) return;
    writeStorage(LAST_CHECKOUT_KEY, { reference: m.checkoutReference, tenantId: this.tenantId, startedAt: new Date().toISOString() } satisfies LastCheckout);
    this.redirectToCheckout(m.checkoutUrl);
  }

  /** Vuelve a SP-Pagos con el cobro que se creo desde el formulario. */
  continueStarted() {
    const started = this.started();
    if (!started?.checkoutUrl) return;
    writeStorage(LAST_CHECKOUT_KEY, { reference: started.reference, tenantId: this.tenantId, startedAt: new Date().toISOString() } satisfies LastCheckout);
    this.redirectToCheckout(started.checkoutUrl);
  }

  /** Redireccion directa por HTTPS al checkout alojado (sin popups ni postMessage entre dominios). */
  private redirectToCheckout(url: string) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      this.saving.set(false);
      this.toast.err('El enlace de pago no es válido. Intenta de nuevo.');
      return;
    }
    if (parsed.protocol !== 'https:') {
      this.saving.set(false);
      this.toast.err('El enlace de pago debe usar HTTPS.');
      return;
    }
    window.location.href = parsed.toString();
  }

  /**
   * Elimina una solicitud de pago pendiente para poder iniciar otra sin esperar a que venza. Si SP-Pagos ya la
   * aprobo, las entradas se suman; si la esta procesando, se deja pendiente.
   */
  cancelRequest(reference: string) {
    if (this.cancelling()) return;
    this.cancelling.set(reference);
    this.http.post<SubscriptionMovement>(`${BASE}/checkout/${encodeURIComponent(reference)}/cancel`, {}, tenantHeaders(this.tenantId)).subscribe({
      next: movement => {
        this.cancelling.set(null);
        if (movement.status === 'COMPLETED') {
          this.toast.ok(`Ese pago ya estaba aprobado: ${entriesDelta(movement.entriesDelta)} sumadas a tu saldo`);
          this.buying.set(null);
          this.started.set(null);
          this.context.refreshBalance();
        } else if (movement.status === 'PENDING') {
          this.toast.info('SP-Pagos está procesando este pago. Espera la confirmación antes de intentarlo de nuevo.', 'hourglass');
        } else {
          if (this.started()?.reference === reference) this.started.set(null);
          this.saving.set(false);
          this.toast.ok('Solicitud de pago eliminada. Ya puedes iniciar un nuevo pago');
        }
        this.load();
      },
      error: err => {
        this.cancelling.set(null);
        this.toast.err(apiErrorMessage(err, 'No se pudo eliminar la solicitud de pago'));
      }
    });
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
