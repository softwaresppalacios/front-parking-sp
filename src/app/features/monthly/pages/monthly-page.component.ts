import { entries } from '../../../core/models/subscription';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { API } from '../../../core/api/api.config';
import { AuthService } from '../../../core/auth/auth.service';
import { MonthlySubscription } from '../../../core/models';
import { ParkingContextService } from '../../../core/state/parking-context.service';
import { ToastService } from '../../../core/ui/toast.service';
import { BackdropClickDirective } from '../../../shared/directives/backdrop-click.directive';
import {
  apiErrorMessage, VEHICLE_TYPES, cleanPlate, dateKey, daysUntil, displayPlate, requiresPlate, vehicleIdLabel, formatPlate, hhmm, money, parseDateKey, paymentMethodMeta, readStorage, shortDate, validPhone,
  tenantHeaders, tenantIdFromRoute, vehicleMeta, whatsappUrl, writeStorage
} from '../../../core/utils';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { MoneyInputDirective } from '../../../shared/directives/money-input.directive';

type Status = 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
type Tab = Status;
type Modal = 'new' | 'edit' | 'renew' | 'cancel' | null;

const DEFAULT_PRICES: Record<string, number> = { CAR: 40000, MOTORCYCLE: 20000, HEAVY: 80000, BICYCLE: 10000 };

@Component({
  selector: 'monthly-page',
  standalone: true,
  imports: [MoneyInputDirective, IconComponent, CommonModule, FormsModule, BackdropClickDirective],
  templateUrl: './monthly-page.component.html'
})
export class MonthlyPageComponent {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private toast = inject(ToastService);
  context = inject(ParkingContextService);
  tenantId = tenantIdFromRoute(this.route);
  /** Propietario o admin: pueden cambiar placa, tipo y valor, y cancelar. Renovar y corregir los datos personales del cliente lo puede hacer cualquier rol. */
  canManage = inject(AuthService).canManage(this.tenantId);
  vehicleTypes = VEHICLE_TYPES;
  durations = [1, 2, 3, 6, 12];

  tab = signal<Tab>('ACTIVE');
  query = signal('');
  modal = signal<Modal>(null);
  saving = signal(false);
  /** Mensualidad sobre la que se edita, renueva o cancela. */
  selected = signal<MonthlySubscription | null>(null);
  lastWelcome = signal('');
  /** uuid de la mensualidad cuyo recordatorio se esta enviando. */
  reminding = signal('');
  /** Enlace de WhatsApp para recordar a mano cuando el envio automatico falla. */
  manualReminder = signal('');

  prices = readStorage<Record<string, number>>(this.pricesKey(), { ...DEFAULT_PRICES });
  form = this.emptyForm();
  editForm = { customerName: '', customerDocument: '', customerPhone: '', plate: '', vehicleType: 'CAR', amount: 0 };
  renewForm = { months: 1, amount: 0, paymentMethod: 'CASH', onlineReference: '' };
  cancelReason = '';

  /**
   * Una tarjeta por placa. Si una placa tiene varias filas (renovaciones antiguas guardadas como filas nuevas),
   * se muestra la no cancelada con vencimiento mas lejano; si todas estan canceladas, la ultima cancelada.
   */
  subscriptions = computed(() => {
    const byPlate = new Map<string, MonthlySubscription>();
    this.context.subscriptions().forEach(item => {
      // Sin placa, el vehiculo se identifica por la cedula y el tipo.
      const key = item.plate || `CC:${item.customerDocument}:${item.vehicleType}`;
      const current = byPlate.get(key);
      if (!current || this.rank(item) > this.rank(current)) byPlate.set(key, item);
    });
    return [...byPlate.values()].sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  });
  counts = computed(() => {
    const counts: Record<Status, number> = { ACTIVE: 0, EXPIRED: 0, CANCELLED: 0 };
    this.subscriptions().forEach(item => counts[this.statusOf(item)]++);
    return counts;
  });
  visible = computed(() => {
    const query = this.query().trim().toUpperCase();
    const queryPlate = cleanPlate(query);
    return this.subscriptions()
      .filter(item => this.statusOf(item) === this.tab())
      .filter(item => !query
        || item.customerName.toUpperCase().includes(query)
        || (queryPlate && (item.plate || '').includes(queryPlate))
        || (item.customerDocument || '').includes(query));
  });
  expiring = computed(() => this.subscriptions().filter(item => this.statusOf(item) === 'ACTIVE' && daysUntil(item.expiresAt) <= 10));
  fixedIncome = computed(() => this.context.activeSubscriptions().reduce((sum, item) => sum + Number(item.amount || 0), 0));
  byType = computed(() => this.vehicleTypes
    .map(type => {
      const items = this.context.activeSubscriptions().filter(item => item.vehicleType === type);
      return { type, label: `${vehicleMeta(type).short}s`, count: items.length, amount: items.reduce((sum, item) => sum + Number(item.amount || 0), 0) };
    })
    .filter(row => row.count > 0));

