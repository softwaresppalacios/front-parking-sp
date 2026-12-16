import { CommonModule } from '@angular/common';
import { Component, DestroyRef, HostListener, afterNextRender, effect, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { startAppTour, tourAlreadySeen } from '../../core/ui/app-tour';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { ParkingContextService } from '../../core/state/parking-context.service';
import { ParkingSidebarComponent } from '../parking-sidebar/parking-sidebar.component';
import { IconComponent } from '../../shared/components/icon/icon.component';

@Component({
  selector: 'parking-shell',
  standalone: true,
  imports: [IconComponent, CommonModule, RouterOutlet, RouterLink, ParkingSidebarComponent],
  templateUrl: './parking-shell.component.html'
})
export class ParkingShellComponent {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private context = inject(ParkingContextService);
  title = signal('Dashboard');
  clock = signal('—');
  private auth = inject(AuthService);
  /** Menu lateral abierto (solo aplica en tablet y celular; en escritorio siempre esta visible). */
  menuOpen = signal(false);
  /** Recorrido guiado en curso: desactiva la animacion del menu para que driver.js señale bien cada opcion. */
  touring = signal(false);

  /** Parqueaderos ya enviados a Configuración en esta sesión: si el usuario sale de ahí sin guardar, no se le insiste. */
  private static setupRedirected = new Set<string>();

  /**
   * Parqueadero recién creado (configuración nunca guardada): el propietario o admin entra primero a
   * Configuración, sin importar por dónde llegó (registro, "Mis parqueaderos" o inicio de sesión).
   */
  private setupRedirect = effect(() => {
    const branch = this.context.branch();
    const tenantId = this.context.tenantId();
    if (!branch?.setupPending || !tenantId || ParkingShellComponent.setupRedirected.has(tenantId)) return;
    if (!this.auth.canManage(tenantId)) return;
    ParkingShellComponent.setupRedirected.add(tenantId);
    if (this.router.url.split('?')[0].endsWith('/config')) return;
    this.router.navigate(['/parking', tenantId, 'config'], { queryParams: { bienvenida: 1 } });
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(params => this.context.load(params.get('tenantUuid') || ''));
    this.router.events.pipe(filter(event => event instanceof NavigationEnd), takeUntilDestroyed()).subscribe(() => {
      this.updateTitle();
      this.closeMenu();
    });
    this.updateTitle();
    this.updateClock();
    const timer = window.setInterval(() => this.updateClock(), 1000);
    destroyRef.onDestroy(() => window.clearInterval(timer));

    // Primera vez que el usuario entra: recorrido guiado cuando la pantalla ya termino de cargar.
    afterNextRender(() => {
      if (tourAlreadySeen(this.auth.user()?.uuid)) return;
      const delay = window.setTimeout(() => this.startTour(), 1200);
      destroyRef.onDestroy(() => window.clearTimeout(delay));
    });
  }

  startTour() {
    if (this.touring()) return;
    const mobile = window.matchMedia('(max-width: 900px)').matches;
    this.touring.set(true);
    startAppTour({
      userUuid: this.auth.user()?.uuid,
      setMenu: open => { if (mobile) this.menuOpen.set(open); },
      onEnd: () => { this.touring.set(false); this.closeMenu(); }
    });
  }

  toggleMenu() { this.menuOpen.update(open => !open); }
  closeMenu() { this.menuOpen.set(false); }

  @HostListener('document:keydown.escape')
  onEscape() { this.closeMenu(); }

  private updateTitle() {
    let snapshot = this.router.routerState.snapshot.root;
    while (snapshot.firstChild) snapshot = snapshot.firstChild;
    this.title.set(snapshot.data?.['title'] || 'Dashboard');
  }

  private updateClock() {
    const now = new Date();
    const time = now.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const date = now.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
    this.clock.set(`${date} · ${time}`);
  }
}
