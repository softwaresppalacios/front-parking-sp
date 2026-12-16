import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app/app.component';
import { routes } from './app/app.routes';
import { authInterceptor } from './app/core/auth/auth.interceptor';
import { cryptoInterceptor } from './app/core/crypto/crypto.interceptor';

bootstrapApplication(AppComponent, {
  providers: [
    provideRouter(routes),
    // El cifrado va despues del de sesion: el de sesion ve las respuestas ya descifradas (p. ej. el 401).
    provideHttpClient(withInterceptors([authInterceptor, cryptoInterceptor]))
  ]
}).catch(err => console.error(err));