  constructor() {
    this.context.refreshSubscriptions();
  }

  statusOf(item: MonthlySubscription): Status {
    if (item.status) return item.status;
    if (!item.active && item.cancelledAt) return 'CANCELLED';
    return daysUntil(item.expiresAt) < 0 ? 'EXPIRED' : 'ACTIVE';
  }

  days(item: MonthlySubscription) { return daysUntil(item.expiresAt); }

  daysClass(item: MonthlySubscription) {
    const days = this.days(item);
    return days <= 3 ? 'exp' : days <= 10 ? 'warn' : 'ok';
  }

  // ── Nueva ──
  openNew() {
    this.form = this.emptyForm();
    this.context.refreshBalance();
    this.modal.set('new');
  }

  onTypeChange(type: string) {
    this.form.vehicleType = type;
    this.form.amount = this.prices[type] || 0;
  }

  onPlateChange(value: string) { this.form.plate = formatPlate(value); }

  /** Fecha minima de inicio: no se crean mensualidades en dias pasados. */
  today() { return dateKey(new Date()); }

  endDate() {
    if (!this.form.startsAt) return '';
    const date = parseDateKey(this.form.startsAt);
    date.setMonth(date.getMonth() + (Number(this.form.months) || 1));
    return dateKey(date);
  }

  typeOption(type: string) {
    return vehicleMeta(type).short;
  }

  save() {
    if (this.lacksBalance(this.form.months)) { this.toast.err(this.balanceHint(this.form.months) || 'Saldo de entradas insuficiente'); return; }
    const withPlate = this.hasPlate(this.form.vehicleType);
    const plate = withPlate ? cleanPlate(this.form.plate) : null;
    if (!this.form.customerName.trim()) { this.toast.err('Ingrese el nombre del cliente'); return; }
    if (this.form.customerPhone.replace(/\D/g, '').length < 7) { this.toast.err('Ingrese el celular del cliente'); return; }
    if (withPlate && (!plate || plate.length < 5)) { this.toast.err('Ingrese una placa válida'); return; }
    if (!withPlate && this.form.customerDocument.replace(/[^0-9A-Za-z]/g, '').length < 5) {
      this.toast.err(`${this.context.vehicleName(this.form.vehicleType)} no tiene placa: ingrese la cédula del cliente`); return;
    }
    if (!(Number(this.form.amount) > 0)) { this.toast.err('Ingrese el valor de la mensualidad'); return; }
    if (!this.form.startsAt) { this.toast.err('Ingrese la fecha de inicio'); return; }
    if (this.form.startsAt < this.today()) { this.toast.err('La fecha de inicio no puede ser anterior a hoy'); return; }
    this.saving.set(true);
    this.http.post<MonthlySubscription>(`${API.operation}/monthly-subscriptions`, {
      customerName: this.form.customerName.trim(),
      customerDocument: this.form.customerDocument.trim(),
      customerPhone: this.form.customerPhone.trim(),
      plate,
      vehicleType: this.form.vehicleType,
      amount: Number(this.form.amount),
      paymentMethod: this.form.paymentMethod,
      onlineReference: this.form.paymentMethod === 'ONLINE' ? this.form.onlineReference.trim() || null : null,
      startsAt: this.form.startsAt,
      months: Number(this.form.months) || 1
    }, tenantHeaders(this.tenantId)).subscribe({
      // El backend crea la mensualidad y registra su cobro en caja en la misma operacion.
      next: subscription => {
        this.rememberPrice(subscription.vehicleType, Number(this.form.amount));
        this.context.addSubscription(subscription);
        this.context.refreshBalance();
        this.toast.ok(`Mensualidad registrada y pago ingresado a caja (${paymentMethodMeta(subscription.paymentMethod).label.toLowerCase()})`);
        this.announcePayment(subscription, 'registrada');
        this.finish('ACTIVE');
      },
      error: err => this.fail(err, 'No se pudo registrar la mensualidad')
    });
  }

