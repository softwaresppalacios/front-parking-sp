import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { API } from '../api/api.config';
import { AuthService } from './auth.service';

const API_URLS: string[] = Object.values(API);

/**
 * La sesion viaja en una cookie HttpOnly que pone el servidor: JavaScript no la puede leer y el token no aparece
 * en ningun encabezado de la web. "X-Sp-Session: cookie" le pide al gateway usar esa cookie (un sitio ajeno no
 * puede agregar ese encabezado, asi la cookie no sirve para ataques CSRF). Si el servidor rechaza la sesion,
 * se cierra la sesion local.
 */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthService);
  const isOwnApi = API_URLS.some(url => request.url.startsWith(url));
  if (!isOwnApi) return next(request);
  const isAuthEntry = /\/auth\/(login|register|logout|google|google\/register)$/.test(request.url);
  const outgoing = request.clone({ withCredentials: true, setHeaders: { 'X-Sp-Session': 'cookie' } });

  return next(outgoing).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status === 401 && !isAuthEntry && auth.isLoggedIn()) auth.expire();
      return throwError(() => error);
    })
  );
};
