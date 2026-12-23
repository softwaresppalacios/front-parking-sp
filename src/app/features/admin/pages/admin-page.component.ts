import { CommonModule } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable, forkJoin } from 'rxjs';
import { API } from '../../../core/api/api.config';
import { AuthService } from '../../../core/auth/auth.service';
import {
  AccessCode, CODE_KIND_LABEL, CodeKind, MOVEMENT_LABEL, Recharge, STATUS_LABEL, SubscriptionAccount, SubscriptionMovement,
  SubscriptionSettings, entries, entriesDelta
} from '../../../core/models/subscription';
import { ToastService } from '../../../core/ui/toast.service';
import { DeleteTenantDialogComponent } from '../../../core/ui/delete-tenant-dialog.component';
import { apiErrorMessage, money } from '../../../core/utils';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { MoneyInputDirective } from '../../../shared/directives/money-input.directive';

const ADMIN = `${API.subscription}/admin`;

export type AdminTab = 'resumen' | 'parqueaderos' | 'recargas' | 'codigos' | 'valores';
export type AdminTenant = { uuid: string; name: string; status: string; createdAt: string; branches: number; members: number; ownerName: string | null; ownerEmail: string | null; ownerPhone: string | null };

/** Fila de la pestaña Parqueaderos: datos del parqueadero + su saldo (la cuenta se crea la primera vez que el parqueadero entra). */
export type TenantRow = { tenant: AdminTenant; account: SubscriptionAccount | null };

type RechargeForm = { uuid: string | null; name: string; description: string; entries: number | null; price: number | null; active: boolean; sortOrder: number | null };
type CodeForm = { uuid: string | null; code: string; description: string; kind: CodeKind; value: number | null; maxRedemptions: number | null; validUntil: string; active: boolean };
type AccountForm = { entryCredits: number | null; suspended: boolean; adminNotes: string };
type SettingsForm = { monthlyCostEntries: number | null; welcomeEntries: number | null; lowBalanceThreshold: number | null };

const MODE_LABEL: Record<string, string> = { ACTIVE: 'Con saldo', EMPTY: 'Sin saldo', SUSPENDED: 'Suspendido' };

@Component({
  selector: 'admin-page',
  standalone: true,
  imports: [MoneyInputDirective, IconComponent, CommonModule, FormsModule, RouterLink, DeleteTenantDialogComponent],
  templateUrl: './admin-page.component.html',
  styleUrl: './admin-page.component.css'
})
export class AdminPageComponent {
  private http = inject(HttpClient);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  money = money;
  entries = entries;
  entriesDelta = entriesDelta;
  kindLabel = CODE_KIND_LABEL;
  statusLabel = STATUS_LABEL;
  kinds = Object.keys(CODE_KIND_LABEL) as CodeKind[];

  tab = signal<AdminTab>('resumen');
  loading = signal(true);
  saving = signal(false);

  recharges = signal<Recharge[]>([]);
  codes = signal<AccessCode[]>([]);
  accounts = signal<SubscriptionAccount[]>([]);
  tenants = signal<AdminTenant[]>([]);
  /** Parqueadero que se va a eliminar (abre la confirmación con su nombre). */
  deletingTenant = signal<AdminTenant | null>(null);
  /** Ultimas recargas de la plataforma (pagos en linea con SP-Pagos; se aprueban solas). */
  payments = signal<SubscriptionMovement[]>([]);
  inProcess = computed(() => this.payments().filter(m => m.status === 'PENDING').length);
  settings = signal<SubscriptionSettings | null>(null);
  settingsForm: SettingsForm = { monthlyCostEntries: null, welcomeEntries: null, lowBalanceThreshold: null };
  search = signal('');

  tenantNames = computed(() => new Map(this.tenants().map(t => [t.uuid, t.name])));
  rows = computed<TenantRow[]>(() => {
    const byId = new Map(this.accounts().map(a => [a.tenantId, a]));
    const term = this.search().trim().toLowerCase();
    return this.tenants()
      .map(tenant => ({ tenant, account: byId.get(tenant.uuid) || null }))
      .filter(row => !term || [row.tenant.name, row.tenant.ownerName, row.tenant.ownerEmail, row.tenant.uuid]
        .some(value => (value || '').toLowerCase().includes(term)));
  });
  stats = computed(() => {
    const accounts = this.accounts();
    return {
      tenants: this.tenants().length,
      withBalance: accounts.filter(a => a.mode === 'ACTIVE' && !a.lowBalance).length,
      low: accounts.filter(a => a.mode === 'ACTIVE' && a.lowBalance).length,
      empty: accounts.filter(a => a.mode !== 'ACTIVE').length,
      entriesUsed: accounts.reduce((sum, a) => sum + a.entriesUsed, 0),
      monthlyMonths: accounts.reduce((sum, a) => sum + a.monthlyMonthsCharged, 0)
    };
  });

