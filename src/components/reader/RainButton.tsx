"use client";

import { useEffect, useRef, useState } from "react";
import { RainPlayer } from "@/lib/sound/rain";

/** Activa o silencia el sonido de lluvia mientras se lee. Al abrir un libro empieza en silencio. */
export function RainButton({ className, activeColor }: { className: string; activeColor: string }) {
  const [on, setOn] = useState(false);
  const player = useRef<RainPlayer | null>(null);

  useEffect(() => {
    const onVisibility = () => player.current?.setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      player.current?.close();
      player.current = null;
    };
  }, []);

  const toggle = () => {
    if (on) {
      player.current?.stop();
      setOn(false);
      return;
    }
    setOn(true);
    player.current ??= new RainPlayer();
    player.current.start().catch((err: unknown) => {
      console.warn("No se pudo reproducir la lluvia", err);
      setOn(false);
    });
  };

  return (
    <button
      type="button"
      className={className}
      onClick={toggle}
      aria-pressed={on}
      aria-label="Sonido de lluvia"
      title={on ? "Silenciar la lluvia" : "Activar la lluvia"}
      style={on ? { color: activeColor } : undefined}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M7 15a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17 8.2 3.5 3.5 0 0 1 17 15" fill={on ? "currentColor" : "none"} fillOpacity={0.25} />
        {on ? <path d="M9 14.5 7.8 18M13 14.5 11 20.5M16.5 17.5l-1 3" /> : <path d="M4 4l16 16" />}
      </svg>
    </button>
  );
}
