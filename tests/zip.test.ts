import { describe, expect, it } from "vitest";
import { crc32, createZip, openZip } from "@/lib/backup/zip";

const zipOf = (files: Record<string, string>) =>
  createZip(Object.entries(files).map(([name, data]) => ({ name, data: new Blob([data]) })));

describe("zip", () => {
  it("calcula el CRC-32 estándar", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("recupera nombres con tildes y contenidos, también vacíos", async () => {
    const entries = await openZip(await zipOf({ "libros/Ñandú y açaí.epub": "hola", vacio: "" }));
    expect([...entries.keys()]).toEqual(["libros/Ñandú y açaí.epub", "vacio"]);
    expect(await (await entries.get("libros/Ñandú y açaí.epub")!.read()).text()).toBe("hola");
    expect((await entries.get("vacio")!.read()).size).toBe(0);
  });

  it("lo abre otro lector de ZIP (jszip)", async () => {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await (await zipOf({ "a/ñ.txt": "uno", b: "dos" })).arrayBuffer(), { checkCRC32: true });
    expect(await zip.file("a/ñ.txt")!.async("string")).toBe("uno");
  });

  it("detecta contenido dañado, archivos cortados y ficheros que no son ZIP", async () => {
    const bytes = new Uint8Array(await (await zipOf({ a: "contenido" })).arrayBuffer());
    const damaged = bytes.slice();
    damaged[33] ^= 1;
    await expect((await openZip(new Blob([damaged]))).get("a")!.read()).rejects.toThrow("dañada");
    await expect(openZip(new Blob([bytes.slice(0, -10)]))).rejects.toThrow("incompleto");
    await expect(openZip(new Blob(["no soy un zip"]))).rejects.toThrow("no es una copia");
  });

  it("explica que no sirve un ZIP vuelto a comprimir", async () => {
    const { default: JSZip } = await import("jszip");
    const other = await new JSZip().file("a", "x".repeat(500)).generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
    await expect((await openZip(new Blob([other]))).get("a")!.read()).rejects.toThrow("otro programa");
  });
});
