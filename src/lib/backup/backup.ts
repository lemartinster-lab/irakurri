import { HIGHLIGHT_COLORS } from "../annotations";
import { db as defaultDb, type IrakurriDB } from "../db";
import { findExisting } from "../import";
import { applyPendingPositions } from "../reader/pendingPosition";
import type { Annotation, Book, BookFormat, HighlightColor, NormRect } from "../types";
import { createZip, openZip, ZipError, type ZipEntry, type ZipInput } from "./zip";

/** Copia de seguridad completa: libros, portadas, notas, progreso y ajustes en un ZIP. */

const MANIFEST = "irakurri.json";
const VERSION = 1;
/** Solo ajustes de lectura. El código de acceso de la IA se excluye a propósito. */
const SETTING_KEYS = ["irakurri:epub-settings", "irakurri:pdf-theme", "irakurri:ai-lang", "irakurri:ai-answer-lang"];
const MIME: Record<BookFormat, string> = { pdf: "application/pdf", epub: "application/epub+zip" };

type StoredBook = Omit<Book, "file" | "cover" | "size"> & { file: string; cover?: string };

interface Manifest {
  app: "irakurri";
  version: number;
  createdAt: number;
  books: StoredBook[];
  annotations: Annotation[];
  settings: Record<string, string>;
}

function defaultStorage(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

// ---------- Crear ----------

export function backupFileName(date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `irakurri-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.zip`;
}

/** Nombre legible y válido en cualquier sistema, sin repetir: "libros/Obabakoak.epub". */
function bookPath(book: Book, used: Set<string>): string {
  const base =
    book.title
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80)
      .replace(/[. ]+$/, "") || "Sin título";
  let path = `libros/${base}.${book.format}`;
  for (let n = 2; used.has(path.toLowerCase()); n++) path = `libros/${base} (${n}).${book.format}`;
  used.add(path.toLowerCase());
  return path;
}

export async function createBackup({
  database = defaultDb,
  storage = defaultStorage(),
  date = new Date(),
  onProgress,
}: {
  database?: IrakurriDB;
  storage?: Storage;
  date?: Date;
  onProgress?: (done: number, total: number) => void;
} = {}): Promise<Blob> {
  await applyPendingPositions(database, storage);
  const [books, annotations] = await database.transaction("r", database.books, database.annotations, () =>
    Promise.all([database.books.toArray(), database.annotations.toArray()]),
  );

  const used = new Set<string>();
  const files: ZipInput[] = [];
  const stored = books.map((book): StoredBook => {
    const { file, cover, size: _size, ...info } = book;
    void _size;
    const path = bookPath(book, used);
    files.push({ name: path, data: file });
    if (!cover) return { ...info, file: path };
    const coverPath = `portadas/${book.id}`;
    files.push({ name: coverPath, data: cover });
    return { ...info, file: path, cover: coverPath };
  });

  const ids = new Set(books.map((b) => b.id));
  const settings: Record<string, string> = {};
  for (const key of SETTING_KEYS) {
    const value = storage?.getItem(key);
    if (value) settings[key] = value;
  }
  const manifest: Manifest = {
    app: "irakurri",
    version: VERSION,
    createdAt: date.getTime(),
    books: stored,
    annotations: annotations.filter((a) => ids.has(a.bookId)),
    settings,
  };
  const json = new Blob([JSON.stringify(manifest, null, 1)], { type: "application/json" });
  return createZip([{ name: MANIFEST, data: json }, ...files], { date, onProgress });
}

// ---------- Leer y validar ----------

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const number = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const fraction = (v: unknown): number => Math.min(1, Math.max(0, number(v) ?? 0));

function parseBook(raw: unknown): StoredBook | null {
  if (!isObject(raw)) return null;
  const { id, title, file } = raw;
  if (typeof id !== "string" || !id || typeof title !== "string" || typeof file !== "string") return null;
  if (raw.format !== "pdf" && raw.format !== "epub") return null;
  return {
    id,
    title,
    file,
    author: text(raw.author) ?? "Autor desconocido",
    format: raw.format,
    cover: text(raw.cover),
    addedAt: number(raw.addedAt) ?? Date.now(),
    lastOpenedAt: number(raw.lastOpenedAt),
    progress: fraction(raw.progress),
    location: text(raw.location),
    epubLocations: text(raw.epubLocations),
  };
}

