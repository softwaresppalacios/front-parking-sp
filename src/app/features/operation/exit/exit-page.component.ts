import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { API } from '../../../core/api/api.config';
import { PaymentMethod, PricingCalculation, Ticket } from '../../../core/models';
import { ParkingContextService } from '../../../core/state/parking-context.service';
import { TicketPrinterService } from '../../../core/ui/ticket-printer.service';
import { ToastService } from '../../../core/ui/toast.service';
import {
  apiErrorMessage, cleanPlate, dateKey, shortDate, estimateCharge, helmetLockersOf, displayPlate, durationText, formatPlate, hhmm, minutesBetween, money, paymentMethodMeta, tenantHeaders, tenantIdFromRoute, vehicleIdLabel, vehicleMeta
} from '../../../core/utils';
import { DriverEditDialogComponent } from '../../../shared/components/driver-edit/driver-edit-dialog.component';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { MoneyInputDirective } from '../../../shared/directives/money-input.directive';

@Component({
  selector: 'exit-page',
  standalone: true,
  imports: [DriverEditDialogComponent, MoneyInputDirective, IconComponent, CommonModule, FormsModule],
  templateUrl: './exit-page.component.html'
})
export class ExitPageComponent {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private toast = inject(ToastService);
  private printer = inject(TicketPrinterService);
  context = inject(ParkingContextService);
  tenantId = tenantIdFromRoute(this.route);

  search = '';
  /** Buscar por cédula del dueño: así se encuentran las bicicletas y demás vehículos sin placa. */
  byDocument = signal(false);
  /** Varios vehículos adentro con la misma cédula: el cajero elige cuál sale. */
  matches = signal<Ticket[]>([]);
  paymentMethod = signal<PaymentMethod>('CASH');
  /** Comprobante del pago en linea (opcional). */
  onlineReference = '';
  found = signal<Ticket | null>(null);
  /** Editando nombre, cédula o celular del dueño. */
  editingDriver = signal(false);
  total = signal(0);
  /** Descuento de monto exacto en pesos (no porcentaje). El servidor valida que no supere el total. */
  discount = signal(0);
  discountReason = '';
  showDiscount = signal(false);
  /** Lo que se cobra: total de la tarifa menos el descuento. */
  payable = computed(() => Math.max(0, this.total() - this.discount()));
  searching = signal(false);
  paying = signal(false);
  now = signal(new Date());
  activeTickets = signal<Ticket[]>([]);

  minutes = computed(() => this.found() ? minutesBetween(this.found()!.checkedInAt, this.now()) : 0);
  rule = computed(() => this.found() ? this.context.rule(this.found()!.vehicleType) : undefined);
  /** Ultimo calculo del servidor; mientras llega se usa la estimacion local con la misma regla. */
  calculation = signal<PricingCalculation | null>(null);
  /** Renglones del cobro: dias, primera hora y horas adicionales, como los calcula pricing-service. */
  breakdown = computed(() => {
    const rule = this.rule();
    if (!rule) return [];
    if (rule.pricingModel === 'FLAT') return [{ label: 'Tarifa plana', amount: Number(rule.flatAmount) || 0 }];
    const charge = this.calculation() ?? estimateCharge(rule, this.minutes());
    const day = Number(rule.dayAmount) || 0;
    const additional = Number(rule.additionalHourAmount ?? rule.hourlyAmount) || 0;
    const rows: { label: string; amount: number }[] = [];
    if (charge.days) rows.push({ label: `${charge.days} ${charge.days === 1 ? 'día' : 'días'} × ${money(day)}`, amount: charge.days * day });
    if (charge.firstHourCharged) rows.push({ label: 'Primera hora', amount: Number(rule.hourlyAmount) || 0 });
    if (charge.additionalMinutes) {
      rows.push({ label: `Tiempo adicional: ${durationText(charge.additionalMinutes)} (${money(additional)}/h)`, amount: Number(charge.additionalAmount) || 0 });
    }
    return rows;
  });
  latestActive = computed(() => this.activeTickets()[0] || null);

