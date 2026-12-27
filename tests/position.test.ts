import { beforeEach, describe, expect, it } from "vitest";
import { sortBooks } from "@/lib/db";
import { forgetPosition, readPosition, savePosition, withPosition } from "@/lib/reader/position";
import { TimeoutError, withTimeout } from "@/lib/timeout";
import type { Book } from "@/lib/types";
import { memoryStorage } from "./memoryStorage";

let storage: Storage;
beforeEach(() => {
  storage = memoryStorage();
});
const book = (id: string, extra: Partial<Book> = {}): Book => ({
  id, title: id, author: "A", format: "pdf", file: new Blob(["x"]), size: 1, addedAt: 1, progress: 0.4, location: "4", ...extra,
});

describe("posición de lectura", () => {
  it("usa la guardada si es más reciente que la ficha, y acota el progreso", () => {
    savePosition("a", 1.7, "12", 200, storage);
    expect(withPosition(book("a", { lastOpenedAt: 100 }), storage)).toMatchObject({ progress: 1, location: "12", lastOpenedAt: 200 });
    expect(withPosition(book("a", { lastOpenedAt: 300 }), storage).location).toBe("4");
  });

  it("conserva la posición de la ficha en libros de versiones anteriores", () => {
    expect(withPosition(book("a"), storage)).toMatchObject({ progress: 0.4, location: "4" });
  });

  it("aprovecha las anotaciones de la versión anterior", () => {
    storage.setItem("irakurri:pos:a", JSON.stringify({ progress: 0.5, location: "5", at: 10 }));
    expect(withPosition(book("a"), storage).location).toBe("5");
  });

  it("sube a la cabeza de la biblioteca el libro leído más recientemente", () => {
    savePosition("b", 0.1, "1", 500, storage);
    const list = [book("a", { lastOpenedAt: 400 }), book("b", { lastOpenedAt: 2 })].map((b) => withPosition(b, storage));
    expect(sortBooks(list).map((b) => b.id)).toEqual(["b", "a"]);
  });

  it("ignora datos dañados y se puede olvidar", () => {
    storage.setItem("irakurri:pos:a", "{roto");
    expect(readPosition("a", storage)).toBeNull();
    savePosition("a", 0.5, "5", 1, storage);
    forgetPosition("a", storage);
    expect(readPosition("a", storage)).toBeNull();
  });
});

describe("withTimeout", () => {
  it("deja pasar lo que llega a tiempo y corta lo que no responde", async () => {
    await expect(withTimeout(Promise.resolve(7), 50)).resolves.toBe(7);
    await expect(withTimeout(Promise.reject(new Error("fallo")), 50)).rejects.toThrow("fallo");
    await expect(withTimeout(new Promise(() => {}), 10)).rejects.toBeInstanceOf(TimeoutError);
  });
});
