import type { IconName } from '../../../shared/components/icon/icons';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { API } from '../../../core/api/api.config';
import { DashboardSummary, Resource, ResourceBoard, Ticket, TodayCashSummary } from '../../../core/models';
import { ParkingContextService } from '../../../core/state/parking-context.service';
import { vehicleIdLabel,
  VEHICLE_TYPES, dateKey, displayPlate, durationText, estimateAmount, helmetLockersOf, hhmm, minutesBetween, money, tenantHeaders, tenantIdFromRoute, vehicleMeta
} from '../../../core/utils';
import { IconComponent } from '../../../shared/components/icon/icon.component';

type SlotView = { code: string; state: 'libre' | 'ocupado' | 'reservado'; icon: IconName; plate: string };
/** Zona del mapa: los espacios de un tipo de vehiculo. */
type ZoneView = { vehicleType: string; label: string; icon: IconName; slots: SlotView[] };

@Component({
  selector: 'dashboard-page',
  standalone: true,
  imports: [IconComponent, CommonModule],
  templateUrl: './dashboard-page.component.html'
})
export class DashboardPageComponent {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  context = inject(ParkingContextService);
  tenantId = tenantIdFromRoute(this.route);

  summary = signal<DashboardSummary | null>(null);
  activeTickets = signal<Ticket[]>([]);
  recentTickets = signal<Ticket[]>([]);
  weekTickets = signal<Ticket[]>([]);
  cash = signal<TodayCashSummary | null>(null);
  board = signal<ResourceBoard | null>(null);
  now = signal(new Date());

  private activeByPlate = computed(() => new Map(this.activeTickets().map(ticket => [ticket.plate, ticket])));

  /** Una zona por cada tipo de vehiculo con espacios propios, en el orden del catalogo. */
  zones = computed<ZoneView[]>(() => {
    const board = this.board();
    if (!board) return [];
    const groups = board.spaceGroups ?? [
      { vehicleType: 'CAR', displayName: 'Carros', spaces: board.carSpaces || [] },
      { vehicleType: 'MOTORCYCLE', displayName: 'Motos', spaces: board.motorcycleSpaces || [] }
    ];
    return groups
      .filter(group => group.spaces.length)
      .map(group => {
        const icon = vehicleMeta(group.vehicleType).icon;
        return { vehicleType: group.vehicleType, label: group.displayName, icon, slots: this.slots(group.spaces, icon) };
      });
  });
  totalSpaces = computed(() => this.zones().reduce((sum, zone) => sum + zone.slots.length, 0));
  vehiclesInside = computed(() => this.summary()?.activeTickets ?? this.activeTickets().length);
  occupancyPct = computed(() => this.totalSpaces() ? Math.min(100, Math.round(this.vehiclesInside() / this.totalSpaces() * 100)) : 0);

  todayTickets = computed(() => {
    const today = dateKey(this.now());
    // Tickets de la ultima semana (servidor): incluye salidas de hoy de vehiculos que entraron dias antes.
    const known = new Map(this.weekTickets().map(ticket => [ticket.uuid, ticket]));
    [...this.recentTickets(), ...this.activeTickets()].forEach(ticket => known.set(ticket.uuid, ticket));
    return [...known.values()].filter(ticket => dateKey(ticket.checkedInAt) === today || (ticket.checkedOutAt && dateKey(ticket.checkedOutAt) === today));
  });
  entriesToday = computed(() => this.todayTickets().filter(ticket => dateKey(ticket.checkedInAt) === dateKey(this.now())));
  exitsToday = computed(() => this.todayTickets().filter(ticket => ticket.checkedOutAt && dateKey(ticket.checkedOutAt) === dateKey(this.now())));
  movementsToday = computed(() => this.entriesToday().length + this.exitsToday().length);

  distribution = computed(() => {
    const entries = this.entriesToday();
    const total = Math.max(1, entries.length);
    const base = [
      { type: 'CAR', label: 'Carros', color: 'var(--blue)', fill: 'red' },
      { type: 'MOTORCYCLE', label: 'Motos', color: 'var(--purple)', fill: 'green' },
      { type: 'HEAVY', label: 'Carga pesada', color: 'var(--amber)', fill: 'blue' },
      { type: 'BICYCLE', label: 'Bicicletas', color: 'var(--teal)', fill: 'amber' }
    ];
    // Tipos agregados en Configuracion (o ya eliminados) que tuvieron entradas hoy.
    const extraColors = [['var(--red)', 'red'], ['var(--green)', 'green'], ['var(--blue)', 'blue'], ['var(--amber)', 'amber']];
    const extra = [...new Set([...VEHICLE_TYPES, ...entries.map(ticket => ticket.vehicleType)])]
      .filter(type => !base.some(row => row.type === type))
      .map((type, i) => ({ type, label: this.context.vehicleName(type), color: extraColors[i % 4][0], fill: extraColors[i % 4][1] }));
    const rows = [...base, ...extra].map(row => {
      const count = entries.filter(ticket => ticket.vehicleType === row.type).length;
      return { ...row, count, pct: Math.round(count / total * 100) };
    });
    // Los basicos que siguen activos siempre se muestran; bicicleta y los agregados solo si tuvieron entradas.
    return rows.filter(row => row.count > 0 || (['CAR', 'MOTORCYCLE', 'HEAVY'].includes(row.type) && VEHICLE_TYPES.includes(row.type)));
  });