function parseRect(raw: unknown): NormRect[] {
  return isObject(raw) ? [{ x: fraction(raw.x), y: fraction(raw.y), w: fraction(raw.w), h: fraction(raw.h) }] : [];
}

function parseAnnotation(raw: unknown): Annotation | null {
  if (!isObject(raw)) return null;
  const { id, bookId, location } = raw;
  if (typeof id !== "string" || !id || typeof bookId !== "string" || typeof location !== "string") return null;
  if (raw.kind !== "bookmark" && raw.kind !== "highlight") return null;
  const color = text(raw.color);
  return {
    id,
    bookId,
    location,
    kind: raw.kind,
    order: fraction(raw.order),
    text: text(raw.text) ?? "",
    createdAt: number(raw.createdAt) ?? Date.now(),
    ...(text(raw.note) ? { note: text(raw.note) } : {}),
    ...(color && Object.hasOwn(HIGHLIGHT_COLORS, color) ? { color: color as HighlightColor } : {}),
    ...(Array.isArray(raw.rects) ? { rects: raw.rects.flatMap(parseRect) } : {}),
  };
}

export interface OpenedBackup {
  createdAt: number;
  bookCount: number;
  /** Subrayados y marcadores */
  annotationCount: number;
  size: number;
  manifest: Manifest;
  entries: Map<string, ZipEntry>;
}

/** Abre la copia y comprueba que es de Irakurri y que no le falta ningún libro. No escribe nada. */
export async function openBackup(file: Blob): Promise<OpenedBackup> {
  const entries = await openZip(file);
  const manifestEntry = entries.get(MANIFEST);
  if (!manifestEntry) throw new ZipError("El archivo no es una copia de Irakurri.");

  let raw: unknown;
  const json = await (await manifestEntry.read()).text();
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ZipError("La copia está incompleta o dañada.");
  }
  if (!isObject(raw) || raw.app !== "irakurri") throw new ZipError("El archivo no es una copia de Irakurri.");
  if (number(raw.version) === undefined || !Array.isArray(raw.books) || !Array.isArray(raw.annotations)) {
    throw new ZipError("La copia está incompleta o dañada.");
  }
  if ((raw.version as number) > VERSION) {
    throw new ZipError("La copia es de una versión más nueva de Irakurri. Actualiza la app y vuelve a intentarlo.");
  }

  const books = raw.books.map(parseBook);
  const annotations = raw.annotations.map(parseAnnotation);
  const complete = books.every((b) => b && entries.has(b.file)) && annotations.every(Boolean);
  if (!complete) throw new ZipError("La copia está incompleta o dañada.");

  const settings: Record<string, string> = {};
  for (const key of SETTING_KEYS) {
    const value = isObject(raw.settings) ? text(raw.settings[key]) : undefined;
    if (value) settings[key] = value;
  }
  const manifest: Manifest = {
    app: "irakurri",
    version: raw.version as number,
    createdAt: number(raw.createdAt) ?? 0,
    books: books as StoredBook[],
    annotations: annotations as Annotation[],
    settings,
  };
  return {
    createdAt: manifest.createdAt,
    bookCount: manifest.books.length,
    annotationCount: manifest.annotations.length,
    size: file.size,
    manifest,
    entries,
  };
}

// ---------- Restaurar ----------

export interface RestoreResult {
  added: number;
  merged: number;
  annotations: number;
}

/**
 * Combina la copia con la biblioteca. Suma, nunca borra. Primero se comprueban todos los
 * archivos y después se escribe en una sola transacción: o entra todo o no cambia nada.
 */
