import { CommonModule, Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

/**
 * Lee el token del enlace del correo. Va despues de "#" (/restablecer-clave#token=...): el navegador nunca envia
 * esa parte al servidor, asi no queda en los logs ni en el encabezado Referer de las peticiones.
 * Acepta tambien ?token= de los enlaces enviados antes del cambio.
 */
function readResetToken(route: ActivatedRoute): string {
  const fragment = new URLSearchParams(route.snapshot.fragment || '').get('token');
  return (fragment || route.snapshot.queryParamMap.get('token') || '').trim();
}
import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../core/ui/toast.service';
import { IconComponent } from '../../../shared/components/icon/icon.component';

/** Pagina del enlace que llega al correo: /restablecer-clave#token=... */
@Component({
  selector: 'reset-password-page',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, RouterLink],
  template: `
    <div class="login-screen" [class.leaving]="leaving()">
      <div class="lg-glow a"></div>
      <div class="lg-glow b"></div>
      <form class="lg-card" (ngSubmit)="save()" novalidate>
        <div class="lg-logo" style="margin-bottom:22px">
          <img src="/img/application/logo-parking.png" alt="SP Parqueaderos" class="lg-logo-img">
          <div class="lg-brand">SP <span>PARQUEADEROS</span></div>
          <div class="lg-sub">SISTEMA DE GESTIÓN PROFESIONAL</div>
        </div>
        <div class="lg-title">Nueva contraseña</div>
        @if (state() === 'checking') {
          <div class="lg-hint">Revisando el enlace...</div>
        } @else if (state() === 'invalid') {
          <div class="lg-error" style="margin-top:8px">{{ error() }}</div>
          <a class="lg-btn" style="display:block;text-align:center;text-decoration:none;margin-top:16px" routerLink="/recuperar-clave">PEDIR UN ENLACE NUEVO</a>
        } @else {
          <div class="lg-hint">Crea la nueva contraseña de tu cuenta. Al guardarla se cerrarán las sesiones abiertas.</div>
          <label class="lg-lbl" for="nPass">Nueva contraseña</label>
          <input type="password" class="lg-inp" id="nPass" name="password" placeholder="••••••••" autocomplete="new-password" [(ngModel)]="password">
          <label class="lg-lbl" for="nConfirm">Confirmar contraseña</label>
          <input type="password" class="lg-inp" id="nConfirm" name="confirm" placeholder="••••••••" autocomplete="new-password" [(ngModel)]="confirm">
          <div class="lg-check">
            <span [class.ok]="hasLength()"><sp-icon [name]="hasLength() ? 'circle-check' : 'circle'"></sp-icon> 8+ caracteres</span>
            <span [class.ok]="hasLetter()"><sp-icon [name]="hasLetter() ? 'circle-check' : 'circle'"></sp-icon> letras</span>
            <span [class.ok]="hasNumber()"><sp-icon [name]="hasNumber() ? 'circle-check' : 'circle'"></sp-icon> números</span>
            <span [class.ok]="matches()"><sp-icon [name]="matches() ? 'circle-check' : 'circle'"></sp-icon> coinciden</span>
          </div>
          <button type="submit" class="lg-btn" [disabled]="loading()"><sp-icon name="lock"></sp-icon> {{ loading() ? 'GUARDANDO...' : 'GUARDAR CONTRASEÑA' }}</button>
          <div class="lg-error" *ngIf="error()">{{ error() }}</div>
        }
        <div class="lg-foot"><a routerLink="/login">← Volver a iniciar sesión</a></div>
      </form>
    </div>
  `
})
export class ResetPasswordPageComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(ToastService);
  /** Solo en memoria: se quita de la barra de direcciones apenas se lee. */
  private token = readResetToken(inject(ActivatedRoute));
  private location = inject(Location);

  password = '';
  confirm = '';
  state = signal<'checking' | 'ready' | 'invalid'>('checking');
  loading = signal(false);
  leaving = signal(false);
  error = signal('');

  constructor() {
    // Borra el token de la URL visible y del historial (no queda al recargar, copiar el enlace o volver atras).
    this.location.replaceState('/restablecer-clave');
    if (!this.token) { this.invalid(); return; }
    this.auth.checkResetToken(this.token).subscribe({
      next: () => this.state.set('ready'),
      error: (err: HttpErrorResponse) => err.status === 0
        ? (this.state.set('invalid'), this.error.set('No hay conexión con el servidor.'))
        : this.invalid(err.error?.message)
    });
  }

  hasLength() { return this.password.length >= 8; }
  hasLetter() { return /[A-Za-z]/.test(this.password); }
  hasNumber() { return /\d/.test(this.password); }
  matches() { return !!this.password && this.password === this.confirm; }

  save() {
    if (this.loading()) return;
    this.error.set('');
    if (!this.hasLength() || !this.hasLetter() || !this.hasNumber()) { this.error.set('La contraseña debe tener mínimo 8 caracteres, con letras y números.'); return; }
    if (!this.matches()) { this.error.set('Las contraseñas no coinciden.'); return; }
    this.loading.set(true);
    this.auth.resetPassword(this.token, this.password).subscribe({
      next: () => {
        this.toast.ok('Contraseña actualizada. Ya puedes iniciar sesión.', 'lock');
        this.leaving.set(true);
        window.setTimeout(() => this.router.navigateByUrl('/login'), 400);
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        if (err.status === 400 && /enlace/i.test(err.error?.message || '')) { this.invalid(err.error.message); return; }
        this.error.set(err.status === 0 ? 'No hay conexión con el servidor.' : (err.error?.message || 'No se pudo guardar la contraseña.'));
      }
    });
  }

  private invalid(message?: string) {
    this.state.set('invalid');
    this.error.set(message || 'El enlace no es válido o ya venció. Pide uno nuevo.');
  }
}
