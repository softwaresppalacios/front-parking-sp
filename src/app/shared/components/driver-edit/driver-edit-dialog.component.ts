import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, EventEmitter, Input, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { API } from '../../../core/api/api.config';
import { Ticket } from '../../../core/models';
import { ToastService } from '../../../core/ui/toast.service';
import { apiErrorMessage, tenantHeaders, validPhone, vehicleIdLabel } from '../../../core/utils';
import { BackdropClickDirective } from '../../directives/backdrop-click.directive';
import { IconComponent } from '../icon/icon.component';

/** Corrige nombre, cédula y celular del dueño de un vehículo que sigue adentro. */
@Component({
  selector: 'driver-edit-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, BackdropClickDirective],
  template: `
    <div class="modal-overlay" (backdropClick)="close()">
      <form class="modal" (click)="$event.stopPropagation()" (ngSubmit)="save()">
        <div class="modal-title">Datos del dueño — {{ idOf() }}</div>
        <div style="display:grid;gap:12px">
          <div class="fg"><label class="fl" for="dName">Nombre</label>
            <input class="fi" id="dName" name="name" maxlength="120" autocomplete="off" [(ngModel)]="name"></div>
          <div class="form-grid-2">
            <div class="fg"><label class="fl" for="dPhone">Celular <span>*</span></label>
              <input class="fi" id="dPhone" name="phone" maxlength="20" inputmode="tel" autocomplete="off" placeholder="300 000 0000" [(ngModel)]="phone"></div>
            <div class="fg"><label class="fl" for="dDoc">Cédula <span *ngIf="!ticket.plate">*</span></label>
              <input class="fi" id="dDoc" name="doc" maxlength="20" autocomplete="off" [(ngModel)]="document"></div>
          </div>
          <div class="form-hint" *ngIf="!ticket.plate">Este vehículo no tiene placa: con esta cédula se busca a la salida.</div>
          <div class="form-hint" *ngIf="ticket.monthlySubscription">Solo cambia este ingreso. Los datos del cliente de la mensualidad se editan en Mensualidades.</div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-ghost" (click)="close()" [disabled]="saving()">Cancelar</button>
          <button type="submit" class="btn btn-g" [disabled]="saving()"><sp-icon name="check"></sp-icon> {{ saving() ? 'Guardando...' : 'Guardar cambios' }}</button>
        </div>
      </form>
    </div>
  `
})
export class DriverEditDialogComponent implements OnInit {
  private http = inject(HttpClient);
  private toast = inject(ToastService);
  @Input({ required: true }) ticket!: Ticket;
  @Input({ required: true }) tenantId!: string;
  @Output() saved = new EventEmitter<Ticket>();
  @Output() closed = new EventEmitter<void>();

  name = '';
  document = '';
  phone = '';
  saving = signal(false);

  ngOnInit() {
    this.name = this.ticket.driverName || '';
    this.document = this.ticket.driverDocument || '';
    this.phone = this.ticket.driverPhone || '';
  }

  idOf() { return vehicleIdLabel(this.ticket.plate, this.ticket.driverDocument); }

  close() {
    if (!this.saving()) this.closed.emit();
  }

  save() {
    if (this.saving()) return;
    if (!validPhone(this.phone)) { this.toast.err('Ingrese un celular válido'); return; }
    if (!this.ticket.plate && this.document.replace(/[^0-9A-Za-z]/g, '').length < 5) { this.toast.err('Este vehículo no tiene placa: ingrese la cédula del dueño'); return; }
    this.saving.set(true);
    this.http.put<Ticket>(`${API.operation}/tickets/${this.ticket.uuid}/driver`, {
      driverName: this.name.trim(),
      driverDocument: this.document.trim(),
      driverPhone: this.phone.trim()
    }, tenantHeaders(this.tenantId)).subscribe({
      next: ticket => {
        this.saving.set(false);
        this.toast.ok(`Datos del dueño de ${vehicleIdLabel(ticket.plate, ticket.driverDocument)} actualizados`);
        this.saved.emit(ticket);
      },
      error: err => {
        this.saving.set(false);
        this.toast.err(apiErrorMessage(err, 'No se pudieron guardar los datos del dueño'));
      }
    });
  }
}
