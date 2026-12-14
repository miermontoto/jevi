// presupuesto global de peticiones a una api de terceros (hevy, open food facts): un hueco por petición dentro de una
// ventana deslizante, con pausa tras un 429. en memoria: un reinicio lo vacía

// el presupuesto no deja hueco dentro de la espera admitida
export class BudgetBusyError extends Error {}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

export interface RequestBudget {
  /** reserva un hueco y espera a su turno; con maxWaitMs lanza BudgetBusyError en vez de esperar más */
  take(maxWaitMs?: number): Promise<void>;
  /** ninguna petición nueva hasta dentro de ms */
  pause(ms: number): void;
}

// a lo sumo `requests` peticiones en cualquier ventana de `windowMs`: un anillo con la hora de las últimas
// reservas (la k-ésima no sale antes de que la k-requests cumpla una ventana). un bucket con recarga continua
// dejaría pasar su capacidad más lo recargado dentro de una ventana fija como la de hevy
export function createRequestBudget({ requests, windowMs }: { requests: number; windowMs: number }, clock: Clock = realClock): RequestBudget {
  const slots = new Float64Array(requests).fill(Number.NEGATIVE_INFINITY);
  let next = 0;
  let pausedUntil = 0;
  return {
    take(maxWaitMs = Number.POSITIVE_INFINITY) {
      const now = clock.now();
      const at = Math.max(now, slots[next]! + windowMs, pausedUntil);
      if (at - now > maxWaitMs) return Promise.reject(new BudgetBusyError(`presupuesto agotado durante ${at - now} ms`));
      slots[next] = at;
      next = (next + 1) % requests;
      return at > now ? clock.sleep(at - now) : Promise.resolve();
    },
    pause(ms) {
      pausedUntil = Math.max(pausedUntil, clock.now() + ms);
    },
  };
}
