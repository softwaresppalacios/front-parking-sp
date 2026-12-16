import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { API } from '../../../core/api/api.config';
import { AuthService } from '../../../core/auth/auth.service';
import { LAST_CHECKOUT_KEY, LastCheckout, PaymentStatus, entries } from '../../../core/models/subscription';
import { apiErrorMessage, money, readStorage, tenantHeaders } from '../../../core/utils';
import { IconComponent } from '../../../shared/components/icon/icon.component';

const BASE = `${API.subscription}/subscription`;
/** Mientras SP-Pagos procesa, se vuelve a consultar cada 5 s durante 3 minutos. */
const POLL_MS = 5_000;
const MAX_POLLS = 36;

type View = 'loading' | 'APPROVED' | 'PENDING' | 'REJECTED' | 'EXPIRED' | 'error';

/**
 * Vista de retorno de SP-Pagos (/pagos/resultado). Siempre consulta el estado oficial a nuestro backend
 * (que pregunta a SP-Pagos); nunca confia en lo que venga en la URL.
 */
@Component({
  selector: 'payment-result-page',
  standalone: true,
  imports: [IconComponent, CommonModule, RouterLink],
  template: `
    <div class="login-screen">
      <div class="lg-glow a"></div>
      <div class="lg-glow b"></div>
      <div class="lg-card pr-card">
        <div class="lg-logo" style="margin-bottom:18px">
          <div class="lg-brand">SP <span>PARQUEADEROS</span></div>
          <div class="lg-sub">PAGO DE RECARGA</div>
        </div>

        @switch (view()) {
          @case ('loading') {
            <div class="pr-icon pr-spin pr-muted"><sp-icon name="hourglass"></sp-icon></div>
            <div class="lg-title">Consultando tu pago...</div>
            <div class="lg-hint">Estamos confirmando el estado con SP-Pagos.</div>
          }
          @case ('APPROVED') {
            <div class="pr-icon pr-ok"><sp-icon name="circle-check"></sp-icon></div>
            <div class="lg-title pr-ok">¡Pago aprobado!</div>
            <div class="lg-hint">Se sumaron <b>{{ entries(result()?.movement?.entriesDelta) }}</b> a tu saldo.</div>
          }
          @case ('PENDING') {
            <div class="pr-icon pr-spin pr-warn"><sp-icon name="refresh"></sp-icon></div>
            <div class="lg-title pr-warn">Pago en proceso</div>
            <div class="lg-hint">
              {{ pollsLeft() > 0 ? 'SP-Pagos todavía está confirmando el pago. Esta página se actualiza sola.' : 'El pago sigue en proceso. Puede tardar unos minutos (PSE a veces tarda más); las entradas se suman solas cuando se apruebe.' }}
            </div>
          }
          @case ('REJECTED') {
            <div class="pr-icon pr-bad"><sp-icon name="circle-x"></sp-icon></div>
            <div class="lg-title pr-bad">Pago rechazado</div>
            <div class="lg-hint">No se realizó ningún cobro ni se sumaron entradas. Puedes intentarlo de nuevo con otro medio de pago.</div>
          }
          @case ('EXPIRED') {
            <div class="pr-icon pr-muted"><sp-icon name="clock-x"></sp-icon></div>
            <div class="lg-title pr-muted">El pago venció</div>
            <div class="lg-hint">El enlace de pago expiró sin completarse. Inicia una recarga nueva cuando quieras.</div>
          }
          @case ('error') {
            <div class="pr-icon"><sp-icon name="alert-triangle"></sp-icon></div>
            <div class="lg-title">No pudimos consultar el pago</div>
            <div class="lg-hint">{{ error() }}</div>
          }
        }

        @if (result(); as r) {
          <div class="pr-detail">
            <div><span>Recarga</span><b>{{ r.movement.itemName || '—' }}</b></div>
            <div><span>Valor</span><b>{{ money(r.movement.amount) }}</b></div>
            @if (r.paymentMethod || r.movement.paymentMethod) { <div><span>Medio de pago</span><b>{{ r.paymentMethod || r.movement.paymentMethod }}</b></div> }
            <div><span>Referencia</span><b class="pr-ref">{{ r.reference }}</b></div>
            @if (r.message && view() !== 'APPROVED') { <div class="pr-msg">{{ r.message }}</div> }
          </div>
        }

        <div class="pr-actions">
          @if (view() === 'PENDING' || view() === 'error') {
            <button type="button" class="lg-btn" (click)="check(true)" [disabled]="checking()">{{ checking() ? 'CONSULTANDO...' : 'CONSULTAR DE NUEVO' }}</button>
          }
          @if (tenantId()) {
            <a class="lg-btn pr-secondary" [routerLink]="['/parking', tenantId(), 'recargas']">
              {{ view() === 'REJECTED' || view() === 'EXPIRED' ? 'INTENTAR DE NUEVO' : 'IR A SALDO Y RECARGAS' }}
            </a>
          } @else {
            <a class="lg-btn pr-secondary" routerLink="/parkings">IR A MIS PARQUEADEROS</a>
          }
        </div>
      </div>
    </div>
  `,
  styles: [`
    .pr-card { text-align: center; max-width: 460px; }
    .pr-icon { font-size: 56px; line-height: 1; margin: 6px 0 12px; display: flex; justify-content: center; }
    .pr-spin { animation: prPulse 1.4s ease-in-out infinite; }
    @keyframes prPulse { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
    .pr-ok { color: #059669; }
    .pr-warn { color: #D97706; }
    .pr-bad { color: #DC2626; }
    .pr-muted { color: #64748B; }
    .pr-detail { margin: 18px 0 6px; padding: 14px 16px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; text-align: left; font-size: 13px; display: flex; flex-direction: column; gap: 6px; }
    .pr-detail > div { display: flex; justify-content: space-between; gap: 12px; }
    .pr-detail span { color: #64748B; }
    .pr-ref { font-family: var(--fm, monospace); font-size: 11px; word-break: break-all; text-align: right; }
    .pr-msg { color: #475569; font-size: 12px; justify-content: flex-start !important; }
    .pr-actions { display: flex; flex-direction: column; gap: 10px; margin-top: 16px; }
    .pr-actions .lg-btn { display: block; text-decoration: none; text-align: center; }
    .pr-secondary { background: #fff !important; color: #DC2626 !important; border: 1.5px solid #DC2626 !important; box-shadow: none !important; }
  `]
})
export class PaymentResultPageComponent implements OnDestroy {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private query = inject(ActivatedRoute).snapshot.queryParamMap;
  money = money;
  entries = entries;

