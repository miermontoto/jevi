// open food facts falso en proceso para los tests: sustituye el fetch global, sirve GET /api/v2/product/{gtin}.json
// de world.openfoodfacts.org (404 con status 0 si no está, como off) y anota cada llamada con su user-agent.
// cualquier otro host lanza: los tests nunca salen a la red
const HOST = 'world.openfoodfacts.org';
const PRODUCT_RE = /^\/api\/v2\/product\/(\d+)\.json$/;
const NOT_FOUND = 404;

export interface OffCall {
  ean: string;
  userAgent: string | null;
  fields: string | null;
}

export function installFakeOff() {
  const products = new Map<string, Record<string, unknown>>();
  const calls: OffCall[] = [];
  const failures: number[] = [];
  const pauses: (() => unknown)[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const ean = PRODUCT_RE.exec(url.pathname)?.[1];
    if (url.host !== HOST || !ean) throw new Error(`red bloqueada en los tests: ${url.origin}`);
    calls.push({ ean, userAgent: request.headers.get('user-agent'), fields: url.searchParams.get('fields') });
    await pauses.shift()?.();
    const status = failures.shift();
    if (status) return new Response(null, { status });
    const product = products.get(ean);
    return product
      ? Response.json({ code: ean, product, status: 1, status_verbose: 'product found' })
      : Response.json({ code: ean, status: 0, status_verbose: 'product not found' }, { status: NOT_FOUND });
  };
  return {
    calls,
    restore: () => {
      globalThis.fetch = realFetch;
    },
    /** producto con nutrición por 100 g al estilo de off */
    put(ean: string, product: Record<string, unknown>): void {
      products.set(ean, product);
    },
    /** mientras off responde la siguiente petición, `during` (lo que pase en esa espera: una purga) */
    during(during: () => unknown): void {
      pauses.push(during);
    },
    /** las siguientes `count` peticiones responden `status` */
    failNext(status: number, count = 1): void {
      failures.push(...Array.from({ length: count }, () => status));
    },
    count: (ean: string): number => calls.filter((call) => call.ean === ean).length,
  };
}

export type FakeOff = ReturnType<typeof installFakeOff>;
