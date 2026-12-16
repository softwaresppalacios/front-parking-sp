import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Component, WritableSignal, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { API } from '../../../core/api/api.config';
import { AuthService } from '../../../core/auth/auth.service';
import { BranchConfiguration, PricingCatalog, PricingRule, Schedule } from '../../../core/models';
import { ParkingContextService } from '../../../core/state/parking-context.service';
import { ToastService } from '../../../core/ui/toast.service';
import { DeleteTenantDialogComponent } from '../../../core/ui/delete-tenant-dialog.component';
import { BackdropClickDirective } from '../../../shared/directives/backdrop-click.directive';
import { apiErrorMessage, dayLabel, estimateAmount, money, normalizeAmount, tenantHeaders, tenantIdFromRoute, vehicleMeta } from '../../../core/utils';
import { MembersCardComponent } from '../components/members-card/members-card.component';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { MoneyInputDirective } from '../../../shared/directives/money-input.directive';

@Component({
  selector: 'config-page',
  standalone: true,
  imports: [MoneyInputDirective, IconComponent, CommonModule, FormsModule, RouterLink, MembersCardComponent, BackdropClickDirective, DeleteTenantDialogComponent],
  templateUrl: './config-page.component.html'
})
export class ConfigPageComponent {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private toast = inject(ToastService);
  context = inject(ParkingContextService);
  tenantId = tenantIdFromRoute(this.route);
  /** Solo el propietario gestiona los usuarios del parqueadero. */
  private authService = inject(AuthService);
  isOwner = this.authService.role(this.tenantId) === 'OWNER';
  /** Confirmación para eliminar el parqueadero (solo el propietario). */
  confirmDelete = signal(false);

  /** Eliminado: la sesión deja de tenerlo; se vuelve a la lista de parqueaderos. */
  onDeleted() {
    this.confirmDelete.set(false);
    this.authService.refresh().subscribe(() => this.router.navigateByUrl(this.authService.homeUrl()));
  }

  private router = inject(Router);
  /** Guia de bienvenida: solo al llegar desde el registro (?bienvenida=1). */
  welcome = signal(this.route.snapshot.queryParamMap.get('bienvenida') === '1');

  draft = signal<BranchConfiguration | null>(null);
  savingBranch = signal(false);
  savingSchedule = signal(false);
  editing = signal<PricingRule | null>(null);
  savingRule = signal(false);
  /** Tipo que se esta eliminando (deshabilita su boton mientras responde el servidor). */
  deletingType = signal<string | null>(null);
  /** Espacios por tipo editados en la seccion de capacidad y aun sin guardar (codigo -> cantidad). */
  spaceDraft = signal<Record<string, number>>({});

  constructor() {
    // Copia editable de la configuracion de la sede cada vez que llega del backend.
    effect(() => {
      const branch = this.context.branch();
      untracked(() => this.draft.set(branch ? this.clone(branch) : null));
    }, { allowSignalWrites: true });
  }

