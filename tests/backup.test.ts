import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  backupFileName, createBackup, markBackupDone, needsReminder, openBackup, restoreBackup, snoozeReminder,
} from "@/lib/backup/backup";
import { createZip, openZip } from "@/lib/backup/zip";
import { IrakurriDB } from "@/lib/db";
import { savePosition, withPosition } from "@/lib/reader/position";
import type { Annotation, Book } from "@/lib/types";
import { memoryStorage } from "./memoryStorage";

let a: IrakurriDB;
let b: IrakurriDB;
let storage: Storage;
beforeEach(() => {
  a = new IrakurriDB(`a-${Math.random()}`);
  b = new IrakurriDB(`b-${Math.random()}`);
  storage = memoryStorage();
});
afterEach(async () => {
  await a.delete();
  await b.delete();
});

const book = (id: string, content: string, extra: Partial<Book> = {}): Book => ({
  id, title: `Libro ${id}`, author: "A", format: "pdf", file: new Blob([content]), size: content.length, addedAt: 1, progress: 0, ...extra,
});
const note = (id: string, bookId: string, extra: Partial<Annotation> = {}): Annotation => ({
  id, bookId, kind: "highlight", location: "2", order: 0.2, text: "cita", note: "mía", color: "verde", rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.05 }], createdAt: 5, ...extra,
});
const copy = async (from: IrakurriDB, s = memoryStorage()) => openBackup(await createBackup({ database: from, storage: s }));

