import { Injectable, signal } from '@angular/core';
import type { IconName } from '../../shared/components/icon/icons';

export type ToastKind = 'ok' | 'err' | 'info';

export type ToastMessage = {
  id: number;
  kind: ToastKind;
  icon: IconName;
  text: string;
  leaving: boolean;
};

@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  toasts = signal<ToastMessage[]>([]);

  ok(text: string, icon: IconName = 'circle-check') { this.show('ok', icon, text); }
  err(text: string, icon: IconName = 'alert-triangle') { this.show('err', icon, text); }
  info(text: string, icon: IconName = 'info-circle') { this.show('info', icon, text); }

  show(kind: ToastKind, icon: IconName, text: string) {
    const id = this.nextId++;
    this.toasts.update(items => [...items, { id, kind, icon, text, leaving: false }].slice(-4));
    window.setTimeout(() => {
      this.toasts.update(items => items.map(item => item.id === id ? { ...item, leaving: true } : item));
      window.setTimeout(() => this.toasts.update(items => items.filter(item => item.id !== id)), 300);
    }, 3500);
  }
}
