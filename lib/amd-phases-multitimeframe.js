// Phases AMD multi-timeframes Or (validé par Ariirai le
// 30 décembre 2026) : accumulation, manipulation et distribution
// visualisées/détectées explicitement en M5, M15 et H1, BUY et
// SELL. Lecture sur bougies fermées seulement, aucun repaint.
// Priorité claire : H1 décide du conflit, M15 confirme/prépare,
// M5 exécute vite. Un timeframe supérieur contraire bloque le
// trade de manipulation du timeframe inférieur, conflit nommé.
// Aucun critère existant n'est baissé : ce module prépare les
// candidats, le cycle applique ensuite flux, Sniper, Risk,
// auto-correction, consensus annonce 9/9 et exécuteur démo.

const TF = [
  { nom: "M5", minutes: 5, poids: 1, base: 24, scan: 6 },
  { nom: "M15", minutes: 15, poids: 2, base: 24, scan: 6 },
  { nom: "H1", minutes: 60, poids: 3, base: 24, scan: 6 },
];

function bougiesFermees(candles) {
  return (candles || []).filter((c) => c && c.closed !== false
    && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x)) && Number(x) > 0));
}
function atr(candles, n = 14) {
  if (candles.length < n + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const b = candles[i], p = candles[i - 1];
    trs.push(Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close)));
  }
  return trs.slice(-n).reduce((a, x) => a + x, 0) / n;
}
function heureTahiti(candle) {
  if (!candle?.time) return null;
  const d = new Date(candle.time);
  return Number.isNaN(d.getTime()) ? null
    : d.toLocaleTimeString("fr-FR", { timeZone: "Pacific/Tahiti", hour: "2-digit", minute: "2-digit" });
}
const r2 = (x) => Number(x).toFixed(2);