  // ── Editar ──
  openEdit(item: MonthlySubscription) {
    this.selected.set(item);
    this.editForm = {
      customerName: item.customerName,
      customerDocument: item.customerDocument || '',
      customerPhone: item.customerPhone || '',
      plate: item.plate ? displayPlate(item.plate) : '',
      vehicleType: item.vehicleType,
      amount: Number(item.amount) || 0
    };
    this.modal.set('edit');
  }

  onEditPlateChange(value: string) { this.editForm.plate = formatPlate(value); }

  saveEdit() {
    const item = this.selected();
    if (!item) return;
    const withPlate = this.editHasPlate();
    const plate = withPlate ? cleanPlate(this.editForm.plate) : null;
    if (!this.editForm.customerName.trim()) { this.toast.err('Ingrese el nombre del cliente'); return; }
    if (this.editForm.customerPhone.trim() && !validPhone(this.editForm.customerPhone)) { this.toast.err('Ingrese un celular válido'); return; }
    if (withPlate && (!plate || plate.length < 5)) { this.toast.err('Ingrese una placa válida'); return; }
    if (!withPlate && this.editForm.customerDocument.replace(/[^0-9A-Za-z]/g, '').length < 5) { this.toast.err('Ingrese la cédula del cliente'); return; }
    if (!(Number(this.editForm.amount) >= 0)) { this.toast.err('Ingrese el valor mensual'); return; }
    this.saving.set(true);
    const customer = {
      customerName: this.editForm.customerName.trim(),
      customerDocument: this.editForm.customerDocument.trim(),
      customerPhone: this.editForm.customerPhone.trim()
    };
    // Un cajero solo corrige los datos personales; placa, tipo y valor son del propietario o administrador.
    const url = `${API.operation}/monthly-subscriptions/${item.uuid}${this.canManage ? '' : '/customer'}`;
    const body = this.canManage ? { ...customer, plate, vehicleType: this.editForm.vehicleType, amount: Number(this.editForm.amount) } : customer;
    this.http.put<MonthlySubscription>(url, body, tenantHeaders(this.tenantId)).subscribe({
      next: updated => {
        this.context.replaceSubscription(updated);
        this.toast.ok(`Mensualidad de ${vehicleIdLabel(updated.plate, updated.customerDocument)} actualizada`);
        this.finish();
      },
      error: err => this.fail(err, 'No se pudo actualizar la mensualidad')
    });
  }

  // ── Renovar ──
  /** El saldo no alcanza para estos meses (o la cuenta esta suspendida): no se deja guardar. El servidor tambien lo rechaza. */
  lacksBalance(months: number | string | null | undefined) {
    const balance = this.context.balance();
    if (!balance) return false;
    return balance.suspended || balance.entryCredits < balance.monthlyCostEntries * (Number(months) || 1);
  }

  /** Cuantas entradas del saldo del parqueadero descuenta vender o renovar estos meses (modelo de recargas). */
  balanceHint(months: number | string | null | undefined) {
    const balance = this.context.balance();
    if (!balance || !balance.monthlyCostEntries) return '';
    const cost = balance.monthlyCostEntries * (Number(months) || 1);
    const after = balance.entryCredits - cost;
    if (after < 0) return `Saldo insuficiente: necesita ${entries(cost)} y el parqueadero tiene ${entries(balance.entryCredits)}. El propietario debe hacer una recarga.`;
    return `Descuenta ${entries(cost)} del saldo del parqueadero (quedan ${entries(after)}).`;
  }

  openRenew(item: MonthlySubscription) {
    this.selected.set(item);
    this.renewForm = { months: 1, amount: Number(item.amount) || 0, paymentMethod: 'CASH', onlineReference: '' };
    this.context.refreshBalance();
    this.modal.set('renew');
  }

