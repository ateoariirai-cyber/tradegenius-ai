"use client";

// Avatar robot humanoïde élégant (design futuriste n°2, 30 décembre
// 2026, choisi par Ariirai) : SVG dessiné, aucun robot carré, aucune
// icône plate. Visuel seulement : le statut affiché vient du rapport
// réel de l'agent, aucun score n'est inventé.

const PALETTES = [
  ["#67e8f9", "#0e7490", "#f7b731"],
  ["#a5f3fc", "#155e75", "#e2e8f0"],
  ["#f7b731", "#92400e", "#67e8f9"],
  ["#93c5fd", "#1d4ed8", "#f7b731"],
  ["#5eead4", "#0f766e", "#e2e8f0"],
  ["#c4b5fd", "#6d28d9", "#67e8f9"],
  ["#fda4af", "#9f1239", "#f7b731"],
  ["#86efac", "#166534", "#67e8f9"],
  ["#fde68a", "#b45309", "#a5f3fc"],
];

export default function AgentAvatar({ index = 0, status = "idle", label = "" }) {
  const [clair, fonce, accent] = PALETTES[Math.abs(index) % PALETTES.length];
  const uid = `av${Math.abs(index) % PALETTES.length}-${String(label).replace(/[^a-z0-9]/gi, "")}`;
  const anneau =
    status === "ok" ? "#00e6a8"
    : status === "veto" || status === "error" ? "#ff4d6d"
    : status === "running" ? "#f7b731"
    : "#38bdf8";
  const variante = Math.abs(index) % 3;
  return (
    <span className="dia-agent-avatar" style={{ "--dia-anneau": anneau }} aria-hidden="true">
      <svg viewBox="0 0 100 100" role="img" aria-label={label}>
        <defs>
          <linearGradient id={`${uid}-peau`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="45%" stopColor={clair} />
            <stop offset="100%" stopColor={fonce} />
          </linearGradient>
          <linearGradient id={`${uid}-fond`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0b2a52" />
            <stop offset="100%" stopColor="#020617" />
          </linearGradient>
          <radialGradient id={`${uid}-halo`} cx="50%" cy="38%" r="55%">
            <stop offset="0%" stopColor={clair} stopOpacity="0.55" />
            <stop offset="100%" stopColor={clair} stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect x="0" y="0" width="100" height="100" fill={`url(#${uid}-fond)`} />
        <circle cx="50" cy="42" r="38" fill={`url(#${uid}-halo)`} />
        {/* épaules / buste */}
        <path d="M14 100 C18 82 32 74 50 74 C68 74 82 82 86 100 Z" fill={fonce} opacity="0.92" />
        <path d="M30 100 C34 88 42 83 50 83 C58 83 66 88 70 100 Z" fill={clair} opacity="0.35" />
        {/* cou */}
        <rect x="44" y="64" width="12" height="12" rx="5" fill={fonce} />
        {/* tête humanoïde ovale */}
        <ellipse cx="50" cy="42" rx="21" ry="26" fill={`url(#${uid}-peau)`} />
        {/* visière du visage */}
        <path d="M32 40 C34 28 42 22 50 22 C58 22 66 28 68 40 C66 55 59 64 50 64 C41 64 34 55 32 40 Z" fill="#04101f" opacity="0.88" />
        {/* yeux lumineux */}
        <ellipse cx="42" cy="42" rx="4.2" ry="2.4" fill={accent} />
        <ellipse cx="58" cy="42" rx="4.2" ry="2.4" fill={accent} />
        <path d="M43 55 C47 58 53 58 57 55" fill="none" stroke={clair} strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
        {/* casque / chevelure selon la variante */}
        {variante === 0 && (
          <path d="M28 38 C27 18 38 9 50 9 C62 9 73 18 72 38 C68 25 60 19 50 19 C40 19 32 25 28 38 Z" fill={fonce} />
        )}
        {variante === 1 && (
          <>
            <path d="M27 46 C24 20 36 8 50 8 C64 8 76 20 73 46 L66 46 C67 28 60 18 50 18 C40 18 33 28 34 46 Z" fill={fonce} opacity="0.95" />
            <circle cx="50" cy="12" r="3" fill={accent} />
          </>
        )}
        {variante === 2 && (
          <>
            <path d="M34 22 L42 8 L50 19 L58 8 L66 22 C60 17 40 17 34 22 Z" fill={accent} opacity="0.95" />
            <path d="M28 40 C29 24 38 16 50 16 C62 16 71 24 72 40 C67 28 60 23 50 23 C40 23 33 28 28 40 Z" fill={fonce} />
          </>
        )}
        {/* visage détaillé : pommettes, nez, lèvres, emblème */}
        <ellipse cx="38" cy="52" rx="5" ry="3" fill={clair} opacity="0.35" />
        <ellipse cx="62" cy="52" rx="5" ry="3" fill={clair} opacity="0.35" />
        <path d="M50 44 L48 52 C49 54 51 54 52 52" fill="none" stroke={clair} strokeWidth="1.3" opacity="0.7" />
        <ellipse cx="50" cy="59" rx="4.5" ry="1.8" fill={accent} opacity="0.85" />
        <path d="M36 34 C42 30 46 30 47 33 M53 33 C54 30 58 30 64 34" fill="none" stroke={clair} strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="50" cy="92" r="5" fill="none" stroke={accent} strokeWidth="1.8" />
        <circle cx="50" cy="92" r="2" fill={accent} />
        <path d="M40 70 C45 74 55 74 60 70" fill="none" stroke={accent} strokeWidth="1.6" opacity="0.8" />
        {/* oreillettes */}
        <circle cx="28" cy="44" r="5" fill={fonce} stroke={clair} strokeWidth="1.4" />
        <circle cx="72" cy="44" r="5" fill={fonce} stroke={clair} strokeWidth="1.4" />
        <circle cx="28" cy="44" r="1.8" fill={accent} />
        <circle cx="72" cy="44" r="1.8" fill={accent} />
      </svg>
      <span className="dia-agent-avatar-statut" style={{ background: anneau, boxShadow: `0 0 10px ${anneau}` }} />
    </span>
  );
}