  revenueVsYesterday = computed(() => {
    const today = Number(this.cash()?.todayRevenue) || 0;
    const yesterday = Number(this.cash()?.yesterdayRevenue) || 0;
    if (!yesterday) return null;
    const pct = Math.round((today - yesterday) / yesterday * 100);
    return { text: `${pct >= 0 ? '↑' : '↓'} ${Math.abs(pct)}% vs ayer` };
  });

  constructor() {
    this.reload();
    const tick = window.setInterval(() => this.now.set(new Date()), 30_000);
    const refresh = window.setInterval(() => this.reload(), 60_000);
    inject(DestroyRef).onDestroy(() => { window.clearInterval(tick); window.clearInterval(refresh); });
  }

  reload() {
    const headers = tenantHeaders(this.tenantId);
    this.http.get<DashboardSummary>(`${API.reporting}/dashboards/current`, headers).subscribe({ next: v => this.summary.set(v), error: () => this.summary.set(null) });
    this.http.get<Ticket[]>(`${API.operation}/tickets/active`, headers).subscribe({ next: v => this.activeTickets.set(v), error: () => this.activeTickets.set([]) });
    this.http.get<Ticket[]>(`${API.operation}/tickets/recent`, headers).subscribe({
      next: v => this.recentTickets.set(v),
      error: () => this.recentTickets.set([])
    });
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 6);
    const params = new HttpParams().set('from', dateKey(weekAgo)).set('to', dateKey(new Date()));
    this.http.get<Ticket[]>(`${API.operation}/tickets/history`, { ...headers, params }).subscribe({ next: v => this.weekTickets.set(v), error: () => this.weekTickets.set([]) });
    this.http.get<TodayCashSummary>(`${API.payment}/payments/today`, headers).subscribe({ next: v => this.cash.set(v), error: () => this.cash.set(null) });
    this.http.get<ResourceBoard>(`${API.operation}/resources/board`, headers).subscribe({ next: v => this.board.set(v), error: () => this.board.set(null) });
    this.now.set(new Date());
  }

  /** Placa, o "Sin placa · CC ..." para los vehiculos sin placa. */
  idOf(ticket: Ticket) { return vehicleIdLabel(ticket.plate, ticket.driverDocument); }

  openSlot(slot: SlotView) {
    if (slot.state === 'libre') {
      this.router.navigate(['../entrada'], { relativeTo: this.route, queryParams: { slot: slot.code } });
    } else if (slot.plate) {
      // Un vehiculo sin placa (bicicleta...) se abre en la salida buscandolo por la cedula del dueño.
      const ticket = this.activeTickets().find(item => item.spaceCode === slot.code);
      const queryParams = ticket && !ticket.plate && ticket.driverDocument ? { cedula: ticket.driverDocument } : { placa: slot.plate.replace(' ', '') };
      this.router.navigate(['../salida'], { relativeTo: this.route, queryParams });
    }
  }

  freeIn(zone: ZoneView) { return zone.slots.filter(slot => slot.state === 'libre').length; }

  slotNumber(item: Resource) {
    const digits = item.code.replace(/\D/g, '');
    return digits ? digits.padStart(2, '0') : item.code;
  }

  status(ticket: Ticket) {
    if (ticket.monthlySubscription && ticket.status === 'ACTIVE') return 'mensual';
    return ticket.status === 'ACTIVE' ? 'activo' : 'salido';
  }

  elapsed(ticket: Ticket) {
    return durationText(minutesBetween(ticket.checkedInAt, ticket.checkedOutAt || this.now()));
  }

  value(ticket: Ticket) {
    if (ticket.monthlySubscription) return 'Mensual';
    if (ticket.status !== 'ACTIVE') return money(ticket.amountDue || 0);
    return money(estimateAmount(this.context.rule(ticket.vehicleType), minutesBetween(ticket.checkedInAt, this.now())));
  }

  meta = vehicleMeta;
  helmets = helmetLockersOf;
  money = money;
  hhmm = hhmm;
  plate = displayPlate;

  private slots(items: Resource[], defaultIcon: IconName): SlotView[] {
    return [...items]
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
      .map(item => {
        const ticket = item.assignedPlate ? this.activeByPlate().get(item.assignedPlate) : undefined;
        const monthly = item.reserved || !!ticket?.monthlySubscription;
        const state = item.occupied ? (monthly ? 'reservado' : 'ocupado') : (item.reserved ? 'reservado' : 'libre');
        const icon: IconName = state === 'libre' ? 'circle-dashed' : state === 'reservado' ? 'star' : (ticket ? vehicleMeta(ticket.vehicleType).icon : defaultIcon);
        return { code: item.code, state, icon, plate: item.assignedPlate ? displayPlate(item.assignedPlate) : '' };
      });
  }
}
