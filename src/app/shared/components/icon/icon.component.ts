import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, input } from '@angular/core';
import { ICONS, IconName } from './icons';

/**
 * Icono de linea (Tabler). Hereda el color del texto (currentColor) y mide 1em por defecto,
 * asi que se ajusta solo al tamano de fuente de donde se use. Es decorativo: el texto vecino
 * o el aria-label del boton dan el significado.
 */
@Component({
  selector: 'sp-icon',
  standalone: true,
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'class': 'sp-icon', 'aria-hidden': 'true' }
})
export class IconComponent {
  name = input.required<IconName>();
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    // Los trazos vienen del registro estatico ICONS (nunca de datos del usuario).
    effect(() => {
      this.host.nativeElement.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
        + (ICONS[this.name()] ?? '') + '</svg>';
    });
  }
}