  /** Lleva a la seccion de la guia (Datos, Tarifas, Horario o Equipo). */
  goTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** Oculta la guia y quita ?bienvenida de la URL para que no vuelva a salir al recargar. */
  dismissWelcome() {
    this.welcome.set(false);
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  finishWelcome() {
    this.welcome.set(false);
    this.router.navigate(['../dashboard'], { relativeTo: this.route });
  }

  setField<K extends keyof BranchConfiguration>(field: K, value: BranchConfiguration[K]) {
    this.draft.update(config => config ? { ...config, [field]: value } : config);
  }

  setNumber(field: 'carCapacity' | 'motorcycleCapacity' | 'keyRackCapacity' | 'helmetLockerCapacity', value: string | number) {
    this.setField(field, Math.max(0, Math.floor(Number(value) || 0)));
  }

  /**
   * Espacios guardados del tipo. Carro y moto que nunca se configuraron por tipo muestran la capacidad que
   * tenia la sede (es la que sigue usando el servidor hasta que se guarde).
   */
  savedSpaces(rule: PricingRule) {
    if (rule.spaceCapacity !== null && rule.spaceCapacity !== undefined) return rule.spaceCapacity;
    if (rule.vehicleType === 'CAR') return this.context.branch()?.carCapacity ?? 0;
    if (rule.vehicleType === 'MOTORCYCLE') return this.context.branch()?.motorcycleCapacity ?? 0;
    return 0;
  }

  /** Valor del campo de espacios de un tipo: el editado o el guardado. */
  spaceValue(rule: PricingRule) {
    return this.spaceDraft()[rule.vehicleType] ?? this.savedSpaces(rule);
  }

  setSpaces(type: string, value: string | number) {
    this.spaceDraft.update(draft => ({ ...draft, [type]: this.toSpaces(value) }));
  }

  totalSpaces() {
    return this.context.rules().reduce((sum, rule) => sum + this.spaceValue(rule), 0);
  }

  toSpaces(value: string | number | null | undefined) {
    return Math.min(500, Math.max(0, Math.floor(Number(value) || 0)));
  }

  /** Si el tipo deja las llaves en el tablero (sin dato: los que no guardan casco). */
  keysOf(rule: PricingRule) {
    return rule.usesKeySlot ?? this.categoryOf(rule) !== 'MOTORCYCLE';
  }

  /** Si guarda cascos: moto, bicicleta y los tipos agregados con casilleros de casco. */
  helmetsOf(rule: PricingRule) {
    return this.categoryOf(rule) === 'MOTORCYCLE';
  }

  private categoryOf(rule: PricingRule) {
    return rule.category ?? (['MOTORCYCLE', 'BICYCLE'].includes(rule.vehicleType) ? 'MOTORCYCLE' : 'CAR');
  }

  setSchedule(index: number, patch: Partial<Schedule>) {
    this.draft.update(config => {
      if (!config) return config;
      const schedules = config.schedules.map((item, current) => current === index ? { ...item, ...patch } : item);
      return { ...config, schedules };
    });
  }

  toggleDay(index: number, open: boolean) {
    const item = this.draft()?.schedules[index];
    if (!item) return;
    this.setSchedule(index, {
      closed: !open,
      openTime: open ? (item.openTime || '06:00') : item.openTime,
      closeTime: open ? (item.closeTime || '22:00') : item.closeTime
    });
  }

  saveBranch() {
    const config = this.draft();
    if (!config) return;
    if (!config.name?.trim()) { this.toast.err('Ingrese el nombre del parqueadero'); return; }
    // Los espacios de cada tipo se guardan en el catalogo de tipos (pricing); llaves y cascos, en la sede.
    const rules = this.context.rules();
    const capacities = Object.fromEntries(rules.map(rule => [rule.vehicleType, this.spaceValue(rule)]));
    this.save(this.savingBranch, 'Datos y espacios guardados', rules.length
      ? () => this.http.put<PricingCatalog>(`${API.pricing}/pricing/spaces`, { capacities }, tenantHeaders(this.tenantId))
      : undefined);
  }

  saveSchedule() {
    const invalid = this.draft()?.schedules.find(item => !item.closed && (!item.openTime || !item.closeTime || item.openTime >= item.closeTime));
    if (invalid) { this.toast.err(`Revise el horario del ${dayLabel(invalid.dayOfWeek).toLowerCase()}`); return; }
    this.save(this.savingSchedule, 'Horario de atención guardado');
  }

  editRule(rule: PricingRule) {
    this.editing.set({ ...rule });
  }

  /** Abre el mismo formulario de tarifa, vacio, para un tipo nuevo (sin vehicleType todavia). */
  newType() {
    this.editing.set({
      vehicleType: '', displayName: '', category: 'CAR', custom: true, requiresPlate: true, pricingModel: 'PROGRESSIVE',
      spaceCapacity: 0, usesKeySlot: true,
      hourlyAmount: null, additionalHourAmount: null, flatAmount: null, dayAmount: null, applyDailyCap: false,
      fractionMinutes: 30, lostTicketFee: null, active: true
    });
  }

  /** Si el tipo tiene placa (dato del catalogo; la bicicleta, por defecto, no). */
  hasPlate(rule: PricingRule) {
    return rule.requiresPlate ?? rule.vehicleType !== 'BICYCLE';
  }

  /** Resumen del tipo en la tabla: sus espacios y si usa llaves o cascos. */
  featuresLabel(rule: PricingRule) {
    const spaces = this.savedSpaces(rule);
    return [
      spaces ? `${spaces} ${spaces === 1 ? 'espacio' : 'espacios'}` : 'Sin espacios propios',
      this.keysOf(rule) ? 'llaves' : '',
      this.helmetsOf(rule) ? 'cascos' : ''
    ].filter(Boolean).join(' · ');
  }

  /** Elimina (desactiva) un tipo. El servidor lo rechaza si hay vehiculos adentro o mensualidades vigentes. */
  deleteType(rule: PricingRule) {
    if (!window.confirm(`¿Eliminar el tipo "${rule.displayName}"?\n\nDejará de aparecer al registrar entradas y mensualidades. Los tickets y reportes anteriores conservan su nombre.`)) return;
    this.deletingType.set(rule.vehicleType);
    this.http.delete<PricingRule>(`${API.pricing}/pricing/rules/${rule.vehicleType}`, tenantHeaders(this.tenantId)).subscribe({
      next: () => {
        this.context.removeRule(rule.vehicleType);
        this.deletingType.set(null);
        this.toast.ok(`Tipo "${rule.displayName}" eliminado`);
      },
      error: err => {
        this.deletingType.set(null);
        this.toast.err(apiErrorMessage(err, 'No se pudo eliminar el tipo de vehículo'));
      }
    });
  }

  saveRule() {
    const rule = this.editing();
    if (!rule) return;
    const creating = !rule.vehicleType;
    if (creating && !rule.displayName?.trim()) { this.toast.err('Ingrese el nombre del tipo de vehículo'); return; }
    if (creating && !rule.category) { this.toast.err('Indique si se parquea como carro o como moto'); return; }
    if (rule.pricingModel === 'FLAT' && !(Number(rule.flatAmount) > 0)) { this.toast.err('Ingrese el valor de la tarifa plana'); return; }
    if (rule.pricingModel === 'PROGRESSIVE') {
      if ((normalizeAmount(rule.hourlyAmount) ?? 0) <= 0) { this.toast.err('Ingrese el valor de la primera hora'); return; }
      const additional = normalizeAmount(rule.additionalHourAmount);
      if (additional === null || additional < 0) { this.toast.err('Ingrese el valor de la hora adicional'); return; }
    }
    this.savingRule.set(true);
    if (creating) {
      this.http.post<PricingRule>(`${API.pricing}/pricing/rules`, {
        displayName: rule.displayName.trim(),
        category: rule.category,
        requiresPlate: this.hasPlate(rule),
        spaceCapacity: this.toSpaces(rule.spaceCapacity ?? 0),
        usesKeySlot: this.keysOf(rule),
        pricingModel: rule.pricingModel,
        flatAmount: normalizeAmount(rule.flatAmount),
        hourlyAmount: normalizeAmount(rule.hourlyAmount),
        additionalHourAmount: normalizeAmount(rule.additionalHourAmount) ?? normalizeAmount(rule.hourlyAmount),
        dayAmount: normalizeAmount(rule.dayAmount),
        applyDailyCap: !!rule.applyDailyCap,
        lostTicketFee: normalizeAmount(rule.lostTicketFee)
      }, tenantHeaders(this.tenantId)).subscribe({
        next: saved => {
          this.context.setRule(saved);
          this.dropSpaceDraft(saved.vehicleType);
          this.editing.set(null);
          this.savingRule.set(false);
          this.toast.ok(`Tipo "${saved.displayName}" agregado. Ya aparece al registrar entradas y mensualidades`);
        },
        error: err => {
          this.savingRule.set(false);
          this.toast.err(apiErrorMessage(err, 'No se pudo agregar el tipo de vehículo'));
        }
      });
      return;
    }
    this.http.put<PricingRule>(`${API.pricing}/pricing/rules/${rule.vehicleType}`, {
      vehicleType: rule.vehicleType,
      displayName: rule.displayName?.trim() || vehicleMeta(rule.vehicleType).label,
      pricingModel: rule.pricingModel,
      flatAmount: normalizeAmount(rule.flatAmount),
      hourlyAmount: normalizeAmount(rule.hourlyAmount),
      additionalHourAmount: normalizeAmount(rule.additionalHourAmount) ?? normalizeAmount(rule.hourlyAmount),
      dayAmount: normalizeAmount(rule.dayAmount),
      applyDailyCap: !!rule.applyDailyCap,
      rateIncreaseAfterHours: normalizeAmount(rule.rateIncreaseAfterHours),
      rateIncreaseAmount: normalizeAmount(rule.rateIncreaseAmount),
      lostTicketFee: normalizeAmount(rule.lostTicketFee),
      active: rule.active !== false,
      category: rule.custom ? rule.category : null,
      requiresPlate: this.hasPlate(rule),
      // Sin tocar el campo, carro y moto conservan la capacidad anterior de la sede (null = no cambia).
      spaceCapacity: rule.spaceCapacity ?? null,
      usesKeySlot: this.keysOf(rule)
    }, tenantHeaders(this.tenantId)).subscribe({
      next: saved => {
        this.context.setRule(saved);
        this.dropSpaceDraft(saved.vehicleType);
        this.editing.set(null);
        this.savingRule.set(false);
        this.toast.ok(`Tarifa de ${saved.displayName} actualizada`);
      },
      error: err => {
        this.savingRule.set(false);
        this.toast.err(apiErrorMessage(err, 'No se pudo guardar la tarifa'));
      }
    });
  }

  private dropSpaceDraft(type: string) {
    this.spaceDraft.update(draft => {
      const rest = { ...draft };
      delete rest[type];
      return rest;
    });
  }

  patchRule(patch: Partial<PricingRule>) {
    this.editing.update(rule => rule ? { ...rule, ...patch } : rule);
  }

  /** Valor de un minuto despues de la primera hora, con decimales (ej. $33,33). */
  minuteText(rule: PricingRule) {
    const value = (Number(rule.additionalHourAmount ?? rule.hourlyAmount) || 0) / 60;
    return '$' + value.toLocaleString('es-CO', { maximumFractionDigits: 2 });
  }

  /** Ejemplos de cobro con la tarifa en edicion, para ver el efecto antes de guardar. */
  examples(rule: PricingRule) {
    const cases = [
      { minutes: 45, label: '45 min' },
      { minutes: 80, label: '1 h 20 min' },
      { minutes: 150, label: '2 h 30 min' },
      { minutes: 300, label: '5 h' }
    ];
    return cases.map(item => ({ label: item.label, amount: estimateAmount(rule, item.minutes) }));
  }

  dayLabel = dayLabel;
  meta = vehicleMeta;
  money = money;

  /** Guarda la sede; si se indica, despues guarda los espacios por tipo (then) y actualiza el catalogo. */
  private save(state: WritableSignal<boolean>, message: string, then?: () => Observable<PricingCatalog>) {
    const config = this.draft();
    const branchUuid = this.context.branchUuid();
    if (!config || !branchUuid) return;
    state.set(true);
    this.http.put<BranchConfiguration>(`${API.tenant}/tenants/${this.tenantId}/branches/${branchUuid}/configuration`, {
      name: config.name?.trim(),
      nit: config.nit,
      phone: config.phone,
      address: config.address,
      // Copia de los espacios de carro y moto, para quien aun lee la capacidad de la sede (app movil anterior).
      carCapacity: this.typeSpaces('CAR', config.carCapacity),
      motorcycleCapacity: this.typeSpaces('MOTORCYCLE', config.motorcycleCapacity),
      keyRackCapacity: config.keyRackCapacity,
      helmetLockerCapacity: config.helmetLockerCapacity,
      manageResources: config.manageResources,
      schedules: config.schedules.map(item => ({
        dayOfWeek: item.dayOfWeek,
        openTime: item.closed ? null : item.openTime,
        closeTime: item.closed ? null : item.closeTime,
        closed: item.closed
      }))
    }).subscribe({
      next: saved => {
        this.context.setBranch(saved);
        if (!then) {
          state.set(false);
          this.toast.ok(message);
          return;
        }
        then().subscribe({
          next: catalog => {
            this.context.rules.set(catalog.rules || []);
            this.spaceDraft.set({});
            state.set(false);
            this.toast.ok(message);
          },
          error: err => {
            state.set(false);
            this.toast.err(apiErrorMessage(err, 'Los datos se guardaron, pero no los espacios por tipo de vehículo'));
          }
        });
      },
      error: err => {
        state.set(false);
        this.toast.err(apiErrorMessage(err, 'No se pudo guardar la configuración'));
      }
    });
  }

  private typeSpaces(type: string, fallback: number | undefined) {
    const rule = this.context.rules().find(item => item.vehicleType === type);
    return rule ? this.spaceValue(rule) : fallback;
  }

  private clone(config: BranchConfiguration): BranchConfiguration {
    return {
      ...config,
      schedules: config.schedules.map(item => ({
        ...item,
        openTime: item.openTime ? item.openTime.slice(0, 5) : null,
        closeTime: item.closeTime ? item.closeTime.slice(0, 5) : null
      }))
    };
  }
}