  // Modales
  rechargeForm = signal<RechargeForm | null>(null);
  codeForm = signal<CodeForm | null>(null);
  /** Plan de recarga que se va a eliminar (pide confirmacion). */
  deletingRecharge = signal<Recharge | null>(null);
  detail = signal<TenantRow | null>(null);
  detailMovements = signal<SubscriptionMovement[]>([]);
  accountForm = signal<AccountForm | null>(null);
  grant = { rechargeUuid: '', note: '' };

  constructor() {
    this.load();
  }

  load() {
    this.loading.set(true);
    forkJoin({
      recharges: this.http.get<Recharge[]>(`${ADMIN}/recharges`),
      codes: this.http.get<AccessCode[]>(`${ADMIN}/codes`),
      accounts: this.http.get<SubscriptionAccount[]>(`${ADMIN}/accounts`),
      payments: this.http.get<SubscriptionMovement[]>(`${ADMIN}/movements`, { params: { recharges: true } }),
      settings: this.http.get<SubscriptionSettings>(`${ADMIN}/settings`),
      tenants: this.http.get<AdminTenant[]>(`${API.tenant}/admin/tenants`)
    }).subscribe({
      next: data => {
        this.recharges.set(data.recharges);
        this.codes.set(data.codes);
        this.accounts.set(data.accounts);
        this.payments.set(data.payments);
        this.tenants.set(data.tenants);
        this.setSettings(data.settings);
        this.loading.set(false);
      },
      error: err => {
        this.loading.set(false);
        this.toast.err(apiErrorMessage(err, 'No se pudo cargar el panel del super administrador'));
      }
    });
  }

  // ---------- Etiquetas ----------

  tenantName(id: string) { return this.tenantNames().get(id) || id.slice(0, 8); }
  modeLabel(account: SubscriptionAccount | null) {
    if (!account) return 'Sin activar';
    if (account.mode === 'ACTIVE' && account.lowBalance) return 'Saldo bajo';
    return MODE_LABEL[account.mode] || account.mode;
  }
  modeChip(account: SubscriptionAccount | null) {
    if (!account) return '';
    if (account.mode === 'ACTIVE') return account.lowBalance ? 'amber' : 'green';
    return 'red';
  }
  typeLabel(m: SubscriptionMovement) { return MOVEMENT_LABEL[m.type] || m.type; }
  codeValue(code: AccessCode) {
    return code.kind === 'DISCOUNT_PERCENT' ? `${code.value}%` : entries(code.value);
  }
  movementDetail(m: SubscriptionMovement) {
    const parts: string[] = [];
    if (m.entriesDelta) parts.push(entriesDelta(m.entriesDelta));
    if (m.monthlyMonths) parts.push(`${m.monthlyMonths} ${m.monthlyMonths === 1 ? 'mes' : 'meses'}`);
    if (m.discountCode) parts.push(`código ${m.discountCode}${m.discountPercent ? ` (-${m.discountPercent}%)` : ''}`);
    return parts.join(' · ');
  }

  /** Estado del pago para la tabla del resumen. */
  paymentLabel(m: SubscriptionMovement) {
    if (m.status === 'COMPLETED') return m.checkoutReference ? 'Aprobado' : 'Aplicada';
    if (m.status === 'REJECTED') return m.checkoutStatus === 'EXPIRED' ? 'Vencido' : m.checkoutStatus === 'CANCELLED' ? 'Eliminado' : 'Rechazado';
    return m.checkoutStatus === 'PROCESSING' ? 'Procesando' : 'Esperando pago';
  }
  paymentChip(m: SubscriptionMovement) {
    return m.status === 'COMPLETED' ? 'green' : m.status === 'REJECTED' ? 'red' : 'amber';
  }

  // ---------- Parqueaderos ----------

  askDelete(tenant: AdminTenant, event: Event) {
    event.stopPropagation();
    this.deletingTenant.set(tenant);
  }

  onTenantDeleted() {
    this.deletingTenant.set(null);
    this.load();
  }

  openDetail(row: TenantRow) {
    this.detail.set(row);
    const a = row.account;
    this.accountForm.set({ entryCredits: a?.entryCredits ?? 0, suspended: !!a?.suspended, adminNotes: a?.adminNotes || '' });
    this.grant = { rechargeUuid: '', note: '' };
    this.detailMovements.set([]);
    this.loadDetailMovements(row.tenant.uuid);
  }

  closeDetail() { this.detail.set(null); this.accountForm.set(null); }

  private loadDetailMovements(tenantId: string) {
    const params = new HttpParams().set('tenantId', tenantId);
    this.http.get<SubscriptionMovement[]>(`${ADMIN}/movements`, { params }).subscribe({
      next: list => this.detailMovements.set(list.slice(0, 40)),
      error: () => this.detailMovements.set([])
    });
  }

