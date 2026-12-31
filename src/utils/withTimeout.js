/** Tope para no dejar la entrada colgada en redes lentas (Cuba / H+). */
export const NETWORK_BUDGET_MS = 6000

/** Rechaza con `timeout` si la promesa no termina en `ms`; su resultado tardío se ignora. */
export function withTimeout(promise, ms) {
  let timer
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms)
    }),
  ])
}
