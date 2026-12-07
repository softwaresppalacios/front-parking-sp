import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { API } from '../../../core/api/api.config';
import {
  MOVEMENT_LABEL, Recharge, STATUS_LABEL, SubscriptionCatalog, SubscriptionMovement, SubscriptionStatus, entries, entriesDelta
} from '../../../core/models/subscription';
import { ParkingContextService } from '../../../core/state/parking-context.service';
import { ToastService } from '../../../core/ui/toast.service';
import { apiErrorMessage, money, tenantHeaders, tenantIdFromRoute } from '../../../core/utils';

const BASE = `${API.subscription}/subscription`;

/** Saldo de entradas del parqueadero: comprar recargas, canjear codigos e historial. Propietario o administrador. */
@Component({
  selector: 'recharges-page',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './recharges-page.component.html',
  styleUrl: './recharges-page.component.css'
})
export class RechargesPageComponent {
  private http = inject(HttpClient);
  private toast = inject(ToastService);
  private context = inject(ParkingContextService);
  private tenantId = tenantIdFromRoute(inject(ActivatedRoute));
  money = money;
  entries = entries;
  entriesDelta = entriesDelta;
  statusLabel = STATUS_LABEL;

  loading = signal(true);
  saving = signal(false);
  status = signal<SubscriptionStatus | null>(null);
  catalog = signal<SubscriptionCatalog | null>(null);
  movements = signal<SubscriptionMovement[]>([]);
  pending = computed(() => this.movements().filter(m => m.status === 'PENDING'));

  buying = signal<Recharge | null>(null);
  discountCode = '';
  redeemCode = '';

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

  openBuy(recharge: Recharge) {
    this.discountCode = '';
    this.buying.set(recharge);
  }

  confirmBuy() {
    const recharge = this.buying();
    if (!recharge) return;
    this.saving.set(true);
    this.http.post<SubscriptionMovement>(`${BASE}/purchases`, {
      rechargeUuid: recharge.uuid, discountCode: this.discountCode.trim() || null
    }, tenantHeaders(this.tenantId)).subscribe({
      next: movement => {
        this.saving.set(false);
        this.buying.set(null);
        this.toast.ok(movement.status === 'COMPLETED'
          ? `${entriesDelta(movement.entriesDelta)} sumadas a tu saldo`
          : `Recarga solicitada por ${money(movement.amount)}. Las entradas se suman cuando SP Parqueaderos confirme el pago`);
        this.load();
        this.context.refreshBalance();
      },
      error: err => this.fail(err, 'No se pudo solicitar la recarga')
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

  private setStatus(status: SubscriptionStatus) {
    this.status.set(status);
    this.context.balance.set(status);
  }

  private fail(err: unknown, fallback: string) {
    this.saving.set(false);
    this.toast.err(apiErrorMessage(err as Parameters<typeof apiErrorMessage>[0], fallback));
  }
}
