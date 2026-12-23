import { Routes } from '@angular/router';
import { authGuard, guestGuard, manageGuard, platformAdminGuard, sessionGuard, tenantAccessGuard } from './core/auth/auth.guards';
import { ForgotPasswordPageComponent } from './features/auth/forgot-password/forgot-password-page.component';
import { ResetPasswordPageComponent } from './features/auth/reset-password/reset-password-page.component';
import { ChangePasswordPageComponent } from './features/auth/change-password/change-password-page.component';
import { DeleteAccountPageComponent } from './features/auth/delete-account/delete-account-page.component';
import { LoginPageComponent } from './features/auth/login/login-page.component';
import { RegisterPageComponent } from './features/auth/register/register-page.component';
import { CashPageComponent } from './features/cash/pages/cash-page.component';
import { CashReportsPageComponent } from './features/cash-reports/pages/cash-reports-page.component';
import { ConfigPageComponent } from './features/config/pages/config-page.component';
import { DashboardPageComponent } from './features/dashboard/pages/dashboard-page.component';
import { MonthlyPageComponent } from './features/monthly/pages/monthly-page.component';
import { EntryPageComponent } from './features/operation/entry/entry-page.component';
import { ExitPageComponent } from './features/operation/exit/exit-page.component';
import { ReportsPageComponent } from './features/reports/pages/reports-page.component';
import { AuditPageComponent } from './features/audit/pages/audit-page.component';
import { TicketHistoryPageComponent } from './features/tickets/pages/ticket-history-page.component';
import { TenantBoardComponent } from './features/tenant/tenant-board/tenant-board.component';
import { ParkingShellComponent } from './layout/parking-shell/parking-shell.component';
import { AdminPageComponent } from './features/admin/pages/admin-page.component';
import { RechargesPageComponent } from './features/recharges/pages/recharges-page.component';
import { PaymentResultPageComponent } from './features/payments/result/payment-result-page.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'login' },
  { path: 'login', component: LoginPageComponent, canActivate: [guestGuard] },
  { path: 'registro', component: RegisterPageComponent, canActivate: [guestGuard] },
  { path: 'recuperar-clave', component: ForgotPasswordPageComponent, canActivate: [guestGuard] },
  // Sin guard: el enlace del correo debe abrir aunque haya una sesion guardada en este navegador.
  { path: 'restablecer-clave', component: ResetPasswordPageComponent },
  { path: 'cambiar-clave', component: ChangePasswordPageComponent, canActivate: [sessionGuard] },
  // Publica: es el enlace de eliminacion de cuenta que se registra en Google Play Console.
  { path: 'eliminar-cuenta', component: DeleteAccountPageComponent },
  { path: 'parkings', component: TenantBoardComponent, canActivate: [authGuard] },
  { path: 'admin', component: AdminPageComponent, canActivate: [platformAdminGuard] },
  // Retorno de SP-Pagos despues de pagar una recarga (SP_PAGOS_RETURN_URL).
  { path: 'pagos/resultado', component: PaymentResultPageComponent, canActivate: [authGuard] },
  {
    path: 'parking/:tenantUuid',
    component: ParkingShellComponent,
    canActivate: [tenantAccessGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', component: DashboardPageComponent, data: { title: 'Dashboard — Tiempo Real' } },
      { path: 'entrada', component: EntryPageComponent, data: { title: 'Registrar Entrada' } },
      { path: 'salida', component: ExitPageComponent, data: { title: 'Registrar Salida' } },
      { path: 'caja', component: CashPageComponent, data: { title: 'Caja del Día' } },
      { path: 'mensualidades', component: MonthlyPageComponent, data: { title: 'Mensualidades' } },
      { path: 'historial-tickets', component: TicketHistoryPageComponent, data: { title: 'Historial de Tickets' } },
      { path: 'reportes', component: ReportsPageComponent, canActivate: [manageGuard], data: { title: 'Reportes' } },
      { path: 'reportes-caja', component: CashReportsPageComponent, canActivate: [manageGuard], data: { title: 'Reportes de Caja' } },
      { path: 'auditoria', component: AuditPageComponent, canActivate: [manageGuard], data: { title: 'Auditoría' } },
      { path: 'recargas', component: RechargesPageComponent, canActivate: [manageGuard], data: { title: 'Saldo y Recargas' } },
      { path: 'config', component: ConfigPageComponent, canActivate: [manageGuard], data: { title: 'Configuración' } },
      { path: 'config/:section', redirectTo: 'config' }
    ]
  },
  { path: '**', redirectTo: 'login' }
];
