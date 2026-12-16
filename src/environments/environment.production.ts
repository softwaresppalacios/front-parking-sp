/**
 * Produccion: la web y el gateway se publican en el mismo dominio. Nginx del servidor
 * envia /api/* al API Gateway (quitando /api), asi que no hace falta CORS ni escribir la IP.
 */
export const environment = {
  production: true,
  gatewayUrl: '/api',
  /** ID de cliente OAuth de Google (boton "Continuar con Google"). Es publico, no es un secreto. */
  googleClientId: '1036580604600-dvmps8vg7n4kth7csgmmhshhct62fn5n.apps.googleusercontent.com'
};