function analyserTimeframe(cfg, candlesBrutes, price, risqueMaxPoints = 2.5) {
  const candles = bougiesFermees(candlesBrutes);
  const atrTf = atr(candles);
  if (candles.length < cfg.base + cfg.scan + 14 || !(atrTf > 0) || !(price > 0)) {
    return { timeframe: cfg.nom, phase: "données insuffisantes", texte: `${cfg.nom} accumulation/manipulation/distribution : données insuffisantes (${candles.length} bougies fermées), aucune phase inventée` };
  }
  const recentes = candles.slice(-cfg.scan);
  const base = candles.slice(-(cfg.base + cfg.scan), -cfg.scan);
  const haut = Math.max(...base.map((c) => Number(c.high)));
  const bas = Math.min(...base.map((c) => Number(c.low)));
  const milieu = (haut + bas) / 2;
  const amplitude = haut - bas;
  const derniere = candles[candles.length - 1];
  const ageMinutes = derniere?.time ? Math.max(0, Math.round((Date.now() - new Date(derniere.time).getTime()) / 60000)) : null;
  const fraiche = ageMinutes == null || ageMinutes <= cfg.minutes * 3 + 15;
  const accumulationValide = amplitude >= 0.5 * atrTf && amplitude <= 4.5 * atrTf;
  const baseTexte = `${cfg.nom} accumulation ${r2(bas)}–${r2(haut)} (milieu ${r2(milieu)}, amplitude ${r2(amplitude)}, ATR ${r2(atrTf)}, âge dernière bougie ${ageMinutes == null ? "inconnu" : `${ageMinutes} min`}${heureTahiti(derniere) ? `, ${heureTahiti(derniere)} Polynésie` : ""})`;
  if (!accumulationValide || !fraiche) {
    return { timeframe: cfg.nom, phase: "accumulation non tradable", haut, bas, milieu, amplitude, atr: atrTf, ageMinutes,
      texte: `${baseTexte} : accumulation ${!fraiche ? "périmée" : amplitude < 0.5 * atrTf ? "trop étroite" : "trop large"}, manipulation/distribution non tradées sur ${cfg.nom}` };
  }

  // Petite cassure claire : clôture fermée hors accumulation,
  // dépassement >= 0,05 ATR et corps >= 0,30 ATR, dans les
  // dernières bougies du timeframe. BUY = cassure haute,
  // SELL = cassure basse, règle symétrique.
  let cassure = null;
  recentes.forEach((c, idx) => {
    const corps = Math.abs(Number(c.close) - Number(c.open));
    const age = recentes.length - 1 - idx;
    if (Number(c.close) > haut + 0.05 * atrTf && corps >= 0.3 * atrTf) {
      cassure = { sens: "BUY", niveau: haut, age, extreme: Math.max(...recentes.slice(idx).map((x) => Number(x.high))), bougie: c };
    } else if (Number(c.close) < bas - 0.05 * atrTf && corps >= 0.3 * atrTf) {
      cassure = { sens: "SELL", niveau: bas, age, extreme: Math.min(...recentes.slice(idx).map((x) => Number(x.low))), bougie: c };
    }
  });
  if (!cassure) {
    return { timeframe: cfg.nom, phase: "accumulation", haut, bas, milieu, amplitude, atr: atrTf, ageMinutes,
      texte: `${baseTexte} : accumulation visualisée, aucune petite cassure claire M5/M15/H1 sur ${cfg.nom}, manipulation en attente BUY au-dessus de ${r2(haut)} / SELL sous ${r2(bas)}` };
  }

  const apres = recentes.slice(recentes.length - 1 - cassure.age + 1);
  const retour = apres.find((c) => cassure.sens === "BUY" ? Number(c.close) < haut : Number(c.close) > bas) || null;
  const retourAge = retour ? recentes.length - 1 - recentes.indexOf(retour) : null;
  if (!retour) {
    const sens = cassure.sens;
    const sl = sens === "BUY" ? haut - 0.15 * atrTf : bas + 0.15 * atrTf;
    const risque = Math.abs(price - sl);
    const tp = sens === "BUY" ? price + 1.5 * risque : price - 1.5 * risque;
    const frais = cassure.age <= 2 && (sens === "BUY" ? price > haut : price < bas);
    return { timeframe: cfg.nom, phase: "manipulation", sens, haut, bas, milieu, amplitude, atr: atrTf, ageMinutes,
      niveau: cassure.niveau, ageCassure: cassure.age, extreme: cassure.extreme,
      candidat: frais && risque > 0 && risque <= risqueMaxPoints ? { type: "MANIPULATION", sens, timeframe: cfg.nom, entry: price, sl, tp, scorePct: 85,
        raison: `manipulation ${cfg.nom} ${sens} : petite cassure claire de l'accumulation ${r2(bas)}–${r2(haut)} au niveau ${r2(cassure.niveau)}, il y a ${cassure.age} bougie(s) ${cfg.nom}, entrée préparée ${r2(price)}, SL ${r2(sl)}, TP ${r2(tp)} ratio 1:1,5, risque estimé ${r2(risque)} USD` } : null,
      texte: `${baseTexte} : manipulation ${sens} détectée, petite cassure claire du niveau ${r2(cassure.niveau)} il y a ${cassure.age} bougie(s) ${cfg.nom}, extrême ${r2(cassure.extreme)}, retour dans l'accumulation pas encore confirmé${frais ? ", trade manipulation préparé" : ", cassure trop ancienne ou prix déjà revenu, pas d'entrée tardive"}` };
  }

  // Distribution en continuation : après retour confirmé, sens
  // inverse de la manipulation, displacement/clôture au-delà du
  // milieu de l'accumulation dans le sens de distribution.
  const sensDistribution = cassure.sens === "BUY" ? "SELL" : "BUY";
  const apresRetour = recentes.slice(recentes.indexOf(retour));
  const displacement = apresRetour.some((c) => {
    const corps = Math.abs(Number(c.close) - Number(c.open));
    return corps >= 0.5 * atrTf && (sensDistribution === "BUY" ? Number(c.close) > milieu : Number(c.close) < milieu);
  });
  const prixBonCote = sensDistribution === "BUY" ? price > milieu : price < milieu;
  const sl = sensDistribution === "BUY" ? cassure.extreme - 0.1 * atrTf : cassure.extreme + 0.1 * atrTf;
  const risque = Math.abs(price - sl);
  const tp = sensDistribution === "BUY" ? price + 1.8 * risque : price - 1.8 * risque;
  const candidat = displacement && prixBonCote && risque > 0 && risque <= risqueMaxPoints
    ? { type: "DISTRIBUTION", sens: sensDistribution, timeframe: cfg.nom, entry: price, sl, tp, scorePct: 85,
      raison: `distribution ${cfg.nom} ${sensDistribution} en continuation : accumulation ${r2(bas)}–${r2(haut)}, manipulation ${cassure.sens} niveau ${r2(cassure.niveau)} il y a ${cassure.age} bougie(s), retour confirmé il y a ${retourAge} bougie(s), displacement au-delà du milieu ${r2(milieu)}, entrée ${r2(price)}, SL ${r2(sl)}, TP ${r2(tp)} ratio 1:1,8, risque estimé ${r2(risque)} USD` }
    : null;
  return { timeframe: cfg.nom, phase: "distribution", sens: sensDistribution, sensManipulation: cassure.sens,
    haut, bas, milieu, amplitude, atr: atrTf, ageMinutes, niveau: cassure.niveau,
    ageCassure: cassure.age, ageRetour: retourAge, extreme: cassure.extreme, candidat,
    retourManipulation: { sens: cassure.sens, niveau: cassure.niveau, age: retourAge },
    texte: `${baseTexte} : manipulation ${cassure.sens} niveau ${r2(cassure.niveau)} il y a ${cassure.age} bougie(s) ${cfg.nom}, retour dans l'accumulation confirmé il y a ${retourAge} bougie(s), distribution ${sensDistribution} ${candidat ? "préparée en continuation après displacement au-delà du milieu" : `en attente (${!displacement ? "displacement pas encore confirmé" : !prixBonCote ? "prix pas encore du bon côté du milieu" : `risque ${r2(risque)} USD au-delà du plafond de risque`})`}` };
}

