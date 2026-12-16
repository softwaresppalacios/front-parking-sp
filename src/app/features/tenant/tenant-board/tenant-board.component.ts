import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { API } from '../../../core/api/api.config';
import { AuthService, TenantAccess, roleLabel } from '../../../core/auth/auth.service';
import { Tenant } from '../../../core/models';
import { ToastService } from '../../../core/ui/toast.service';
import { apiErrorMessage } from '../../../core/utils';
import { IconComponent } from '../../../shared/components/icon/icon.component';

@Component({
  selector: 'tenant-board',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, RouterLink],
  templateUrl: './tenant-board.component.html'
})
export class TenantBoardComponent {
  private http = inject(HttpClient);
  private router = inject(Router);
  private toast = inject(ToastService);
  auth = inject(AuthService);
  creating = signal(false);
  newTenantName = '';
  newBranchAddress = '';
  roleLabel = roleLabel;

  constructor() {
    this.auth.refresh().subscribe();
  }

  createTenant() {
    if (!this.newTenantName.trim()) { this.toast.err('Ingrese el nombre del parqueadero'); return; }
    this.creating.set(true);
    this.http.post<Tenant>(`${API.tenant}/tenants`, { name: this.newTenantName.trim(), branchAddress: this.newBranchAddress.trim() || null })
      .subscribe({
        next: tenant => {
          this.toast.ok(`Parqueadero ${tenant.name} creado`);
          this.newTenantName = '';
          this.newBranchAddress = '';
          // Recien creado: directo a Configuracion (tarifas, espacios y horario) cuando la sesion ya lo incluya.
          this.auth.refresh().subscribe({
            next: () => { this.creating.set(false); this.router.navigateByUrl(`/parking/${tenant.uuid}/config?bienvenida=1`); },
            error: () => this.creating.set(false)
          });
        },
        error: err => {
          this.toast.err(apiErrorMessage(err, 'No se pudo crear el parqueadero'));
          this.creating.set(false);
        }
      });
  }

  open(tenant: TenantAccess) { this.router.navigateByUrl(`/parking/${tenant.uuid}/dashboard`); }
  logout() { this.auth.logout(); }
}
