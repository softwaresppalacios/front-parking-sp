import { DriveStep, driver } from 'driver.js';
import { readStorage, writeStorage } from '../utils';

/**
 * Recorrido guiado de la aplicacion (driver.js). Se muestra solo la primera vez que cada usuario entra
 * en este navegador y se puede repetir desde el menu ("Ver recorrido de la app").
 */
const STORAGE_KEY = 'sp_tour_done';

export function tourAlreadySeen(userUuid: string | null | undefined): boolean {
  if (!userUuid) return true;
  return readStorage<string[]>(STORAGE_KEY, []).includes(userUuid);
}

function markSeen(userUuid: string | null | undefined) {
  if (!userUuid) return;
  const seen = readStorage<string[]>(STORAGE_KEY, []);
  if (!seen.includes(userUuid)) writeStorage(STORAGE_KEY, [...seen, userUuid]);
}

type TourStep = { selector?: string; title: string; text: string; side?: 'top' | 'right' | 'bottom' | 'left'; align?: 'start' | 'center' | 'end' };

/** Pasos en orden. Los que apuntan a un elemento que no existe (por ejemplo, menus que el cajero no ve) se omiten. */
const STEPS: TourStep[] = [
  { title: '¡Bienvenido a SP Parqueaderos! 👋', text: 'En menos de un minuto te mostramos lo que puedes hacer en la aplicación. Puedes salir del recorrido cuando quieras con la ✕ o la tecla Esc.' },
  { selector: '.sb-status', title: 'Estado del parqueadero', text: 'Indica si el parqueadero está abierto o fuera de horario, según el horario de atención que configures.', side: 'right' },
  { selector: 'a.nav-item[href$="/dashboard"]', title: 'Dashboard', text: 'Tu panel en tiempo real: vehículos adentro, ocupación, ingresos y movimientos del día, mapa de espacios y mensualidades por vencer.', side: 'right' },
  { selector: 'a.nav-item[href$="/entrada"]', title: 'Registrar Entrada', text: 'Registra la placa y el tipo de vehículo, asigna espacio, llave o casilleros de casco y entrega el ticket impreso o por WhatsApp. Si la placa tiene mensualidad, se detecta sola.', side: 'right' },
  { selector: 'a.nav-item[href$="/salida"]', title: 'Registrar Salida', text: 'Busca la placa, el sistema calcula el tiempo y el valor a cobrar. Puedes cobrar en efectivo o en línea y aplicar un descuento en pesos.', side: 'right' },
  { selector: 'a.nav-item[href$="/caja"]', title: 'Caja del Día', text: 'Abre la caja con la base inicial, mira lo recaudado en el turno (efectivo y en línea) y ciérrala con el arqueo.', side: 'right' },
  { selector: 'a.nav-item[href$="/mensualidades"]', title: 'Mensualidades', text: 'Vende, renueva y cancela mensualidades. El cliente recibe por WhatsApp la confirmación del pago y un recordatorio antes de que venza.', side: 'right' },
  { selector: 'a.nav-item[href$="/historial-tickets"]', title: 'Historial de Tickets', text: 'Consulta cualquier ticket por fechas, placa o tipo de vehículo, con estadísticas, reimpresión y exportación a Excel.', side: 'right' },
  { selector: 'a.nav-item[href$="/reportes"]', title: 'Reportes', text: 'Ingresos, vehículos atendidos y pagos por rango de fechas, con gráficas y exportación a Excel o PDF.', side: 'right' },
  { selector: 'a.nav-item[href$="/reportes-caja"]', title: 'Reportes de Caja', text: 'Todos los turnos de caja cerrados, con sus sobrantes o faltantes y el detalle de cada cobro.', side: 'right' },
  { selector: 'a.nav-item[href$="/auditoria"]', title: 'Auditoría', text: 'Quién hizo qué y cuándo: entradas, salidas, descuentos, cambios de tarifas, cierres de caja y cambios de usuarios.', side: 'right' },
  { selector: 'a.nav-item[href$="/config"]', title: 'Configuración', text: 'Datos del parqueadero, número de espacios y casilleros, tarifas por tipo de vehículo, horario de atención y los usuarios de tu equipo.', side: 'right' },
  { selector: '.sb-logout-btn', title: 'Tu sesión', text: 'Aquí cierras sesión y cambias tu contraseña. Si quieres volver a ver este recorrido, usa "Ver recorrido de la app".', side: 'right', align: 'end' },
  { selector: '.topbar-cta', title: 'Acceso rápido', text: 'Desde cualquier pantalla, este botón te lleva directo a registrar una entrada.', side: 'bottom', align: 'end' },
  { selector: '.welcome-card', title: '¡Empieza por aquí!', text: 'Deja listos los datos, las tarifas y el horario de tu parqueadero antes de registrar el primer vehículo.', side: 'bottom' }
];

export type TourOptions = {
  userUuid: string | null | undefined;
  /** Se llama antes de empezar (en celular abre el menu lateral para poder señalar sus opciones). */
  onStart?: () => void;
  /** En celular el menu lateral esta oculto: se abre para los pasos del menu y se cierra para los demas. */
  setMenu?: (open: boolean) => void;
  /** Se llama al terminar o cerrar el recorrido. */
  onEnd?: () => void;
};

/** Pasos que señalan algo dentro del menu lateral. */
function isMenuStep(selector?: string) {
  return !!selector && (selector.startsWith('a.nav-item') || selector.startsWith('.sb-'));
}

export function startAppTour(options: TourOptions) {
  options.onStart?.();
  const steps: DriveStep[] = STEPS
    .filter(step => !step.selector || !!document.querySelector(step.selector))
    .map(step => ({
      element: step.selector,
      popover: { title: step.title, description: step.text, side: step.side, align: step.align ?? 'start' },
      onHighlightStarted: () => options.setMenu?.(isMenuStep(step.selector))
    }));

  const tour = driver({
    steps,
    showProgress: true,
    progressText: '{{current}} de {{total}}',
    nextBtnText: 'Siguiente →',
    prevBtnText: '← Anterior',
    doneBtnText: '¡Entendido!',
    popoverClass: 'sp-tour',
    stagePadding: 4,
    stageRadius: 8,
    smoothScroll: true,
    onDestroyed: () => {
      markSeen(options.userUuid);
      options.onEnd?.();
    }
  });
  tour.drive();
}