export async function restoreBackup(
  backup: OpenedBackup,
  {
    database = defaultDb,
    storage = defaultStorage(),
    onProgress,
  }: { database?: IrakurriDB; storage?: Storage; onProgress?: (done: number, total: number) => void } = {},
): Promise<RestoreResult> {
  await applyPendingPositions(database, storage);
  const { manifest, entries } = backup;

  const toAdd: Book[] = [];
  const toMerge: { id: string; from: StoredBook }[] = [];
  /** id del libro en la copia → id en este dispositivo */
  const idMap = new Map<string, string>();

  for (const [i, stored] of manifest.books.entries()) {
    const file = await entries.get(stored.file)!.read(MIME[stored.format]);
    const local = (await database.books.get(stored.id)) ?? (await findExisting(file, stored.format, database));
    if (local) {
      idMap.set(stored.id, local.id);
      toMerge.push({ id: local.id, from: stored });
    } else {
      idMap.set(stored.id, stored.id);
      const cover = stored.cover ? await entries.get(stored.cover)?.read("image/jpeg") : undefined;
      toAdd.push({ ...stored, file, cover, size: file.size });
    }
    onProgress?.(i + 1, manifest.books.length);
  }

  let addedNotes = 0;
  await database.transaction("rw", database.books, database.annotations, async () => {
    await database.books.bulkPut(toAdd);

    for (const { id, from } of toMerge) {
      const local = await database.books.get(id);
      // Vale el progreso del dispositivo donde se abrió el libro más recientemente
      if (local && from.location && (from.lastOpenedAt ?? 0) > (local.lastOpenedAt ?? 0)) {
        await database.books.update(id, {
          progress: from.progress,
          location: from.location,
          lastOpenedAt: from.lastOpenedAt,
        });
      }
    }

    const local = await database.annotations.toArray();
    const known = new Set(local.map((a) => a.id));
    const bookmarkKey = (a: Annotation) => `${a.bookId}\n${a.location}`;
    const bookmarks = new Set(local.filter((a) => a.kind === "bookmark").map(bookmarkKey));
    for (const a of manifest.annotations) {
      const bookId = idMap.get(a.bookId);
      if (!bookId || known.has(a.id)) continue;
      const annotation = { ...a, bookId };
      if (a.kind === "bookmark") {
        if (bookmarks.has(bookmarkKey(annotation))) continue;
        bookmarks.add(bookmarkKey(annotation));
      }
      known.add(a.id);
      await database.annotations.add(annotation);
      addedNotes++;
    }
  });

  // Los ajustes solo se recuperan si en este dispositivo aún no se han elegido
  try {
    for (const [key, value] of Object.entries(manifest.settings)) {
      if (storage && storage.getItem(key) === null) storage.setItem(key, value);
    }
  } catch {
    /* sin almacenamiento: se usan los ajustes por defecto */
  }
  return { added: toAdd.length, merged: toMerge.length, annotations: addedNotes };
}

// ---------- Recordatorio ----------

const LAST_KEY = "irakurri:last-backup";
const SNOOZE_KEY = "irakurri:backup-snooze";
const DAY = 24 * 60 * 60 * 1000;
export const REMINDER_DAYS = 30;
export const SNOOZE_DAYS = 7;

function readTime(key: string, storage?: Storage): number | undefined {
  try {
    return Number(storage?.getItem(key)) || undefined;
  } catch {
    return undefined;
  }
}

function writeTime(key: string, value: number, storage?: Storage) {
  try {
    storage?.setItem(key, String(value));
  } catch {
    /* sin almacenamiento: no se recuerda */
  }
}

export const lastBackupAt = (storage = defaultStorage()) => readTime(LAST_KEY, storage);
export const markBackupDone = (now = Date.now(), storage = defaultStorage()) => writeTime(LAST_KEY, now, storage);
export const snoozeReminder = (now = Date.now(), storage = defaultStorage()) => writeTime(SNOOZE_KEY, now, storage);

/** ¿Toca recordar la copia? Sin copias previas, cuenta desde el libro más antiguo. */
export function needsReminder(books: Pick<Book, "addedAt">[], now = Date.now(), storage = defaultStorage()): boolean {
  if (books.length === 0) return false;
  const since = lastBackupAt(storage) ?? Math.min(...books.map((b) => b.addedAt));
  const snoozed = readTime(SNOOZE_KEY, storage) ?? 0;
  return now - since > REMINDER_DAYS * DAY && now - snoozed > SNOOZE_DAYS * DAY;
}
