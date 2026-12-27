import Dexie, { type EntityTable } from "dexie";
import { withTimeout } from "../timeout";

/**
 * Mapas de posiciones de los EPUB (para el porcentaje). Se pueden recalcular, así que van en
 * una base de datos aparte: guardarlos no reescribe ni bloquea los libros.
 */
class EpubMapsDB extends Dexie {
  maps!: EntityTable<{ id: string; locations: string }, "id">;

  constructor() {
    super("irakurri-mapas");
    this.version(1).stores({ maps: "id" });
  }
}

let maps: EpubMapsDB | undefined;
const open = () => (maps ??= new EpubMapsDB());

/** undefined si no está guardado o no se puede leer: el lector lo vuelve a calcular. */
export async function loadEpubMap(id: string): Promise<string | undefined> {
  try {
    return (await withTimeout(open().maps.get(id), 3000))?.locations;
  } catch {
    return undefined;
  }
}

export async function saveEpubMap(id: string, locations: string): Promise<void> {
  try {
    await open().maps.put({ id, locations });
  } catch {
    /* se recalculará la próxima vez */
  }
}

export async function deleteEpubMap(id: string): Promise<void> {
  try {
    await open().maps.delete(id);
  } catch {
    /* ocupa muy poco: no importa si queda */
  }
}
