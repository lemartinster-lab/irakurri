import type { Book } from "../types";

/**
 * Posición de lectura de cada libro, guardada en localStorage y nunca dentro del libro.
 *
 * Guardarla en la ficha del libro (IndexedDB) obliga al navegador a reescribir el archivo
 * entero en cada página, y mientras tanto nadie puede leerlo: el libro podía quedarse en
 * «Cargando…». localStorage escribe en el acto, así que tampoco se pierde la última página.
 * La ficha conserva la posición antigua (o la de una copia restaurada) y vale la más reciente.
 */
const PREFIX = "irakurri:pos:";

export interface ReadingPosition {
  progress: number;
  location: string;
  /** Momento de la última lectura */
  at: number;
}

function defaultStorage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

export function readPosition(id: string, storage = defaultStorage()): ReadingPosition | null {
  try {
    const p = JSON.parse(storage?.getItem(PREFIX + id) ?? "null") as Partial<ReadingPosition> | null;
    return p && typeof p.location === "string" && Number.isFinite(p.progress) && Number.isFinite(p.at)
      ? (p as ReadingPosition)
      : null;
  } catch {
    return null;
  }
}

/** Guarda la posición al instante. Llamar al abrir y en cada paso de página. */
export function savePosition(id: string, progress: number, location: string, at = Date.now(), storage = defaultStorage()) {
  try {
    const position: ReadingPosition = { progress: Math.min(1, Math.max(0, progress)), location, at };
    storage?.setItem(PREFIX + id, JSON.stringify(position));
  } catch {
    /* sin almacenamiento: se puede leer igual, pero no se recuerda la página */
  }
}

export function forgetPosition(id: string, storage = defaultStorage()) {
  try {
    storage?.removeItem(PREFIX + id);
  } catch {
    /* nada que limpiar */
  }
}

/** Devuelve el libro con su posición más reciente. No escribe nada. */
export function withPosition<T extends Pick<Book, "id" | "progress" | "location" | "lastOpenedAt">>(
  book: T,
  storage = defaultStorage(),
): T {
  const p = readPosition(book.id, storage);
  if (!p || p.at < (book.lastOpenedAt ?? 0)) return book;
  return { ...book, progress: p.progress, location: p.location, lastOpenedAt: p.at };
}
