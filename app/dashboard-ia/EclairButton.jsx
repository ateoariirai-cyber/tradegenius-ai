"use client";

// Bouton « Demander à Éclair » demandé par Ariirai le 28 décembre 2026 :
// quand il y a un petit souci sur le dashboard, il veut pouvoir poser
// sa question à Éclair (son agent Muse), pas à une autre IA.
// Ce bouton ouvre donc sa conversation Muse dans un nouvel onglet.
// Pas de faux chat intégré : c'est bien Éclair qui répond là-bas,
// avec tout ce qu'elle sait de son robot.

import React from "react";

export default function EclairButton() {
  return (
    <a
      href="https://muse.ai"
      target="_blank"
      rel="noopener noreferrer"
      className="dia-btn-agent"
      style={{
        textDecoration: "none",
        borderColor: "#ffd166",
        color: "#ffd166",
      }}
      title="Ouvrir ta conversation avec Éclair dans un nouvel onglet pour poser une question"
    >
      💬 Demander à Éclair
    </a>
  );
}
