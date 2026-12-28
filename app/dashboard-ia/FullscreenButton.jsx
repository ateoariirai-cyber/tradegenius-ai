"use client";

// Bouton « Plein écran » demandé par Ariirai le 28 décembre 2026 :
// l'application sur tout l'écran, sans le haut de Chrome.
// Utilise l'API Fullscreen du navigateur. Si le navigateur ne la
// supporte pas (ou la refuse), le bouton se masque proprement au
// lieu d'afficher une erreur. Sortie : même bouton ou touche Échap.

import React, { useEffect, useState } from "react";

export default function FullscreenButton() {
  const [pleinEcran, setPleinEcran] = useState(false);
  const [supporte, setSupporte] = useState(true);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const ok =
      document.fullscreenEnabled &&
      typeof document.documentElement.requestFullscreen === "function";
    setSupporte(Boolean(ok));
    const surChangement = () => setPleinEcran(Boolean(document.fullscreenElement));
    surChangement();
    document.addEventListener("fullscreenchange", surChangement);
    return () => document.removeEventListener("fullscreenchange", surChangement);
  }, []);

  if (!supporte) return null;

  const basculer = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Refus du navigateur (ex. iframe sans permission) : on masque
      // le bouton plutôt que de casser l'écran. F11 reste possible.
      setSupporte(false);
    }
  };

  return (
    <button
      type="button"
      className="dia-btn-agent"
      onClick={basculer}
      style={{ borderColor: "#5ee7ff", color: "#5ee7ff" }}
      title={
        pleinEcran
          ? "Revenir à l'affichage normal (ou touche Échap)"
          : "Afficher l'application sur tout l'écran, sans le haut de Chrome"
      }
    >
      {pleinEcran ? "🗗 Quitter le plein écran" : "⛶ Plein écran"}
    </button>
  );
}
