/**
 * ZIP mínimo, sin comprimir (los PDF y EPUB ya lo están).
 *
 * No se usa jszip aquí a propósito: carga todo el contenido en memoria, y una biblioteca
 * de varios cientos de MB cerraría la app en el móvil. Este lee un archivo cada vez y
 * compone el resultado con referencias a los originales (Blob).
 */

const MAX_BYTES = 0xffffffff; // sin ZIP64: 4 GB
const MAX_ENTRIES = 0xffff;
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8_FLAG = 0x0800;

export class ZipError extends Error {
  name = "ZipError";
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** Suma de control del ZIP: detecta archivos dañados. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export interface ZipInput {
  name: string;
  data: Blob;
}

export async function createZip(
  files: ZipInput[],
  { date = new Date(), onProgress }: { date?: Date; onProgress?: (done: number, total: number) => void } = {},
): Promise<Blob> {
  if (files.length > MAX_ENTRIES) throw new ZipError("Hay demasiados archivos para una sola copia.");
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  const when = dosDateTime(date);
  let offset = 0;
  let centralSize = 0;

  for (const [i, { name, data }] of files.entries()) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(new Uint8Array(await data.arrayBuffer()));
    if (offset + data.size + nameBytes.length + 30 > MAX_BYTES) {
      throw new ZipError("La biblioteca supera los 4 GB que admite una copia.");
    }

    // Campos comunes a la cabecera local y a la del índice
    const common = (v: DataView, at: number) => {
      v.setUint16(at, 20, true); // versión necesaria
      v.setUint16(at + 2, UTF8_FLAG, true);
      v.setUint16(at + 4, 0, true); // 0 = sin comprimir
      v.setUint16(at + 6, when.time, true);
      v.setUint16(at + 8, when.date, true);
      v.setUint32(at + 10, crc, true);
      v.setUint32(at + 14, data.size, true);
      v.setUint32(at + 18, data.size, true);
      v.setUint16(at + 22, nameBytes.length, true);
    };

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, LOCAL, true);
    common(local, 4);
    parts.push(local, nameBytes, data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, CENTRAL, true);
    entry.setUint16(4, 20, true);
    common(entry, 6);
    entry.setUint32(42, offset, true);
    central.push(entry, nameBytes);

    offset += 30 + nameBytes.length + data.size;
    centralSize += 46 + nameBytes.length;
    onProgress?.(i + 1, files.length);
  }

  if (offset + centralSize > MAX_BYTES) throw new ZipError("La biblioteca supera los 4 GB que admite una copia.");
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

export interface ZipEntry {
  name: string;
  size: number;
  /** Devuelve el contenido tras comprobar que no está dañado. */
  read(type?: string): Promise<Blob>;
}

const DAMAGED = "La copia está incompleta o dañada.";

async function view(blob: Blob, start: number, end: number): Promise<DataView> {
  if (start < 0 || end > blob.size || start > end) throw new ZipError(DAMAGED);
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

/** Lee el índice del ZIP. El contenido de cada archivo solo se carga al pedirlo. */
export async function openZip(zip: Blob): Promise<Map<string, ZipEntry>> {
  // El final del índice está en los últimos bytes (22 más un comentario opcional)
  const tailStart = Math.max(0, zip.size - 22 - 0xffff);
  const tail = await view(zip, tailStart, zip.size);
  let endAt = tail.byteLength - 22;
  while (endAt >= 0 && tail.getUint32(endAt, true) !== END) endAt--;
  if (endAt < 0) throw new ZipError("El archivo no es una copia de Irakurri o está incompleto.");

  const count = tail.getUint16(endAt + 10, true);
  const size = tail.getUint32(endAt + 12, true);
  const start = tail.getUint32(endAt + 16, true);
  const index = await view(zip, start, start + size);
  const entries = new Map<string, ZipEntry>();

  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > index.byteLength || index.getUint32(at, true) !== CENTRAL) throw new ZipError(DAMAGED);
    const method = index.getUint16(at + 10, true);
    const crc = index.getUint32(at + 16, true);
    const stored = index.getUint32(at + 20, true);
    const nameLength = index.getUint16(at + 28, true);
    const next = at + 46 + nameLength + index.getUint16(at + 30, true) + index.getUint16(at + 32, true);
    const offset = index.getUint32(at + 42, true);
    if (next > index.byteLength) throw new ZipError(DAMAGED);
    const name = new TextDecoder().decode(new Uint8Array(index.buffer, at + 46, nameLength));
    at = next;

    entries.set(name, {
      name,
      size: stored,
      async read(type = "") {
        if (method !== 0) {
          throw new ZipError("Esta copia se ha vuelto a comprimir con otro programa. Usa el archivo original que creó Irakurri.");
        }
        const header = await view(zip, offset, offset + 30);
        if (header.getUint32(0, true) !== LOCAL) throw new ZipError(DAMAGED);
        const from = offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
        if (from + stored > zip.size) throw new ZipError(DAMAGED);
        const data = zip.slice(from, from + stored, type);
        if (crc32(new Uint8Array(await data.arrayBuffer())) !== crc) throw new ZipError(DAMAGED);
        return data;
      },
    });
  }
  return entries;
}
