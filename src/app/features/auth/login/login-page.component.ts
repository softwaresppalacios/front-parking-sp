import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { API } from '../../../core/api/api.config';
import { AuthService, Session } from '../../../core/auth/auth.service';
import { GoogleSigninButtonComponent } from '../../../core/auth/google-signin-button.component';
import { ToastService } from '../../../core/ui/toast.service';
import { IconComponent } from '../../../shared/components/icon/icon.component';

@Component({
  selector: 'login-page',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, RouterLink, GoogleSigninButtonComponent],
  templateUrl: './login-page.component.html',
  styleUrl: './login-page.component.css'
})
export class LoginPageComponent {
  private http = inject(HttpClient);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  email = '';
  password = '';
  rememberSession = false;
  error = signal('');
  loading = signal(false);
  leaving = signal(false);
  online = signal(true);
  showPassword = signal(false);

  constructor() {
    try {
      const savedEmail = localStorage.getItem('sp_remember_email');
      if (savedEmail) {
        this.email = savedEmail;
        this.rememberSession = true;
      }
    } catch { /* almacenamiento no disponible */ }
    // Cualquier respuesta HTTP (incluido 401 sin sesion) indica que el servidor esta en linea.
    this.http.get(`${API.tenant}/auth/me`).subscribe({ next: () => this.online.set(true), error: error => this.online.set(error.status !== 0) });
    if (this.route.snapshot.queryParamMap.get('expirada')) {
      this.error.set('Tu sesión expiró. Inicia sesión de nuevo.');
    }
  }

  forgotPassword() {
    // El correo pasa en el estado de la navegacion, no en la URL (no queda en la barra, el historial ni los logs).
    this.router.navigate(['/recuperar-clave'], { state: this.email.trim() ? { email: this.email.trim() } : {} });
  }

  /** Respuesta del boton de Google: entra, o si el correo no tiene cuenta lleva al registro con Google. */
  loginWithGoogle(credential: string) {
    if (this.loading()) return;
    this.error.set('');
    this.loading.set(true);
    this.auth.loginWithGoogle(credential).subscribe({
      next: session => this.enter(session),
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        if (err.status === 404) {
          this.toast.info('Tu correo de Google aún no tiene cuenta. Completa los datos de tu parqueadero.', 'parking');
          this.router.navigateByUrl('/registro', { state: { googleCredential: credential } });
          return;
        }
        this.error.set(err.status === 0 ? 'No hay conexión con el servicio de autenticación.' : (err.error?.message || 'No se pudo iniciar sesión con Google.'));
      }
    });
  }

  private enter(session: Session) {
    this.toast.ok(`Bienvenido, ${session.user.fullName.split(' ')[0]}`, 'mood-smile');
    this.leaving.set(true);
    const target = this.route.snapshot.queryParamMap.get('volver') || this.auth.homeUrl();
    window.setTimeout(() => this.router.navigateByUrl(target), 400);
  }

  login() {
    if (this.loading()) return;
    this.error.set('');
    if (!this.email.trim() || !this.password) {
      this.error.set('Ingresa tu correo y contraseña.');
      return;
    }
    this.loading.set(true);
    try {
      if (this.rememberSession) localStorage.setItem('sp_remember_email', this.email.trim());
      else localStorage.removeItem('sp_remember_email');
    } catch { /* almacenamiento no disponible */ }
    this.auth.login(this.email, this.password).subscribe({
      next: session => this.enter(session),
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.error.set(err.status === 0 ? 'No hay conexión con el servicio de autenticación.' : (err.error?.message || 'No se pudo iniciar sesión.'));
      }
    });
  }
}
