// lib/orderflow-parametres.js
// Source UNIQUE des paramètres Order Flow (fusion synchronisée
// validée par Ariirai le 30 décembre 2026) : graphique, agents Or,
// agents BTC et décision lisent ces mêmes constantes, au même cycle.
// Ratios stockés en nombre (3.0 = 3 fois), jamais en « % » ambigu.
// Confirmation seulement, jamais déclencheur seul. Le Volume Profile
// confirmé par Ariirai est importé tel quel, valeurs non touchées.
import { PARAMETRES_VOLUME_PROFILE } from "./volume-profile-parametres";

export const PARAMETRES_ORDER_FLOW = {
  volumeProfile: PARAMETRES_VOLUME_PROFILE,
  or: {
    source: "estimé — XM",
    poidsFluxMax: 15, // absorption +5, sweep +5, POC +5, plafonnés
    absorption: {
      ratioVolume: 1.5, // volume >= 1,5x la médiane (150 %, validé)
      ratioDeltaMin: 0.2, // |delta| / volume >= 20 %
      mecheMin: 0.3, // mèche >= 30 % de la plage
      progressionMax: 0.3,
      recentBougiesM5: 6, // 30 minutes
      points: 5,
    },
    sweep: { points: 5, recentBougiesM5: 6 },
    poc: { points: 5 },
    deltaFenetreBougies: 12,
    vetoBiais: 65, // flux estimé XM : veto seulement très fortement contraire
  },
  btc: {
    source: "Binance réel",
    poidsFluxMax: 25,
    imbalance: {
      ratio: 3.0, // 3 fois, lecture pro standard
      stacked: 3, // 3 niveaux consécutifs même côté
      celluleMinPctVolumeBougie: 0.02, // cellule >= 2 % du volume bougie
      observationSeulement: true, // aucun blocage, aucun point au départ
    },
    bigTradeNotableUsdt: 100000, // robot seulement, jamais le manuel
    deltaFenetreBougies: 12,
  },
  risque: {
    robotMaxUsd: 2.5, // risque prévu, marge sous plafond réel 3 USD (1er janvier 2027)
    robotReelMaxUsd: 3,
    manuelMaxUsd: 3,
    totalOuvertMaxUsd: 6,
    perteMax24hUsd: 6,
    capitalReferenceUsd: 100,
  },
};

export function texteParametresOrderFlow(symbole) {
  const p = PARAMETRES_ORDER_FLOW;
  if (symbole === "BTCUSD") {
    return `paramètres Order Flow synchronisés (Binance réel) : poids flux plafonné ${p.btc.poidsFluxMax}, imbalance ${p.btc.imbalance.ratio} fois, stacked ${p.btc.imbalance.stacked} en observation, big trades notables >= ${p.btc.bigTradeNotableUsdt.toLocaleString("fr-FR")} dollars pour le robot seulement, Volume Profile delta Value Area 70 % POC jaune VAH bleue VAL rouge ; confirmation seulement, jamais déclencheur seul`;
  }
  return `paramètres Order Flow synchronisés (estimé — XM) : poids flux plafonné ${p.or.poidsFluxMax}, absorption volume >= ${String(p.or.absorption.ratioVolume).replace(".", ",")} fois la médiane, delta >= 20 %, mèche >= 30 %, récent 30 min, bonus +5 confirmation, veto flux +/-${p.or.vetoBiais}, Volume Profile delta Value Area 70 % POC jaune VAH bleue VAL rouge ; confirmation seulement, jamais déclencheur seul`;
}
