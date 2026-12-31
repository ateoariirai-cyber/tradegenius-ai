// Tendance explicite POSITIVE / NÉGATIVE / NEUTRE (30 décembre 2026
// au soir, Ariirai : « Elles sont pas ou positives ou négatives il
// faudrait spécifier ou pas tu vois. Tout ça il faut mettre en
// marche. »).
//
// Chaque équipe dit sa tendance en clair, avec la preuve nommée :
// - Or : sens principal daily (déjà calculé) + court terme H1.
// - BTC : régime H4 (déjà calculé) + court terme M15.
// Si le sens principal existe, il donne l'étiquette et le court terme
// est nommé à côté (accord ou correction). Si le sens principal est
// neutre, le court terme réel donne l'étiquette. Données
// insuffisantes ou lectures contradictoires = NEUTRE dit
// honnêtement, rien n'est deviné.
//
// La tendance compte sans devenir un veto perfectionniste : dans son
// sens, règles actuelles ; contre elle, un petit trade agent exige
// score renforcé >= 85 et toutes ses conditions déjà prévues, refus
// nommé sinon. Stratégie principale validée et prise manuelle
// d'Ariirai : jamais bloquées par ce module. Annonce USD High :
// consensus 9/9 + 85 % inchangé. Volume Profile non touché, risque
// 3/3/6 USD, arrêt après 2 pertes, démo seulement : inchangés.

function ema(valeurs, periode) {
  if (!valeurs.length) return null;
  const k = 2 / (periode + 1);
  let e = valeurs[0];
  for (let i = 1; i < valeurs.length; i += 1) e = valeurs[i] * k + e * (1 - k);
  return e;
}

// Lecture court terme sur bougies fermées déjà chargées par le
// cycle : prix vs EMA20 et pente EMA20 (maintenant vs 5 bougies
// avant) doivent dire la même chose, au-delà d'un petit seuil
// relatif, sinon NEUTRE. Aucune bougie en formation inventée :
// on lit les clôtures fournies telles quelles.
export function lectureTendanceBougies(candles, etiquette, decimales = 2) {
  const closes = (candles || [])
    .map((c) => Number(c?.close))
    .filter((x) => Number.isFinite(x) && x > 0);
  if (closes.length < 30) {
    return {
      sens: null, etiquette: "NEUTRE",
      preuve: `${etiquette} : ${closes.length} clôture(s) lisible(s), insuffisant pour une tendance, NEUTRE honnête`,
    };
  }
  const dernier = closes[closes.length - 1];
  const ema20 = ema(closes, 20);
  const ema20Avant = ema(closes.slice(0, -5), 20);
  const seuil = dernier * 0.0002;
  const prixDessus = dernier - ema20;
  const pente = ema20 - ema20Avant;
  const fmt = (x) => Number(x).toFixed(decimales);
  let sens = null;
  if (prixDessus > seuil && pente > seuil / 2) sens = "BUY";
  else if (prixDessus < -seuil && pente < -seuil / 2) sens = "SELL";
  return {
    sens,
    etiquette: sens === "BUY" ? "POSITIVE" : sens === "SELL" ? "NÉGATIVE" : "NEUTRE",
    preuve: `${etiquette} : clôture ${fmt(dernier)}, EMA20 ${fmt(ema20)} (prix ${prixDessus >= 0 ? "au-dessus" : "en dessous"}), pente EMA20 sur 5 bougies ${pente >= 0 ? "+" : ""}${fmt(pente)}`,
  };
}

export function tendanceExplicite({ equipe, sensPrincipal, preuvePrincipal, candlesCourtTerme, etiquetteCourtTerme, decimales = 2 }) {
  const court = lectureTendanceBougies(candlesCourtTerme, etiquetteCourtTerme, decimales);
  const principal = sensPrincipal === "BUY" || sensPrincipal === "SELL" ? sensPrincipal : null;
  const sens = principal || court.sens;
  const etiquette = sens === "BUY" ? "POSITIVE" : sens === "SELL" ? "NÉGATIVE" : "NEUTRE";
  const accord = principal && court.sens
    ? (court.sens === principal
      ? `court terme dans le même sens (${court.etiquette.toLowerCase()})`
      : `court terme contraire (${court.etiquette.toLowerCase()}) : correction nommée, sens principal gardé`)
    : principal
      ? "court terme neutre, sens principal gardé"
      : court.sens
        ? "sens principal neutre, le court terme réel donne l'étiquette"
        : "aucun sens prouvé, rien d'inventé";
  return {
    etiquette,
    sens,
    courtTerme: court,
    texte: `Tendance ${equipe} ${etiquette}${sens ? ` (sens ${sens})` : ""} : ${preuvePrincipal} ; ${court.preuve} ; ${accord}. Dans le sens de la tendance, règles actuelles ; contre elle, petit trade agent seulement si score renforcé >= 85 et conditions complètes, sinon refus nommé ; stratégie principale validée et manuel d'Ariirai jamais bloqués par la tendance.`,
  };
}

// Garde petit trade contre tendance : retourne le refus nommé, ou
// null si le trade peut continuer son parcours existant.
export function refusContreTendance({ tendance, signal, score, nomTrade }) {
  if (!tendance?.sens || (signal !== "BUY" && signal !== "SELL")) return null;
  if (signal === tendance.sens) return null;
  if (Number(score) >= 85) return null;
  return `${nomTrade} ${signal} contre tendance ${tendance.etiquette} (sens ${tendance.sens}) refusé : score ${score == null ? "inconnu" : `${Math.round(score)}/100`} sous le seuil renforcé 85/100 exigé contre la tendance, conditions complètes requises. ${tendance.texte}`;
}
