import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { IconComponent } from '../../../shared/components/icon/icon.component';

/** "¿Olvidaste tu contraseña?": pide el correo y envia el enlace para crear una nueva. */
@Component({
  selector: 'forgot-password-page',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, RouterLink],
  template: `
    <div class="login-screen">
      <div class="lg-glow a"></div>
      <div class="lg-glow b"></div>
      <form class="lg-card" (ngSubmit)="send()" novalidate>
        <div class="lg-logo" style="margin-bottom:22px">
          <img src="/img/application/logo-parking.png" alt="SP Parqueaderos" class="lg-logo-img">
          <div class="lg-brand">SP <span>PARQUEADEROS</span></div>
          <div class="lg-sub">SISTEMA DE GESTIÓN PROFESIONAL</div>
        </div>
        <div class="lg-title">Recuperar contraseña</div>
        @if (!sent()) {
          <div class="lg-hint">Escribe el correo de tu cuenta y te enviaremos un enlace para crear una contraseña nueva.</div>
          <label class="lg-lbl" for="fEmail">Correo electrónico</label>
          <input type="email" class="lg-inp" id="fEmail" name="email" placeholder="tu@correo.co" autocomplete="email" [(ngModel)]="email">
          <button type="submit" class="lg-btn" [disabled]="loading()"><sp-icon name="mail"></sp-icon> {{ loading() ? 'ENVIANDO...' : 'ENVIAR ENLACE' }}</button>
          <div class="lg-error" *ngIf="error()">{{ error() }}</div>
        } @else {
          <div class="lg-sent">
            <div class="lg-sent-icon"><sp-icon name="mailbox"></sp-icon></div>
            <p>Si <b>{{ email.trim() }}</b> tiene una cuenta, en unos minutos te llegará un correo con el enlace para restablecer tu contraseña.</p>
            <p class="lg-sent-small">El enlace vence en 30 minutos. Revisa también la carpeta de spam o promociones.</p>
            <button type="button" class="lg-link-btn" (click)="sent.set(false)">¿No llegó? Enviar de nuevo</button>
          </div>
        }
        <div class="lg-foot"><a routerLink="/login">← Volver a iniciar sesión</a></div>
      </form>
    </div>
  `
})
export class ForgotPasswordPageComponent {
  private auth = inject(AuthService);
  /** Correo escrito en el login: llega en el estado de la navegacion, nunca en la URL. */
  email = ((inject(Router).getCurrentNavigation()?.extras.state as { email?: string } | undefined)?.email
    || (history.state?.email as string | undefined) || '');
  loading = signal(false);
  sent = signal(false);
  error = signal('');

  send() {
    if (this.loading()) return;
    this.error.set('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.email.trim())) { this.error.set('Ingresa un correo válido.'); return; }
    this.loading.set(true);
    this.auth.forgotPassword(this.email).subscribe({
      next: () => { this.loading.set(false); this.sent.set(true); },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.error.set(err.status === 0 ? 'No hay conexión con el servidor.' : (err.error?.message || 'No se pudo enviar el correo.'));
      }
    });
  }
}
