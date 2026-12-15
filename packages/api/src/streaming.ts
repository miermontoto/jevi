// un iterador de trozos de texto como cuerpo de respuesta que tira quien lee: cada trozo se pide cuando el cliente
// quiere más y tras ceder el bucle de eventos (sqlite es síncrono). si el cliente se va, el iterador se cierra y no se
// lee nada más; si falla, el cuerpo acaba en error y la transferencia se corta (nunca un 200 limpio a medias)
const encoder = new TextEncoder();

export function pullStream(chunks: Iterator<string>, onError: (err: Error) => void): ReadableStream<Uint8Array> {
  let open = true;
  return new ReadableStream({
    async pull(controller) {
      await new Promise((resolve) => setImmediate(resolve));
      if (!open) return;
      try {
        const next = chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      } catch (err) {
        open = false;
        onError(err as Error);
        controller.error(err);
      }
    },
    cancel() {
      open = false;
      chunks.return?.();
    },
  });
}
