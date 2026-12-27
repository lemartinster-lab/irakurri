import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RAIN_LEVEL, RainPlayer, rainSamples } from "@/lib/sound/rain";

const rms = (s: Float32Array) => Math.sqrt(s.reduce((sum, v) => sum + v * v, 0) / s.length);

describe("sonido de lluvia", () => {
  const rate = 16000;
  const rain = rainSamples(6, rate, 1);

  it("tiene la duración y el volumen previstos, sin saturar", () => {
    expect(rain).toHaveLength(6 * rate);
    // Las gotas suman poco al murmullo: es una llovizna, no un chaparrón
    expect(rms(rain)).toBeGreaterThan(RAIN_LEVEL * 0.95);
    expect(rms(rain)).toBeLessThan(RAIN_LEVEL * 1.3);
    expect(rain.every((v) => Math.abs(v) < 0.1)).toBe(true);
  });

  it("enlaza el final con el principio sin chasquido ni bajón de volumen", () => {
    const steps = rain.slice(1).map((v, i) => Math.abs(v - rain[i])).sort();
    expect(Math.abs(rain[0] - rain[rain.length - 1])).toBeLessThan(steps[Math.floor(steps.length * 0.999)]);
    for (let s = 0; s < 6; s += 0.5) {
      const part = rms(rain.slice(s * rate, (s + 0.5) * rate));
      expect(part).toBeGreaterThan(RAIN_LEVEL * 0.7);
      expect(part).toBeLessThan(RAIN_LEVEL * 1.5);
    }
  });

  it("es distinta en cada oído", () => {
    expect(rainSamples(1, rate, 1)).toEqual(rainSamples(1, rate, 1));
    expect(rainSamples(1, rate, 1)).not.toEqual(rainSamples(1, rate, 2));
  });
});

describe("reproductor", () => {
  const target = vi.fn();
  const calls: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    target.mockClear();
    class FakeContext {
      sampleRate = 8000;
      currentTime = 0;
      destination = {};
      createBuffer = () => ({ copyToChannel: () => {} });
      createGain = () => ({ gain: { value: 1, cancelScheduledValues: () => {}, setTargetAtTime: target }, connect: () => {} });
      createBufferSource = () => ({ connect: (n: unknown) => n, start: () => calls.push("start") });
      resume = async () => void calls.push("resume");
      suspend = async () => void calls.push("suspend");
      close = async () => void calls.push("close");
    }
    vi.stubGlobal("AudioContext", FakeContext);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("se activa, se silencia con fundido y se detiene del todo", async () => {
    const p = new RainPlayer();
    await p.start();
    expect(target).toHaveBeenLastCalledWith(1, 0, expect.any(Number));
    p.stop();
    expect(target).toHaveBeenLastCalledWith(0, 0, expect.any(Number));
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual(["start", "resume", "suspend"]);
  });

  it("si se reactiva enseguida no se queda callada", async () => {
    const p = new RainPlayer();
    await p.start();
    p.stop();
    await p.start();
    vi.advanceTimersByTime(2000);
    expect(calls).not.toContain("suspend");
  });

  it("calla al salir de la app y al volver solo sigue si estaba activada", async () => {
    const p = new RainPlayer();
    p.setVisible(false);
    expect(calls).toEqual([]);
    await p.start();
    p.setVisible(false);
    p.setVisible(true);
    expect(calls).toEqual(["start", "resume", "suspend", "resume"]);
    p.stop();
    p.setVisible(true);
    expect(calls.filter((c) => c === "resume")).toHaveLength(2);
  });
});