export function analyserPhasesAmdMultiTimeframes({ candlesM5, candlesM15, candles1h, price, risqueMaxPoints = 2.5 }) {
  const lectures = [
    analyserTimeframe(TF[0], candlesM5, price, risqueMaxPoints),
    analyserTimeframe(TF[1], candlesM15, price, risqueMaxPoints),
    analyserTimeframe(TF[2], candles1h, price, risqueMaxPoints),
  ];
  const poids = { M5: 1, M15: 2, H1: 3 };
  const candidats = lectures.filter((l) => l.candidat).map((l) => l.candidat)
    .sort((a, b) => poids[b.timeframe] - poids[a.timeframe]);
  // Conflit nommé : un timeframe supérieur en phase active
  // contraire bloque le candidat inférieur. Priorité H1 > M15 > M5.
  let candidat = null;
  let conflit = "";
  for (const c of candidats) {
    const superieurContraire = lectures.find((l) => poids[l.timeframe] > poids[c.timeframe]
      && (l.phase === "manipulation" || l.phase === "distribution") && l.sens && l.sens !== c.sens);
    if (superieurContraire) {
      conflit = `conflit timeframes : candidat ${c.type.toLowerCase()} ${c.timeframe} ${c.sens} bloqué par ${superieurContraire.timeframe} ${superieurContraire.phase} ${superieurContraire.sens} (priorité H1 > M15 > M5)`;
      continue;
    }
    candidat = c;
    break;
  }
  const alignes = candidat ? lectures.filter((l) => l.sens === candidat.sens).map((l) => l.timeframe) : [];
  const texte = `Phases AMD M5/M15/H1 synchronisées (accumulation, manipulation, distribution, BUY et SELL) : ${lectures.map((l) => l.texte).join(" | ")}. Priorité/conflit : H1 décide, M15 confirme/prépare, M5 exécute vite ; un timeframe supérieur contraire bloque le candidat inférieur${conflit ? ` ; ${conflit}` : ""}${candidat ? ` ; candidat retenu ${candidat.type.toLowerCase()} ${candidat.timeframe} ${candidat.sens}, timeframes alignés ${alignes.join("/") || candidat.timeframe}` : " ; aucun candidat manipulation/distribution validé ce cycle"}.`;
  return { lectures, candidat, conflit, texte,
    retours: lectures.filter((l) => l.retourManipulation).map((l) => ({ timeframe: l.timeframe, ...l.retourManipulation })) };
}
