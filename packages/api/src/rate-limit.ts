// tope por clave en ventana fija, en memoria: un reinicio lo resetea, aceptable para algo que solo frena el abuso.
// con el mapa lleno se barren las ventanas cerradas y, si no basta, la clave más antigua. réplica mínima del
// WindowLimiter de @platform/oauth-as, que ese paquete no exporta
import { RATE_LIMIT_MAX_KEYS } from './constants.js';

export class WindowLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** gasta un intento de `key`: false si la ventana ya está llena */
  take(key: string): boolean {
    const now = Date.now();
    const hit = this.hits.get(key);
    if (hit && hit.resetAt > now) {
      if (hit.count >= this.max) return false;
      hit.count += 1;
      return true;
    }
    this.hits.delete(key);
    if (this.hits.size >= RATE_LIMIT_MAX_KEYS) {
      [...this.hits].filter(([, h]) => h.resetAt <= now).forEach(([k]) => this.hits.delete(k));
      if (this.hits.size >= RATE_LIMIT_MAX_KEYS) this.hits.delete(this.hits.keys().next().value as string);
    }
    this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
    return true;
  }
}
