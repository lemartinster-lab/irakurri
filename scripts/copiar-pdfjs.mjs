// Copia a public/pdfjs los descodificadores que pdf.js pide aparte: JPEG 2000 y JBIG2
// (habituales en PDF escaneados) y perfiles de color. Sin ellos esas páginas salen en blanco.
// Se ejecuta solo antes de `npm run dev` y `npm run build`.
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const from = new URL("node_modules/pdfjs-dist/", root);
const to = new URL("public/pdfjs/", root);

await rm(to, { recursive: true, force: true });
await mkdir(to, { recursive: true });

// Los *.js de reserva y quickjs (formularios con scripts) no se usan
const wasm = ["openjpeg.wasm", "jbig2.wasm", "qcms_bg.wasm"];
for (const name of wasm) await cp(new URL(`wasm/${name}`, from), new URL(name, to));
const icc = (await readdir(new URL("iccs/", from))).filter((n) => n.endsWith(".icc"));
for (const name of icc) await cp(new URL(`iccs/${name}`, from), new URL(name, to));

console.log(`pdf.js: ${wasm.length + icc.length} archivos copiados a ${fileURLToPath(to)}`);
