export class TimeoutError extends Error {
  name = "TimeoutError";
}

/** Espera como mucho `ms`. La operación original sigue su curso, pero la app no se queda colgada. */
export function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`Sin respuesta en ${ms} ms`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