  view = signal<View>('loading');
  result = signal<PaymentStatus | null>(null);
  error = signal('');
  checking = signal(false);
  tenantId = signal<string | null>(null);
  pollsLeft = signal(MAX_POLLS);
  private reference: string | null = null;
  private candidates: string[] = [];
  private timer: number | null = null;

  constructor() {
    const last = readStorage<LastCheckout | null>(LAST_CHECKOUT_KEY, null);
    // SP-Pagos puede devolver la referencia en la URL; si no, se usa el ultimo pago iniciado en este navegador.
    this.reference = this.query.get('reference') || this.query.get('ref') || last?.reference || null;
    const parking = this.query.get('parking') || (last && last.reference === this.reference ? last.tenantId : null);
    // Si no se sabe el parqueadero, se prueba con los del usuario (normalmente es uno solo).
    this.candidates = parking ? [parking] : this.auth.tenants().map(t => t.uuid);
    if (!this.reference || !this.candidates.length) {
      this.fail('No encontramos el pago. Revisa el historial en "Saldo y recargas".');
      return;
    }
    this.check(false);
  }

  ngOnDestroy() {
    if (this.timer) window.clearTimeout(this.timer);
  }

  check(manual: boolean) {
    if (manual) this.pollsLeft.set(MAX_POLLS);
    this.checking.set(true);
    this.query_(0);
  }

  private query_(index: number) {
    const tenant = this.tenantId() || this.candidates[index];
    this.http.get<PaymentStatus>(`${BASE}/checkout/${encodeURIComponent(this.reference!)}`, tenantHeaders(tenant)).subscribe({
      next: status => {
        this.checking.set(false);
        this.tenantId.set(tenant);
        this.result.set(status);
        this.view.set(this.viewOf(status));
        if (this.view() === 'PENDING') this.schedule();
      },
      error: (err: HttpErrorResponse) => {
        // 404/403: no era este parqueadero; se prueba con el siguiente.
        if (!this.tenantId() && (err.status === 404 || err.status === 403) && index + 1 < this.candidates.length) {
          this.query_(index + 1);
          return;
        }
        this.checking.set(false);
        if (this.view() === 'PENDING' && this.result()) { this.schedule(); return; }
        this.fail(apiErrorMessage(err, 'Intenta de nuevo en un momento.'));
      }
    });
  }

  private schedule() {
    if (this.pollsLeft() <= 0) return;
    this.pollsLeft.update(n => n - 1);
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.query_(0), POLL_MS);
  }

  /** APPROVED cuenta solo si la recarga ya quedo aplicada en nuestro saldo. */
  private viewOf(status: PaymentStatus): View {
    const s = String(status.status || '').toUpperCase();
    if (s === 'APPROVED' && status.movement.status === 'COMPLETED') return 'APPROVED';
    if (s === 'REJECTED') return 'REJECTED';
    if (s === 'EXPIRED') return 'EXPIRED';
    return 'PENDING';
  }

  private fail(message: string) {
    this.error.set(message);
    this.view.set('error');
  }
}