describe("copia de seguridad", () => {
  it("restaura libros, portada, notas, progreso y ajustes en un dispositivo vacío", async () => {
    await a.books.add(book("1", "uno", { cover: new Blob(["jpg"]), progress: 0.5, location: "7", lastOpenedAt: 99 }));
    await a.annotations.add(note("n1", "1"));
    storage.setItem("irakurri:pdf-theme", "sepia");
    storage.setItem("irakurri:ai-answer-lang", "eu-erraza");
    storage.setItem("irakurri:ai-code", "secreto");
    const zip = await createBackup({ database: a, storage });
    expect(await zip.text()).not.toContain("secreto");

    const target = memoryStorage();
    const result = await restoreBackup(await openBackup(zip), { database: b, storage: target });
    expect(result).toEqual({ added: 1, merged: 0, annotations: 1 });
    const restored = (await b.books.get("1"))!;
    expect(restored).toMatchObject({ title: "Libro 1", progress: 0.5, location: "7", lastOpenedAt: 99, size: 3 });
    expect(await restored.file.text()).toBe("uno");
    expect(restored.file.type).toBe("application/pdf");
    expect(await restored.cover!.text()).toBe("jpg");
    expect(await b.annotations.get("n1")).toEqual(note("n1", "1"));
    expect(target.getItem("irakurri:pdf-theme")).toBe("sepia");
    expect(target.getItem("irakurri:ai-answer-lang")).toBe("eu-erraza");
  });

  it("incluye la última página leída, aunque no esté en la ficha del libro", async () => {
    await a.books.add(book("1", "uno", { location: "2", progress: 0.1, lastOpenedAt: 10 }));
    savePosition("1", 0.8, "8", 500, storage);
    const { manifest } = await openBackup(await createBackup({ database: a, storage }));
    expect(manifest.books[0]).toMatchObject({ location: "8", progress: 0.8, lastOpenedAt: 500 });
  });

  it("restaurar dos veces no duplica nada", async () => {
    await a.books.add(book("1", "uno"));
    await a.annotations.add(note("n1", "1"));
    const backup = await copy(a);
    await restoreBackup(backup, { database: b, storage });
    expect(await restoreBackup(backup, { database: b, storage })).toEqual({ added: 0, merged: 1, annotations: 0 });
    expect([await b.books.count(), await b.annotations.count()]).toEqual([1, 1]);
  });

  it("une las notas de un libro que en este dispositivo se añadió por separado", async () => {
    await a.books.add(book("1", "igual"));
    await a.annotations.bulkAdd([note("n1", "1"), note("m1", "1", { kind: "bookmark", location: "3" })]);
    await b.books.add(book("otro", "igual"));
    await b.annotations.bulkAdd([note("n2", "otro"), note("m2", "otro", { kind: "bookmark", location: "3" })]);
    expect(await restoreBackup(await copy(a), { database: b, storage })).toEqual({ added: 0, merged: 1, annotations: 1 });
    expect((await b.annotations.where("bookId").equals("otro").toArray()).map((x) => x.id).sort()).toEqual(["m2", "n1", "n2"]);
  });

  it("conserva el progreso más reciente, y lo local en notas y ajustes", async () => {
    await a.books.bulkAdd([
      book("1", "uno", { location: "9", progress: 0.9, lastOpenedAt: 200 }),
      book("2", "dos", { location: "2", progress: 0.2, lastOpenedAt: 50 }),
    ]);
    await a.annotations.add(note("n1", "1", { note: "copia" }));
    await b.books.bulkAdd([
      book("1", "uno", { location: "3", progress: 0.3, lastOpenedAt: 100 }),
      book("2", "dos", { location: "8", progress: 0.8, lastOpenedAt: 100 }),
      book("3", "tres"),
    ]);
    await b.annotations.add(note("n1", "1", { note: "local" }));
    const from = memoryStorage();
    from.setItem("irakurri:pdf-theme", "sepia");
    storage.setItem("irakurri:pdf-theme", "oscuro");
    await restoreBackup(await copy(a, from), { database: b, storage });
    expect((await b.books.toArray()).map((x) => withPosition(x, storage).location)).toEqual(["9", "8", undefined]);
    expect((await b.annotations.get("n1"))!.note).toBe("local");
    expect(storage.getItem("irakurri:pdf-theme")).toBe("oscuro");
  });

  it("si un libro de la copia está dañado, no cambia nada", async () => {
    await a.books.bulkAdd([book("1", "primero"), book("2", "segundo")]);
    const bytes = new Uint8Array(await (await createBackup({ database: a, storage })).arrayBuffer());
    const at = new TextDecoder("latin1").decode(bytes).indexOf("segundo");
    bytes[at] ^= 1;
    await expect(restoreBackup(await openBackup(new Blob([bytes])), { database: b, storage })).rejects.toThrow("dañada");
    expect(await b.books.count()).toBe(0);
  });

  it("rechaza ZIP ajenos, incompletos o de una versión futura", async () => {
    const withManifest = (m: unknown) => createZip([{ name: "irakurri.json", data: new Blob([JSON.stringify(m)]) }]);
    await expect(openBackup(await createZip([{ name: "a", data: new Blob(["a"]) }]))).rejects.toThrow("no es una copia");
    await expect(openBackup(await withManifest({ app: "otra" }))).rejects.toThrow("no es una copia");
    await expect(openBackup(await withManifest({ app: "irakurri", version: 9, books: [], annotations: [] }))).rejects.toThrow("más nueva");
    const missing = { app: "irakurri", version: 1, annotations: [], books: [{ id: "1", title: "T", format: "pdf", file: "libros/T.pdf" }] };
    await expect(openBackup(await withManifest(missing))).rejects.toThrow("incompleta");
  });

  it("usa nombres de archivo legibles y sin repetir", async () => {
    await a.books.bulkAdd([book("1", "x", { title: "¿Qué/tal?" }), book("2", "y", { title: "¿qué tal" }), book("3", "z", { title: "???" })]);
    const names = [...(await openZip(await createBackup({ database: a, storage }))).keys()];
    expect(names).toEqual(["irakurri.json", "libros/¿Qué tal.pdf", "libros/¿qué tal (2).pdf", "libros/Sin título.pdf"]);
    expect(backupFileName(new Date(2026, 11, 7))).toBe("irakurri-2026-12-07.zip");
  });
});

describe("aviso de copia", () => {
  const day = 86_400_000;
  const now = 100 * day;
  it("salta a los 30 días, se puede posponer 7 y no aparece con la biblioteca vacía", () => {
    expect(needsReminder([], now, storage)).toBe(false);
    expect(needsReminder([{ addedAt: now - 5 * day }], now, storage)).toBe(false);
    const old = [{ addedAt: now - 40 * day }];
    expect(needsReminder(old, now, storage)).toBe(true);
    snoozeReminder(now, storage);
    expect(needsReminder(old, now + 6 * day, storage)).toBe(false);
    expect(needsReminder(old, now + 8 * day, storage)).toBe(true);
    markBackupDone(now + 8 * day, storage);
    expect(needsReminder(old, now + 30 * day, storage)).toBe(false);
    expect(needsReminder(old, now + 39 * day, storage)).toBe(true);
  });
});
