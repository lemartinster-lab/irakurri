/**
 * Sonido de lluvia creado por la propia app: sin descargas, sin derechos y sin conexión.
 *
 * Son tres capas: un siseo continuo (ruido filtrado), un fondo grave y miles de gotas sueltas.
 * El resultado se repite en bucle, así que el final tiene que enlazar con el principio.
 */

/** Generador pseudoaleatorio con semilla (mulberry32): mismo resultado siempre, útil en los tests. */
function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Volumen medio (RMS) del sonido: de fondo, por debajo de la voz o la música. */
export const RAIN_LEVEL = 0.07;
const DROPS_PER_SECOND = 90;

/** Un canal de lluvia, preparado para repetirse sin que se note el corte. */
export function rainSamples(seconds: number, sampleRate: number, seed = 1): Float32Array<ArrayBuffer> {
  const random = randomFrom(seed);
  const length = Math.round(seconds * sampleRate);
  // Se genera un trozo de más y se funde con el principio
  const fade = Math.min(length, Math.round(sampleRate * 1.5));
  const raw = new Float32Array(length + fade);

  const coefficient = (hz: number) => 1 - Math.exp((-2 * Math.PI * hz) / sampleRate);
  const [kTop, kTop2, kFloor, kDeep] = [coefficient(2600), coefficient(4500), coefficient(300), coefficient(220)];
  let top = 0;
  let top2 = 0;
  let floor = 0;
  let deep = 0;
  for (let i = 0; i < raw.length; i++) {
    const white = random() * 2 - 1;
    top += kTop * (white - top);
    top2 += kTop2 * (top - top2);
    floor += kFloor * (top2 - floor);
    deep += kDeep * (white - deep);
    raw[i] = (top2 - floor) * 0.9 + deep * 1.1;
  }

  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let v = raw[i];
    if (i < fade) {
      // Fundido de potencia constante: el volumen no baja en la unión
      const angle = (i / fade) * (Math.PI / 2);
      v = raw[i] * Math.sin(angle) + raw[length + i] * Math.cos(angle);
    }
    // La lluvia arrecia y afloja; ciclos enteros para que el bucle encaje
    const turn = (2 * Math.PI * i) / length;
    out[i] = v * (1 + 0.12 * Math.sin(turn) + 0.08 * Math.sin(3 * turn + 1));
  }

  // Gotas: golpes muy breves; las del final continúan al principio
  const drops = Math.round(seconds * DROPS_PER_SECOND);
  for (let d = 0; d < drops; d++) {
    const start = Math.floor(random() * length);
    const hz = 900 + 3300 * random() ** 1.5;
    const decay = sampleRate * (0.002 + 0.006 * random());
    // Casi todas suaves y unas pocas más cercanas
    const strength = 0.02 + 0.22 * random() ** 6;
    const size = Math.floor(decay * 6);
    for (let j = 0; j < size; j++) {
      out[(start + j) % length] += strength * Math.min(1, j / 12) * Math.exp(-j / decay) * Math.sin((2 * Math.PI * hz * j) / sampleRate);
    }
  }

  let sum = 0;
  for (const v of out) sum += v * v;
  const gain = RAIN_LEVEL / Math.sqrt(sum / length);
  for (let i = 0; i < length; i++) out[i] = Math.max(-0.9, Math.min(0.9, out[i] * gain));
  return out;
}

const LOOP_SECONDS = 16;

/** Reproduce la lluvia en bucle, con fundidos al activarla y al silenciarla. */
export class RainPlayer {
  private context?: AudioContext;
  private gain?: GainNode;
  private pauseTimer?: ReturnType<typeof setTimeout>;
  private on = false;

  /** Llamar desde un toque del usuario: los navegadores no dejan que suene nada por su cuenta. */
  async start(): Promise<void> {
    this.on = true;
    clearTimeout(this.pauseTimer);
    if (!this.context) this.prepare();
    await this.context!.resume();
    this.fadeTo(1, 0.6);
  }

  stop() {
    this.on = false;
    this.fadeTo(0, 0.15);
    clearTimeout(this.pauseTimer);
    // Al acabar el fundido se detiene del todo, para no gastar batería
    this.pauseTimer = setTimeout(() => void this.context?.suspend(), 900);
  }

  /** Al salir de la app o apagar la pantalla se calla; al volver, sigue si estaba activada. */
  setVisible(visible: boolean) {
    if (!this.on) return;
    void (visible ? this.context?.resume() : this.context?.suspend())?.catch(() => {});
  }

  close() {
    this.on = false;
    clearTimeout(this.pauseTimer);
    void this.context?.close().catch(() => {});
    this.context = undefined;
    this.gain = undefined;
  }

  private prepare() {
    const context = new AudioContext({ latencyHint: "playback" });
    const buffer = context.createBuffer(2, Math.round(LOOP_SECONDS * context.sampleRate), context.sampleRate);
    // Un canal distinto por oído da sensación de amplitud
    for (const channel of [0, 1]) buffer.copyToChannel(rainSamples(LOOP_SECONDS, context.sampleRate, channel + 1), channel);
    const gain = context.createGain();
    gain.gain.value = 0;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(gain).connect(context.destination);
    source.start();
    this.context = context;
    this.gain = gain;
  }

  private fadeTo(value: number, timeConstant: number) {
    if (!this.context || !this.gain) return;
    const now = this.context.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(value, now, timeConstant);
  }
}