  private lastPricedMinute = -1;

  constructor() {
    this.loadActive();
    const timer = window.setInterval(() => {
      this.now.set(new Date());
      // La lista de vehiculos adentro se actualiza cada 30 s (entradas registradas en otra caja).
      if (!this.found() && new Date().getSeconds() % 30 === 0) this.loadActive();
      const ticket = this.found();
      // El total se recalcula con el pricing-service cada minuto mientras el vehiculo esta seleccionado.
      if (ticket && !this.paying() && Math.floor(this.minutes()) !== this.lastPricedMinute && new Date().getSeconds() === 0) {
        this.price(ticket).subscribe({ next: result => this.applyPrice(result), error: () => undefined });
      }
    }, 1000);
    inject(DestroyRef).onDestroy(() => window.clearInterval(timer));

    const plate = this.route.snapshot.queryParamMap.get('placa');
    const document = this.route.snapshot.queryParamMap.get('cedula');
    if (plate) {
      this.search = formatPlate(plate);
      this.find();
    } else if (document) {
      this.byDocument.set(true);
      this.onSearchChange(document);
      this.find();
    }
  }

  loadActive() {
    this.http.get<Ticket[]>(`${API.operation}/tickets/active`, tenantHeaders(this.tenantId)).subscribe({
      next: tickets => this.activeTickets.set(tickets),
      error: () => this.activeTickets.set([])
    });
  }

  onSearchChange(value: string) {
    this.search = this.byDocument() ? (value || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 20) : formatPlate(value);
  }

  setMode(byDocument: boolean) {
    if (this.byDocument() === byDocument) return;
    this.byDocument.set(byDocument);
    this.search = '';
    this.matches.set([]);
  }

  /** Placa del ticket, o "Sin placa · CC ..." si el vehículo no tiene placa. */
  idOf(ticket: Ticket) { return vehicleIdLabel(ticket.plate, ticket.driverDocument); }

  /**
   * Vehículos adentro que coinciden con lo escrito (en cualquier parte de la placa, o de la cédula en modo
   * cédula). Sin texto, todos los que están adentro. Se muestran como tarjetas para elegir con un clic.
   */
  liveMatches() {
    const query = this.byDocument() ? this.search.trim() : cleanPlate(this.search);
    const tickets = this.activeTickets().filter(ticket => {
      if (!query) return true;
      const value = this.byDocument() ? (ticket.driverDocument || '') : (ticket.plate || '');
      return value.toUpperCase().includes(query);
    });
    // Primero las que empiezan con lo escrito; luego por hora de entrada (la mas reciente primero).
    return tickets.sort((a, b) => {
      const va = (this.byDocument() ? a.driverDocument : a.plate) || '';
      const vb = (this.byDocument() ? b.driverDocument : b.plate) || '';
      const sa = query && va.toUpperCase().startsWith(query) ? 0 : 1;
      const sb = query && vb.toUpperCase().startsWith(query) ? 0 : 1;
      return sa - sb || b.checkedInAt.localeCompare(a.checkedInAt);
    });
  }

  /** Placa (o cédula) partida en tres para resaltar la parte que coincide con lo escrito. */
  highlight(ticket: Ticket) {
    const text = this.byDocument() || !ticket.plate ? (ticket.plate ? displayPlate(ticket.plate) : 'CC ' + (ticket.driverDocument || '')) : displayPlate(ticket.plate);
    const query = this.byDocument() ? this.search.trim() : cleanPlate(this.search);
    if (!query) return { before: text, match: '', after: '' };
    // Se busca sobre el texto sin espacios y se traduce la posicion al texto mostrado ("ABC 123").
    const compact: number[] = [];
    [...text].forEach((ch, index) => { if (ch !== ' ') compact.push(index); });
    const plain = text.replace(/ /g, '').toUpperCase();
    const at = plain.indexOf(query);
    if (at < 0) return { before: text, match: '', after: '' };
    const start = compact[at], end = compact[at + query.length - 1] + 1;
    return { before: text.slice(0, start), match: text.slice(start, end), after: text.slice(end) };
  }

