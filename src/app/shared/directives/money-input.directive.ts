import { Directive, ElementRef, HostListener, forwardRef, inject } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/**
 * Campo de pesos con separador de miles mientras se escribe: el usuario ve "1.500.000"
 * y el modelo recibe el numero 1500000 (o null si el campo queda vacio).
 * Uso: <input class="fi" spMoney [(ngModel)]="valor">
 */
@Directive({
  selector: 'input[spMoney]',
  standalone: true,
  host: { 'type': 'text', 'inputmode': 'numeric', 'autocomplete': 'off' },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MoneyInputDirective), multi: true }]
})
export class MoneyInputDirective implements ControlValueAccessor {
  private input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  private onChange: (value: number | null) => void = () => {};
  private onTouched: () => void = () => {};

  writeValue(value: unknown) {
    const amount = value === null || value === undefined || value === '' ? null : Math.round(Number(value));
    this.input.value = amount === null || !Number.isFinite(amount) ? '' : format(String(amount));
  }

  registerOnChange(fn: (value: number | null) => void) { this.onChange = fn; }
  registerOnTouched(fn: () => void) { this.onTouched = fn; }
  setDisabledState(disabled: boolean) { this.input.disabled = disabled; }

  @HostListener('input')
  onInput() {
    const raw = this.input.value;
    // Cuantos digitos hay a la derecha del cursor, para dejarlo en el mismo sitio despues de poner los puntos.
    const caret = this.input.selectionStart ?? raw.length;
    const digitsAfter = raw.slice(caret).replace(/\D/g, '').length;

    const digits = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 13);
    const text = digits ? format(digits) : '';
    this.input.value = text;

    let pos = text.length, seen = 0;
    while (pos > 0 && seen < digitsAfter) { pos--; if (/\d/.test(text[pos])) seen++; }
    this.input.setSelectionRange(pos, pos);

    this.onChange(digits ? Number(digits) : null);
  }

  @HostListener('blur')
  onBlur() { this.onTouched(); }
}

/** "1500000" -> "1.500.000" (siempre con punto, tambien en los miles). */
function format(digits: string) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