  saveAccount() {
    const row = this.detail();
    const form = this.accountForm();
    if (!row || !form) return;
    if (form.entryCredits == null || form.entryCredits < 0) { this.toast.err('El saldo no puede ser negativo'); return; }
    this.saving.set(true);
    this.http.put<SubscriptionAccount>(`${ADMIN}/accounts/${row.tenant.uuid}`, {
      entryCredits: form.entryCredits,
      suspended: form.suspended,
      adminNotes: form.adminNotes.trim()
    }).subscribe({
      next: account => {
        this.toast.ok(`Cuenta de ${row.tenant.name} actualizada`);
        this.saving.set(false);
        this.replaceAccount(account);
        this.detail.set({ tenant: row.tenant, account });
        this.loadDetailMovements(row.tenant.uuid);
      },
      error: err => this.fail(err, 'No se pudo actualizar la cuenta')
    });
  }

  sendGrant() {
    const row = this.detail();
    if (!row) return;
    if (!this.grant.rechargeUuid) { this.toast.err('Elige la recarga'); return; }
    this.saving.set(true);
    this.http.post<SubscriptionMovement>(`${ADMIN}/accounts/${row.tenant.uuid}/grants`, {
      rechargeUuid: this.grant.rechargeUuid, note: this.grant.note.trim() || null
    }).subscribe({
      next: movement => {
        this.toast.ok(`${entriesDelta(movement.entriesDelta)} para ${row.tenant.name}`);
        this.saving.set(false);
        this.http.get<SubscriptionAccount[]>(`${ADMIN}/accounts`).subscribe(accounts => {
          this.accounts.set(accounts);
          this.openDetail({ tenant: row.tenant, account: accounts.find(a => a.tenantId === row.tenant.uuid) || null });
        });
      },
      error: err => this.fail(err, 'No se pudo asignar la recarga')
    });
  }

  private replaceAccount(account: SubscriptionAccount) {
    this.accounts.update(list => list.some(a => a.tenantId === account.tenantId)
      ? list.map(a => a.tenantId === account.tenantId ? account : a)
      : [...list, account]);
  }

  // ---------- Valores del modelo ----------

  private setSettings(settings: SubscriptionSettings) {
    this.settings.set(settings);
    this.settingsForm = {
      monthlyCostEntries: settings.monthlyCostEntries,
      welcomeEntries: settings.welcomeEntries,
      lowBalanceThreshold: settings.lowBalanceThreshold
    };
  }

  saveSettings() {
    const f = this.settingsForm;
    if (f.monthlyCostEntries == null || f.monthlyCostEntries < 0) { this.toast.err('Ingresa cuántas entradas descuenta cada mes de mensualidad'); return; }
    if (f.welcomeEntries == null || f.welcomeEntries < 0) { this.toast.err('Ingresa las entradas de cortesía por bienvenida (0 si no hay)'); return; }
    if (f.lowBalanceThreshold == null || f.lowBalanceThreshold < 0) { this.toast.err('Ingresa el aviso de saldo bajo'); return; }
    this.save(this.http.put<SubscriptionSettings>(`${ADMIN}/settings`, f), saved => {
      this.setSettings(saved);
      this.toast.ok('Valores guardados');
    });
  }

  /** Precio de referencia de una entrada: el de la recarga activa mas barata por entrada. */
  cheapestEntryPrice = computed(() => {
    const prices = this.recharges().filter(r => r.active && r.entries > 0).map(r => Number(r.price) / r.entries);
    return prices.length ? Math.min(...prices) : null;
  });

  // ---------- Recargas ----------

  newRecharge() { this.rechargeForm.set({ uuid: null, name: '', description: '', entries: null, price: null, active: true, sortOrder: null }); }
  editRecharge(r: Recharge) { this.rechargeForm.set({ uuid: r.uuid, name: r.name, description: r.description || '', entries: r.entries, price: Number(r.price), active: r.active, sortOrder: r.sortOrder }); }

  saveRecharge() {
    const f = this.rechargeForm();
    if (!f) return;
    if (!f.name.trim()) { this.toast.err('Ingresa el nombre de la recarga'); return; }
    if (!f.entries || f.entries < 1) { this.toast.err('La recarga debe incluir al menos 1 entrada'); return; }
    if (f.price == null || f.price < 0) { this.toast.err('Ingresa un precio válido'); return; }
    const body = { name: f.name.trim(), description: f.description.trim() || null, entries: f.entries, price: f.price, active: f.active, sortOrder: f.sortOrder };
    this.save(f.uuid ? this.http.put<Recharge>(`${ADMIN}/recharges/${f.uuid}`, body) : this.http.post<Recharge>(`${ADMIN}/recharges`, body), saved => {
      this.recharges.update(list => upsert(list, saved).sort((a, b) => a.sortOrder - b.sortOrder));
      this.rechargeForm.set(null);
      this.toast.ok(`Recarga ${saved.name} guardada`);
    });
  }