  /** Tiempo adentro de un vehículo de la lista. */
  stayOf(ticket: Ticket) { return durationText(minutesBetween(ticket.checkedInAt, this.now())); }
  /** Hora de entrada; si no fue hoy, también la fecha. */
  enteredText(ticket: Ticket) {
    return dateKey(ticket.checkedInAt) === dateKey(this.now()) ? hhmm(ticket.checkedInAt) : `${shortDate(ticket.checkedInAt)} ${hhmm(ticket.checkedInAt)}`;
  }

  useLatest() {
    const ticket = this.latestActive();
    if (!ticket) return;
    this.byDocument.set(!ticket.plate);
    this.search = ticket.plate ? displayPlate(ticket.plate) : ticket.driverDocument || '';
    this.select(ticket);
  }

  find() {
    if (this.byDocument()) { this.findByDocument(); return; }
    const plate = cleanPlate(this.search);
    if (!plate || plate.length < 5) { this.toast.err('Ingrese una placa válida'); return; }
    this.searching.set(true);
    this.http.get<Ticket>(`${API.operation}/tickets/by-plate/${plate}`, tenantHeaders(this.tenantId)).subscribe({
      next: ticket => this.select(ticket),
      error: err => {
        this.found.set(null);
        this.searching.set(false);
        this.toast.err(err?.status === 404 ? `No hay un vehículo adentro con placa ${displayPlate(plate)}` : apiErrorMessage(err, 'No se pudo consultar el vehículo'));
      }
    });
  }

  private findByDocument() {
    const document = this.search.trim();
    if (document.length < 5) { this.toast.err('Ingrese la cédula del dueño'); return; }
    this.searching.set(true);
    this.matches.set([]);
    this.http.get<Ticket[]>(`${API.operation}/tickets/by-document/${encodeURIComponent(document)}`, tenantHeaders(this.tenantId)).subscribe({
      next: tickets => {
        if (tickets.length === 1) { this.select(tickets[0]); return; }
        this.found.set(null);
        this.searching.set(false);
        if (!tickets.length) { this.toast.err(`No hay vehículos adentro registrados con la cédula ${document}`); return; }
        this.matches.set(tickets);
      },
      error: err => {
        this.found.set(null);
        this.searching.set(false);
        this.toast.err(apiErrorMessage(err, 'No se pudo consultar el vehículo'));
      }
    });
  }

  /** Carga el vehículo elegido y pide su tarifa al servidor. */
  select(ticket: Ticket) {
    this.searching.set(true);
    this.matches.set([]);
    this.now.set(new Date());
    this.found.set(ticket);
    this.calculation.set(null);
    this.paymentMethod.set('CASH');
    this.onlineReference = '';
    this.resetDiscount();
    if (ticket.plate) this.search = displayPlate(ticket.plate);
    if (ticket.monthlySubscription) {
      this.total.set(0);
      this.searching.set(false);
      return;
    }
    this.price(ticket).subscribe({
      next: result => { this.applyPrice(result); this.searching.set(false); },
      error: err => { this.toast.err(apiErrorMessage(err, 'No se pudo calcular la tarifa de este vehículo')); this.searching.set(false); }
    });
  }

  /** El servidor calcula el valor final y registra la salida y el cobro en caja en una sola operacion. */
  confirm() {
    const ticket = this.found();
    if (!ticket || this.paying()) return;
    if (!ticket.monthlySubscription && this.discount() > this.total()) {
      this.toast.err(`El descuento no puede ser mayor que el total (${money(this.total())})`);
      return;
    }
    this.paying.set(true);
    this.checkOut(ticket);
  }

  /** Aplica los datos corregidos sin volver a calcular el cobro ni perder el descuento escrito. */
  onDriverSaved(ticket: Ticket) {
    this.editingDriver.set(false);
    this.found.set(ticket);
    this.activeTickets.update(items => items.map(item => item.uuid === ticket.uuid ? ticket : item));
    if (!ticket.plate) this.search = ticket.driverDocument || '';
  }

