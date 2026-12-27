import { db as defaultDb, saveProgress, type IrakurriDB } from "../db";

/**
 * Última posición de lectura, anotada al instante en localStorage.
 *
 * La base de datos (IndexedDB) es asíncrona: si el usuario pasa de página y sale
 * enseguida, la escritura no llega a terminar. localStorage escribe en el acto, así que
 * la posición sobrevive y se pasa a la base de datos la próxima vez que se abre la app.
 */
const PREFIX = "irakurri:pos:";

interface PendingPosition {
  progress: number;
  location: string;
  at: number;
}

function defaultStorage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

function parse(raw: string | null): PendingPosition | null {
  try {
    const p = JSON.parse(raw ?? "null") as Partial<PendingPosition> | null;
    return p && typeof p.location === "string" && Number.isFinite(p.progress) && Number.isFinite(p.at)
      ? (p as PendingPosition)
      : null;
  } catch {
    return null;
  }
}

/** Anota la posición de inmediato. Llamar en cada paso de página. */
export function recordPosition(id: string, progress: number, location: string, storage = defaultStorage()) {
  try {
    storage?.setItem(PREFIX + id, JSON.stringify({ progress, location, at: Date.now() } satisfies PendingPosition));
  } catch {
    /* sin almacenamiento: queda el guardado normal en la base de datos */
  }
}

/** Guarda en la base de datos y borra la anotación, salvo que ya haya otra más nueva. */
export async function commitPosition(
  id: string,
  progress: number,
  location: string,
  database: IrakurriDB = defaultDb,
  storage = defaultStorage(),
): Promise<void> {
  await saveProgress(id, progress, location, database);
  try {
    if (parse(storage?.getItem(PREFIX + id) ?? null)?.location === location) storage?.removeItem(PREFIX + id);
  } catch {
    /* no se puede limpiar: se descartará por antigua al abrir */
  }
}

/** Recupera las posiciones que no llegaron a la base de datos. Llamar al abrir la app o un libro. */
export async function applyPendingPositions(
  database: IrakurriDB = defaultDb,
  storage = defaultStorage(),
): Promise<void> {
  try {
    if (!storage) return;
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(
      (k): k is string => !!k && k.startsWith(PREFIX),
    );
    for (const key of keys) {
      const raw = storage.getItem(key);
      const pending = parse(raw);
      const id = key.slice(PREFIX.length);
      if (pending) {
        // En una sola transacción, para no pisar un guardado más reciente de otra pestaña
        await database.transaction("rw", database.books, async () => {
          const book = await database.books.get(id);
          if (!book || pending.at < (book.lastOpenedAt ?? 0)) return;
          await database.books.update(id, {
            progress: Math.min(1, Math.max(0, pending.progress)),
            location: pending.location,
            lastOpenedAt: pending.at,
          });
        });
      }
      if (storage.getItem(key) === raw) storage.removeItem(key);
    }
  } catch (err) {
    // Nunca debe impedir que se abra la biblioteca o el libro
    console.warn("No se pudo recuperar la última posición de lectura", err);
  }
}