  toggleRecharge(r: Recharge) {
    const body = { name: r.name, description: r.description, entries: r.entries, price: r.price, active: !r.active, sortOrder: r.sortOrder };
    this.save(this.http.put<Recharge>(`${ADMIN}/recharges/${r.uuid}`, body), saved => {
      this.recharges.update(list => upsert(list, saved));
      this.toast.ok(saved.active ? `${saved.name} visible para los parqueaderos` : `${saved.name} oculta`);
    });
  }

  confirmDeleteRecharge() {
    const r = this.deletingRecharge();
    if (!r) return;
    this.saving.set(true);
    this.http.delete<void>(`${ADMIN}/recharges/${r.uuid}`).subscribe({
      next: () => {
        this.saving.set(false);
        this.deletingRecharge.set(null);
        this.recharges.update(list => list.filter(x => x.uuid !== r.uuid));
        this.toast.ok(`Plan ${r.name} eliminado`);
      },
      error: err => this.fail(err, 'No se pudo eliminar el plan')
    });
  }

  pricePerEntry(r: { entries: number | null; price: number | null }) {
    return r.entries && r.price != null ? money(Number(r.price) / r.entries) : '—';
  }

  // ---------- Codigos ----------

  newCode() { this.codeForm.set({ uuid: null, code: '', description: '', kind: 'DISCOUNT_PERCENT', value: null, maxRedemptions: null, validUntil: '', active: true }); }
  editCode(c: AccessCode) { this.codeForm.set({ uuid: c.uuid, code: c.code, description: c.description || '', kind: c.kind, value: c.value, maxRedemptions: c.maxRedemptions, validUntil: c.validUntil || '', active: c.active }); }

  saveCode() {
    const f = this.codeForm();
    if (!f) return;
    const code = f.code.trim().toUpperCase().replace(/\s+/g, '');
    if (code.length < 3) { this.toast.err('El código debe tener al menos 3 caracteres'); return; }
    if (!f.value || f.value < 1) { this.toast.err('El valor debe ser mayor que cero'); return; }
    if (f.kind === 'DISCOUNT_PERCENT' && f.value > 100) { this.toast.err('El descuento no puede pasar de 100%'); return; }
    const body = { code, description: f.description.trim() || null, kind: f.kind, value: f.value, maxRedemptions: f.maxRedemptions || null, validUntil: f.validUntil || null, active: f.active };
    this.save(f.uuid ? this.http.put<AccessCode>(`${ADMIN}/codes/${f.uuid}`, body) : this.http.post<AccessCode>(`${ADMIN}/codes`, body), saved => {
      this.codes.update(list => f.uuid ? upsert(list, saved) : [saved, ...list]);
      this.codeForm.set(null);
      this.toast.ok(`Código ${saved.code} guardado`);
    });
  }

  toggleCode(c: AccessCode) {
    const body = { code: c.code, description: c.description, kind: c.kind, value: c.value, maxRedemptions: c.maxRedemptions, validUntil: c.validUntil, active: !c.active };
    this.save(this.http.put<AccessCode>(`${ADMIN}/codes/${c.uuid}`, body), saved => {
      this.codes.update(list => upsert(list, saved));
      this.toast.ok(saved.active ? `Código ${saved.code} activado` : `Código ${saved.code} desactivado`);
    });
  }

  codeHint(kind: CodeKind) {
    return kind === 'DISCOUNT_PERCENT'
      ? 'Se aplica al comprar una recarga. Valor = porcentaje (1 a 100).'
      : 'El parqueadero lo canjea y esas entradas se suman a su saldo sin pagar.';
  }

  copy(text: string) {
    navigator.clipboard?.writeText(text).then(() => this.toast.ok(`${text} copiado`), () => undefined);
  }

  logout() { this.auth.logout(); }

  // ---------- Utilidades ----------

  private save<T>(request: Observable<T>, done: (saved: T) => void) {
    this.saving.set(true);
    request.subscribe({
      next: saved => { this.saving.set(false); done(saved); },
      error: err => this.fail(err, 'No se pudo guardar')
    });
  }

  private fail(err: unknown, fallback: string) {
    this.saving.set(false);
    this.toast.err(apiErrorMessage(err as Parameters<typeof apiErrorMessage>[0], fallback));
  }
}

function upsert<T extends { uuid: string }>(list: T[], item: T): T[] {
  return list.some(x => x.uuid === item.uuid) ? list.map(x => x.uuid === item.uuid ? item : x) : [...list, item];
}
