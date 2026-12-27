import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IrakurriDB } from "@/lib/db";
import { applyPendingPositions, commitPosition, recordPosition } from "@/lib/reader/pendingPosition";
import type { Book } from "@/lib/types";

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  };
}

let database: IrakurriDB;
let storage: Storage;
const book = (extra: Partial<Book> = {}): Book => ({
  id: "l1", title: "T", author: "A", format: "pdf", file: new Blob(["x"]), size: 1, addedAt: 1, progress: 0.4, location: "4", ...extra,
});

beforeEach(() => {
  database = new IrakurriDB(`test-${Math.random()}`);
  storage = memoryStorage();
});
afterEach(async () => {
  await database.delete();
});

describe("última posición pendiente", () => {
  it("recupera la página si se salió antes de guardarla en la base de datos", async () => {
    await database.books.add(book());
    recordPosition("l1", 0.5, "5", storage);
    await applyPendingPositions(database, storage);
    expect(await database.books.get("l1")).toMatchObject({ location: "5", progress: 0.5 });
    expect(storage.length).toBe(0);
  });

  it("el guardado normal limpia la anotación, pero no una más nueva", async () => {
    await database.books.add(book());
    recordPosition("l1", 0.5, "5", storage);
    await commitPosition("l1", 0.5, "5", database, storage);
    expect(storage.length).toBe(0);
    recordPosition("l1", 0.6, "6", storage);
    await commitPosition("l1", 0.5, "5", database, storage);
    expect(storage.length).toBe(1);
  });

  it("no pisa un guardado más reciente", async () => {
    await database.books.add(book({ location: "9", lastOpenedAt: Date.now() + 10_000 }));
    recordPosition("l1", 0.5, "5", storage);
    await applyPendingPositions(database, storage);
    expect((await database.books.get("l1"))?.location).toBe("9");
  });

  it("descarta anotaciones dañadas o de libros borrados y respeta otras claves", async () => {
    storage.setItem("irakurri:pos:roto", "{no es json");
    storage.setItem("irakurri:ai-lang", "eu");
    recordPosition("borrado", 0.5, "5", storage);
    await applyPendingPositions(database, storage);
    expect(storage.length).toBe(1);
    expect(storage.getItem("irakurri:ai-lang")).toBe("eu");
  });
});
