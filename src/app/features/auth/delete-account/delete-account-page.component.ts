import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { GoogleSigninButtonComponent } from '../../../core/auth/google-signin-button.component';
import { ToastService } from '../../../core/ui/toast.service';
import { IconComponent } from '../../../shared/components/icon/icon.component';

/**
 * Eliminar la propia cuenta. Es pública a propósito: Google Play exige un enlace web que explique cómo eliminar la
 * cuenta y qué datos se borran, aunque la persona ya no tenga la app ni una sesión abierta.
 */
@Component({
  selector: 'delete-account-page',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, RouterLink, GoogleSigninButtonComponent],
  template: `
    <div class="login-screen scroll">
      <div class="lg-glow a"></div>
      <div class="lg-glow b"></div>
      <form class="lg-card del-card" (ngSubmit)="deleteWithPassword()" novalidate>
        <div class="lg-logo" style="margin-bottom:22px">
          <div class="lg-brand">SP <span>PARQUEADEROS</span></div>
          <div class="lg-sub">SISTEMA DE GESTIÓN PROFESIONAL</div>
        </div>

        @if (done()) {
          <div class="lg-title">Cuenta eliminada</div>
          <p class="del-text center">Tu cuenta de SP Parqueaderos y tus datos de acceso se borraron. Ya no puedes entrar con ese correo en la web ni en la app.</p>
          <div class="lg-foot"><a routerLink="/login">Ir al inicio</a></div>
        } @else {
          <h1 class="lg-title">Eliminar mi cuenta</h1>
          <div class="lg-hint">{{ auth.user()?.email || 'Cuenta de SP Parqueaderos (web y app móvil)' }}</div>

          <h2 class="del-h">Qué se borra</h2>
          <ul class="del-list">
            <li>Tu nombre, tu correo y tu contraseña.</li>
            <li>Tus sesiones abiertas y tu acceso a todos los parqueaderos.</li>
            <li>Los parqueaderos de los que eres propietario: nadie de tu equipo podrá volver a entrar y se pierde el saldo de entradas.</li>
          </ul>
          <h2 class="del-h">Qué se conserva</h2>
          <ul class="del-list">
            <li>Los registros de operación del parqueadero (tickets, cobros, caja, mensualidades, recargas con sus datos de facturación y auditoría, donde puede figurar el nombre de quien los hizo), como soporte contable y tributario, por el tiempo que exija la ley. Los de un parqueadero eliminado ya no se pueden consultar desde la web ni la app.</li>
            <li>Una huella cifrada de tu correo (no el correo), solo para no entregar dos veces las entradas de cortesía si vuelves a registrarte.</li>
          </ul>

          @if (!ready()) {
            <p class="del-text center">Cargando…</p>
          } @else if (!auth.isLoggedIn()) {
            <h2 class="del-h">Cómo eliminarla</h2>
            <ol class="del-list">
              <li>Inicia sesión con la cuenta que quieres eliminar.</li>
              <li>Volverás a esta página: confirma con tu contraseña o con Google.</li>
            </ol>
            <p class="del-text">En la app: icono de tu cuenta › <b>Eliminar mi cuenta</b>.</p>
            <a class="lg-btn del-login" routerLink="/login" [queryParams]="{ volver: '/eliminar-cuenta' }"><sp-icon name="lock"></sp-icon> INICIAR SESIÓN PARA ELIMINARLA</a>
            <div class="lg-foot">¿No recuerdas tu contraseña? <a routerLink="/recuperar-clave">Recupérala</a></div>
          } @else if (auth.isPlatformAdmin()) {
            <div class="warn-box">Esta es la cuenta del super administrador de la plataforma y no se puede eliminar desde aquí.</div>
            <button type="button" class="lg-demo" (click)="back()">← Volver</button>
          } @else {
            @if (owned().length) {
              <div class="del-warn">
                <b>{{ owned().length === 1 ? 'También se eliminará este parqueadero:' : 'También se eliminarán estos ' + owned().length + ' parqueaderos:' }}</b>
                <ul class="del-list"><li *ngFor="let tenant of owned()"><b>{{ tenant.name }}</b></li></ul>
              </div>
            }
            <label class="del-check">
              <input type="checkbox" name="understood" [ngModel]="understood()" (ngModelChange)="understood.set($event)">
              <span>Entiendo que esto no se puede deshacer.</span>
            </label>

            @if (understood()) {
              <label class="lg-lbl" for="delPass">Confirma con tu contraseña</label>
              <div class="lg-pass">
                <input [type]="showPassword() ? 'text' : 'password'" class="lg-inp" id="delPass" name="password" placeholder="••••••••" autocomplete="current-password" [(ngModel)]="password">
                <button type="button" class="lg-eye" (click)="showPassword.set(!showPassword())" [attr.aria-label]="showPassword() ? 'Ocultar contraseña' : 'Ver contraseña'"><sp-icon [name]="showPassword() ? 'eye-off' : 'eye'"></sp-icon></button>
              </div>
              <button type="submit" class="lg-btn" [disabled]="loading() || !password"><sp-icon name="trash"></sp-icon> {{ loading() ? 'ELIMINANDO...' : 'ELIMINAR MI CUENTA' }}</button>
              <div class="lg-or"><span>o, si entras con Google, confirma y elimina con</span></div>
              <google-signin-button text="continue_with" (credential)="remove({ googleCredential: $event })"></google-signin-button>
            }
            <div class="lg-error" role="alert" *ngIf="error()">{{ error() }}</div>
            <button type="button" class="lg-demo" [disabled]="loading()" (click)="back()">← Cancelar y volver</button>
          }
        }
      </form>
    </div>
  `,
  styles: [`
    .del-card { width: 500px; }
    .del-h { font-size: 14px; font-weight: 700; color: #0F172A; margin: 16px 0 6px; }
    .del-text { font-size: 13px; line-height: 1.55; color: #475569; margin: 10px 0; }
    .del-text.center { text-align: center; }
    .del-list { margin: 0; padding-left: 20px; font-size: 13px; line-height: 1.55; color: #475569; }
    .del-list li { margin-bottom: 4px; }
    .del-warn { margin-top: 18px; padding: 12px 14px; border: 1px solid rgba(220,38,38,.25); border-radius: 8px; background: var(--red-light); color: #991B1B; font-size: 13px; }
    .del-warn .del-list { color: inherit; margin-top: 6px; overflow-wrap: anywhere; }
    .del-check { display: flex; align-items: center; gap: 10px; margin: 18px 0; font-size: 13px; color: #0F172A; cursor: pointer; }
    .del-check input { width: 18px; height: 18px; accent-color: #DC2626; flex-shrink: 0; }
    .del-login { display: flex; align-items: center; justify-content: center; gap: 8px; text-decoration: none; margin-top: 18px; }
    .lg-or span { text-align: center; }
  `]
})
export class DeleteAccountPageComponent {
  private router = inject(Router);
  private toast = inject(ToastService);
  auth = inject(AuthService);

  ready = signal(false);
  understood = signal(false);
  loading = signal(false);
  done = signal(false);
  error = signal('');
  showPassword = signal(false);
  password = '';
  owned = computed(() => this.auth.tenants().filter(tenant => tenant.role === 'OWNER'));

  constructor() {
    // Con sesion guardada se refrescan los parqueaderos, para listar exactamente los que se van a eliminar.
    if (this.auth.isLoggedIn()) this.auth.refresh().subscribe(() => this.ready.set(true));
    else this.ready.set(true);
  }

  deleteWithPassword() {
    if (this.understood() && this.password) this.remove({ password: this.password });
  }

  remove(confirmation: { password?: string; googleCredential?: string }) {
    if (this.loading() || !this.understood()) return;
    this.error.set('');
    this.loading.set(true);
    this.auth.deleteAccount(confirmation).subscribe({
      next: () => {
        this.loading.set(false);
        this.password = '';
        this.done.set(true);
        this.toast.ok('Tu cuenta fue eliminada', 'trash');
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.error.set(err.status === 0 ? 'No hay conexión con el servidor.' : (err.error?.message || 'No se pudo eliminar la cuenta.'));
      }
    });
  }

  back() {
    this.router.navigateByUrl(this.auth.homeUrl());
  }
}
