import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { API } from '../../../core/api/api.config';
import { AuthService } from '../../../core/auth/auth.service';
import { CheckInResponse, MonthlySubscription, Resource, ResourceBoard, Ticket, WhatsappChannel, WhatsappStatus } from '../../../core/models';
import { ParkingContextService } from '../../../core/state/parking-context.service';
import { TicketPrinterService } from '../../../core/ui/ticket-printer.service';
import { ToastService } from '../../../core/ui/toast.service';
import {
  apiErrorMessage, VEHICLE_TYPES, cleanPlate, displayPlate, formatPlate, requiresPlate, vehicleIdLabel, hhmm, shortDate, tenantHeaders, tenantIdFromRoute, usesCompactSpace, usesKeySlot, maxHelmetsFor, vehicleMeta, whatsappUrl
} from '../../../core/utils';
import { DriverEditDialogComponent } from '../../../shared/components/driver-edit/driver-edit-dialog.component';
import { IconComponent } from '../../../shared/components/icon/icon.component';

@Component({
  selector: 'entry-page',
  standalone: true,
  imports: [DriverEditDialogComponent, IconComponent, CommonModule, FormsModule, RouterLink],
  templateUrl: './entry-page.component.html'
})
export class EntryPageComponent {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private toast = inject(ToastService);
  private printer = inject(TicketPrinterService);
  /** Imprimir el ticket cada vez que se registra una entrada (preferencia de este navegador). */
  autoPrint = this.printer.autoPrint();
  context = inject(ParkingContextService);
  tenantId = tenantIdFromRoute(this.route);
  vehicleTypes = VEHICLE_TYPES;
  /** Propietario o admin: pueden ir a Configuracion a definir la capacidad. */
  canManage = inject(AuthService).canManage(this.tenantId);

  plate = '';
  vehicleType = '';
  phone = '';
  driverName = '';
  driverDocument = '';
  selectedSpace = '';
  selectedKeySlot = '';
  /** Un casillero por casco: una moto puede dejar hasta 2 cascos. */
  selectedHelmetLockers: string[] = [];
  monthlyUuid = '';
  /** Espacio pedido desde el mapa del Dashboard (?slot=P03): su zona dice el tipo de vehiculo. */
  private pendingSlot = '';
  sendWhatsapp = true;
  previewCode = this.randomCode();
  now = new Date();

  board = signal<ResourceBoard | null>(null);
  saving = signal(false);
  /** Editando los datos del dueño de la última entrada. */
  editingDriver = signal(false);
  lastTicket = signal<{ ticket: Ticket; phone: string; whatsapp: WhatsappStatus | null } | null>(null);
  resending = signal(false);
  /** false cuando el servidor tiene el envio en pausa (WHATSAPP_ENABLED=false). */
  whatsappEnabled = signal(true);

  constructor() {
    // El saldo pudo cambiar (otra caja, una recarga aprobada): se pide fresco al abrir la pantalla.
    this.context.refreshBalance();
    this.loadBoard();
    this.http.get<WhatsappChannel>(`${API.operation}/tickets/whatsapp/status`, tenantHeaders(this.tenantId)).subscribe({
      next: channel => {
        this.whatsappEnabled.set(channel.enabled);
        if (!channel.enabled) this.sendWhatsapp = false;
      },
      error: () => undefined
    });
    const clock = window.setInterval(() => { this.now = new Date(); }, 15_000);
    inject(DestroyRef).onDestroy(() => window.clearInterval(clock));
    const slot = this.route.snapshot.queryParamMap.get('slot');
    if (slot) this.pendingSlot = slot.toUpperCase();
  }

  loadBoard() {
    this.http.get<ResourceBoard>(`${API.operation}/resources/board`, tenantHeaders(this.tenantId)).subscribe({
      next: board => {
        this.board.set(board);
        if (this.pendingSlot) this.applyPendingSlot();
        // Si el tipo se eligio antes de que llegara el tablero, se preselecciona ahora.
        if (this.vehicleType && !this.selectedSpace) this.preselectSpace();
      },
      error: () => this.board.set(null)
    });
  }

