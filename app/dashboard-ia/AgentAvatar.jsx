"use client";

// Portrait d'agent comme la maquette n°2 choisie par Ariirai
// (30 décembre 2026) : tête humanoïde élégante en grand, métal
// poli, casque/couronne selon l'agent, yeux lumineux, circuits,
// épaules d'armure. SVG détaillé, aucun robot carré, aucune
// icône plate. Visuel seulement : statut réel, aucun score inventé.

const PALETTES = [
  ["#e8f6ff", "#67e8f9", "#0e7490", "#f7b731"],
  ["#fdf4ff", "#a5f3fc", "#155e75", "#e2e8f0"],
  ["#fff7e0", "#f7b731", "#92400e", "#67e8f9"],
  ["#eef4ff", "#93c5fd", "#1d4ed8", "#f7b731"],
  ["#ecfffb", "#5eead4", "#0f766e", "#e2e8f0"],
  ["#f5f0ff", "#c4b5fd", "#6d28d9", "#67e8f9"],
  ["#fff1f2", "#fda4af", "#9f1239", "#f7b731"],
  ["#f0fff4", "#86efac", "#166534", "#67e8f9"],
  ["#fffbeb", "#fde68a", "#b45309", "#a5f3fc"],
];

export default function AgentAvatar({ index = 0, status = "idle", label = "" }) {
  const i = Math.abs(index) % PALETTES.length;
  const [peau, clair, fonce, accent] = PALETTES[i];
  const uid = `av${i}-${String(label).replace(/[^a-z0-9]/gi, "")}`;
  const anneau =
    status === "ok" ? "#00e6a8"
    : status === "veto" || status === "error" ? "#ff4d6d"
    : status === "running" ? "#f7b731"
    : "#38bdf8";
  const variante = i % 3;
  return (
    <span className="dia-agent-avatar" style={{ "--dia-anneau": anneau }} aria-hidden="true">
      <svg viewBox="0 0 160 120" preserveAspectRatio="xMidYMid slice" role="img" aria-label={label}>
        <defs>
          <linearGradient id={`${uid}-peau`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={peau} />
            <stop offset="38%" stopColor={clair} />
            <stop offset="78%" stopColor={fonce} />
            <stop offset="100%" stopColor="#020617" />
          </linearGradient>
          <linearGradient id={`${uid}-metal`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="30%" stopColor={clair} />
            <stop offset="62%" stopColor={fonce} />
            <stop offset="100%" stopColor="#0b1220" />
          </linearGradient>
          <radialGradient id={`${uid}-fond`} cx="50%" cy="30%" r="80%">
            <stop offset="0%" stopColor={fonce} stopOpacity="0.85" />
            <stop offset="55%" stopColor="#0b2a52" />
            <stop offset="100%" stopColor="#01040d" />
          </radialGradient>
          <radialGradient id={`${uid}-halo`} cx="50%" cy="36%" r="52%">
            <stop offset="0%" stopColor={clair} stopOpacity="0.65" />
            <stop offset="100%" stopColor={clair} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${uid}-reflet`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.75" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect width="160" height="120" fill={`url(#${uid}-fond)`} />
        <ellipse cx="80" cy="46" rx="62" ry="46" fill={`url(#${uid}-halo)`} />
        {/* circuits de fond */}
        <g stroke={clair} strokeWidth="0.8" opacity="0.35" fill="none">
          <path d="M8 22 H38 L48 34 M152 18 H118 L106 32 M12 96 H42 L54 84 M148 100 H116 L104 88" />
          <circle cx="8" cy="22" r="2" fill={accent} stroke="none" />
          <circle cx="152" cy="18" r="2" fill={accent} stroke="none" />
          <circle cx="12" cy="96" r="2" fill={clair} stroke="none" />
          <circle cx="148" cy="100" r="2" fill={clair} stroke="none" />
        </g>
        {/* épaules d'armure */}
        <path d="M18 120 C26 98 48 88 80 88 C112 88 134 98 142 120 Z" fill={`url(#${uid}-metal)`} />
        <path d="M40 120 C48 104 62 97 80 97 C98 97 112 104 120 120 Z" fill="#020617" opacity="0.55" />
        <path d="M30 108 C52 96 108 96 130 108" fill="none" stroke={accent} strokeWidth="1.6" opacity="0.85" />
        <circle cx="80" cy="112" r="6" fill="none" stroke={accent} strokeWidth="2" />
        <circle cx="80" cy="112" r="2.4" fill={accent} />
        {/* cou articulé + câbles */}
        <path d="M68 78 h24 l-3 16 H71 Z" fill={fonce} />
        <path d="M70 84 h20 M71 90 h18" stroke={clair} strokeWidth="1.4" opacity="0.7" />
        <path d="M64 76 C54 88 52 100 56 112 M96 76 C106 88 108 100 104 112" fill="none" stroke={fonce} strokeWidth="3" opacity="0.8" />
        {/* tête humanoïde allongée, métal poli */}
        <path d="M80 12 C98 12 108 28 106 48 C104 68 94 84 80 86 C66 84 56 68 54 48 C52 28 62 12 80 12 Z" fill={`url(#${uid}-peau)`} />
        {/* plaque frontale / casque */}
        {variante === 0 && (
          <path d="M54 42 C52 20 64 8 80 8 C96 8 108 20 106 42 C100 26 92 19 80 19 C68 19 60 26 54 42 Z" fill={`url(#${uid}-metal)`} />
        )}
        {variante === 1 && (
          <>
            <path d="M50 58 C44 24 58 6 80 6 C102 6 116 24 110 58 L100 58 C102 32 94 18 80 18 C66 18 58 32 60 58 Z" fill={`url(#${uid}-metal)`} />
            <path d="M58 20 C66 10 94 10 102 20" fill="none" stroke={accent} strokeWidth="2" />
            <circle cx="80" cy="10" r="3.4" fill={accent} />
          </>
        )}
        {variante === 2 && (
          <>
            <path d="M60 24 L68 4 L77 19 L84 3 L92 19 L100 6 L102 26 C90 18 70 18 60 24 Z" fill={accent} />
            <path d="M54 44 C54 24 65 15 80 15 C95 15 106 24 106 44 C100 29 91 23 80 23 C69 23 60 29 54 44 Z" fill={`url(#${uid}-metal)`} />
          </>
        )}
        {/* mèches / plaques latérales */}
        <path d="M56 34 C50 52 52 72 60 86 L66 82 C60 68 59 50 62 36 Z" fill={fonce} opacity="0.85" />
        <path d="M104 34 C110 52 108 72 100 86 L94 82 C100 68 101 50 98 36 Z" fill={fonce} opacity="0.85" />
        <path d="M62 30 C58 48 60 66 66 78 M98 30 C102 48 100 66 94 78" fill="none" stroke={clair} strokeWidth="1.1" opacity="0.55" />
        {/* visage : ombres, pommettes, mâchoire */}
        <path d="M80 24 C92 24 100 34 99 50 C98 66 90 78 80 80 C70 78 62 66 61 50 C60 34 68 24 80 24 Z" fill="#04101f" opacity="0.28" />
        <ellipse cx="68" cy="60" rx="7" ry="4" fill={peau} opacity="0.35" />
        <ellipse cx="92" cy="60" rx="7" ry="4" fill={peau} opacity="0.35" />
        <path d="M66 74 C72 80 88 80 94 74" fill="none" stroke={fonce} strokeWidth="1.6" opacity="0.7" />
        {/* sourcils + yeux lumineux */}
        <path d="M62 44 C67 40 73 40 76 43 M84 43 C87 40 93 40 98 44" fill="none" stroke="#0b1220" strokeWidth="2.6" strokeLinecap="round" />
        <ellipse cx="69" cy="50" rx="5.4" ry="2.8" fill={accent} />
        <ellipse cx="91" cy="50" rx="5.4" ry="2.8" fill={accent} />
        <ellipse cx="69" cy="50" rx="9" ry="5" fill={accent} opacity="0.22" />
        <ellipse cx="91" cy="50" rx="9" ry="5" fill={accent} opacity="0.22" />
        {/* nez + lèvres */}
        <path d="M80 52 L77 63 C78.5 65.5 81.5 65.5 83 63" fill="none" stroke={fonce} strokeWidth="1.7" strokeLinecap="round" />
        <path d="M72 71 C76 68.5 79 70 80 71 C81 70 84 68.5 88 71 C84 75 76 75 72 71 Z" fill={accent} opacity="0.9" />
        {/* reflet métal */}
        <path d="M64 22 C60 38 61 58 67 74 L72 72 C67 56 67 38 70 25 Z" fill={`url(#${uid}-reflet)`} opacity="0.5" />
        {/* oreillettes mécaniques */}
        <circle cx="53" cy="52" r="7" fill={`url(#${uid}-metal)`} stroke={clair} strokeWidth="1.4" />
        <circle cx="107" cy="52" r="7" fill={`url(#${uid}-metal)`} stroke={clair} strokeWidth="1.4" />
        <circle cx="53" cy="52" r="2.6" fill={accent} />
        <circle cx="107" cy="52" r="2.6" fill={accent} />
        {/* emblème front */}
        <circle cx="80" cy="32" r="3.2" fill="none" stroke={accent} strokeWidth="1.5" />
        <circle cx="80" cy="32" r="1.3" fill={accent} />
      </svg>
      <span className="dia-agent-avatar-statut" style={{ background: anneau, boxShadow: `0 0 10px ${anneau}` }} />
    </span>
  );
}
