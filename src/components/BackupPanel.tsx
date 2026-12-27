"use client";

import { useEffect, useRef, useState } from "react";
import {
  backupFileName,
  createBackup,
  markBackupDone,
  openBackup,
  restoreBackup,
  type OpenedBackup,
  type RestoreResult,
} from "@/lib/backup/backup";
import { ZipError } from "@/lib/backup/zip";
import { formatSize } from "@/lib/format";
import { requestPersistentStorage } from "@/lib/pwa";

type Step =
  | { name: "menu"; error?: string }
  | { name: "working"; label: string; done: number; total: number }
  | { name: "ready"; url: string; fileName: string; size: number; saved: boolean }
  | { name: "confirm"; backup: OpenedBackup }
  | { name: "restored"; result: RestoreResult };

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function errorText(err: unknown): string {
  if (err instanceof ZipError) return err.message;
  const name = err instanceof Error ? err.name : "";
  if (name === "QuotaExceededError" || /quota/i.test(String(err))) {
    return "No queda espacio en el dispositivo. No se ha cambiado nada.";
  }
  console.error(err);
  return "Algo ha fallado. Tu biblioteca no ha cambiado; inténtalo de nuevo.";
}

export function BackupPanel({ bookCount, onClose, onSaved }: { bookCount: number; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState<Step>({ name: "menu" });
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const busy = step.name === "working";

  useEffect(() => dialogRef.current?.showModal(), []);

  // Liberar el archivo preparado al cerrar o cambiar de paso, con margen para que termine la descarga
  const url = step.name === "ready" ? step.url : undefined;
  useEffect(() => {
    if (!url) return;
    return () => void setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }, [url]);

  const progress = (label: string) => (done: number, total: number) => setStep({ name: "working", label, done, total });

  const create = async () => {
    const label = "Preparando la copia…";
    setStep({ name: "working", label, done: 0, total: 0 });
    try {
      const date = new Date();
      const blob = await createBackup({ date, onProgress: progress(label) });
      setStep({ name: "ready", url: URL.createObjectURL(blob), fileName: backupFileName(date), size: blob.size, saved: false });
    } catch (err) {
      setStep({ name: "menu", error: errorText(err) });
    }
  };

  const choose = async (file: File | undefined) => {
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    setStep({ name: "working", label: "Leyendo la copia…", done: 0, total: 0 });
    try {
      setStep({ name: "confirm", backup: await openBackup(file) });
    } catch (err) {
      setStep({ name: "menu", error: errorText(err) });
    }
  };

  const restore = async (backup: OpenedBackup) => {
    const label = "Restaurando…";
    setStep({ name: "working", label, done: 0, total: 0 });
    try {
      void requestPersistentStorage();
      setStep({ name: "restored", result: await restoreBackup(backup, { onProgress: progress(label) }) });
    } catch (err) {
      setStep({ name: "menu", error: errorText(err) });
    }
  };

  const primary = "block w-full rounded-full bg-accent px-5 py-3 text-center text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50";
  const secondary = "block w-full rounded-full border border-border px-5 py-3 text-sm font-medium hover:bg-border/50";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="backup-title"
      onCancel={(e) => busy && e.preventDefault()}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && !busy && dialogRef.current?.close()}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-surface p-0 text-foreground shadow-2xl backdrop:bg-black/40"
    >
      <div className="space-y-4 p-5">
        <header className="flex items-center justify-between gap-3">
          <h2 id="backup-title" className="font-serif text-xl font-bold">
            Copia de seguridad
          </h2>
          <button type="button" onClick={() => dialogRef.current?.close()} disabled={busy} className="rounded-md px-2 py-1 hover:bg-border disabled:opacity-40" aria-label="Cerrar">
            ✕
          </button>
        </header>

        {step.name === "menu" && (
          <>
            {step.error && (
              <p role="alert" className="rounded-lg border border-accent px-3 py-2 text-sm">
                {step.error}
              </p>
            )}
            <p className="text-sm text-muted">
              Guarda en un archivo tus libros, notas, marcadores y progreso. Sirve para recuperarlos o para llevarlos a otro dispositivo.
            </p>
            <button type="button" className={primary} onClick={() => void create()} disabled={bookCount === 0}>
              Crear copia
            </button>
            <button type="button" className={secondary} onClick={() => inputRef.current?.click()}>
              Restaurar copia
            </button>
            <p className="text-xs text-muted">La copia no va cifrada: quien tenga el archivo podrá leer tus notas.</p>
          </>
        )}

        {step.name === "working" && (
          <div className="space-y-3 py-4" role="status">
            <p className="text-sm">
              {step.label} {step.total > 0 && `${step.done} de ${step.total}`}
            </p>
            <progress className="w-full accent-[var(--accent)]" {...(step.total ? { value: step.done, max: step.total } : {})} />
            <p className="text-xs text-muted">No cierres la app.</p>
          </div>
        )}

        {step.name === "ready" && (
          <>
            <p className="text-sm">
              Copia lista: <strong className="break-words">{step.fileName}</strong> ({formatSize(step.size)}).
            </p>
            <a
              href={step.url}
              download={step.fileName}
              className={primary}
              onClick={() => {
                markBackupDone();
                setStep({ ...step, saved: true });
                onSaved();
              }}
            >
              {step.saved ? "Descargar otra vez" : "Descargar copia"}
            </a>
            <p className="text-sm text-muted">
              {step.saved
                ? "Comprueba que está en Descargas y súbela a Drive o pásala al ordenador. Si solo está en este dispositivo, no te protege si lo pierdes."
                : "Después, guárdala fuera de este dispositivo, por ejemplo en Drive."}
            </p>
          </>
        )}

        {step.name === "confirm" && (
          <>
            <p className="text-sm">
              Copia {step.backup.createdAt ? `del ${new Date(step.backup.createdAt).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" })}` : "sin fecha"}
              : <strong>{count(step.backup.bookCount, "libro", "libros")}</strong> y{" "}
              <strong>{count(step.backup.annotationCount, "nota o marcador", "notas y marcadores")}</strong> ({formatSize(step.backup.size)}).
            </p>
            <p className="text-sm text-muted">
              Se sumará a lo que ya tienes, sin borrar ni duplicar libros. Si después de hacer la copia borraste alguna nota, volverá a aparecer.
            </p>
            <button type="button" className={primary} onClick={() => void restore(step.backup)}>
              Restaurar
            </button>
            <button type="button" className={secondary} onClick={() => setStep({ name: "menu" })}>
              Cancelar
            </button>
          </>
        )}

        {step.name === "restored" && (
          <>
            <p role="status" className="text-sm">
              Copia restaurada: {count(step.result.added, "libro añadido", "libros añadidos")},{" "}
              {count(step.result.merged, "ya estaba", "ya estaban")} y{" "}
              {count(step.result.annotations, "nota o marcador recuperado", "notas y marcadores recuperados")}.
            </p>
            <button type="button" className={primary} onClick={() => dialogRef.current?.close()}>
              Listo
            </button>
          </>
        )}

        <input
          ref={inputRef}
          type="file"
          // Android a veces no reconoce el ZIP por su tipo: el contenido se comprueba al abrirlo
          accept=".zip,application/zip,application/x-zip-compressed,application/octet-stream"
          hidden
          aria-label="Archivo de copia"
          onChange={(e) => void choose(e.target.files?.[0])}
        />
      </div>
    </dialog>
  );
}
