import { describe, expect, it } from "vitest";
import { MAX_SECTION_CHARS, prepareSection, validateAiRequest } from "@/lib/ai/prompts";

describe("prepareSection", () => {
  it("deja intacto y sin aviso un capítulo que cabe", () => {
    expect(prepareSection("  Hola mundo \n")).toEqual({ text: "Hola mundo" });
  });

  it("corta entre párrafos y avisa del porcentaje cubierto", () => {
    const { text, notice } = prepareSection("Un párrafo de prueba.\n".repeat(4000));
    expect(text.length).toBeLessThanOrEqual(MAX_SECTION_CHARS);
    expect(text.endsWith("prueba.")).toBe(true);
    expect(notice).toContain("68 %");
    expect(validateAiRequest({ action: "resumir-seccion", text }).ok).toBe(true);
  });

  it("funciona aunque no haya espacios donde cortar", () => {
    const { text, notice } = prepareSection("a".repeat(100), 50);
    expect(text).toHaveLength(50);
    expect(notice).toContain("50 %");
  });
});
