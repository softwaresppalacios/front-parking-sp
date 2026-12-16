import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Output, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService, roleLabel } from '../../core/auth/auth.service';
import { ParkingContextService } from '../../core/state/parking-context.service';
import { initials } from '../../core/utils';
import { IconComponent } from '../../shared/components/icon/icon.component';

@Component({
  selector: 'parking-sidebar',
  standalone: true,
  imports: [IconComponent, CommonModule, RouterLink, RouterLinkActive],
  templateUrl: './parking-sidebar.component.html'
})
export class ParkingSidebarComponent {
  private auth = inject(AuthService);
  context = inject(ParkingContextService);
  /** Pide al encabezado repetir el recorrido guiado. */
  @Output() tour = new EventEmitter<void>();
  initials = initials;
  userName = computed(() => this.auth.user()?.fullName || 'Usuario');
  role = computed(() => roleLabel(this.auth.role(this.context.tenantId())));
  canManage = computed(() => this.auth.canManage(this.context.tenantId()));
  isPlatformAdmin = this.auth.isPlatformAdmin;

  logout() {
    this.auth.logout();
  }
}
