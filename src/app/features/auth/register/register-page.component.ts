import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService, Session } from '../../../core/auth/auth.service';
import { GoogleSigninButtonComponent, googleProfileHint } from '../../../core/auth/google-signin-button.component';
import { ToastService } from '../../../core/ui/toast.service';
import { IconComponent } from '../../../shared/components/icon/icon.component';

@Component({
  selector: 'register-page',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, RouterLink, GoogleSigninButtonComponent],
  templateUrl: './register-page.component.html'
})
export class RegisterPageComponent {
  private router = inject(Router);
  private auth = inject(AuthService);
  private toast = inject(ToastService);

  form = { fullName: '', email: '', password: '', confirm: '', parkingName: '', branchAddress: '' };
  error = signal('');
  loading = signal(false);
  leaving = signal(false);
  /** Registro con Google: el correo viene de Google y no se pide contraseña. */
  googleCredential = signal<string | null>(null);

  constructor() {
    // Viene del login: el correo de Google aun no tenia cuenta.
    const credential = (this.router.getCurrentNavigation()?.extras.state as { googleCredential?: string } | undefined)?.googleCredential
      || (history.state?.googleCredential as string | undefined);
    if (credential) {
      // El ID token de Google no se deja guardado en el historial del navegador.
      if (history.state?.googleCredential) history.replaceState({ ...history.state, googleCredential: undefined }, '');
      this.useGoogle(credential);
    }
  }

  /** Respuesta del boton de Google: si el correo ya tiene cuenta entra directo; si no, pasa a registro con Google. */
  onGoogle(credential: string) {
    if (this.loading()) return;
    this.error.set('');
    this.loading.set(true);
    this.auth.loginWithGoogle(credential).subscribe({
      next: session => {
        this.toast.ok(`Ya tenías cuenta. ¡Bienvenido, ${session.user.fullName.split(' ')[0]}!`, 'mood-smile');
        this.leaving.set(true);
        window.setTimeout(() => this.router.navigateByUrl(this.auth.homeUrl()), 400);
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        if (err.status === 404) { this.useGoogle(credential); return; }
        this.error.set(err.status === 0 ? 'No hay conexión con el servicio de autenticación.' : (err.error?.message || 'No se pudo continuar con Google.'));
      }
    });
  }

  useGoogle(credential: string) {
    const hint = googleProfileHint(credential);
    this.googleCredential.set(credential);
    this.form.email = hint.email;
    if (!this.form.fullName.trim()) this.form.fullName = hint.name;
  }

  cancelGoogle() {
    this.googleCredential.set(null);
    this.form.email = '';
  }

  hasLength() { return this.form.password.length >= 8; }
  hasLetter() { return /[A-Za-z]/.test(this.form.password); }
  hasNumber() { return /\d/.test(this.form.password); }
  matches() { return !!this.form.password && this.form.password === this.form.confirm; }

  register() {
    if (this.loading()) return;
    this.error.set('');
    const message = this.validate();
    if (message) { this.error.set(message); return; }
    this.loading.set(true);
    const credential = this.googleCredential();
    const request = credential
      ? this.auth.registerWithGoogle({ credential, fullName: this.form.fullName, parkingName: this.form.parkingName, branchAddress: this.form.branchAddress })
      : this.auth.register({
      fullName: this.form.fullName,
      email: this.form.email,
      password: this.form.password,
      parkingName: this.form.parkingName,
      branchAddress: this.form.branchAddress
    });
    request.subscribe({
      next: (session: Session) => {
        this.toast.ok(`Cuenta creada. ¡Bienvenido, ${session.user.fullName.split(' ')[0]}!`, 'confetti');
        this.leaving.set(true);
        // Parqueadero recien creado: primero a Configuracion para dejar listos tarifas, espacios y horario.
        const tenant = session.tenants[0];
        const url = tenant ? `/parking/${tenant.uuid}/config?bienvenida=1` : this.auth.homeUrl();
        window.setTimeout(() => this.router.navigateByUrl(url), 400);
      },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        // El token de Google dura una hora: si vencio se pide volver a pulsar el boton.
        if (credential && err.status === 401) this.cancelGoogle();
        this.error.set(err.status === 0 ? 'No hay conexión con el servicio de autenticación.' : (err.error?.message || 'No se pudo crear la cuenta.'));
      }
    });
  }

  private validate() {
    if (!this.form.fullName.trim()) return 'Ingresa tu nombre completo.';
    if (this.googleCredential()) return this.form.parkingName.trim() ? '' : 'Ingresa el nombre de tu parqueadero.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.form.email.trim())) return 'Ingresa un correo válido.';
    if (!this.hasLength() || !this.hasLetter() || !this.hasNumber()) return 'La contraseña debe tener mínimo 8 caracteres, con letras y números.';
    if (!this.matches()) return 'Las contraseñas no coinciden.';
    if (!this.form.parkingName.trim()) return 'Ingresa el nombre de tu parqueadero.';
    return '';
  }
}