  onRenewMonthsChange(months: number) {
    this.renewForm.months = months;
    this.renewForm.amount = (Number(this.selected()?.amount) || 0) * months;
  }

  /** Periodo que cubrira la renovacion: desde el vencimiento si sigue vigente, desde hoy si ya vencio. */
  renewPeriod() {
    const item = this.selected();
    if (!item) return { from: '', to: '' };
    const from = this.days(item) < 0 ? new Date() : parseDateKey(item.expiresAt);
    const to = new Date(from);
    to.setMonth(to.getMonth() + (Number(this.renewForm.months) || 1));
    return { from: dateKey(from), to: dateKey(to) };
  }

  saveRenew() {
    if (this.lacksBalance(this.renewForm.months)) { this.toast.err(this.balanceHint(this.renewForm.months) || 'Saldo de entradas insuficiente'); return; }
    const item = this.selected();
    if (!item) return;
    if (!(Number(this.renewForm.amount) > 0)) { this.toast.err('Ingrese el valor a cobrar'); return; }
    this.saving.set(true);
    this.http.post<MonthlySubscription>(`${API.operation}/monthly-subscriptions/${item.uuid}/renew`, {
      months: Number(this.renewForm.months) || 1,
      amount: Number(this.renewForm.amount),
      paymentMethod: this.renewForm.paymentMethod,
      onlineReference: this.renewForm.paymentMethod === 'ONLINE' ? this.renewForm.onlineReference.trim() || null : null
    }, tenantHeaders(this.tenantId)).subscribe({
      next: renewed => {
        this.context.replaceSubscription(renewed);
        this.context.refreshBalance();
        this.toast.ok(`Mensualidad de ${vehicleIdLabel(renewed.plate, renewed.customerDocument)} renovada hasta el ${shortDate(renewed.expiresAt)} · ${money(this.renewForm.amount)} a caja`);
        this.announcePayment(renewed, 'renovada');
        this.finish('ACTIVE');
      },
      error: err => this.fail(err, 'No se pudo renovar la mensualidad')
    });
  }

  // ── Cancelar ──
  openCancel(item: MonthlySubscription) {
    this.selected.set(item);
    this.cancelReason = '';
    this.modal.set('cancel');
  }

  confirmCancel() {
    const item = this.selected();
    if (!item) return;
    this.saving.set(true);
    this.http.post<MonthlySubscription>(`${API.operation}/monthly-subscriptions/${item.uuid}/cancel`, {
      reason: this.cancelReason.trim() || null
    }, tenantHeaders(this.tenantId)).subscribe({
      next: cancelled => {
        this.context.replaceSubscription(cancelled);
        this.toast.ok(`Mensualidad de ${vehicleIdLabel(cancelled.plate, cancelled.customerDocument)} cancelada`);
        this.finish();
      },
      error: err => this.fail(err, 'No se pudo cancelar la mensualidad')
    });
  }

  closeModal() {
    if (!this.saving()) this.modal.set(null);
  }

  /**
   * Envia ya el recordatorio con la plantilla de WhatsApp del servidor. Si no se puede (plantilla en revision,
   * envio en pausa...), deja a mano un enlace para mandarlo desde WhatsApp del equipo.
   */
  remind(item: MonthlySubscription) {
    const first = item.customerName.split(' ')[0];
    this.reminding.set(item.uuid);
    this.manualReminder.set('');
    this.http.post<{ sent: boolean; error?: string }>(`${API.operation}/monthly-subscriptions/${item.uuid}/reminder`, {}, tenantHeaders(this.tenantId)).subscribe({
      next: status => {
        this.reminding.set('');
        this.context.refreshSubscriptions();
        if (status.sent) {
          this.toast.ok(`Recordatorio enviado por WhatsApp a ${first}`, 'brand-whatsapp');
        } else {
          this.offerManualReminder(item, status.error || 'No se pudo enviar el recordatorio');
        }
      },
      error: err => {
        this.reminding.set('');
        this.offerManualReminder(item, apiErrorMessage(err, 'No se pudo enviar el recordatorio'));
      }
    });
  }

