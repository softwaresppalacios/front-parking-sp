import { HttpErrorResponse, HttpEvent, HttpHandlerFn, HttpInterceptorFn, HttpRequest, HttpResponse } from '@angular/common/http';
import { Observable, catchError, from, mergeMap, switchMap, throwError } from 'rxjs';
import { API } from '../api/api.config';
import { Envelope, clientKeyPair, decryptFromGateway, encryptForGateway, gatewayKey, isEnvelope } from './payload-crypto';

const API_URLS: string[] = Object.values(API);

/**
 * Cifra el cuerpo de cada petición a los microservicios y descifra sus respuestas (ver payload-crypto.ts).
 * Así, en la pestaña Network solo se ven sobres { sp, k, iv, d } en lugar de los datos del usuario.
 */
export const cryptoInterceptor: HttpInterceptorFn = (request, next) => {
  const isOwnApi = API_URLS.some(url => request.url.startsWith(url));
  // Descargas que no son JSON (texto, archivos) viajan como siempre.
  if (!isOwnApi || request.responseType !== 'json' || !globalThis.crypto?.subtle) return next(request);
  return send(request, next, false);
};

function send(request: HttpRequest<unknown>, next: HttpHandlerFn, retried: boolean): Observable<HttpEvent<unknown>> {
  return from(prepare(request, retried)).pipe(
    switchMap(encrypted => next(encrypted)),
    mergeMap(event => event instanceof HttpResponse && isEnvelope(event.body)
      ? from(decryptFromGateway(event.body as Envelope)).pipe(mergeMap(json => [event.clone({ body: parse(json) })]))
      : [event]),
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse)) return throwError(() => error);
      // El gateway se reinició con otra llave: se pide la nueva y se reintenta una vez.
      if (!retried && error.status === 409 && error.error?.code === 'SP_KEY_CHANGED') return send(request, next, true);
      if (!isEnvelope(error.error)) return throwError(() => error);
      return from(decryptFromGateway(error.error)).pipe(mergeMap(json => throwError(() => new HttpErrorResponse({
        error: parse(json), headers: error.headers, status: error.status, statusText: error.statusText, url: error.url ?? undefined
      }))));
    })
  );
}

async function prepare(request: HttpRequest<unknown>, refreshKey: boolean): Promise<HttpRequest<unknown>> {
  const { publicSpki } = await clientKeyPair();
  const headers: Record<string, string> = { 'X-Sp-Client-Key': publicSpki };
  const body = request.body;
  const encryptable = body !== null && body !== undefined
    && !(body instanceof FormData) && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && !(body instanceof URLSearchParams);
  if (!encryptable) return request.clone({ setHeaders: headers });
  const server = await gatewayKey(refreshKey);
  const envelope = await encryptForGateway(typeof body === 'string' ? body : JSON.stringify(body), server);
  return request.clone({
    body: envelope,
    setHeaders: { ...headers, 'X-Sp-Enc': '1', 'X-Sp-Key-Id': server.keyId, 'Content-Type': 'application/json' }
  });
}

function parse(json: string) {
  try {
    return JSON.parse(json);
  } catch {
    return json;
  }
}