  /** Reimprime el ticket de entrada (por ejemplo, si el conductor lo perdio). */
  reprint() {
    const ticket = this.found();
    if (ticket) this.printer.print(ticket, { reprint: true });
  }

  cancel() {
    this.found.set(null);
    this.matches.set([]);
    this.search = '';
    this.resetDiscount();
  }

  setDiscount(value: number | string | null) {
    this.discount.set(Math.max(0, Math.round(Number(value) || 0)));
  }

  toggleDiscount() {
    if (this.showDiscount()) this.resetDiscount();
    else this.showDiscount.set(true);
  }

  private resetDiscount() {
    this.discount.set(0);
    this.discountReason = '';
    this.showDiscount.set(false);
  }

  elapsedText() { return durationText(this.minutes()); }
  rateText() {
    const rule = this.rule();
    if (!rule) return '—';
    if (rule.pricingModel === 'FLAT') return `${money(rule.flatAmount)} tarifa plana`;
    return `1ª hora ${money(rule.hourlyAmount)} · adicional ${money(rule.additionalHourAmount ?? rule.hourlyAmount)}`;
  }
  methodLabel() { return paymentMethodMeta(this.paymentMethod()).label; }

  meta = vehicleMeta;
  helmets = helmetLockersOf;
  money = money;
  hhmm = hhmm;
  plate = displayPlate;

  private price(ticket: Ticket) {
    return this.http.post<PricingCalculation>(
      `${API.pricing}/pricing/calculate`,
      { ticketUuid: ticket.uuid, vehicleType: ticket.vehicleType, checkedInAt: ticket.checkedInAt },
      tenantHeaders(this.tenantId)
    );
  }

  private applyPrice(result: PricingCalculation) {
    this.total.set(Number(result.total) || 0);
    this.calculation.set(result);
    this.lastPricedMinute = Math.floor(this.minutes());
  }

  private checkOut(ticket: Ticket) {
    const method = this.paymentMethod();
    const discount = ticket.monthlySubscription ? 0 : this.discount();
    const body = {
      paymentMethod: method,
      onlineReference: method === 'ONLINE' ? this.onlineReference.trim() || null : null,
      discountAmount: discount > 0 ? discount : null,
      discountReason: discount > 0 ? this.discountReason.trim() || null : null
    };
    this.http.post<Ticket>(`${API.operation}/tickets/${ticket.uuid}/check-out`, body, tenantHeaders(this.tenantId)).subscribe({
      next: closed => {
        const amount = Number(closed.amountDue) || 0;
        const released = [closed.spaceCode && `Slot ${closed.spaceCode}`, closed.keySlotCode && `tablero ${closed.keySlotCode}`, helmetLockersOf(closed).length && `casillero${helmetLockersOf(closed).length > 1 ? "s" : ""} ${helmetLockersOf(closed).join(" y ")}`]
          .filter(Boolean).join(' y ');
        const charge = closed.monthlySubscription ? 'Mensualidad, sin cobro'
          : amount > 0 ? `Cobro: ${money(amount)} (${paymentMethodMeta(closed.paymentMethod).label.toLowerCase()})` : 'Sin cobro';
        const discountText = Number(closed.discountAmount) > 0 ? ` · descuento ${money(closed.discountAmount)}` : '';
        this.toast.ok(`Salida de ${this.idOf(closed)} registrada. ${charge}${discountText}`);
        if (released) window.setTimeout(() => this.toast.info(`${released} liberados`, 'lock-open'), 1000);
        this.found.set(null);
        this.search = '';
        this.total.set(0);
        this.onlineReference = '';
        this.resetDiscount();
        this.paying.set(false);
        this.loadActive();
      },
      // Si el cobro no entra a caja el backend revierte la salida: el vehiculo sigue adentro.
      error: err => {
        this.toast.err(apiErrorMessage(err, 'No se pudo registrar la salida del vehículo'));
        this.paying.set(false);
      }
    });
  }
}
