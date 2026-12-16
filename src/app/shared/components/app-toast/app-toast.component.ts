import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { ToastService } from '../../../core/ui/toast.service';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-toast',
  standalone: true,
  imports: [IconComponent, CommonModule],
  template: `
    <div class="toast-cont" aria-live="polite">
      <div class="toast {{ toast.kind }}" [class.leaving]="toast.leaving" *ngFor="let toast of toastService.toasts()">
        <span class="toast-icon"><sp-icon [name]="toast.icon"></sp-icon></span>
        <span class="toast-text">{{ toast.text }}</span>
      </div>
    </div>
  `
})
export class AppToastComponent {
  toastService = inject(ToastService);
}