  /** Espacios de la zona del tipo elegido (cada tipo de vehiculo tiene la suya). */
  spaces(): Resource[] {
    if (!this.context.manageResources() || !this.vehicleType) return [];
    const board = this.board();
    const group = board?.spaceGroups?.find(item => item.vehicleType === this.vehicleType);
    if (group) return this.sorted(group.spaces);
    // Servidor anterior a las zonas por tipo.
    if (board && !board.spaceGroups) return this.sorted((usesCompactSpace(this.vehicleType) ? board.motorcycleSpaces : board.carSpaces) || []);
    return [];
  }
  freeSpaces() { return this.spaces().filter(item => !this.isTaken(item)).length; }
  spaceKind() { return this.context.vehicleName(this.vehicleType).toLowerCase(); }

  /** Espacio elegido en el mapa: se selecciona con el tipo de vehiculo de su zona. */
  private applyPendingSlot() {
    const code = this.pendingSlot;
    this.pendingSlot = '';
    const group = this.board()?.spaceGroups?.find(item => item.spaces.some(space => space.code === code));
    const type = group?.vehicleType ?? (code.startsWith('M') ? 'MOTORCYCLE' : 'CAR');
    if (!this.vehicleTypes.includes(type)) return;
    this.vehicleType = type;
    this.onTypeChange();
    this.selectedSpace = code;
  }
  keySlots() { return this.sorted(this.board()?.keySlots || []); }
  helmetLockers() { return this.sorted(this.board()?.helmetLockers || []); }
  isTaken(item: Resource) { return item.occupied || item.reserved; }
  showsKeySlots() { return this.context.manageResources() && !!this.vehicleType && usesKeySlot(this.vehicleType); }
  showsHelmetLockers() { return this.context.manageResources() && usesCompactSpace(this.vehicleType); }

  pick(kind: 'space' | 'key' | 'helmet', item: Resource) {
    if (this.isTaken(item)) return;
    if (kind === 'space') this.selectedSpace = this.selectedSpace === item.code ? '' : item.code;
    if (kind === 'key') this.selectedKeySlot = this.selectedKeySlot === item.code ? '' : item.code;
    if (kind === 'helmet') this.toggleHelmetLocker(item.code);
  }

  /** Moto: hasta 2 casilleros (uno por casco). Bicicleta: uno. */
  maxHelmets() { return maxHelmetsFor(this.vehicleType); }

  private toggleHelmetLocker(code: string) {
    const selected = this.selectedHelmetLockers;
    if (selected.includes(code)) {
      this.selectedHelmetLockers = selected.filter(item => item !== code);
    } else if (selected.length < this.maxHelmets()) {
      this.selectedHelmetLockers = [...selected, code];
    } else if (this.maxHelmets() === 1) {
      this.selectedHelmetLockers = [code];
    } else {
      this.toast.info('Una moto puede guardar máximo 2 cascos. Quita uno para elegir otro casillero.', 'helmet');
    }
  }

  /**
   * Mensualidades que se pueden elegir: solo la del vehículo que se está registrando (misma placa, o misma
   * cédula y tipo si no tiene placa). Sin coincidencia, la única opción es "No".
   */
  eligibleSubscriptions(): MonthlySubscription[] {
    if (!this.hasPlate()) {
      const subscription = this.platelessSubscription();
      return subscription ? [subscription] : [];
    }
    const plate = cleanPlate(this.plate);
    if (!plate) return [];
    return this.context.activeSubscriptions().filter(item => item.plate === plate);
  }