  private offerManualReminder(item: MonthlySubscription, reason: string) {
    const first = item.customerName.split(' ')[0];
    const text = [
      `Hola ${first} 👋`,
      `Te recordamos que tu mensualidad en ${this.context.parkingName()} para ${vehicleIdLabel(item.plate, item.customerDocument)} vence el ${shortDate(item.expiresAt)}.`,
      'Renuévala para seguir disfrutando tu espacio. ¡Gracias! 🅿️'
    ].join('\n');
    this.manualReminder.set(whatsappUrl(item.customerPhone, text));
    this.toast.err(`${reason}. Puedes enviarlo manualmente con el botón "Recordar desde mi WhatsApp".`);
  }

  shortDate = shortDate;
  dateKey = dateKey;
  hhmm = hhmm;
  money = money;
  plate = displayPlate;
  meta = vehicleMeta;
  /** Placa, o "Sin placa · CC ..." para las mensualidades de vehículos sin placa. */
  idOf(item: MonthlySubscription) { return vehicleIdLabel(item.plate, item.customerDocument); }
  /** Tipos sin placa (bicicletas...): la mensualidad se identifica con la cédula del cliente. */
  hasPlate(type: string) { return requiresPlate(type); }
  /** Al editar, con el mismo tipo se conserva como se identificaba (placa o cédula), igual que en el servidor. */
  editHasPlate() {
    const item = this.selected();
    return item && this.editForm.vehicleType === item.vehicleType ? !!item.plate : requiresPlate(this.editForm.vehicleType);
  }
  methodLabel = (method?: string) => paymentMethodMeta(method).label;

  /** Mayor prioridad: no cancelada; entre iguales, la que vence mas tarde. */
  private rank(item: MonthlySubscription) {
    return (this.statusOf(item) === 'CANCELLED' ? 0 : 1e10) + parseDateKey(item.expiresAt).getTime() / 1e5;
  }

  private finish(tab?: Tab) {
    this.saving.set(false);
    this.modal.set(null);
    if (tab) this.tab.set(tab);
  }

  private fail(err: unknown, fallback: string) {
    this.toast.err(apiErrorMessage(err as { status?: number; error?: { message?: string } }, fallback));
    this.saving.set(false);
  }

  private rememberPrice(type: string, amount: number) {
    this.prices = { ...this.prices, [type]: amount };
    writeStorage(this.pricesKey(), this.prices);
  }

  /**
   * El servidor confirma el pago al cliente con la plantilla de WhatsApp. Si salio, no hace falta el boton manual;
   * si fallo (o el canal esta en pausa), se explica y queda el boton para enviarlo desde el WhatsApp del cajero.
   */
  private announcePayment(subscription: MonthlySubscription, action: 'registrada' | 'renovada') {
    const status = subscription.paymentWhatsapp;
    if (status?.sent) {
      this.lastWelcome.set('');
      window.setTimeout(() => this.toast.info(`Confirmación de pago enviada por WhatsApp a ${subscription.customerName}`, 'brand-whatsapp'), 900);
      return;
    }
    if (status && !status.sent) {
      window.setTimeout(() => this.toast.info(`No se envió la confirmación por WhatsApp: ${status.error || 'error desconocido'}. Puedes enviarla desde tu WhatsApp.`, 'alert-triangle'), 900);
    }
    this.prepareConfirmation(subscription, action);
  }

  private prepareConfirmation(subscription: MonthlySubscription, action: 'registrada' | 'renovada') {
    if (!subscription.customerPhone) return;
    const text = [
      '🅿️ *SP Parqueaderos*',
      `Mensualidad ${action} en ${this.context.parkingName()}`,
      `Placa: ${subscription.plate ? displayPlate(subscription.plate) : 'Sin placa · CC ' + (subscription.customerDocument || '—')}`,
      `Vigencia: ${shortDate(subscription.startsAt)} al ${shortDate(subscription.expiresAt)}`
    ].join('\n');
    this.lastWelcome.set(whatsappUrl(subscription.customerPhone, text));
  }

  private emptyForm() {
    return {
      customerName: '',
      customerDocument: '',
      customerPhone: '',
      plate: '',
      vehicleType: 'CAR',
      amount: this.prices?.['CAR'] ?? DEFAULT_PRICES['CAR'],
      paymentMethod: 'CASH',
      onlineReference: '',
      startsAt: dateKey(new Date()),
      months: 1
    };
  }

  private pricesKey() { return `sp_monthly_prices_${tenantIdFromRoute(this.route)}`; }
}
