import { GATEWAY_URL } from '../api/api.config';

/**
 * Cifrado del tráfico con el API Gateway, para que los datos no viajen ni se vean en texto plano
 * (por ejemplo en la pestaña Network de las herramientas del navegador).
 *
 * Capas al cifrar (el gateway hace lo mismo en api-gateway/.../crypto/PayloadCipher.java):
 *  1. César: desplaza letras y dígitos del JSON (capa de ofuscación; no aporta seguridad por sí sola).
 *  2. AES-256-GCM con una llave nueva por mensaje: cifra el contenido.
 *  3. RSA-OAEP (SHA-256), asimétrico: cifra la llave AES.
 *     - Lo que envía la web se cifra con la llave pública del gateway.
 *     - Lo que responde el gateway se cifra con la llave pública de este navegador. Su llave privada se crea
 *       al cargar la página y es "no extraíble": ni siquiera el código de la página puede leerla.
 */
export const CAESAR_SHIFT = 7;

export type Envelope = { sp: 1; k: string; iv: string; d: string };

type ServerKey = { keyId: string; key: CryptoKey };

const OAEP: RsaHashedImportParams = { name: 'RSA-OAEP', hash: 'SHA-256' };

let clientKeys: Promise<{ pair: CryptoKeyPair; publicSpki: string }> | null = null;
let serverKey: Promise<ServerKey> | null = null;

/** Par de llaves RSA de este navegador (una por carga de página). */
export function clientKeyPair() {
  clientKeys ??= (async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      false, // la llave privada no se puede exportar
      ['encrypt', 'decrypt']
    );
    const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
    return { pair, publicSpki: toBase64(spki) };
  })();
  clientKeys.catch(() => { clientKeys = null; });
  return clientKeys;
}

/** Llave pública RSA del gateway. forceRefresh: el gateway cambió de llave (reinicio). */
export function gatewayKey(forceRefresh = false): Promise<ServerKey> {
  if (forceRefresh) serverKey = null;
  serverKey ??= (async () => {
    // fetch directo (no HttpClient) para que esta llamada no pase por el interceptor de cifrado.
    const response = await fetch(`${GATEWAY_URL}/crypto/public-key`, { cache: 'no-store' });
    if (!response.ok) throw new Error('No se pudo obtener la llave de cifrado del servidor');
    const body = await response.json() as { keyId: string; publicKey: string };
    const key = await crypto.subtle.importKey('spki', fromBase64(body.publicKey), OAEP, false, ['encrypt']);
    return { keyId: body.keyId, key };
  })();
  serverKey.catch(() => { serverKey = null; });
  return serverKey;
}

/** Cifra un cuerpo JSON para el gateway. */
export async function encryptForGateway(json: string, server: ServerKey): Promise<Envelope> {
  const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, new TextEncoder().encode(caesar(json, CAESAR_SHIFT)));
  const rawKey = await crypto.subtle.exportKey('raw', aesKey);
  const wrapped = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, server.key, rawKey);
  return { sp: 1, k: toBase64(wrapped), iv: toBase64(iv), d: toBase64(data) };
}

/** Descifra una respuesta del gateway con la llave privada de este navegador. Devuelve el JSON original. */
export async function decryptFromGateway(envelope: Envelope): Promise<string> {
  const { pair } = await clientKeyPair();
  const rawKey = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pair.privateKey, fromBase64(envelope.k));
  const aesKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv) }, aesKey, fromBase64(envelope.d));
  return caesar(new TextDecoder().decode(data), -CAESAR_SHIFT);
}

export function isEnvelope(value: unknown): value is Envelope {
  const v = value as Envelope | null;
  return !!v && typeof v === 'object' && v.sp === 1 && typeof v.k === 'string' && typeof v.iv === 'string' && typeof v.d === 'string';
}

/** César sobre letras ASCII (mod 26) y dígitos (mod 10); el resto de caracteres no cambia. */
export function caesar(text: string, shift: number) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 97 && c <= 122) out += String.fromCharCode(97 + mod(c - 97 + shift, 26));
    else if (c >= 65 && c <= 90) out += String.fromCharCode(65 + mod(c - 65 + shift, 26));
    else if (c >= 48 && c <= 57) out += String.fromCharCode(48 + mod(c - 48 + shift, 10));
    else out += text[i];
  }
  return out;
}

function mod(value: number, base: number) {
  return ((value % base) + base) % base;
}

function toBase64(buffer: ArrayBuffer | Uint8Array) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