  onPlateChange(value: string) {
    this.plate = formatPlate(value);
    const subscription = this.context.activeSubscriptionFor(cleanPlate(this.plate));
    if (subscription) {
      this.applySubscription(subscription);
    } else if (this.monthlyUuid) {
      const current = this.context.activeSubscriptions().find(item => item.uuid === this.monthlyUuid);
      if (current && current.plate !== cleanPlate(this.plate)) this.monthlyUuid = '';
    }
  }

  /** Tipos sin placa (bicicletas...): se registran con la cédula del dueño en lugar de la placa. */
  hasPlate() { return !this.vehicleType || requiresPlate(this.vehicleType); }
  /** Placa del ticket, o "Sin placa · CC ..." para los tipos sin placa. */
  idOf(ticket: Ticket) { return vehicleIdLabel(ticket.plate, ticket.driverDocument); }
  previewId() {
    if (this.hasPlate()) return this.plate || '— — —';
    return vehicleIdLabel(null, this.driverDocument.trim() || null);
  }

  /** Sin placa, la mensualidad se reconoce por la cédula del cliente y el tipo de vehículo. */
  onDocumentChange(value: string) {
    this.driverDocument = value;
    if (this.hasPlate()) return;
    const subscription = this.platelessSubscription();
    if (subscription) this.applySubscription(subscription);
    else if (this.monthlyUuid) this.monthlyUuid = '';
  }

  private platelessSubscription() {
    const document = cleanDocument(this.driverDocument);
    if (!document) return undefined;
    return this.context.activeSubscriptions().find(item => !item.plate && item.vehicleType === this.vehicleType
      && cleanDocument(item.customerDocument || '') === document);
  }

  onTypeChange() {
    if (!this.hasPlate()) {
      this.plate = '';
      const current = this.context.activeSubscriptions().find(item => item.uuid === this.monthlyUuid);
      if (current?.plate) this.monthlyUuid = '';
      const subscription = this.platelessSubscription();
      if (subscription && !this.monthlyUuid) this.monthlyUuid = subscription.uuid;
    }
    this.selectedSpace = '';
    this.selectedKeySlot = '';
    this.selectedHelmetLockers = [];
    this.preselectSpace();
  }

  /** Propone el primer espacio libre del tipo elegido; el cajero puede cambiarlo con un clic. */
  private preselectSpace() {
    if (!this.vehicleType || !this.context.manageResources()) return;
    this.selectedSpace = this.spaces().find(item => !this.isTaken(item))?.code || '';
  }

  onMonthlyChange(uuid: string) {
    this.monthlyUuid = uuid;
    const subscription = this.context.activeSubscriptions().find(item => item.uuid === uuid);
    if (subscription) this.applySubscription(subscription);
  }

  subscriptionLabel(item: MonthlySubscription) {
    return `✓ ${vehicleIdLabel(item.plate, item.customerDocument)} — ${item.customerName} (vence ${shortDate(item.expiresAt)})`;
  }

