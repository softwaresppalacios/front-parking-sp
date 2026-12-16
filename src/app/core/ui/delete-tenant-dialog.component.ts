import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { API } from '../api/api.config';
import { apiErrorMessage } from '../utils';
import { ToastService } from './toast.service';

/** Mismo criterio que el servidor: sin importar mayúsculas ni espacios de más. */
function normalizeName(value: string | null | undefined) {
  return (value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Confirmación para eliminar un parqueadero: hay que escribir su nombre exacto. La usan el propietario
 * (Configuración) y el super administrador (panel de administración).
 */
@Component({
  selector: 'delete-tenant-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="modal-overlay" (click)="close()">
      <form class="modal" (click)="$event.stopPropagation()" (ngSubmit)="confirm()">
        <div class="modal-title">Eliminar parqueadero</div>
        <div class="warn-box mb16">
          Vas a eliminar <strong>{{ tenantName }}</strong>. Nadie podrá volver a entrar: ni el propietario, ni sus
          administradores, ni sus cajeros, desde la web o la app. Se pierde también el saldo de entradas que le quede.
          Esta acción no se puede deshacer desde la aplicación.
        </div>
        <div class="fg">
          <label class="fl" for="confirmTenantName">Para confirmar, escribe el nombre del parqueadero: <strong class="delete-name">{{ tenantName }}</strong></label>
          <input class="fi" id="confirmTenantName" name="confirmName" autocomplete="off" [placeholder]="tenantName" maxlength="120"
                 [(ngModel)]="typed" autofocus>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-ghost" (click)="close()" [disabled]="deleting()">Cancelar</button>
          <button type="submit" class="btn btn-r" [disabled]="!matches() || deleting()">{{ deleting() ? 'Eliminando...' : 'Eliminar parqueadero' }}</button>
        </div>
      </form>
    </div>
  `
})
export class DeleteTenantDialogComponent {
  private http = inject(HttpClient);
  private toast = inject(ToastService);

  @Input({ required: true }) tenantUuid = '';
  @Input({ required: true }) tenantName = '';
  @Output() deleted = new EventEmitter<void>();
  @Output() cancelled = new EventEmitter<void>();

  typed = '';
  deleting = signal(false);

  matches() { return !!this.typed.trim() && normalizeName(this.typed) === normalizeName(this.tenantName); }

  close() {
    if (!this.deleting()) this.cancelled.emit();
  }

  confirm() {
    if (!this.matches() || this.deleting()) return;
    this.deleting.set(true);
    this.http.post<void>(`${API.tenant}/tenants/${this.tenantUuid}/delete`, { confirmName: this.typed.trim() }).subscribe({
      next: () => {
        this.deleting.set(false);
        this.toast.ok(`Parqueadero "${this.tenantName}" eliminado`, 'trash');
        this.deleted.emit();
      },
      error: err => {
        this.deleting.set(false);
        this.toast.err(apiErrorMessage(err, 'No se pudo eliminar el parqueadero'));
      }
    });
  }
}
