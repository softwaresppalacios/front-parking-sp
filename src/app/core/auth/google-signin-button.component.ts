import { AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnDestroy, Output, ViewChild, inject, signal } from '@angular/core';
import { environment } from '../../../environments/environment';

/** Datos basicos del token de Google, solo para prellenar formularios (el servidor es quien valida el token). */
export type GoogleProfileHint = { email: string; name: string };

const SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
let scriptPromise: Promise<void> | null = null;

/** Carga una sola vez el script de Google Identity Services. */
function loadGoogleScript(): Promise<void> {
  if ((window as any).google?.accounts?.id) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => { scriptPromise = null; reject(new Error('No se pudo cargar Google')); };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

/** Lee nombre y correo del ID token (JWT) sin validarlo: la validacion la hace el backend. */
export function googleProfileHint(credential: string): GoogleProfileHint {
  try {
    const payload = credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(atob(payload).split('').map(c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
    const data = JSON.parse(json);
    return { email: data.email || '', name: data.name || '' };
  } catch {
    return { email: '', name: '' };
  }
}

/**
 * Boton oficial "Continuar con Google". Emite el ID token (credential) que el backend
 * valida en /auth/google.
 */
@Component({
  selector: 'google-signin-button',
  standalone: true,
  template: `
    <div #host class="g-btn-host"></div>
    @if (failed()) { <div class="g-btn-error">No se pudo cargar el inicio de sesión con Google.</div> }
  `,
  styles: [`
    :host { display: block; width: 100%; max-width: 100%; }
    .g-btn-host { display: flex; justify-content: center; min-height: 44px; width: 100%; max-width: 100%; overflow: hidden; }
    .g-btn-error { font-size: 12px; color: #94A3B8; text-align: center; }
  `]
})
export class GoogleSigninButtonComponent implements AfterViewInit, OnDestroy {
  /** signin_with: "Iniciar sesión con Google"; signup_with: "Registrarse con Google"; continue_with: "Continuar con Google". */
  @Input() text: 'signin_with' | 'signup_with' | 'continue_with' = 'continue_with';
  @Input() shape: 'pill' | 'rectangular' = 'pill';
  @Input() logoAlignment: 'left' | 'center' = 'left';
  @Output() credential = new EventEmitter<string>();
  @ViewChild('host', { static: true }) host!: ElementRef<HTMLDivElement>;

  private zone = inject(NgZone);
  private destroyed = false;
  private resizeObserver?: ResizeObserver;
  private resizeTimer?: number;
  private lastWidth = 0;
  failed = signal(false);

  ngAfterViewInit() {
    if (!environment.googleClientId) { this.failed.set(true); return; }
    loadGoogleScript().then(() => {
      if (this.destroyed) return;
      const google = (window as any).google;
      google.accounts.id.initialize({
        client_id: environment.googleClientId,
        // La respuesta llega fuera de Angular: se vuelve a la zona para que se actualice la vista.
        callback: (response: { credential?: string }) => this.zone.run(() => {
          if (response.credential) this.credential.emit(response.credential);
        }),
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true
      });
      this.renderForCurrentWidth();
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => {
          window.clearTimeout(this.resizeTimer);
          this.resizeTimer = window.setTimeout(() => this.renderForCurrentWidth(), 120);
        });
        this.resizeObserver.observe(this.host.nativeElement);
      }
    }).catch(() => this.failed.set(true));
  }

  private renderForCurrentWidth() {
    if (this.destroyed) return;
    const google = (window as any).google;
    if (!google?.accounts?.id) return;
    const available = Math.floor(this.host.nativeElement.getBoundingClientRect().width || this.host.nativeElement.offsetWidth || 280);
    const width = Math.min(400, Math.max(200, available));
    if (Math.abs(width - this.lastWidth) < 4) return;
    this.lastWidth = width;
    this.host.nativeElement.innerHTML = '';
    google.accounts.id.renderButton(this.host.nativeElement, {
      type: 'standard', theme: 'outline', size: 'large', shape: this.shape, text: this.text, logo_alignment: this.logoAlignment, locale: 'es', width
    });
  }

  ngOnDestroy() {
    this.destroyed = true;
    window.clearTimeout(this.resizeTimer);
    this.resizeObserver?.disconnect();
  }
}