  typeOption(type: string) { return this.context.vehicleName(type); }
  typeLabel() { return this.vehicleType ? this.typeOption(this.vehicleType) : '—'; }
  keyText() { return this.showsHelmetLockers() ? this.helmetText() : (this.selectedKeySlot || '—'); }
  /** Tipo con zona de espacios en este parqueadero. */
  hasOwnSpaces() { return this.spaces().length > 0; }
  helmetText() { return this.selectedHelmetLockers.join(', ') || '—'; }
  ticketCode() { return this.lastTicket() && !this.plate ? this.codeFor(this.lastTicket()!.ticket) : this.previewCode; }
  fecha() { return this.now.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' }); }
  hora() { return hhmm(this.now); }
  address() {
    const branch = this.context.branch();
    return [branch?.name, branch?.address].filter(Boolean).join(' · ') || this.context.parkingName();
  }

  /** Sin saldo de entradas (o cuenta suspendida) no se registran vehiculos sin mensualidad. El servidor tambien lo rechaza. */
  noBalance() {
    const balance = this.context.balance();
    if (!balance || this.monthlyUuid) return false;
    return balance.suspended || balance.entryCredits < 1;
  }

  checkIn() {
    if (this.noBalance()) { this.toast.err('El parqueadero no tiene saldo de entradas. El propietario debe hacer una recarga'); return; }
    if (this.saving()) return;
    this.now = new Date();
    if (!this.vehicleType) { this.toast.err('Seleccione el tipo de vehículo'); return; }
    const withPlate = this.hasPlate();
    const plate = withPlate ? cleanPlate(this.plate) : null;
    if (withPlate && (!plate || plate.length < 5)) { this.toast.err('Ingrese una placa válida'); return; }
    if (!withPlate && cleanDocument(this.driverDocument).length < 5) {
      this.toast.err(`${this.context.vehicleName(this.vehicleType)} no tiene placa: ingrese la cédula del dueño`); return;
    }
    if (!this.phone || this.phone.replace(/\D/g, '').length < 7) { this.toast.err('Ingrese el celular del conductor'); return; }
    // Un tipo sin espacios propios entra sin espacio; con zona, hay que elegir uno libre.
    if (this.context.manageResources() && !this.selectedSpace && this.spaces().length) {
      this.toast.err(this.freeSpaces()
        ? 'Seleccione el espacio del vehículo'
        : `No hay espacios libres para ${this.spaceKind()}: espere una salida`);
      return;
    }

    const phone = this.phone;
    this.saving.set(true);
    this.http.post<CheckInResponse>(`${API.operation}/tickets/check-in`, {
      plate,
      vehicleType: this.vehicleType,
      driverPhone: phone,
      driverName: this.driverName.trim() || null,
      driverDocument: this.driverDocument.trim() || null,
      sendWhatsapp: this.sendWhatsapp,
      spaceCode: this.context.manageResources() ? this.selectedSpace : '',
      keySlotCode: this.showsKeySlots() ? this.selectedKeySlot : '',
      helmetLockerCodes: this.showsHelmetLockers() ? this.selectedHelmetLockers : [],
      monthlySubscription: !!this.monthlyUuid
    }, tenantHeaders(this.tenantId)).subscribe({
      next: ({ ticket, whatsapp }) => {
        this.lastTicket.set({ ticket, phone, whatsapp });
        this.toast.ok(`Vehículo ${this.idOf(ticket)} registrado exitosamente`);
        this.context.refreshBalance();
        if (whatsapp) window.setTimeout(() => this.announceWhatsapp(whatsapp, phone), 900);
        if (this.autoPrint) {
          this.printer.print(ticket);
        } else if (!whatsapp?.sent) {
          // Sin ticket en el celular: el conductor necesita el impreso.
          window.setTimeout(() => this.toast.info('El ticket no llegó al celular: imprímelo para entregarlo al conductor', 'printer'), 1600);
        }
        this.resetForm();
        this.loadBoard();
        this.saving.set(false);
      },
      error: err => {
        this.toast.err(this.errorMessage(err));
        this.saving.set(false);
      }
    });
  }

  /** Reenvia la plantilla desde la linea de WhatsApp del parqueadero (Meta). */
  /** Imprime el ticket de la ultima entrada registrada. */
  printLast() {
    const last = this.lastTicket();
    if (last) this.printer.print(last.ticket);
  }

  onDriverSaved(ticket: Ticket) {
    this.editingDriver.set(false);
    const last = this.lastTicket();
    if (last?.ticket.uuid !== ticket.uuid) return;
    const phone = ticket.driverPhone || '';
    // Con otro celular el envío anterior ya no cuenta: se ofrece enviar el ticket al nuevo.
    this.lastTicket.set({ ticket, phone, whatsapp: phone === last.phone ? last.whatsapp : null });
  }

  onAutoPrintChange(value: boolean) {
    this.autoPrint = value;
    this.printer.setAutoPrint(value);
  }

  resendWhatsapp() {
    const last = this.lastTicket();
    if (!last || this.resending()) return;
    this.resending.set(true);
    this.http.post<WhatsappStatus>(`${API.operation}/tickets/${last.ticket.uuid}/whatsapp`, {}, tenantHeaders(this.tenantId)).subscribe({
      next: whatsapp => {
        this.resending.set(false);
        this.lastTicket.set({ ...last, whatsapp });
        this.announceWhatsapp(whatsapp, last.phone);
      },
      error: err => {
        this.resending.set(false);
        this.toast.err(apiErrorMessage(err, 'No se pudo reenviar el ticket'));
      }
    });
  }

  /** Respaldo manual: abre WhatsApp Web con el ticket escrito. */
  openWhatsappWeb() {
    const last = this.lastTicket();
    if (last) window.open(whatsappUrl(last.phone, this.whatsappText(last.ticket)), '_blank');
  }

  private announceWhatsapp(whatsapp: WhatsappStatus, phone: string) {
    if (whatsapp.sent) this.toast.info(`Ticket enviado por WhatsApp a ${phone}`, 'brand-whatsapp');
    else this.toast.err(`El ticket no se envió por WhatsApp: ${whatsapp.error || 'error desconocido'}`);
  }

  private whatsappText(ticket: Ticket) {
    const lines = [
      'Este es tu ticket de parqueadero',
      '',
      `ID ticket: ${ticket.code || this.codeFor(ticket)}`,
      `Parqueadero: ${this.context.branch()?.name || this.context.parkingName()}`,
      `Nombre: ${ticket.driverName || '—'}`,
      `Cedula: ${ticket.driverDocument || '—'}`,
      `Lugar: ${ticket.spaceCode || 'Sin asignar'}`,
      `Placa: ${ticket.plate ? displayPlate(ticket.plate) : 'Sin placa'}`,
      `Fecha y hora: ${new Date(ticket.checkedInAt).toLocaleDateString('es-CO')} ${hhmm(ticket.checkedInAt)}`,
      '',
      'SP parqueaderos 🚗🅿️'
    ];
    return lines.join('\n');
  }

  private applySubscription(subscription: MonthlySubscription) {
    this.monthlyUuid = subscription.uuid;
    this.plate = subscription.plate ? displayPlate(subscription.plate) : '';
    if (this.vehicleType !== subscription.vehicleType) {
      this.vehicleType = subscription.vehicleType;
      this.onTypeChange();
    }
    if (!this.phone && subscription.customerPhone) this.phone = subscription.customerPhone;
    if (!this.driverName && subscription.customerName) this.driverName = subscription.customerName;
    if (!this.driverDocument && subscription.customerDocument) this.driverDocument = subscription.customerDocument;
  }

  private resetForm() {
    this.plate = '';
    this.vehicleType = '';
    this.phone = '';
    this.driverName = '';
    this.driverDocument = '';
    this.monthlyUuid = '';
    this.onTypeChange();
    this.previewCode = this.randomCode();
  }

  private errorMessage(err: { status?: number; error?: { message?: string } }) {
    // Los conflictos en español (cédula con vehículo adentro, mensualidad no vigente) se muestran tal cual.
    const message = err?.error?.message || '';
    if (err?.status === 409 && /cédula|mensualidad|espacios libres/i.test(message)) return message;
    if (err?.status === 409) return 'El vehículo ya tiene un ticket activo o el espacio no está disponible';
    if (err?.status === 0) return 'No hay conexión con el servicio de operación';
    return apiErrorMessage(err, 'No se pudo registrar la entrada');
  }

  private codeFor(ticket: Ticket) { return 'SPP-' + ticket.uuid.replace(/-/g, '').slice(0, 6).toUpperCase(); }
  private randomCode() { return 'SPP-' + Math.random().toString(36).slice(2, 8).toUpperCase(); }
  private sorted(items: Resource[]) { return [...items].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })); }
}

/** Cédula sin puntos ni espacios, como la guarda el servidor. */
function cleanDocument(value: string) {
  return (value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
