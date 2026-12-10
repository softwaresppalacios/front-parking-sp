/** Desarrollo local: la web habla con el API Gateway que corre en el PC. */
export const environment = {
  production: false,
  gatewayUrl: 'http://localhost:8090',
  /** ID de cliente OAuth de Google (boton "Continuar con Google"). Es publico, no es un secreto. */
  googleClientId: '1036580604600-dvmps8vg7n4kth7csgmmhshhct62fn5n.apps.googleusercontent.com'
};
