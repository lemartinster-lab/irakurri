"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { db } from "@/lib/db";
import { withPosition } from "@/lib/reader/position";
import { TimeoutError, withTimeout } from "@/lib/timeout";
import type { Book } from "@/lib/types";
import { APP_VERSION } from "@/lib/version";

// pdf.js solo funciona en el navegador
const PdfReader = dynamic(() => import("@/components/reader/PdfReader").then((m) => m.PdfReader), {
  ssr: false,
  loading: () => <p className="mt-24 text-center text-muted">Abriendo…</p>,
});

const EpubReader = dynamic(() => import("@/components/reader/EpubReader").then((m) => m.EpubReader), {
  ssr: false,
  loading: () => <p className="mt-24 text-center text-muted">Abriendo…</p>,
});

/** Leer la ficha de un libro cuesta milisegundos: si no llega en este tiempo, algo la bloquea. */
const LOAD_TIMEOUT_MS = 8000;

/** Lee ?id= de la URL. La página /leer es estática para que funcione sin conexión. */
export function ReaderView() {
  const id = useSearchParams().get("id") ?? "";
  // Se lee una sola vez: el lector guarda el progreso y no debe recargarse por ello.
  // undefined = cargando; null = no existe
  const [book, setBook] = useState<Book | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    withTimeout(db.books.get(id), LOAD_TIMEOUT_MS)
      .then((b) => active && setBook(b ? withPosition(b) : null))
      .catch((err: unknown) => {
        console.error("No se pudo cargar el libro", err);
        if (!active) return;
        setProblem(
          err instanceof TimeoutError
            ? "El libro tarda demasiado en responder. Puede que otra ventana de Irakurri lo esté usando: ciérrala y reinténtalo."
            : `No se pudo leer el libro (${err instanceof Error ? err.name : "error desconocido"}).`,
        );
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (problem) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
        <p role="alert">{problem}</p>
        <p className="text-sm text-muted">Tus libros siguen guardados. Si se repite, cierra la app desde Recientes y vuelve a abrirla.</p>
        <button type="button" onClick={() => window.location.reload()} className="rounded-full bg-accent px-6 py-3 text-sm font-semibold text-white">
          Reintentar
        </button>
        <a href="/" className="text-accent underline">
          ← Volver a la biblioteca
        </a>
        <p className="text-xs text-muted">Versión {APP_VERSION}</p>
      </main>
    );
  }

  if (book === undefined) return <p className="mt-24 text-center text-muted">Cargando…</p>;

  if (book?.format === "pdf") return <PdfReader key={book.id} book={book} onBookChange={setBook} />;
  if (book?.format === "epub") return <EpubReader key={book.id} book={book} onBookChange={setBook} />;

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-muted">Este libro ya no está en la biblioteca.</p>
      <a href="/" className="text-accent underline">
        ← Volver a la biblioteca
      </a>
    </main>
  );
}
