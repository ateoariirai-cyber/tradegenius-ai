"use client";

// Séparation Or / BTC (étapes 1 à 5 du plan, 27 décembre 2026).
//
// Ce fournisseur vit dans app/dashboard-ia/layout.js : il reste monté
// quand on navigue entre l'écran commun (/dashboard-ia), l'écran Or
// (/dashboard-ia/or) et l'écran BTC (/dashboard-ia/btc). Les deux
// robots tournent donc en parallèle, chacun avec son cycle, son état,
// son journal et son anti-doublon, quel que soit l'écran affiché.
//
// Restent communs, volontairement : le capital (account_snapshots),
// les interrupteurs d'agents (agent_controls) dont le veto Risk
// Guardian, et le kill switch général (CLOSE_ALL). C'est le même
// compte : la limite de perte quotidienne Or+BTC et le veto restent
// au-dessus des deux robots.
//
// Étape 6 branchée le 2026-12-27 à la demande d'Ariirai : robot Or
// sur la stratégie AMD (accumulation/manipulation/distribution,
// sessions Londres et New York), robot BTC sur Tendance/Cassure/
// Retest. L'order flow reste une confirmation qui peut bloquer, et
// le veto Risk Guardian reste au-dessus des deux robots.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { supabase } from "../../lib/supabase";
import { fetchMarketPrice, fetchHistoricalData } from "../../lib/data-engine";
import { calculateAllIndicators } from "../../lib/indicators-engine";
import { evaluateBtcTrend, evaluateBtcPetitTrade } from "../../lib/btc-trend-strategy";
import { fetchXauPrice, fetchXauHistorical } from "../../lib/xau-data";
import { confirmationRetournementDailyOr, evaluateAmdGold, evaluateIctGoldPetitTrade, niveauxPdhPdl, tendanceDailyOr } from "../../lib/amd-strategy";
import { analyserOrderFlowProfile, fluxConfirmeSignal, confirmationOrderFlowRenforcee } from "../../lib/orderflow-profile";
import { checkRiskGuardianVeto } from "../../lib/risk-engine";
import { checkNews } from "../../lib/news-intelligence-agent";
import { chargerProxyOr, texteProxyOr } from "../../lib/paxg-proxy";
import { penalitePourSignal, textePenalite } from "../../lib/auto-correction";
import { detectLiquiditySweep } from "../../lib/liquidity-hunter";
import { analyzeVolumeSniper } from "../../lib/volume-intelligence-agent";
import { analyzeMultiTimeframe } from "../../lib/multi-timeframe-analyzer";
import { calculerVolumeProfileDeltaBtc } from "../../lib/volume-profile-parametres";
import { PARAMETRES_ORDER_FLOW, texteParametresOrderFlow } from "../../lib/orderflow-parametres";
import { construireFusionEquipe, appliquerFusionRapports } from "../../lib/fusion-agents";
import { chargerOrderFlowBtc } from "../../lib/btc-orderflow";
import { analyserPhasesAmdMultiTimeframes } from "../../lib/amd-phases-multitimeframe";
import { verdictHorsAnnonce, ligneMesureDecision, TEXTE_VOIX_UNIQUES_OR } from "../../lib/decision-roles";
import { tendanceExplicite, refusContreTendance } from "../../lib/tendance-explicite";
import { RISQUE_PREVU_ROBOT_MAX_USD, evaluerPlafondJournalier, ligneJournalFermeture } from "../../lib/plafonds-capital";

export const ROBOT_OR = "XAUUSD";
export const ROBOT_BTC = "BTCUSD";

// Interrupteur propre à chaque robot (lignes agent_controls déjà lues
// par l'ancien code, maintenant basculables à l'écran).
export const ROBOT_SWITCH = {
  XAUUSD: "gold_strategy_agent",
  BTCUSD: "btc_strategy_agent",
};

// ---------- Pause Or : suit l'ouverture réelle du marché ----------
// Fermé du vendredi 16h00 (heure de New York, soit 11h00 à Tahiti en hiver)
// au dimanche 18h05 (heure de New York), soit 13h05 à Tahiti en hiver et
// 12h05 en été (heure d'été US).
// L'heure de New York est lue avec le fuseau IANA, donc l'heure d'été est
// gérée automatiquement, sans changer le code deux fois par an.
export function isGoldMarketPaused(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const day = get("weekday"); // Fri, Sat, Sun...
  const minutes = Number(get("hour")) * 60 + Number(get("minute"));
  if (day === "Fri" && minutes >= 16 * 60) return true;
  if (day === "Sat") return true;
  if (day === "Sun" && minutes < 18 * 60 + 5) return true;
  // Pause quotidienne de l'Or (lun.–jeu.) : 16h55–18h05 heure de New York,
  // soit 11h55–13h05 à Tahiti en hiver. Elle suit aussi l'heure d'été US.
  if (["Mon", "Tue", "Wed", "Thu"].includes(day) && minutes >= 16 * 60 + 55 && minutes < 18 * 60 + 5) return true;
  return false;
}

// Heure de Polynésie d'une bougie, pour les rapports des agents.
function heureTahiti(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString("fr-FR", { timeZone: "Pacific/Tahiti", hour: "2-digit", minute: "2-digit" });
}

// Consensus annonce 9/9 (30 décembre 2026, validé par Ariirai) :
// pendant une annonce USD High, trade seulement si les 9 agents de
// l'équipe concernée s'accordent vraiment tous sur la même
// direction, depuis leurs lectures réelles du cycle, preuve nommée
// pour chacun. Sens deviné, recopié ou sans preuve = pas d'accord.
// Les agents de contrôle (risque, calendrier, trailing, validation)
// ne devinent pas la direction : ils donnent leur accord seulement
// si leur contrôle réel passe, et c'est dit comme tel. Un seul
// contraire ou neutre = blocage annonce maintenu, agent nommé.
function consensusAnnonce(votes, sensSignal, scorePct) {
  const mot = sensSignal === "BUY" ? "hausse" : "baisse";
  const bloqueurs = votes.filter((v) => v.sens !== sensSignal)
    .map((v) => `${v.nom} : ${v.sens === "BUY" ? "hausse" : v.sens === "SELL" ? "baisse" : "neutre/sans sens clair"} (${v.preuve})`);
  const scoreOk = scorePct != null && scorePct >= 85;
  if (!scoreOk) bloqueurs.push(`score renforcé ${scorePct == null ? "inconnu" : `${Math.round(scorePct)} %`} sous 85 % exigé pendant une annonce`);
  const detail = votes.map((v) => `${v.nom} ${v.sens === "BUY" ? "hausse" : v.sens === "SELL" ? "baisse" : "neutre"} [${v.preuve}]`).join(" ; ");
  return bloqueurs.length
    ? { ok: false, texte: `annonce : pas de consensus 9/9 ${mot} — bloque : ${bloqueurs.join(" ; ")}. Votes réels du cycle : ${detail}.` }
    : { ok: true, texte: `annonce : consensus 9/9 ${mot} (score renforcé ${Math.round(scorePct)} % ≥ 85 %) — votes réels du cycle : ${detail}.` };
}
function sensBougiesRecentes(candles) {
  const fermees = (candles || []).slice(-4);
  if (fermees.length < 2) return { sens: null, preuve: "bougies récentes insuffisantes" };
  const debut = Number(fermees[0].close), fin = Number(fermees[fermees.length - 1].close);
  if (!(debut > 0) || !(fin > 0) || fin === debut) return { sens: null, preuve: `clôtures récentes ${debut} → ${fin}, pas de sens net` };
  return { sens: fin > debut ? "BUY" : "SELL", preuve: `clôtures des ${fermees.length} dernières bougies du cycle ${debut} → ${fin}` };
}

// Vérité position (30 décembre 2026, correction demandée par
// Ariirai) : seul le battement frais de l'exécuteur dit si MT5 a
// vraiment une position du robot pour ce symbole. Un vieux signal
// EXECUTED sans résultat dans la mémoire ne prouve plus une
// position ouverte. Battement absent ou de plus de 60 s :
// position non vérifiable, aucune ligne inventée. Aucune
// fermeture ni aucun résultat n'est inventé en base.
function etatPositionMt5(signaux, symbol, battement) {
  const signalMemoire = (signaux || []).find((x) => x.status === "EXECUTED" && !x.closed_at) || null;
  const ageSec = battement?.cree_le
    ? Math.max(0, Math.round((Date.now() - new Date(battement.cree_le).getTime()) / 1000))
    : null;
  const brut = String(battement?.positions || "");
  const m = brut.match(new RegExp(`${symbol}:(\\d+)`));
  const nombre = m ? Number(m[1]) : null;
  const verifiable = ageSec != null && ageSec <= 60 && Number.isFinite(nombre);
  return { verifiable, ageSec, nombre: verifiable ? nombre : null, signalMemoire };
}

// Manuel en parallèle protégé (validé par Ariirai le 30 décembre
// 2026) : une position robot et une position manuelle peuvent
// coexister sur le même symbole, Or et BTC. Le battement frais dit
// combien de positions MT5 existent ; la mémoire dit lesquelles,
// étiquetées robot ou manuel. Jamais plus de positions affichées
// que le battement n'en confirme, aucune ligne inventée.
function positionsOuvertesGraphique(signaux, symbol, battement) {
  const etat = etatPositionMt5(signaux, symbol, battement);
  if (!etat.verifiable || etat.nombre === 0) return [];
  const ouverts = (signaux || [])
    .filter((x) => x.status === "EXECUTED" && !x.closed_at)
    .slice(0, etat.nombre);
  return ouverts.map((ouvert) => {
    const entree = Number(ouvert.prix_entree);
    const sl = Number(ouvert.stop_loss);
    const tp = Number(ouvert.take_profit);
    const manuel = String(ouvert.strategy || "").toUpperCase() === "MANUAL";
    return {
      id: ouvert.id,
      sens: ouvert.type_signal,
      strategie: ouvert.strategy || null,
      origine: manuel ? "manuel" : "robot",
      etiquette: manuel ? "manuel d'Ariirai" : "robot",
      entree: Number.isFinite(entree) && entree > 0 ? entree : null,
      sl: Number.isFinite(sl) && sl > 0 ? sl : null,
      tp: Number.isFinite(tp) && tp > 0 ? tp : null,
    };
  });
}

function positionOuverteGraphique(signaux, symbol, battement) {
  return positionsOuvertesGraphique(signaux, symbol, battement)[0] || null;
}

function positionRobotOuverte(signaux, symbol, battement) {
  const etat = etatPositionMt5(signaux, symbol, battement);
  const robot = (signaux || []).find((x) => x.status === "EXECUTED" && !x.closed_at
    && String(x.strategy || "").toUpperCase() !== "MANUAL") || null;
  return { ouverte: Boolean(robot && etat.verifiable && etat.nombre >= 1), robot, etat };
}

function rapportTrailing(signaux, prix, decimales, sensAutoriseDaily = null, symbol = "XAUUSD", battement = null) {
  const motDaily = sensAutoriseDaily === "SELL" ? "baissière" : sensAutoriseDaily === "BUY" ? "haussière" : null;
  const rappelDailyTrailing = sensAutoriseDaily
    ? ` Tendance daily ${motDaily} : sens principal ${sensAutoriseDaily} ; petit trade ICT contre seulement si exceptionnel (fusion daily + ICT).`
    : "";
  const etatMt5 = etatPositionMt5(signaux, symbol, battement);
  if (!etatMt5.verifiable) {
    return { status: "idle", report: `Position MT5 ${symbol} non vérifiable : battement exécuteur ${etatMt5.ageSec == null ? "absent" : `vieux de ${etatMt5.ageSec} s`}. Un ancien signal EXECUTED en mémoire ne prouve pas une position ouverte, rien n'est affirmé. Break-even prévu à 1R, trailing dès 1,3R sur le PC/MT5 ; le site ne déplace pas les stops. Observation seulement : décision inchangée.${rappelDailyTrailing}` };
  }
  if (etatMt5.nombre === 0) {
    return { status: "idle", report: `Aucune position MT5 ${symbol} : battement frais de l'exécuteur (il y a ${etatMt5.ageSec} s) rapporte ${symbol}:0. ${etatMt5.signalMemoire ? `L'ancien signal EXECUTED n°${etatMt5.signalMemoire.id} sans résultat en mémoire est ignoré pour l'affichage, sans inventer sa fermeture ni son résultat. ` : ""}Rien à gérer. Break-even prévu à 1R, trailing dès 1,3R sur le PC/MT5 ; le site ne déplace pas les stops. Observation seulement : décision inchangée.${rappelDailyTrailing}` };
  }
  const positionsMt5 = positionsOuvertesGraphique(signaux, symbol, battement);
  if (positionsMt5.length > 1) {
    const detail = positionsMt5.map((pos) => `${pos.etiquette} ${pos.sens || ""} signal ${pos.id}, entrée ${pos.entree != null ? pos.entree.toFixed(decimales) : "illisible"}, SL ${pos.sl != null ? pos.sl.toFixed(decimales) : "illisible"}${pos.tp != null ? `, TP ${pos.tp.toFixed(decimales)}` : ""}`).join(" ; ");
    return { status: "ok", report: `Positions MT5 ${symbol} en parallèle confirmées par battement frais (${etatMt5.nombre} position(s), il y a ${etatMt5.ageSec} s) : ${detail}. Risque ouvert total plafonné à ${PARAMETRES_ORDER_FLOW.risque.totalOuvertMaxUsd} USD (robot ${PARAMETRES_ORDER_FLOW.risque.robotMaxUsd} + manuel ${PARAMETRES_ORDER_FLOW.risque.manuelMaxUsd}), perte max ${PARAMETRES_ORDER_FLOW.risque.perteMax24hUsd} USD/24 h. Le site ne déplace pas les stops : stop suiveur PC/MT5, break-even 1R, trailing dès 1,3R. Observation seulement : décision inchangée.${rappelDailyTrailing}` };
  }
  const ouvert = etatMt5.signalMemoire;
  if (!ouvert) {
    return { status: "idle", report: `Position MT5 ${symbol} confirmée par battement frais (${etatMt5.nombre} position(s), il y a ${etatMt5.ageSec} s), mais détails entrée/stop absents de la mémoire : progression non calculable, aucune ligne inventée. Le site ne déplace pas les stops. Observation seulement : décision inchangée.${rappelDailyTrailing}` };
  }
  const entree = Number(ouvert.prix_entree), sl = Number(ouvert.stop_loss), tp = Number(ouvert.take_profit);
  const sens = ouvert.type_signal;
  if (!(prix > 0) || ![entree, sl].every((x) => Number.isFinite(x) && x > 0) || entree === sl) {
    return { status: "idle", report: `Position MT5 ${symbol} ${sens} confirmée par battement frais (${etatMt5.nombre} position(s), signal mémoire ${ouvert.id}) : entrée/stop illisibles dans la mémoire, progression non calculable, rien d'inventé. Observation seulement : décision inchangée.${rappelDailyTrailing}` };
  }
  const risque = Math.abs(entree - sl);
  const progressionR = ((sens === "BUY" ? prix - entree : entree - prix) / risque);
  const be = sens === "BUY" ? entree + risque : entree - risque;
  const trailing = sens === "BUY" ? entree + 1.3 * risque : entree - 1.3 * risque;
  const etat = progressionR >= 1.3
    ? "zone trailing atteinte (≥ 1,3R)"
    : progressionR >= 1
      ? "break-even atteint (≥ 1R), trailing pas encore"
      : "avant break-even (< 1R)";
  return {
    status: progressionR >= 1 ? "ok" : "idle",
    report: `Position MT5 ${symbol} ${sens} ${String(ouvert.strategy || "").toUpperCase() === "MANUAL" ? "manuelle d'Ariirai" : "robot"} confirmée par battement frais (${etatMt5.nombre} position(s), il y a ${etatMt5.ageSec} s, signal mémoire ${ouvert.id}, ${ouvert.strategy || "stratégie inconnue"}) : entrée ${entree.toFixed(decimales)}, SL ${sl.toFixed(decimales)}${Number.isFinite(tp) && tp > 0 ? `, TP ${tp.toFixed(decimales)}` : ""}, prix ${prix.toFixed(decimales)}, progression ${progressionR.toFixed(2)}R — ${etat} (break-even à ${be.toFixed(decimales)}, trailing dès ${trailing.toFixed(decimales)}).${sensAutoriseDaily && sens !== sensAutoriseDaily ? ` ⚠️ Position MT5 déjà ouverte contraire à la tendance daily ${motDaily} actuelle (${sensAutoriseDaily} seulement) : gestion de la position existante seulement, aucun nouveau trade ${sens}.` : ""} Le site ne déplace pas les stops : position_manager.py PC/MT5. Observation seulement : décision inchangée.${rappelDailyTrailing}`,
  };
}

// Confirmation de structure M15 (Or uniquement, validée par
// Ariirai le 29 décembre 2026) : avant une entrée M5, on regarde
// si la structure M15 vient de casser dans le même sens que le
// signal AMD/ICT déjà existant. Définition simple et honnête :
// swing M15 fractal (plus haut/bas que les 2 bougies de chaque
// côté), puis cassure en CLÔTURE M15 au-delà du dernier swing
// confirmé, sur une des 4 dernières bougies M15 fermées (1 h),
// avec la clôture précédente encore de l'autre côté du niveau
// (vraie cassure récente, pas un prix déjà au-delà depuis
// longtemps). Dans le sens : +5 points, plafonnés par l'appelant
// au score max de la stratégie, comme l'order flow. Contraire :
// dit en clair, aucun nouveau blocage. Jamais un déclencheur
// seul : sans signal AMD/ICT, cette fonction n'est pas appelée.
// On observe dans le journal ; durcir plus tard seulement si les
// trades contre le M15 perdent, décision à prendre avec Ariirai.
function confirmationStructureM15(candlesM15, signal) {
  if (signal !== "BUY" && signal !== "SELL") return { points: 0, texte: "" };
  const bougies = (candlesM15 || []).filter((c) => {
    if (!c || c.closed === false) return false;
    const [open, high, low, close] = [c.open, c.high, c.low, c.close].map(Number);
    return [open, high, low, close].every((x) => Number.isFinite(x) && x > 0)
      && high >= Math.max(open, close, low)
      && low <= Math.min(open, close, high);
  }).slice(-40);
  if (bougies.length < 15) {
    return { points: 0, texte: "structure M15 : données insuffisantes pour classer la structure (moins de 15 bougies M15 fermées valides), pas de renfort, rien d'inventé" };
  }
  const estSwingHaut = (j) => j >= 2 && j <= bougies.length - 3
    && [j - 2, j - 1, j + 1, j + 2].every((k) => Number(bougies[j].high) > Number(bougies[k].high));
  const estSwingBas = (j) => j >= 2 && j <= bougies.length - 3
    && [j - 2, j - 1, j + 1, j + 2].every((k) => Number(bougies[j].low) < Number(bougies[k].low));
  // Dernière cassure récente, quel que soit son sens : c'est elle
  // qui dit si le M15 confirme ou contredit le signal M5.
  let cassure = null;
  for (let i = Math.max(1, bougies.length - 4); i < bougies.length; i++) {
    const close = Number(bougies[i].close);
    const closePrecedente = Number(bougies[i - 1].close);
    let swingHaut = null;
    let swingBas = null;
    for (let j = i - 3; j >= 2; j--) {
      if (swingHaut == null && estSwingHaut(j)) swingHaut = Number(bougies[j].high);
      if (swingBas == null && estSwingBas(j)) swingBas = Number(bougies[j].low);
      if (swingHaut != null && swingBas != null) break;
    }
    if (swingHaut != null && closePrecedente <= swingHaut && close > swingHaut) {
      cassure = { sens: "BUY", niveau: swingHaut, bougie: bougies[i] };
    } else if (swingBas != null && closePrecedente >= swingBas && close < swingBas) {
      cassure = { sens: "SELL", niveau: swingBas, bougie: bougies[i] };
    }
  }
  if (!cassure) {
    return { points: 0, texte: `structure M15 : aucune cassure récente en clôture M15 du dernier swing confirmé (4 dernières bougies), pas de renfort pour le ${signal}, pas de blocage ajouté` };
  }
  const heure = heureTahiti(cassure.bougie?.time);
  const detail = `cassure ${cassure.sens === "BUY" ? "haussière" : "baissière"} récente en clôture M15 ${cassure.sens === "BUY" ? "au-dessus du dernier swing haut" : "en dessous du dernier swing bas"} ${cassure.niveau.toFixed(2)}${heure ? ` (bougie ${heure} Polynésie)` : ""}`;
  if (cassure.sens === signal) {
    return { points: 5, texte: `confirmation structure M15 : ${detail}, dans le sens du ${signal} (+5)` };
  }
  return { points: 0, texte: `structure M15 contraire : ${detail}, contre le ${signal} (signalé, pas de blocage ajouté)` };
}

// Repérage H1 order blocks + FVG (Or uniquement, validé par
// Ariirai le 29 décembre 2026) : les zones H1 sont des REPÈRES
// forts (direction et endroit), pas une entrée directe — elles
// sont larges et un stop au-delà dépasserait vite le risque
// maximum de 3 USD. Définitions honnêtes, sur bougies 1h fermées
// déjà lues (200 par cycle) :
// - FVG H1 : vrai trou entre les mèches de 3 bougies (BUY : bas
//   de la 3e > haut de la 1re ; SELL inverse), avec taille
//   minimale de 0,1 x ATR H1 pour écarter les trous minuscules
//   (le FVG M5, lui, n'a pas de taille minimale). Zone = le trou.
//   Mitigée/comblée si une bougie H1 suivante a traversé toute
//   la zone (BUY : bas <= bas de zone ; SELL : haut >= haut).
// - Order block H1 : bougie de displacement/cassure H1 (corps
//   >= 0,5 x ATR H1 et clôture au-delà de l'extrême des 10
//   bougies précédentes), zone = haut/bas complet de la dernière
//   bougie de sens opposé dans les 5 bougies avant la cassure.
//   Mitigée si une clôture H1 suivante passe au-delà du côté
//   lointain de la zone (BUY : clôture < bas ; SELL : > haut).
// Fenêtre : 120 dernières bougies H1 fermées, zones de 72 h max.
// Confirmation : signal AMD/ICT M5 existant dont le prix
// d'entrée est dans (ou touche) une zone H1 du même sens non
// mitigée = +5 points plafonnés au score max de la stratégie,
// comme la structure M15 et l'order flow. Zone contraire touchée
// ou aucune zone : dit en clair, aucun nouveau blocage. Jamais
// un déclencheur seul : sans signal AMD/ICT, seul l'affichage
// des zones dans Market Intel a lieu. Observation d'abord, on
// durcira seulement si le journal le justifie, avec Ariirai.
function reperageZonesH1(candles1h, prix, atrH1, sensAutorise = null) {
  const bougies = (candles1h || []).filter((c) => {
    if (!c || c.closed === false) return false;
    const [open, high, low, close] = [c.open, c.high, c.low, c.close].map(Number);
    return [open, high, low, close].every((x) => Number.isFinite(x) && x > 0)
      && high >= Math.max(open, close, low)
      && low <= Math.min(open, close, high);
  }).slice(-120);
  const atr = Number(atrH1);
  if (bougies.length < 30 || !(atr > 0) || !(prix > 0)) {
    return { zones: [], texte: "Zones H1 : données insuffisantes pour repérer order blocks/FVG H1 (moins de 30 bougies 1h fermées valides ou ATR H1 illisible), rien d'inventé" };
  }
  const seuilFvg = 0.1 * atr;
  const zones = [];
  const ajouter = (type, sens, bas, haut, index) => {
    if (!(haut > bas)) return;
    if (zones.some((z) => z.type === type && z.sens === sens && Math.abs(z.bas - bas) < 0.01 && Math.abs(z.haut - haut) < 0.01)) return;
    let mitigee = false;
    for (let j = index + 1; j < bougies.length; j++) {
      const c = bougies[j];
      if (type === "FVG") {
        if (sens === "BUY" ? Number(c.low) <= bas : Number(c.high) >= haut) { mitigee = true; break; }
      } else if (sens === "BUY" ? Number(c.close) < bas : Number(c.close) > haut) { mitigee = true; break; }
    }
    zones.push({
      type, sens, bas, haut, mitigee,
      ageHeures: bougies.length - 1 - index,
      heure: heureTahiti(bougies[index]?.time),
      distance: prix < bas ? bas - prix : prix > haut ? prix - haut : 0,
    });
  };
  for (let i = 2; i < bougies.length; i++) {
    const a = bougies[i - 2], c = bougies[i];
    if (Number(c.low) > Number(a.high) && Number(c.low) - Number(a.high) >= seuilFvg) {
      ajouter("FVG", "BUY", Number(a.high), Number(c.low), i);
    } else if (Number(c.high) < Number(a.low) && Number(a.low) - Number(c.high) >= seuilFvg) {
      ajouter("FVG", "SELL", Number(c.high), Number(a.low), i);
    }
  }
  for (let i = 10; i < bougies.length; i++) {
    const c = bougies[i];
    const corps = Math.abs(Number(c.close) - Number(c.open));
    if (corps < 0.5 * atr) continue;
    const precedentes = bougies.slice(i - 10, i);
    const sens = Number(c.close) > Math.max(...precedentes.map((x) => Number(x.high)))
      ? "BUY"
      : Number(c.close) < Math.min(...precedentes.map((x) => Number(x.low))) ? "SELL" : null;
    if (!sens) continue;
    for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
      const o = bougies[j];
      const opposee = sens === "BUY" ? Number(o.close) < Number(o.open) : Number(o.close) > Number(o.open);
      if (opposee) { ajouter("OB", sens, Number(o.low), Number(o.high), j); break; }
    }
  }
  // Repères frais automatiques (30 décembre 2026, demande
  // d'Ariirai) : à chaque cycle les nouveaux FVG/order blocks
  // H1 passent devant ; les anciennes zones mitigées sont en
  // retrait et masquées de l'affichage si des fraîches existent.
  // Sens retenu par la tendance daily (30 décembre 2026) : les
  // zones H1 fraîches du sens autorisé passent devant.
  const recentes = zones.filter((z) => z.ageHeures <= 72)
    .sort((x, y) => Number(x.mitigee) - Number(y.mitigee)
      || Number(sensAutorise && x.sens !== sensAutorise) - Number(sensAutorise && y.sens !== sensAutorise)
      || x.distance - y.distance || x.ageHeures - y.ageHeures);
  const fraiches = recentes.filter((z) => !z.mitigee);
  const zonesAffichage = fraiches.length ? fraiches.slice(0, 3) : recentes.slice(0, 3);
  if (!recentes.length) {
    return { zones: [], texte: `Zones H1 : aucun order block ni FVG H1 repéré sur 72 h (FVG ≥ ${seuilFvg.toFixed(2)}, soit 0,1 x ATR H1 ${atr.toFixed(2)}), rien d'inventé` };
  }
  const decrire = (z) => `${z.type === "OB" ? "order block" : "FVG"} H1 ${z.sens} ${z.bas.toFixed(2)}–${z.haut.toFixed(2)}, il y a ${z.ageHeures} h${z.heure ? ` (${z.heure} Polynésie)` : ""}, ${z.mitigee ? "mitigée" : "non mitigée"}, ${z.distance === 0 ? "prix dedans" : `distance ${z.distance.toFixed(2)}`}${sensAutorise ? (z.sens === sensAutorise ? ", dans le sens de la tendance daily" : ", contraire à la tendance daily, repère seulement, non tradé") : ""}`;
  return {
    zones: recentes,
    zonesAffichage,
    texte: `Zones H1 fraîches d'abord, repères mis à jour à chaque cycle (daily décide, H1 repère, M15 prépare, M5 exécute ; sens retenu par le daily : ${sensAutorise ? `${sensAutorise} seulement` : "neutre, aucun sens imposé"} ; pas entrée directe ; FVG ≥ ${seuilFvg.toFixed(2)} = 0,1 x ATR H1) : ${zonesAffichage.map(decrire).join(" ; ")}${fraiches.length && recentes.length > fraiches.length ? ` ; ${recentes.length - fraiches.length} ancienne(s) zone(s) mitigée(s) en retrait` : ""}`,
  };
}

// Suivi du retracement FVG en direct (30 décembre 2026, validé
// par Ariirai pour l'Or ET le BTC) : à chaque cycle, le nouveau
// FVG frais passe devant les anciens mitigés et son état est dit
// en clair (nouveau repéré, retracement en cours vers les 50 %,
// 50 % atteint rejet pas encore confirmé, rejet confirmé, cassé
// setup invalidé), avec âge et heure de Polynésie. Un ancien
// FVG mitigé/cassé est dit non fiable, jamais utilisé comme
// frais. AFFICHAGE/JOURNAL seulement : aucun nouveau déclencheur
// seul, la validation reste celle des stratégies existantes
// (Or H1/M15 aux 50 % avec rejet, BTC petit trade M15 idem).
function suiviRetracementFvg({ listes, execCandles, price, sensPrefere = null, decimales = 2, etiquette, h1Seul = false }) {
  const fmt = (x) => Number(x).toFixed(decimales);
  const valides = (candles) => (candles || []).filter((c) => c && c.closed !== false
    && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x)) && Number(x) > 0));
  const exec = valides(execCandles).slice(-12);
  const derniereExec = exec[exec.length - 1] || null;
  const zones = [];
  for (const { timeframe, candles, fenetre, ageMax, minutes } of listes) {
    const bougies = valides(candles).slice(-fenetre);
    if (bougies.length < 15) continue;
    const ranges = bougies.slice(-14).map((c) => Number(c.high) - Number(c.low));
    const atrApprox = ranges.reduce((s, x) => s + x, 0) / Math.max(ranges.length, 1);
    if (!(atrApprox > 0)) continue;
    for (let i = 2; i < bougies.length; i++) {
      const a = bougies[i - 2], c = bougies[i];
      let sens = null, bas = null, haut = null;
      if (Number(c.low) > Number(a.high) && Number(c.low) - Number(a.high) >= 0.1 * atrApprox) {
        sens = "BUY"; bas = Number(a.high); haut = Number(c.low);
      } else if (Number(c.high) < Number(a.low) && Number(a.low) - Number(c.high) >= 0.1 * atrApprox) {
        sens = "SELL"; bas = Number(c.high); haut = Number(a.low);
      }
      if (!sens) continue;
      if (zones.some((z) => z.timeframe === timeframe && z.sens === sens
        && Math.abs(z.bas - bas) < 0.01 && Math.abs(z.haut - haut) < 0.01)) continue;
      let mitigee = false;
      for (let j = i + 1; j < bougies.length; j++) {
        if (sens === "BUY" ? Number(bougies[j].low) <= bas : Number(bougies[j].high) >= haut) { mitigee = true; break; }
      }
      const age = bougies.length - 1 - i;
      if (age <= ageMax) {
        zones.push({ timeframe, sens, bas, haut, mitigee, age, minutes,
          heure: heureTahiti(bougies[i]?.time), milieu: (bas + haut) / 2 });
      }
    }
  }
  if (!zones.length || !(price > 0)) {
    return { texte: `Suivi FVG ${etiquette} : aucun FVG frais repéré ce cycle, rien d'inventé (validation seulement dans la stratégie existante, jamais déclencheur seul).`, zone: null, etat: "aucun" };
  }
  // Validation H1 seule Or (30 décembre 2026, décision
  // d'Ariirai, Or uniquement) : seul un FVG H1 frais valide
  // l'ouverture préparée ; le M15 prépare les points d'entrée
  // et la structure, il ne valide plus seul. FVG M15 frais
  // sans FVG H1 frais = dit en clair, pas de validation.
  let zonesUtiles = zones;
  if (h1Seul) {
    const tri = (liste) => [...liste].sort((x, y) => Number(sensPrefere && x.sens !== sensPrefere) - Number(sensPrefere && y.sens !== sensPrefere) || x.age * x.minutes - y.age * y.minutes);
    const h1Frais = tri(zones.filter((x) => x.timeframe === "H1" && !x.mitigee));
    const m15Frais = tri(zones.filter((x) => x.timeframe === "M15" && !x.mitigee));
    if (!h1Frais.length && m15Frais.length) {
      const m = m15Frais[0];
      return { zone: null, etat: "m15-seulement", texte: `Suivi FVG ${etiquette} : validation H1 seule Or, FVG M15 ${m.sens} ${fmt(m.bas)}–${fmt(m.haut)} (50 % à ${fmt(m.milieu)}) frais mais M15 seulement, en attente validation H1 : le M15 prépare, il ne valide plus seul l'ouverture préparée, pas d'ouverture préparée validée.` };
    }
    zonesUtiles = zones.filter((x) => x.timeframe === "H1");
    if (!zonesUtiles.length) {
      return { zone: null, etat: "aucun", texte: `Suivi FVG ${etiquette} : validation H1 seule Or, aucun FVG H1 repéré ce cycle, en attente validation H1, rien d'inventé.` };
    }
  }
  // Frais d'abord, sens préféré d'abord, plus récent d'abord.
  const triees = [...zonesUtiles].sort((x, y) => Number(x.mitigee) - Number(y.mitigee)
    || Number(sensPrefere && x.sens !== sensPrefere) - Number(sensPrefere && y.sens !== sensPrefere)
    || x.age * x.minutes - y.age * y.minutes);
  const z = triees[0];
  const anciensMitigues = zonesUtiles.filter((x) => x.mitigee && x !== z).length;
  const ageTexte = z.age === 0 ? "à l'instant" : `il y a ${z.age} bougie(s) ${z.timeframe} (environ ${z.age * z.minutes} min)`;
  const base = `FVG ${z.timeframe} ${z.sens} ${fmt(z.bas)}–${fmt(z.haut)}, 50 % à ${fmt(z.milieu)}, formé ${ageTexte}${z.heure ? ` (${z.heure} Polynésie)` : ""}, prix ${fmt(price)}`;
  const retrait = anciensMitigues ? ` ; ${anciensMitigues} ancien(s) FVG mitigé(s)/cassé(s) en retrait, non fiable(s), jamais utilisé(s) comme frais` : "";
  if (z.mitigee) {
    return { zone: z, etat: "casse", texte: `Suivi FVG ${etiquette} : aucun FVG frais, le plus récent est cassé/mitigué, non fiable : ${base}. FVG cassé, setup invalidé, pas de trade sur cet ancien FVG${retrait}.` };
  }
  const casseExec = exec.some((c) => z.sens === "BUY" ? Number(c.close) < z.bas : Number(c.close) > z.haut);
  if (casseExec) {
    return { zone: z, etat: "casse", texte: `Suivi FVG ${etiquette} : ${base} : FVG cassé, setup invalidé (clôture récente au-delà du côté lointain), pas de trade${retrait}.` };
  }
  const atteint50 = z.sens === "BUY"
    ? price <= z.milieu || exec.some((c) => Number(c.low) <= z.milieu)
    : price >= z.milieu || exec.some((c) => Number(c.high) >= z.milieu);
  const nouveau = z.age <= 2 ? "nouveau FVG repéré, " : "";
  if (!atteint50) {
    const distance = Math.abs(price - z.milieu);
    return { zone: z, etat: "retracement", texte: `Suivi FVG ${etiquette} : ${nouveau}${base} : retracement en cours vers les 50 % (niveau ${fmt(z.milieu)}, prix ${fmt(price)}, distance ${fmt(distance)}), rejet pas encore confirmé, pas de trade sur le FVG seul${retrait}.` };
  }
  const rejet = derniereExec && (z.sens === "BUY"
    ? price >= z.milieu && Number(derniereExec.close) >= z.milieu
    : price <= z.milieu && Number(derniereExec.close) <= z.milieu);
  if (!rejet) {
    return { zone: z, etat: "50-sans-rejet", texte: `Suivi FVG ${etiquette} : ${nouveau}${base} : 50 % atteint, rejet pas encore confirmé (prix pas revenu du bon côté du milieu), pas de trade${retrait}.` };
  }
  return { zone: z, etat: "rejet", texte: `Suivi FVG ${etiquette} : ${nouveau}${base} : rejet confirmé aux 50 % dans le sens ${z.sens} (validation seulement dans la stratégie existante, jamais déclencheur seul)${retrait}.` };
}


// Suivi order block en formation + préparation d'ouverture
// confirmée en M5 (30 décembre 2026, validé par Ariirai, Or ET
// BTC) : les agents voient d'avance le nouveau FVG valide puis
// le nouvel order block qui se forme, se basent d'avance sur la
// stratégie et préparent l'ouverture ; l'ouverture ne part que
// si la confirmation M5 réelle est là ET que toutes les
// validations existantes passent. Préparation = affichage,
// jamais un déclencheur seul.
function suiviOrderBlockFormation({ listes, execCandles, price, sensPrefere = null, decimales = 2, etiquette, h1Seul = false }) {
  const fmt = (x) => Number(x).toFixed(decimales);
  const valides = (candles) => (candles || []).filter((c) => c && c.closed !== false
    && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x)) && Number(x) > 0));
  const exec = valides(execCandles).slice(-12);
  const derniereExec = exec[exec.length - 1] || null;
  const zones = [];
  for (const { timeframe, candles, fenetre, ageMax, minutes } of listes) {
    const bougies = valides(candles).slice(-fenetre);
    if (bougies.length < 15) continue;
    const ranges = bougies.slice(-14).map((c) => Number(c.high) - Number(c.low));
    const atrApprox = ranges.reduce((s2, x) => s2 + x, 0) / Math.max(ranges.length, 1);
    if (!(atrApprox > 0)) continue;
    for (let i = 10; i < bougies.length; i++) {
      const c = bougies[i];
      if (Math.abs(Number(c.close) - Number(c.open)) < 0.5 * atrApprox) continue;
      const precedentes = bougies.slice(i - 10, i);
      const sens = Number(c.close) > Math.max(...precedentes.map((x) => Number(x.high))) ? "BUY"
        : Number(c.close) < Math.min(...precedentes.map((x) => Number(x.low))) ? "SELL" : null;
      if (!sens) continue;
      for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
        const o = bougies[j];
        const opposee = sens === "BUY" ? Number(o.close) < Number(o.open) : Number(o.close) > Number(o.open);
        if (!opposee) continue;
        const bas = Number(o.low), haut = Number(o.high);
        if (!(haut > bas)) break;
        if (zones.some((z) => z.timeframe === timeframe && z.sens === sens
          && Math.abs(z.bas - bas) < 0.01 && Math.abs(z.haut - haut) < 0.01)) break;
        let mitigee = false;
        for (let k = i + 1; k < bougies.length; k++) {
          if (sens === "BUY" ? Number(bougies[k].close) < bas : Number(bougies[k].close) > haut) { mitigee = true; break; }
        }
        const age = bougies.length - 1 - j;
        const ageDisplacement = bougies.length - 1 - i;
        if (age <= ageMax) zones.push({ timeframe, sens, bas, haut, milieu: (bas + haut) / 2, mitigee, age, ageDisplacement, minutes, heure: heureTahiti(o?.time) });
        break;
      }
    }
  }
  if (!zones.length || !(price > 0)) {
    return { texte: `Suivi order block ${etiquette} : aucun order block frais repéré ce cycle, rien d'inventé.`, zone: null, etat: "aucun" };
  }
  // Validation H1 seule Or (voir suivi FVG ci-dessus) : seul
  // un order block H1 frais valide l'ouverture préparée.
  let zonesUtiles = zones;
  if (h1Seul) {
    const tri = (liste) => [...liste].sort((x, y) => Number(sensPrefere && x.sens !== sensPrefere) - Number(sensPrefere && y.sens !== sensPrefere) || x.age * x.minutes - y.age * y.minutes);
    const h1Frais = tri(zones.filter((x) => x.timeframe === "H1" && !x.mitigee));
    const m15Frais = tri(zones.filter((x) => x.timeframe === "M15" && !x.mitigee));
    if (!h1Frais.length && m15Frais.length) {
      const m = m15Frais[0];
      return { zone: null, etat: "m15-seulement", texte: `Suivi order block ${etiquette} : validation H1 seule Or, order block M15 ${m.sens} ${fmt(m.bas)}–${fmt(m.haut)} (50 % à ${fmt(m.milieu)}) frais mais M15 seulement, en attente validation H1 : le M15 prépare, il ne valide plus seul l'ouverture préparée, pas d'ouverture préparée validée.` };
    }
    zonesUtiles = zones.filter((x) => x.timeframe === "H1");
    if (!zonesUtiles.length) {
      return { zone: null, etat: "aucun", texte: `Suivi order block ${etiquette} : validation H1 seule Or, aucun order block H1 repéré ce cycle, en attente validation H1, rien d'inventé.` };
    }
  }
  const triees = [...zonesUtiles].sort((x, y) => Number(x.mitigee) - Number(y.mitigee)
    || Number(sensPrefere && x.sens !== sensPrefere) - Number(sensPrefere && y.sens !== sensPrefere)
    || x.age * x.minutes - y.age * y.minutes);
  const z = triees[0];
  const anciens = zonesUtiles.filter((x) => x.mitigee && x !== z).length;
  const retrait = anciens ? ` ; ${anciens} ancien(s) order block(s) mitigé(s)/cassé(s) en retrait, non fiable(s)` : "";
  const ageTexte = z.age === 0 ? "à l'instant" : `il y a ${z.age} bougie(s) ${z.timeframe} (environ ${z.age * z.minutes} min)`;
  const base = `order block ${z.timeframe} ${z.sens} ${fmt(z.bas)}–${fmt(z.haut)}, 50 % à ${fmt(z.milieu)}, formé ${ageTexte}${z.heure ? ` (${z.heure} Polynésie)` : ""}, prix ${fmt(price)}`;
  if (z.mitigee) {
    return { zone: z, etat: "casse", texte: `Suivi order block ${etiquette} : aucun order block frais, le plus récent est cassé/mitigué, non fiable : ${base}. Pas d'ouverture sur cet ancien order block${retrait}.` };
  }
  const casseExec = exec.some((c) => z.sens === "BUY" ? Number(c.close) < z.bas : Number(c.close) > z.haut);
  if (casseExec) {
    return { zone: z, etat: "casse", texte: `Suivi order block ${etiquette} : ${base} : order block cassé/mitigué, non fiable (clôture récente au-delà du côté lointain), pas d'ouverture${retrait}.` };
  }
  const touche = exec.some((c) => Number(c.low) <= z.haut && Number(c.high) >= z.bas)
    || (price >= z.bas && price <= z.haut);
  const rejet = touche && derniereExec && (z.sens === "BUY"
    ? price > z.haut && Number(derniereExec.close) > z.haut
    : price < z.bas && Number(derniereExec.close) < z.bas);
  if (rejet) {
    return { zone: z, etat: "rejet", texte: `Suivi order block ${etiquette} : ${base} : rejet confirmé sur l'order block dans le sens ${z.sens} (validation seulement dans la stratégie existante)${retrait}.` };
  }
  if (z.ageDisplacement <= 2) {
    return { zone: z, etat: "formation", texte: `Suivi order block ${etiquette} : order block en formation, ${base} : displacement ${z.sens} tout récent, les agents se basent d'avance sur la stratégie, pas encore d'ouverture${retrait}.` };
  }
  const distance = price < z.bas ? z.bas - price : price > z.haut ? price - z.haut : 0;
  if (distance > 0) {
    return { zone: z, etat: "retracement", texte: `Suivi order block ${etiquette} : order block confirmé, ${base} : prix en retracement vers l'order block (distance ${fmt(distance)}), rejet pas encore confirmé${retrait}.` };
  }
  return { zone: z, etat: "confirme", texte: `Suivi order block ${etiquette} : order block confirmé, ${base} : prix dans la zone, rejet pas encore confirmé${retrait}.` };
}

// Confirmation M5 précise (30 décembre 2026, précisée par
// Ariirai, Or ET BTC) : le M5 ne décide rien, c'est juste le
// point d'entrée ; le sens vient de la stratégie (daily/H4,
// FVG et order block alignés). Étapes : 1) une mèche M5 touche
// les 50 % du FVG suivi ou les 50 % de l'order block suivi,
// sans clôture du corps au-delà contre le sens ; 2) la
// deuxième bougie M5 fermée confirme en continuation dans le
// sens (corps dans le sens, clôture revenue du bon côté des
// 50 %). Alors seulement l'ouverture peut partir, si toutes
// les validations existantes passent. Une seule bougie =
// « en attente deuxième bougie ». Corps qui clôture au-delà
// des 50 % contre le sens = setup invalidé, pas d'ouverture.
function confirmationM5(candlesM5, sens, decimales = 2, preparation = null) {
  const fmt = (x) => Number(x).toFixed(decimales);
  const bougies = (candlesM5 || []).filter((c) => c && c.closed !== false
    && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x)) && Number(x) > 0)).slice(-20);
  if (bougies.length < 2 || (sens !== "BUY" && sens !== "SELL") || !preparation?.prete) {
    return { ok: false, etat: "absente", texte: "Confirmation M5 (point d'entrée seulement, le M5 ne décide pas du sens) : pas d'ouverture préparée alignée ou bougies M5 fermées insuffisantes, rien d'inventé" };
  }
  const niveaux = [
    { nom: "50 % du FVG suivi", niveau: preparation.fvgMilieu },
    { nom: "50 % de l'order block suivi", niveau: preparation.obMilieu },
  ].filter((n) => Number.isFinite(Number(n.niveau)) && Number(n.niveau) > 0);
  const bonCote = (valeur, niveau) => sens === "BUY" ? valeur >= niveau : valeur <= niveau;
  const heureDe = (c) => heureTahiti(c?.time) ? ` (${heureTahiti(c.time)} Polynésie)` : "";
  // Dernière mèche M5 récente qui touche un des deux niveaux
  // des 50 % en venant du bon côté.
  let touche = null;
  for (let i = bougies.length - 1; i >= Math.max(0, bougies.length - 12) && !touche; i--) {
    const c = bougies[i];
    for (const n of niveaux) {
      const meche = sens === "BUY"
        ? Number(c.low) <= n.niveau && bonCote(Number(c.open), n.niveau)
        : Number(c.high) >= n.niveau && bonCote(Number(c.open), n.niveau);
      if (meche) { touche = { index: i, bougie: c, ...n }; break; }
    }
  }
  if (!touche) {
    return { ok: false, etat: "attente-meche", texte: `Confirmation M5 (point d'entrée seulement) : en attente d'une mèche M5 aux ${niveaux.map((n) => `${n.nom} (${fmt(n.niveau)})`).join(" ou aux ")}, pas d'ouverture` };
  }
  const niveau = touche.niveau;
  // Corps qui clôture au-delà des 50 % contre le sens, sur la
  // bougie de la mèche ou après : setup invalidé.
  for (let i = touche.index; i < bougies.length; i++) {
    if (!bonCote(Number(bougies[i].close), niveau)) {
      return { ok: false, etat: "invalide", texte: `Confirmation M5 : corps M5 clôturé au-delà des ${touche.nom} (${fmt(niveau)}, clôture ${fmt(bougies[i].close)}${heureDe(bougies[i])}) contre le sens ${sens} : setup invalidé, pas d'ouverture` };
    }
  }
  const mecheTexte = `mèche M5 aux ${touche.nom} (${fmt(niveau)})${heureDe(touche.bougie)}, sans clôture du corps au-delà`;
  if (touche.index === bougies.length - 1) {
    return { ok: false, etat: "attente-deuxieme", texte: `Confirmation M5 (point d'entrée seulement) : ${mecheTexte} ; en attente deuxième bougie M5 de confirmation en continuation ${sens}, pas d'ouverture sur une seule bougie` };
  }
  const deuxieme = bougies[touche.index + 1];
  const corpsDeuxieme = Number(deuxieme.close) - Number(deuxieme.open);
  const continuation = (sens === "BUY" ? corpsDeuxieme > 0 && Number(deuxieme.close) >= Number(touche.bougie.close)
    : corpsDeuxieme < 0 && Number(deuxieme.close) <= Number(touche.bougie.close))
    && bonCote(Number(deuxieme.close), niveau);
  if (!continuation) {
    return { ok: false, etat: "attente-deuxieme", texte: `Confirmation M5 (point d'entrée seulement) : ${mecheTexte} ; deuxième bougie M5${heureDe(deuxieme)} pas en continuation ${sens} (clôture ${fmt(deuxieme.close)}), en attente d'une nouvelle mèche aux 50 % puis deuxième bougie, pas d'ouverture` };
  }
  return { ok: true, etat: "confirmee", texte: `Confirmation M5 (point d'entrée seulement, sens décidé par la stratégie) : ${mecheTexte}, puis deuxième bougie M5 fermée${heureDe(deuxieme)} en continuation ${sens}, clôture ${fmt(deuxieme.close)} revenue du bon côté des 50 %` };
}

// Liquidité H1 Or (30 décembre 2026, décision d'Ariirai, Or
// uniquement) : prise de liquidité H1 réelle = mèche H1 qui
// balaye le PDH/PDL ou l'extrême des 20 bougies H1 précédentes
// puis clôture revenue dedans. Balayage du haut + retour =
// liquidité vendeuse prise, sens SELL ; balayage du bas +
// retour = sens BUY. Récent seulement (24 dernières H1
// fermées), niveau, pénétration, âge et heure de Polynésie
// nommés, jamais inventé. Elle doit être alignée avec le sens
// de l'ouverture préparée Or, sinon raison nommée.
function liquiditeH1Or(candles1h, veille) {
  const bougies = (candles1h || []).filter((c) => c && c.closed !== false
    && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x)) && Number(x) > 0));
  const candidats = [];
  for (let i = Math.max(20, bougies.length - 24); i < bougies.length; i++) {
    const c = bougies[i];
    const precedentes = bougies.slice(i - 20, i);
    const niveaux = [
      ...(veille?.ok ? [{ nom: "PDH", niveau: veille.pdh, haut: true }, { nom: "PDL", niveau: veille.pdl, haut: false }] : []),
      { nom: "extrême haut H1 (20 bougies)", niveau: Math.max(...precedentes.map((x) => Number(x.high))), haut: true },
      { nom: "extrême bas H1 (20 bougies)", niveau: Math.min(...precedentes.map((x) => Number(x.low))), haut: false },
    ];
    for (const n of niveaux) {
      if (!(n.niveau > 0)) continue;
      const sweep = n.haut
        ? Number(c.high) > n.niveau && Number(c.close) < n.niveau
        : Number(c.low) < n.niveau && Number(c.close) > n.niveau;
      if (!sweep) continue;
      candidats.push({
        sens: n.haut ? "SELL" : "BUY", nom: n.nom, niveau: n.niveau,
        penetration: n.haut ? Number(c.high) - n.niveau : n.niveau - Number(c.low),
        age: bougies.length - 1 - i, heure: heureTahiti(c?.time),
      });
    }
  }
  if (!candidats.length) {
    return { ok: false, sens: null, texte: "Liquidité H1 Or : aucune prise de liquidité H1 réelle récente (pas de sweep PDH/PDL ni d'extrême H1 avec retour sur les 24 dernières H1 fermées), en attente liquidité H1, rien d'inventé" };
  }
  candidats.sort((x, y) => x.age - y.age || y.penetration - x.penetration);
  const l = candidats[0];
  return { ok: true, sens: l.sens, texte: `Liquidité H1 Or : prise de liquidité H1 réelle sens ${l.sens}, ${l.nom} ${l.niveau.toFixed(2)} balayé (pénétration ${l.penetration.toFixed(2)}) avec retour dedans en clôture H1, il y a ${l.age} bougie(s) H1${l.heure ? ` (${l.heure} Polynésie)` : ""}` };
}

// Stop d'invalidation proche (30 décembre 2026 soir, Ariirai) :
// un FVG H1 peut faire 60+ points de large ; stopper à son
// extrême lointain (ou à l'order block) rend tout pending
// impossible au risque de 3 USD. L'invalidation d'un pending au
// 50 % du FVG, c'est le prix qui traverse le 50 % contre le sens
// et continue : stop juste au-delà du 50 %, à 0,75 x ATR M5
// (bruit M5 réel), plancher 80 % du plafond pour que le spread et le bruit
// ne mange pas tout, plafond risque 3 USD au lot minimum. Si
// 0,75 x ATR dépasse légèrement le plafond, la distance est
// plafonnée au plafond (risque 3 USD exact, jamais plus) au
// lieu de refuser une petite opportunité cohérente pour quelques
// centimes (30 décembre 2026, 20 h 24 : 3,16 refusé pour 0,16).
// Refus nommé seulement si la volatilité est vraiment excessive :
// 0,75 x ATR > 2 x plafond (Or : > 6,00, ATR M5 > 8,00 ; BTC :
// > 600, ATR M5 > 800), là le stop plafonné serait à moins de la
// moitié du bruit M5, dans le bruit. Si l'extrême de zone est
// plus proche que ce stop, il reste le stop technique.
function stopInvalidationProche({ entree, sens, candlesM5, risqueParPoint, extremeZone = null, decimales = 2 }) {
  const fmt = (x) => Number(x).toFixed(decimales);
  const bougies = (candlesM5 || []).filter((c) => c && c.closed !== false
    && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x)) && Number(x) > 0));
  const trs = [];
  for (let i = Math.max(1, bougies.length - 14); i < bougies.length; i++) {
    const c = bougies[i], p = bougies[i - 1];
    trs.push(Math.max(Number(c.high) - Number(c.low),
      Math.abs(Number(c.high) - Number(p.close)), Math.abs(Number(c.low) - Number(p.close))));
  }
  const atr = trs.length >= 5 ? trs.reduce((a, x) => a + x, 0) / trs.length : null;
  // 1er janvier 2027 : distance plafonnée au risque PRÉVU robot
  // 2,50 USD, marge glissement/spread sous plafond réel 3 USD.
  const distanceMax = RISQUE_PREVU_ROBOT_MAX_USD / risqueParPoint;
  if (!(atr > 0)) {
    return { ok: false, raison: `stop d'invalidation proche non valide : ATR M5 illisible (${trs.length} bougie(s) M5 fermée(s) exploitable(s)), pas de stop inventé` };
  }
  const distanceBrute = 0.75 * atr;
  if (distanceBrute > distanceMax * 2) {
    return { ok: false, atr, raison: `stop d'invalidation proche non valide : volatilité M5 vraiment excessive, 0,75 x ATR M5 = ${fmt(distanceBrute)} > 2 x plafond risque ${fmt(distanceMax * 2)} (plafond ${fmt(distanceMax)} pour 2,50 USD de risque prévu au lot minimum, marge sous plafond réel 3 USD), stop plafonné à moins de la moitié du bruit M5, pending refusé nommé plutôt que stop dans le bruit` };
  }
  const plafonnee = distanceBrute > distanceMax;
  const distance = Math.min(Math.max(distanceBrute, distanceMax * 0.8), distanceMax);
  let sl = sens === "BUY" ? entree - distance : entree + distance;
  if (Number.isFinite(Number(extremeZone))) {
    const extreme = Number(extremeZone);
    if (sens === "BUY" ? extreme < entree && extreme > sl : extreme > entree && extreme < sl) sl = extreme;
  }
  return { ok: true, sl, atr, distance: Math.abs(entree - sl),
    texte: `stop d'invalidation proche ${fmt(sl)} juste au-delà du 50 % contre le sens (0,75 x ATR M5 ${fmt(atr)} = ${fmt(distanceBrute)}${plafonnee ? ` plafonné à ${fmt(distanceMax)} au lieu de refuser pour ${fmt(distanceBrute - distanceMax)}` : ""}, écart ${fmt(Math.abs(entree - sl))} <= plafond ${fmt(distanceMax)} pour 2,50 USD de risque prévu${Number.isFinite(Number(extremeZone)) ? `, extrême de zone lointain ${fmt(extremeZone)} non utilisé comme stop` : ""})` };
}

// Préparation d'ouverture : FVG frais suivi + order block en
// formation/confirmé du même sens, alignés avec la stratégie.
// Affichage seulement, sans ouvrir ; l'ouverture exige la
// confirmation M5 et toutes les validations existantes.
function preparationOuverture({ suiviFvg, suiviOb, price, decimales = 2, etiquette, risqueParPoint, liquidite = null, candlesM5 = [] }) {
  const fmt = (x) => Number(x).toFixed(decimales);
  const fvg = suiviFvg?.zone, ob = suiviOb?.zone;
  if (!fvg || !ob || suiviFvg.etat === "casse" || suiviOb.etat === "casse" || fvg.sens !== ob.sens) {
    const raison = suiviFvg.etat === "m15-seulement" ? "FVG M15 seulement, en attente validation H1"
      : suiviOb.etat === "m15-seulement" ? "order block M15 seulement, en attente validation H1"
      : !fvg || suiviFvg.etat === "casse" ? "pas de FVG frais suivi"
      : !ob || suiviOb.etat === "casse" ? "pas d'order block frais suivi"
      : `FVG ${fvg.sens} et order block ${ob.sens} pas du même sens`;
    return { prete: false, sens: null, texte: `Préparation d'ouverture ${etiquette} : pas d'ouverture préparée (${raison}), les agents observent d'avance.` };
  }
  const sens = fvg.sens;
  const entree = fvg.milieu;
  const extremeZone = sens === "BUY" ? Math.min(fvg.bas, ob.bas) : Math.max(fvg.haut, ob.haut);
  const stopProche = stopInvalidationProche({ entree, sens, candlesM5, risqueParPoint, extremeZone, decimales });
  if (!stopProche.ok) {
    return { prete: false, sens, texte: `Préparation d'ouverture ${etiquette} : FVG et order block ${sens} alignés, entrée 50 % FVG ${fmt(entree)}, mais ${stopProche.raison}, pas d'ouverture préparée.` };
  }
  const stop = stopProche.sl;
  const risqueDistance = Math.abs(entree - stop);
  const risqueUsd = risqueDistance * risqueParPoint;
  const objectif = sens === "BUY" ? entree + 1.8 * risqueDistance : entree - 1.8 * risqueDistance;
  // Or seulement (liquidite fournie) : la liquidité H1 réelle
  // doit être alignée avec le sens, sinon pas d'ouverture
  // préparée validée, raison nommée. BTC : aucun changement.
  if (liquidite && (!liquidite.ok || liquidite.sens !== sens)) {
    return { prete: false, sens, texte: `Préparation d'ouverture ${etiquette} : validation H1 seule Or, FVG H1 et order block H1 ${sens} alignés mais liquidité H1 non confirmée dans le sens ${sens} (${liquidite.texte}), pas d'ouverture préparée validée.` };
  }
  return {
    prete: true, sens, entree, stop, objectif, risqueUsd,
    fvgMilieu: fvg.milieu, obMilieu: ob.milieu, ecartEntreeStop: risqueDistance, fvgTimeframe: fvg.timeframe,
    texte: `Ouverture préparée ${etiquette} ${sens}, recalculée à chaque cycle de 10 s pour ouvrir vite dès la confirmation, en attente confirmation M5 (mèche aux 50 % du FVG ${fmt(fvg.milieu)} ou de l'order block ${fmt(ob.milieu)}, puis deuxième bougie M5 en continuation ; le M5 est le point d'entrée seulement, il ne décide pas du sens) : FVG ${fvg.timeframe} frais + order block ${ob.timeframe} ${suiviOb.etat === "formation" ? "en formation" : "confirmé"} du même sens, entrée envisagée ${fmt(entree)} (50 % du FVG), ${stopProche.texte}, écart entrée-stop ${fmt(risqueDistance)}, objectif envisagé ${fmt(objectif)} (ratio 1:1,8), risque prévu estimé ${risqueUsd.toFixed(2)} USD ≤ 2,50 USD, prix ${fmt(price)}${liquidite ? ` ; validation H1 seule Or : FVG H1 + order block H1 + liquidité H1 alignés (${liquidite.texte}), M15 prépare seulement` : ""}. Sans confirmation M5 précise et validations existantes, pas d'ouverture.`,
  };
}


// Opportunité agent fusionnée (30 décembre 2026 soir, Ariirai) :
// si un agent réel a raison — préparation FVG/order block,
// liquidité, Sniper, Order Flow, Volume Profile POC/VAL/VAH —
// il peut entamer une position démo d'apprentissage quand
// entrée/stop/objectif/risque sont définis. Aucun agent unique
// ne monopolise le refus ; seuls argent/démo/annonce 9/9/
// 2 pertes/données invalides restent des vetos durs, appliqués
// par l'appelant. Paramètres Volume Profile inchangés.
function opportuniteAgentFusionnee({ etiquette, preparation, confM5, suiviFvg, suiviOb, profil, fluxSens, fluxForce, candlesM5, price, risqueParPoint, pendingMax, sensAutorise, decimales = 2, liquidite = null, tendance = null }) {
  const fmt = (x) => Number(x).toFixed(decimales);
  const candidats = [];
  const refus = [];
  const ajouter = (c) => {
    if (!c || (c.signal !== "BUY" && c.signal !== "SELL")) return;
    const risqueDistance = Math.abs(c.entry - c.sl);
    const risqueUsd = risqueDistance * risqueParPoint;
    if (!(risqueDistance > 0) || risqueUsd > RISQUE_PREVU_ROBOT_MAX_USD) {
      refus.push(`${c.agentDeclencheur} ${c.signal} non entamé : stop trop loin pour 2,50 USD de risque prévu (entrée ${fmt(c.entry)}, stop ${fmt(c.sl)}, écart ${fmt(risqueDistance)}, risque prévu estimé ${risqueUsd.toFixed(2)} USD > 2,50 USD au lot minimum, marge glissement sous plafond réel 3 USD)`);
      return;
    }
    const tp = c.tp ?? (c.signal === "BUY" ? c.entry + 1.8 * risqueDistance : c.entry - 1.8 * risqueDistance);
    const rr = Math.abs(tp - c.entry) / risqueDistance;
    if (rr < 1.5) {
      refus.push(`${c.agentDeclencheur} ${c.signal} non entamé : ratio 1:${rr.toFixed(2)} < 1:1,5 (entrée ${fmt(c.entry)}, stop ${fmt(c.sl)}, objectif ${fmt(tp)})`);
      return;
    }
    let score = c.score;
    const notes = [...(c.notes || [])];
    if (fluxSens === c.signal) { score += 7; notes.push("Order Flow dans le sens +7"); }
    else if (fluxSens && fluxForce >= 65) { score -= 12; notes.push("Order Flow fortement contraire -12, nommé, pas veto unique"); }
    else if (fluxSens) { score -= 4; notes.push("Order Flow contraire modéré -4, pas veto"); }
    const poc = Number(profil?.poc), vaLow = Number(profil?.vaLow), vaHigh = Number(profil?.vaHigh);
    if (Number.isFinite(poc) && (c.signal === "BUY" ? price >= poc : price <= poc)) { score += 5; notes.push(`Volume Profile prix du bon côté du POC ${fmt(poc)} +5`); }
    if (Number.isFinite(vaLow) && Number.isFinite(vaHigh)) notes.push(`Volume Profile VA70 VAL ${fmt(vaLow)} POC ${fmt(poc)} VAH ${fmt(vaHigh)} lu dans la décision, paramètres inchangés`);
    const contre = sensAutorise && c.signal !== sensAutorise;
    const seuil = contre ? 85 : 70;
    if (tendance) notes.push(contre
      ? `contre tendance ${tendance.etiquette} (sens ${tendance.sens}) : seuil renforcé 85 exigé, conditions complètes`
      : tendance.sens
        ? `dans le sens de la tendance ${tendance.etiquette} (sens ${tendance.sens}), règles actuelles`
        : "tendance NEUTRE honnête, aucun sens imposé");
    if (score < seuil) {
      refus.push(`${c.agentDeclencheur} ${c.signal} non entamé : score fusionné ${Math.round(score)}/100 < seuil ${seuil}/100${contre ? ` (contre tendance ${tendance?.etiquette || "principale"}, seuil renforcé exceptionnel)` : ""} (${notes.join(" ; ")})`);
      return;
    }
    candidats.push({ ...c, tp, rr, score: Math.min(100, score), risqueUsd, contre, notes });
  };
  // 1. Préparation FVG+order block alignés : confirmation M5 =
  // entrée immédiate ; sinon pending au retracement préparé.
  if (preparation?.prete) {
    const sens = preparation.sens;
    if (confM5?.ok) {
      ajouter({ signal: sens, agentDeclencheur: "Sniper Entry + Liquidité/Préparation FVG-order block", score: 78,
        entry: price, sl: preparation.stop, notes: [`préparation ${etiquette} ${sens} FVG+order block alignés`, confM5.texte] });
    } else if ((sens === "BUY" ? preparation.entree < price : preparation.entree > price)
        && Math.abs(price - preparation.entree) <= pendingMax) {
      ajouter({ signal: sens, agentDeclencheur: "Préparation FVG-order block (pending rapide)", score: 74, pendingRetracement: true, pendingH1Fvg50: preparation.fvgTimeframe === "H1",
        entry: preparation.entree, sl: preparation.stop,
        notes: [`entrée préparée ${fmt(preparation.entree)} en ordre en attente MT5 ${preparation.fvgTimeframe === "H1" ? "60" : "15"} min, au bon endroit avant le mouvement`, confM5?.texte || "confirmation M5 en attente, pending préparé"] });
    } else if (sens === "BUY" ? preparation.entree < price : preparation.entree > price) {
      refus.push(`Préparation FVG-order block ${sens} non entamée en pending : entrée préparée ${fmt(preparation.entree)} trop loin du prix ${fmt(price)} (distance ${fmt(Math.abs(price - preparation.entree))} > maximum pending ${fmt(pendingMax)}), rejet/confirmation à attendre au niveau`);
    }
  }
  // 2. FVG frais en retracement vers son 50 % (30 décembre 2026
  // soir, lecture H1 d'Ariirai) : l'agent Liquidité/Préparation a
  // raison d'avance, pending limite au 50 % avant le mouvement,
  // sans attendre le rejet confirmé, si Volume Profile cohérent
  // (BUY en discount sous POC et au-dessus VAL ; SELL en premium
  // au-dessus POC et sous VAH), risque prévu <= 2,50 USD, ratio >= 1,5.
  // Flux fortement contraire fait chuter le score sous le seuil,
  // refus nommé. Liquidité H1 contraire nommée, pas veto : un
  // sweep haut explique justement le retracement vers un FVG BUY.
  {
    const z = suiviFvg?.zone;
    if (z && (suiviFvg.etat === "retracement" || suiviFvg.etat === "50-sans-rejet")) {
      const sens = z.sens;
      const entree = z.milieu;
      const bonCotePrix = sens === "BUY" ? entree < price : entree > price;
      const distance = Math.abs(price - entree);
      const pocVp = Number(profil?.poc), vaLowVp = Number(profil?.vaLow), vaHighVp = Number(profil?.vaHigh);
      const vpLisible = [pocVp, vaLowVp, vaHighVp].every(Number.isFinite);
      const vpCoherent = vpLisible && (sens === "BUY"
        ? entree >= vaLowVp && entree <= pocVp
        : entree <= vaHighVp && entree >= pocVp);
      if (!bonCotePrix) {
        refus.push(`FVG ${z.timeframe} ${sens} 50 % à ${fmt(entree)} non entamé en pending : prix ${fmt(price)} déjà du mauvais côté du niveau, rejet confirmé à attendre, pas d'entrée limite derrière le prix`);
      } else if (distance > pendingMax) {
        refus.push(`FVG ${z.timeframe} ${sens} 50 % à ${fmt(entree)} non entamé en pending : distance prix ${fmt(price)} = ${fmt(distance)} > maximum pending ${fmt(pendingMax)}, préparation nommée, pending posé quand le prix se rapproche`);
      } else if (!vpCoherent) {
        refus.push(`FVG ${z.timeframe} ${sens} 50 % à ${fmt(entree)} non entamé en pending : Volume Profile non cohérent ou illisible pour un pending ${sens} (VAL ${vpLisible ? fmt(vaLowVp) : "illisible"}, POC ${vpLisible ? fmt(pocVp) : "illisible"}, VAH ${vpLisible ? fmt(vaHighVp) : "illisible"} ; BUY exige entrée entre VAL et POC, SELL entre POC et VAH, paramètres inchangés)`);
      } else {
        const stopProche = stopInvalidationProche({ entree, sens, candlesM5, risqueParPoint,
          extremeZone: sens === "BUY" ? z.bas : z.haut, decimales });
        if (!stopProche.ok) {
          refus.push(`FVG ${z.timeframe} ${sens} 50 % à ${fmt(entree)} non entamé en pending : ${stopProche.raison}`);
        } else ajouter({ signal: sens, agentDeclencheur: `Liquidité Hunter FVG ${z.timeframe} 50 % pending`, score: 75,
          pendingRetracement: true, pendingH1Fvg50: z.timeframe === "H1",
          entry: entree, sl: stopProche.sl,
          notes: [suiviFvg.texte,
            `pending limite au 50 % du FVG ${z.timeframe} ${fmt(z.bas)}–${fmt(z.haut)} avant le mouvement, distance prix ${fmt(distance)} <= ${fmt(pendingMax)}, rejet pas encore confirmé : le pending attend le prix au bon endroit, ${stopProche.texte}, objectif 1:1,8 visé`,
            `Volume Profile cohérent : entrée ${fmt(entree)} ${sens === "BUY" ? `en discount entre VAL ${fmt(vaLowVp)} et POC ${fmt(pocVp)}` : `en premium entre POC ${fmt(pocVp)} et VAH ${fmt(vaHighVp)}`}, VA70 paramètres inchangés`,
            liquidite ? (liquidite.ok && liquidite.sens === sens
              ? `liquidité H1 alignée ${sens} : ${liquidite.texte}`
              : `liquidité H1 ${liquidite.ok ? `contraire ${liquidite.sens}` : "non confirmée"} nommée, pas veto unique : ${liquidite.texte}`) : "liquidité H1 non fournie ce cycle, nommée",
          ] });
      }
    }
  }
  // 3. Zone seule en rejet : FVG ou order block qui a raison.
  for (const [nom, suivi] of [["FVG", suiviFvg], ["order block", suiviOb]]) {
    const z = suivi?.zone;
    if (!z || suivi.etat !== "rejet") continue;
    const sens = z.sens;
    const stopProche = stopInvalidationProche({ entree: price, sens, candlesM5, risqueParPoint,
      extremeZone: sens === "BUY" ? z.bas : z.haut, decimales });
    if (!stopProche.ok) {
      refus.push(`Liquidité Hunter ${nom} rejet ${sens} non entamé : ${stopProche.raison}`);
      continue;
    }
    ajouter({ signal: sens, agentDeclencheur: `Liquidité Hunter ${nom} rejet`, score: 72,
      entry: price, sl: stopProche.sl, notes: [suivi.texte, stopProche.texte] });
  }
  // 4. Volume Profile : rejet VAL/VAH ou reprise POC, bougie M5
  // fermée de continuation. Le profil compte, paramètres intacts.
  const m5 = (candlesM5 || []).filter((c) => c && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x))));
  const derniere = m5[m5.length - 1], avant = m5[m5.length - 2];
  const poc = Number(profil?.poc), vaLow = Number(profil?.vaLow), vaHigh = Number(profil?.vaHigh);
  if (derniere && avant && [poc, vaLow, vaHigh].every(Number.isFinite)) {
    const tampon = Math.max((vaHigh - vaLow) * 0.02, price * 0.0002);
    if (Number(derniere.low) <= vaLow && Number(derniere.close) > vaLow && Number(derniere.close) > Number(derniere.open)) {
      const sl = Number(derniere.low) - tampon;
      const risque = price - sl;
      ajouter({ signal: "BUY", agentDeclencheur: "Volume Profile VAL rejet", score: 74, entry: price, sl,
        tp: poc > price && (poc - price) / risque >= 1.5 ? poc : null,
        notes: [`mèche sous VAL rouge ${fmt(vaLow)} puis clôture M5 revenue dedans, objectif POC jaune ${fmt(poc)} si ratio tenu`] });
    }
    if (Number(derniere.high) >= vaHigh && Number(derniere.close) < vaHigh && Number(derniere.close) < Number(derniere.open)) {
      const sl = Number(derniere.high) + tampon;
      const risque = sl - price;
      ajouter({ signal: "SELL", agentDeclencheur: "Volume Profile VAH rejet", score: 74, entry: price, sl,
        tp: poc < price && (price - poc) / risque >= 1.5 ? poc : null,
        notes: [`mèche au-dessus VAH bleue ${fmt(vaHigh)} puis clôture M5 revenue dedans, objectif POC jaune ${fmt(poc)} si ratio tenu`] });
    }
    if (Number(avant.close) < poc && Number(derniere.close) > poc && Number(derniere.close) > Number(derniere.open)) {
      ajouter({ signal: "BUY", agentDeclencheur: "Volume Profile POC reprise + Order Flow", score: fluxSens === "BUY" ? 76 : 70,
        entry: price, sl: Math.min(Number(derniere.low), poc - tampon),
        notes: [`reprise du POC jaune ${fmt(poc)} en clôture M5`] });
    }
    if (Number(avant.close) > poc && Number(derniere.close) < poc && Number(derniere.close) < Number(derniere.open)) {
      ajouter({ signal: "SELL", agentDeclencheur: "Volume Profile POC perte + Order Flow", score: fluxSens === "SELL" ? 76 : 70,
        entry: price, sl: Math.max(Number(derniere.high), poc + tampon),
        notes: [`perte du POC jaune ${fmt(poc)} en clôture M5`] });
    }
  }
  if (!candidats.length) {
    return { signal: "NO_TRADE", opportuniteAgent: false, refusAgent: refus,
      reasonRefusAgent: `Opportunité agent fusionnée non entamée ce cycle : ${refus.length ? refus.join(" ; ") : "aucun déclencheur agent réel (pas de préparation alignée, pas de FVG en retracement cohérent, pas de rejet zone/Volume Profile), rien d'inventé"}.` };
  }
  candidats.sort((a, b) => b.score - a.score);
  const c = candidats[0];
  const heure = new Date().toLocaleString("fr-FR", { timeZone: "Pacific/Tahiti" });
  return {
    signal: c.signal, phase: `Opportunité agent ${etiquette}`, opportuniteAgent: true,
    agentDeclencheur: c.agentDeclencheur, pendingRetracement: Boolean(c.pendingRetracement), pendingH1Fvg50: Boolean(c.pendingH1Fvg50),
    score: c.score, entry: Number(c.entry.toFixed(decimales)), sl: Number(c.sl.toFixed(decimales)),
    tp: Number(c.tp.toFixed(decimales)), rr: Number(c.rr.toFixed(2)),
    reason: `AGENT_DECLENCHEUR=${c.agentDeclencheur} | ${etiquette} ${c.signal} score ${c.score}/100${c.contre ? ` contre tendance ${tendance?.etiquette || "principale"}, seuil renforcé 85 franchi, conditions complètes` : ""} : ${c.notes.join(" ; ")}. Entrée ${fmt(c.entry)}${c.pendingRetracement ? ` (pending MT5 ${c.pendingH1Fvg50 ? "60" : "15"} min${c.pendingH1Fvg50 ? ", PENDING_H1_FVG50=1" : ""})` : " immédiate"}, stop ${fmt(c.sl)}, objectif ${fmt(c.tp)} ratio 1:${c.rr.toFixed(2)}, risque prévu estimé ${c.risqueUsd.toFixed(2)} USD <= 2,50 USD, heure Tahiti ${heure}. Position démo d'apprentissage : résultat et leçon auto-correction journalisés après fermeture, break-even 50 % vers objectif et trailing 65 % existants protègent si ça avance, aucune promesse de gain.`,
  };
}

function confirmationZonesH1(reperage, signal, entree) {
  if (signal !== "BUY" && signal !== "SELL") return { points: 0, texte: "" };
  const prixEntree = Number(entree);
  if (!(prixEntree > 0)) return { points: 0, texte: "zones H1 : prix d'entrée illisible, pas de renfort, rien d'inventé" };
  const touchees = (reperage?.zones || []).filter((z) => !z.mitigee && prixEntree >= z.bas && prixEntree <= z.haut);
  const memeSens = touchees.find((z) => z.sens === signal);
  if (memeSens) {
    return { points: 5, texte: `confirmation zone H1 : entrée M5 ${prixEntree.toFixed(2)} dans ${memeSens.type === "OB" ? "l'order block" : "le FVG"} H1 ${memeSens.sens} ${memeSens.bas.toFixed(2)}–${memeSens.haut.toFixed(2)} non mitigée, alignement daily→H1→M15→M5 (+5)` };
  }
  const contraire = touchees.find((z) => z.sens !== signal);
  if (contraire) {
    return { points: 0, texte: `zone H1 contraire : entrée M5 ${prixEntree.toFixed(2)} dans ${contraire.type === "OB" ? "l'order block" : "le FVG"} H1 ${contraire.sens} ${contraire.bas.toFixed(2)}–${contraire.haut.toFixed(2)} non mitigée, contre le ${signal} (signalé, pas de blocage ajouté)` };
  }
  return { points: 0, texte: `zones H1 : entrée M5 ${prixEntree.toFixed(2)} hors de toute zone H1 ${signal} non mitigée, pas de renfort, pas de blocage ajouté` };
}

// Objectif avant le prochain order block H1 (30 décembre 2026,
// validé par Ariirai après avis d'Éclair) : signaux robot AMD/ICT
// Or dans le sens de la tendance daily seulement. L'objectif est
// placé juste avant le prochain order block H1 en face, dans le
// sens du trade (SELL baissier : order block acheteur en dessous ;
// BUY haussier : order block vendeur au-dessus), zones H1 déjà
// détectées, fraîches (non mitigées) d'abord, plus proche d'abord.
// Seulement si le ratio reste entre 1,5 et 2,5 fois le risque :
// en dessous de 1,5 on ne dégrade pas (objectif actuel gardé, la
// validation finale garde son minimum 1:1,5), au-delà de 2,5
// l'objectif habituel est conservé. L'adaptation existante aux
// 50 % daily (ICT) reste prioritaire si elle est plus proche :
// un objectif actuel plus proche que la zone, ratio >= 1,5, est
// gardé. Raison affichée dans tous les cas. Manuel non concerné.
function objectifOrderBlockH1(reperage, info, sensAutorise, milieuDaily) {
  if (info.signal !== "BUY" && info.signal !== "SELL") return info;
  const entree = Number(info.entry), sl = Number(info.sl), tpActuel = Number(info.tp);
  if (![entree, sl, tpActuel].every((x) => Number.isFinite(x) && x > 0)) return info;
  const risque = Math.abs(entree - sl);
  if (!(risque > 0)) return info;
  const garder = (raison) => ({ ...info, reason: `${info.reason} | ${raison}` });
  if (sensAutorise !== info.signal && !info.fusionDailyIct) {
    return garder(`objectif habituel gardé (${tpActuel.toFixed(2)}) : pas de tendance daily confirmée dans le sens du signal, objectif order block non appliqué`);
  }
  const sensZone = info.signal === "SELL" ? "BUY" : "SELL";
  const candidates = (reperage?.zones || [])
    .filter((z) => z.type === "OB" && z.sens === sensZone && !z.mitigee
      && (info.signal === "SELL" ? z.haut < entree : z.bas > entree))
    .sort((x, y) => (info.signal === "SELL" ? y.haut - x.haut : x.bas - y.bas) || x.ageHeures - y.ageHeures);
  if (!candidates.length) {
    return garder(`objectif habituel gardé (${tpActuel.toFixed(2)}) : aucun order block H1 ${sensZone} frais en face dans le sens du trade`);
  }
  const zone = candidates[0];
  const tampon = 0.02;
  const cible = info.signal === "SELL" ? zone.haut + tampon : zone.bas - tampon;
  const ratio = Math.abs(cible - entree) / risque;
  const nomZone = `order block H1 ${sensZone} ${zone.bas.toFixed(2)}–${zone.haut.toFixed(2)} non mitigé`;
  if (ratio < 1.5) {
    return garder(`objectif habituel gardé (${tpActuel.toFixed(2)}) : ${nomZone} trop proche, ratio 1:${ratio.toFixed(2)} sous le minimum 1:1,5, pas de dégradation`);
  }
  if (ratio > 2.5) {
    return garder(`objectif habituel gardé (${tpActuel.toFixed(2)}) : ${nomZone} trop loin, ratio 1:${ratio.toFixed(2)} au-delà de 2,5, on n'attend pas trop`);
  }
  const distanceActuelle = Math.abs(tpActuel - entree);
  const ratioActuel = distanceActuelle / risque;
  if (distanceActuelle < Math.abs(cible - entree) && ratioActuel >= 1.5) {
    const aux50 = Number.isFinite(Number(milieuDaily)) && Math.abs(tpActuel - Number(milieuDaily)) < 0.01;
    return garder(`objectif ${aux50 ? "aux 50 % de la veille" : "actuel"} gardé (${tpActuel.toFixed(2)}, ratio 1:${ratioActuel.toFixed(2)}) : plus proche que le ${nomZone} (cible ${cible.toFixed(2)}, ratio 1:${ratio.toFixed(2)}), priorité à l'objectif le plus proche sans dégrader le ratio`);
  }
  return {
    ...info,
    tp: Number(cible.toFixed(2)),
    rr: Number(ratio.toFixed(2)),
    reason: `${info.reason} | objectif avant le prochain ${nomZone} : TP ${cible.toFixed(2)} juste avant la zone, ratio 1:${ratio.toFixed(2)} (entre 1,5 et 2,5), dans le sens de la tendance daily`,
  };
}

function etatInitialRobot() {
  return {
    running: false,
    auto: true,
    lastAutoRun: null,
    livePrice: null,
    dataSource: "APERÇU — lance le cycle pour charger LIVE",
    strategyInfo: null,
    decision: { action: "EN ATTENTE", risk: "<= 0.50%", confidence: "--", veto: false },
    cycle: null,
    error: "",
    signaux: [],
    // Bougies M5 du dernier cycle : servent au classement des
    // raisons de sortie (progression du trade), affichage seulement.
    bougiesM5: [],
    signauxError: "",
    stats: { total: null, buy: null, sell: null },
  };
}

const RobotsContext = createContext(null);

export function useRobots() {
  const ctx = useContext(RobotsContext);
  if (!ctx) throw new Error("useRobots doit être utilisé dans RobotsProvider");
  return ctx;
}

export function RobotsProvider({ children }) {
  // Un état par robot : le cycle de l'un n'écrase plus l'autre.
  const [robots, setRobots] = useState(() => ({
    XAUUSD: etatInitialRobot(),
    BTCUSD: etatInitialRobot(),
  }));
  const [goldPaused, setGoldPaused] = useState(() => isGoldMarketPaused());

  // Commun aux deux robots.
  const [xmBalance, setXmBalance] = useState(null);
  // Date du dernier snapshot de solde : sert à la surveillance de
  // santé (âge du pont/exécuteur prouvable depuis la base).
  const [xmBalanceAt, setXmBalanceAt] = useState(null);
  const [agentControls, setAgentControls] = useState({});
  // Rapports des 9 agents en direct, par robot, et mémoire en base :
  // agent_reports existe depuis le 2026-12-28. L'écran lit le direct
  // à chaque cycle, la base garde l'historique Or et BTC.
  const [rapportsAgents, setRapportsAgents] = useState({ XAUUSD: {}, BTCUSD: {} });
  // Battement de coeur de l'exécuteur PC (30 décembre 2026) :
  // dernier rapport agent_reports agent_id=executor_heartbeat
  // (symbole vide/null, Or et BTC couverts par le même exécuteur).
  // Lecture seulement, indépendante des cycles agents : la Santé
  // doit le voir même en APERÇU, sans lancer de cycle.
  const [battementExecuteur, setBattementExecuteur] = useState(null);
  const battementRef = useRef(null);

  // Miroirs en ref pour les minuteurs (évite de relancer les intervalles).
  const controlsRef = useRef(agentControls);
  const balanceRef = useRef(xmBalance);
  const autoRef = useRef({ XAUUSD: true, BTCUSD: true });
  const livePriceRef = useRef({ XAUUSD: null, BTCUSD: null });
  // Anti-doublon par robot : clé du dernier signal validé inséré.
  const busyRef = useRef({ XAUUSD: false, BTCUSD: false });
  const lastSignalKeyRef = useRef({ XAUUSD: null, BTCUSD: null });
  // Mémoire des rapports : dernier rapport écrit en base par
  // symbole + agent, pour n'écrire que si ça change (ou 1 fois/min).
  const dernierRapportEcritRef = useRef({});
  // Signaux lus en base, par symbole : servent à l'auto-correction
  // (pénalité de seuil après une perte du même motif, 2026-12-29).
  const signauxRef = useRef({ XAUUSD: [], BTCUSD: [] });
  // AMD : un seul trade par session (Londres puis New York).
  const amdSessionRef = useRef(null);
  const ictJourRef = useRef({ date: null, count: 0 });
  const fermetureManipulationRef = useRef(new Set());
  // Journal complet des fermetures (1er janvier 2027) : ids déjà
  // vus par symbole, null tant que le premier chargement n'a pas
  // marqué l'historique (pas de réécriture du passé en base).
  const fermeturesVuesRef = useRef({ XAUUSD: null, BTCUSD: null });

  useEffect(() => { controlsRef.current = agentControls; }, [agentControls]);
  useEffect(() => { balanceRef.current = xmBalance; }, [xmBalance]);

  const patchRobot = useCallback((symbol, patch) => {
    setRobots((prev) => ({ ...prev, [symbol]: { ...prev[symbol], ...patch } }));
  }, []);

  // Pause Or vérifiée toutes les 30s (le BTC n'est pas concerné).
  useEffect(() => {
    const check = () => setGoldPaused(isGoldMarketPaused());
    check();
    const iv = setInterval(check, 30000);
    return () => clearInterval(iv);
  }, []);

  // ---- Chargements Supabase ----
  const chargerCapital = useCallback(async () => {
    const { data } = await supabase
      .from("account_snapshots")
      .select("balance,created_at")
      .order("created_at", { ascending: false })
      .limit(1);
    if (data && data.length > 0) {
      setXmBalance(Number(data[0].balance));
      setXmBalanceAt(data[0].created_at || null);
    }
  }, []);

  // Signaux et statistiques filtrés par symbole : chaque robot ne voit
  // que les siens.
  const chargerSignaux = useCallback(async (symbol) => {
    const { data, error } = await supabase
      .from("signaux_marche")
      .select("*")
      .eq("symbol", symbol)
      .order("cree_le", { ascending: false })
      // 200 signaux : les 20 derniers s'affichent dans la mémoire,
      // l'ensemble sert au bilan discipline (affichage seulement).
      .limit(200);
    if (error) {
      patchRobot(symbol, { signauxError: error.message });
    } else {
      signauxRef.current[symbol] = data || [];
      patchRobot(symbol, { signauxError: "", signaux: data || [] });
      // Journal complet de chaque NOUVELLE fermeture détectée :
      // entrée, SL, TP, sortie, pnl, heures Tahiti, raison,
      // agent/stratégie, score, dans agent_reports
      // (agent_id=journal_fermeture). L'historique déjà fermé au
      // premier chargement est marqué vu sans réécriture, pour ne
      // pas gonfler Supabase ; l'exécuteur PC journalise en plus
      // le détail MT5 (lot, ticket) à la fermeture.
      const fermes = (data || []).filter((s) => s.closed_at && s.pnl != null);
      if (fermeturesVuesRef.current[symbol] == null) {
        fermeturesVuesRef.current[symbol] = new Set(fermes.map((s) => s.id));
      } else {
        for (const s of fermes) {
          if (fermeturesVuesRef.current[symbol].has(s.id)) continue;
          fermeturesVuesRef.current[symbol].add(s.id);
          supabase.from("agent_reports").insert([{
            agent_id: "journal_fermeture",
            agent_name: "Journal fermeture",
            symbol,
            status: Number(s.pnl) < 0 ? "veto" : "ok",
            report: ligneJournalFermeture(s),
          }]).then(() => {}, () => {});
        }
      }
    }
    const compter = async (typeSignal) => {
      let q = supabase
        .from("signaux_marche")
        .select("id", { count: "exact", head: true })
        .eq("symbol", symbol);
      if (typeSignal) q = q.eq("type_signal", typeSignal);
      const { count, error: err } = await q;
      return err ? null : count;
    };
    const [total, buy, sell] = await Promise.all([
      compter(null),
      compter("BUY"),
      compter("SELL"),
    ]);
    patchRobot(symbol, { stats: { total, buy, sell } });
  }, [patchRobot]);

  const chargerControles = useCallback(async () => {
    const { data } = await supabase.from("agent_controls").select("agent_id,enabled");
    const map = {};
    (data || []).forEach((r) => { map[r.agent_id] = r.enabled; });
    setAgentControls(map);
  }, []);

  // Dernier battement de l'exécuteur PC : aucun filtre symbole
  // (l'exécuteur écrit symbole null, il couvre Or et BTC).
  const chargerBattement = useCallback(async () => {
    const { data, error } = await supabase
      .from("agent_reports")
      .select("agent_id,report,cree_le")
      .eq("agent_id", "executor_heartbeat")
      .order("cree_le", { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return;
    const rapport = String(data[0].report || "");
    const champ = (nom) => {
      const m = rapport.match(new RegExp(`${nom}=([^\\s]+)`));
      return m ? m[1] : null;
    };
    const battementLu = {
      cree_le: data[0].cree_le,
      solde: champ("solde"),
      equite: champ("equite"),
      symboles: champ("symboles"),
      positions: champ("positions"),
      report: rapport,
    };
    battementRef.current = battementLu;
    setBattementExecuteur(battementLu);
  }, []);

  useEffect(() => {
    chargerCapital();
    chargerSignaux(ROBOT_OR);
    chargerSignaux(ROBOT_BTC);
    chargerControles();
    chargerBattement();
    const iv = setInterval(chargerBattement, 10000);
    return () => clearInterval(iv);
  }, [chargerCapital, chargerSignaux, chargerControles, chargerBattement]);

  useEffect(() => {
    const ch = supabase
      .channel("dashboard-ia-rt")
      .on("postgres_changes", { event: "*", schema: "public", table: "signaux_marche" }, (payload) => {
        const sym = payload.new?.symbol || payload.old?.symbol;
        if (sym === ROBOT_OR || sym === ROBOT_BTC) chargerSignaux(sym);
        else { chargerSignaux(ROBOT_OR); chargerSignaux(ROBOT_BTC); }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "account_snapshots" }, chargerCapital)
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_controls" }, chargerControles)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [chargerSignaux, chargerCapital, chargerControles]);

  // Prix LIVE des deux robots toutes les 10s, indépendamment de l'écran.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT");
        if (res.ok) {
          const j = await res.json();
          const p = parseFloat(j.price);
          if (!stopped && Number.isFinite(p)) {
            livePriceRef.current.BTCUSD = p;
            patchRobot(ROBOT_BTC, { livePrice: p });
          }
        }
      } catch (_) {}
      try {
        const data = await fetchXauPrice();
        if (!stopped && data.price) {
          livePriceRef.current.XAUUSD = data.price;
          // Honnête à l'écran : si ce n'est pas du LIVE, la source
          // affichée dit pourquoi (bougies futures du pont ou
          // dernière bougie trop vieille), au lieu de laisser
          // croire à un prix en direct figé sans explication.
          patchRobot(ROBOT_OR, {
            livePrice: data.price,
            dataSource: data.status === "LIVE"
              ? `${data.source} — LIVE`
              : `XM ${data.status}${data.diagnostic ? ` — ${data.diagnostic}` : ""}`,
          });
        }
      } catch (_) {}
    };
    tick();
    const iv = setInterval(tick, 10000);
    return () => { stopped = true; clearInterval(iv); };
  }, [patchRobot]);

  // ---- Commandes communes et par robot ----
  const toggleAgent = useCallback(async (agentId) => {
    const current = controlsRef.current[agentId] !== false;
    const next = !current;
    await supabase.from("agent_controls").upsert({
      agent_id: agentId,
      enabled: next,
      updated_at: new Date().toISOString(),
    });
    setAgentControls((p) => ({ ...p, [agentId]: next }));
  }, []);

  const setAuto = useCallback((symbol, value) => {
    autoRef.current[symbol] = value;
    patchRobot(symbol, { auto: value });
  }, [patchRobot]);

  // sym = null : kill switch général (tout couper). Sinon, un seul robot.
  const couperPositions = useCallback(async (sym = null) => {
    if (!window.confirm(sym ? `Fermer les positions ${sym} ?` : "Fermer TOUTES les positions ?")) return;
    await supabase.from("trade_commands").insert([
      { command: sym ? "CLOSE_SYMBOL" : "CLOSE_ALL", symbol: sym, status: "PENDING" },
    ]);
  }, []);

  const ecrireRapportAgent = useCallback(async (agentId, agentName, sym, status, report, confidence = null) => {
    // Écriture réduite (mémoire du robot, 2026-12-29) : on n'écrit
    // en base que si le statut ou le texte a changé depuis la
    // dernière écriture de cet agent, avec au plus une écriture
    // par minute et par agent comme trace de vie. L'affichage en
    // direct, lui, reste mis à jour à chaque cycle.
    const cle = `${sym}|${agentId}`;
    const precedent = dernierRapportEcritRef.current[cle];
    const maintenant = Date.now();
    if (
      precedent &&
      precedent.status === status &&
      precedent.report === report &&
      maintenant - precedent.heure < 60000
    ) return;
    dernierRapportEcritRef.current[cle] = { status, report, heure: maintenant };
    // Si l'insert complet échoue
    // (colonne absente, ex. confidence ou symbol), réessayer avec
    // les colonnes de base plutôt que perdre le rapport en silence.
    const { error } = await supabase.from("agent_reports").insert([{
      agent_id: agentId,
      agent_name: agentName,
      symbol: sym,
      status,
      report,
      confidence,
    }]);
    if (error) {
      await supabase.from("agent_reports").insert([{
        agent_id: agentId,
        agent_name: agentName,
        status,
        report,
      }]);
    }
  }, []);

  const envoyerSignalValide = useCallback(async (sig) => {
    // Chaîne jusqu'à MT5 (30/12/2026 soir) : un pending refusé par
    // l'exécuteur (FAILED, ex. spread) ne doit pas mourir en silence.
    // L'anti-doublon des pendings robot est par tranche de 5 minutes :
    // si la décision tient toujours, le signal repart et l'exécuteur
    // réessaie ; son garde anti-doublon MT5 empêche tout doublon si
    // l'ordre en attente est déjà posé. Un signal EXECUTED récent aux
    // mêmes niveaux bloque tout renvoi.
    const estPendingRobot = sig.source !== "MANUAL" && /PENDING_H1_FVG50=1|pending MT5/.test(String(sig.commentaire || ""));
    if (estPendingRobot) {
      const dejaExecute = (signauxRef.current[sig.symbol] || []).some((s) =>
        s.status === "EXECUTED" && Math.abs(Number(s.prix_entree) - Number(sig.price)) < 0.01
        && Date.now() - new Date(s.cree_le).getTime() < 70 * 60000);
      if (dejaExecute) return;
    }
    const signalKey = [sig.symbol, sig.source, sig.signal, sig.price, sig.sl, sig.tp,
      estPendingRobot ? Math.floor(Date.now() / 300000) : ""].join("|");
    // Anti-doublon propre à chaque robot ET à chaque origine :
    // le manuel en parallèle n'est jamais bloqué par le dernier
    // signal robot, ni l'inverse (validé le 30 décembre 2026).
    const cleAntiDoublon = `${sig.symbol}|${sig.source === "MANUAL" ? "MANUAL" : "ROBOT"}`;
    if (lastSignalKeyRef.current[cleAntiDoublon] === signalKey) return;
    let textePlafond = "";
    if (sig.source !== "MANUAL") {
      const facteur = sig.symbol === "BTCUSD" ? 0.01 : 1;
      const risqueUsd = Math.abs(Number(sig.price) - Number(sig.sl)) * facteur;
      const ratio = Math.abs(Number(sig.tp) - Number(sig.price)) / Math.abs(Number(sig.price) - Number(sig.sl));
      if (!(risqueUsd > 0) || risqueUsd > RISQUE_PREVU_ROBOT_MAX_USD || !(ratio >= 1.5)) {
        const refus = `Signal robot non envoyé : risque prévu ${risqueUsd.toFixed(2)} USD / ratio 1:${ratio.toFixed(2)} hors garde-fous argent (risque prévu robot max 2,50 USD, marge glissement sous plafond réel 3 USD, ratio 1:1,5)`;
        await ecrireRapportAgent("risk_guardian", "Risk Guardian", sig.symbol, "veto", refus);
        throw new Error(refus);
      }
      // Plafond journalier 6 USD/24 h comptant aussi le risque des
      // positions robot déjà ouvertes Or + BTC ensemble, avant
      // d'ouvrir (1er janvier 2027, correction du 7,34 USD).
      // Refus nommé et journalisé ; manuel jamais bloqué ici.
      const plafond = evaluerPlafondJournalier({
        signauxParSymbole: signauxRef.current,
        battement: battementRef.current,
        nouveauRisqueUsd: risqueUsd,
      });
      textePlafond = plafond.texte;
      if (!plafond.ok) {
        const refus = `Signal robot ${sig.symbol} ${sig.signal} non envoyé : ${plafond.texte}`;
        await ecrireRapportAgent("risk_guardian", "Risk Guardian", sig.symbol, "veto", refus);
        throw new Error(refus);
      }
    }
    const { error } = await supabase.from("signaux_marche").insert([{
      symbol: sig.symbol,
      strategy: sig.source,
      type_signal: sig.signal,
      prix_entree: sig.price,
      stop_loss: sig.sl,
      take_profit: sig.tp,
      status: "VALIDATED",
      commentaire_ia: `Auto-validé par ${sig.source} — ${sig.symbol} ${sig.signal} à ${sig.price} SCORE_PCT=${sig.scorePct != null ? Math.round(sig.scorePct) : ""}${textePlafond ? ` | PLAFONDS=${textePlafond}` : ""}${sig.commentaire ? ` | ${sig.commentaire}` : ""}`,
    }]);
    if (error) throw error;
    lastSignalKeyRef.current[cleAntiDoublon] = signalKey;
    chargerSignaux(sig.symbol);
  }, [chargerSignaux, ecrireRapportAgent]);

  const agentArrete = useCallback((id) => controlsRef.current[id] === false, []);

  // Sniper Entry : validation finale côté site avant l'envoi du
  // signal (la validation d'exécution BVS + exécuteur reste sur le
  // PC). Entrée, stop et objectif cohérents, ratio >= 1:1,5, prix
  // d'entrée proche du prix réel. Sinon le signal est bloqué.
  const validationSniper = useCallback((info, prixReel) => {
    if (info.signal !== "BUY" && info.signal !== "SELL") {
      return { ok: true, report: `En attente : pas de signal à valider (${info.phase || "observation"}).` };
    }
    const { entry, sl, tp } = info;
    if (![entry, sl, tp].every((x) => Number.isFinite(x) && x > 0)) {
      return { ok: false, report: "Signal bloqué : entrée, stop ou objectif manquant." };
    }
    const sensOk = info.signal === "BUY" ? sl < entry && tp > entry : sl > entry && tp < entry;
    if (!sensOk) return { ok: false, report: `Signal ${info.signal} bloqué : stop/objectif du mauvais côté de l'entrée.` };
    const rr = Math.abs(tp - entry) / Math.abs(entry - sl);
    if (rr < 1.5) return { ok: false, report: `Signal ${info.signal} bloqué : ratio 1:${rr.toFixed(2)} < 1:1,5.` };
    const ecart = Math.abs(entry - prixReel) / prixReel;
    const pendingMaxSniper = prixReel > 10000 ? 500 : info.pendingH1Fvg50 ? 20 : 5;
    const pendingOk = info.pendingRetracement && Math.abs(entry - prixReel) <= pendingMaxSniper
      && (info.signal === "BUY" ? entry < prixReel : entry > prixReel);
    if (ecart > 0.005 && !pendingOk) return { ok: false, report: `Signal ${info.signal} bloqué : entrée ${entry} trop loin du prix réel ${prixReel} et pas un retracement pending tenable.` };
    return { ok: true, report: `Validation finale OK : ${info.signal} entrée ${entry}, SL ${sl}, TP ${tp}, ratio 1:${rr.toFixed(1)}. BVS confirmation proportionnée + exécuteur argent/démo sur le PC.` };
  }, []);

  // Rapports des 9 agents : chaque agent dit ce qu'il a réellement
  // fait dans ce cycle.
  const ecrireRapportsAgents = useCallback(async (sym, infos) => {
    const lignes = [
      ["risk_guardian", "Risk Guardian", infos.risk],
      ["data_engine", "Data Engine", infos.data],
      ["news_intelligence", "News Intelligence", infos.news],
      ["liquidity_hunter", "Liquidity Hunter", infos.liquidity],
      ["volume_sniper", "Volume Sniper", infos.volume],
      ["market_intel", "Market Intel + Technical", infos.market || { status: "idle", report: "Pas de lecture technique ce cycle." }],
      ["order_flow", "Order Flow / Stratégie", infos.strategie],
      ["trailing_stop", "Trailing Stop", infos.trailing || { status: "idle", report: "Gestion des positions par position_manager.py sur le PC/MT5 (break-even 1R, trailing dès 1,3R)." }],
      ["sniper_entry", "Sniper Entry", infos.sniper || { status: "idle", report: "En attente d'un signal à valider." }],
    ];
    const heure = new Date().toISOString();
    setRapportsAgents((prev) => {
      const maj = { ...prev[sym] };
      for (const [id, nom, info] of lignes) {
        if (info) maj[id] = { agent_id: id, agent_name: nom, symbol: sym, status: info.status, report: info.report, cree_le: heure };
      }
      return { ...prev, [sym]: maj };
    });
    for (const [id, nom, info] of lignes) {
      if (info) await ecrireRapportAgent(id, nom, sym, info.status, info.report);
    }
  }, [ecrireRapportAgent]);

  // Les 9 agents BTC, séparés des 9 agents de l'Or : rapports en
  // direct et mémoire en base avec symbol BTCUSD (2026-12-29),
  // même écriture réduite que l'Or.
  const ecrireRapportsBtc = useCallback(async (infos) => {
    const lignes = [
      ["btc_risk", "Risk BTC", infos.risk],
      ["btc_data", "Data Binance", infos.data],
      ["btc_news", "News BTC", infos.news],
      ["btc_regime", "Régime H4", infos.regime],
      ["btc_niveau", "Niveau / Consolidation", infos.niveau],
      ["btc_volume", "Volume Cassure", infos.volume],
      ["btc_retest", "Retest M15", infos.retest],
      ["btc_validation", "Validation Finale BTC", infos.validation],
      ["btc_trailing", "Trailing BTC", infos.trailing],
    ];
    const heure = new Date().toISOString();
    setRapportsAgents((prev) => {
      const maj = { ...prev.BTCUSD };
      for (const [id, nom, info] of lignes) {
        if (info) maj[id] = { agent_id: id, agent_name: nom, symbol: "BTCUSD", status: info.status, report: info.report, cree_le: heure };
      }
      return { ...prev, BTCUSD: maj };
    });
    for (const [id, nom, info] of lignes) {
      if (info) await ecrireRapportAgent(id, nom, "BTCUSD", info.status, info.report);
    }
  }, [ecrireRapportAgent]);

  // Veto Risk Guardian réel (solde, perte du jour, pertes
  // consécutives), sauf si son interrupteur est coupé à l'écran.
  const vetoRisque = useCallback(async (scorePct = null) => {
    if (controlsRef.current.risk_guardian === false) {
      return { approved: true, reason: "Risk Guardian coupé par son interrupteur." };
    }
    return checkRiskGuardianVeto(balanceRef.current, undefined, { scorePct });
  }, []);

  // ---- Cycle du robot Or (stratégie actuelle, inchangée) ----
  const runGoldStrategy = useCallback(async (isAuto = false) => {
    if (busyRef.current.XAUUSD) return;
    if (isGoldMarketPaused() || controlsRef.current.gold_strategy_agent === false) {
      patchRobot(ROBOT_OR, {
        strategyInfo: { signal: "NO_TRADE", reason: "Or en pause ou robot Or arrêté" },
        decision: { action: "MARCHÉ FERMÉ", risk: "<= 0.50%", confidence: "--", veto: true },
      });
      return;
    }

    busyRef.current.XAUUSD = true;
    patchRobot(ROBOT_OR, {
      running: true,
      error: "",
      ...(isAuto ? { lastAutoRun: new Date() } : {}),
    });

    try {
      const priceData = await fetchXauPrice();
      if (priceData.status !== "LIVE") {
        patchRobot(ROBOT_OR, {
          strategyInfo: { signal: "NO_TRADE", reason: `XM ${priceData.status}${priceData.diagnostic ? ` — ${priceData.diagnostic}` : ""}` },
          decision: { action: `XM ${priceData.status}`, risk: "<= 0.50%", confidence: "--", veto: true },
        });
        return;
      }

      const [candles1h, candlesM15, candlesM5, candlesM1] = await Promise.all([
        fetchXauHistorical("1h", 200),
        fetchXauHistorical("15m", 200),
        fetchXauHistorical("5m", 200),
        fetchXauHistorical("1m", 200),
      ]);

      // Calendrier économique branché (28 décembre 2026) : annonces
      // USD à fort impact, fenêtre NO_TRADE 30 min avant/après.
      // Le cycle continue pour écrire les rapports des agents ;
      // le blocage transforme le signal en NO_TRADE plus bas.
      const news = agentArrete("news_intelligence")
        ? { blocked: false, calendarConnected: false, reason: "News Intelligence coupé par son interrupteur." }
        : await checkNews();
      const agentsRequisOr = ["data_engine", "liquidity_hunter", "volume_sniper", "order_flow"];
      const agentOff = agentsRequisOr.find((id) => agentArrete(id));
      if (agentOff) {
        const raison = `Agent ${agentOff} coupé par son interrupteur`;
        patchRobot(ROBOT_OR, {
          strategyInfo: { signal: "NO_TRADE", reason: raison },
          decision: { action: "NO_TRADE", risk: "<= 0.50%", confidence: "--", veto: true },
        });
        return;
      }

      const indicatorsBruts = calculateAllIndicators(candles1h);
      // VWAP/POC absents = lecture absente nommée, pas arrêt total :
      // AMD/ICT/agents travaillent avec ce qui est réel.
      const indicators = indicatorsBruts?.error
        ? { trend: "NEUTRAL", ema20: priceData.price, ema50: priceData.price, ema200: priceData.price, rsi14: null, atr14: null, vwap: null, poc: null }
        : indicatorsBruts;
      // Hiérarchie validée par Ariirai le 30 décembre 2026 :
      // 1. daily confirme la tendance (sens autorisé), 2. H1
      // repère liquidité/FVG/order blocks valides dans ce sens,
      // 3. M15 prépare les points d'entrée, 4. M5 exécute
      // seulement. Tendance neutre = aucun blocage ajouté.
      const veilleOr = niveauxPdhPdl(candles1h);
      // Confirmation retournement/continuation daily validée
      // par Ariirai le 30 décembre 2026 : tendance mémorisée,
      // sweep intérieur confirmé en M15 dans le sens de la
      // tendance = continuation ; cassure franche dehors avec
      // continuation en clôture M15 nette = retournement, le
      // sens autorisé suit ; simple mèche dehors avec retour
      // dedans = sweep, ancienne tendance gardée. Affichée à
      // chaque cycle dans la décision et Market Intel.
      const tendanceDailyBase = tendanceDailyOr(veilleOr, priceData.price);
      const confirmationDaily = confirmationRetournementDailyOr(
        veilleOr, tendanceDailyBase, candlesM15, priceData.price);
      const tendanceDaily = {
        ...tendanceDailyBase,
        tendance: confirmationDaily.tendanceRetenue,
        sensAutorise: confirmationDaily.sensAutorise,
        texte: confirmationDaily.texte,
        confirmation: confirmationDaily,
      };
      // Correspondance des rapports d'agents avec la tendance
      // daily (30 décembre 2026, demande d'Ariirai : « Fais en
      // sorte aussi que les agents répondent bien à ce que je
      // t'ai demandé de faire. Suivant la tendance, suivant les
      // bougies journalières baissières, bougie journalière
      // haussière. Il faut qu'il corresponde vraiment. »).
      // AFFICHAGE SEULEMENT : chaque candidat/biais contraire au
      // sens autorisé est étiqueté « contraire à la tendance
      // daily, non tradé », chaque rapport Or rappelle le sens
      // autorisé. Scores, seuil 70 %, stratégies, protections,
      // prise manuelle et BTC inchangés.
      const motTendanceDaily = tendanceDaily.sensAutorise === "SELL"
        ? "baissière" : tendanceDaily.sensAutorise === "BUY" ? "haussière" : "neutre";
      // Tendance explicite Or (30 décembre 2026 soir, Ariirai) :
      // daily décide, H1 court terme nommé. Daily neutre + H1
      // négatif = tendance Or NÉGATIVE dite en clair ; un petit
      // trade agent BUY contre elle exige score renforcé >= 85.
      const tendanceOr = tendanceExplicite({
        equipe: "Or", sensPrincipal: tendanceDaily.sensAutorise,
        preuvePrincipal: `daily ${motTendanceDaily}${tendanceDaily.sensAutorise ? `, sens principal ${tendanceDaily.sensAutorise}` : ", aucun sens imposé"}`,
        candlesCourtTerme: candles1h, etiquetteCourtTerme: "court terme H1", decimales: 2,
      });
      // Fusion daily + ICT validée par Ariirai le 30 décembre
      // 2026 : la daily décide le sens principal et l'AMD y reste
      // strictement ; l'ICT garde ses petits trades, contre la
      // daily seulement en cas exceptionnel (voir
      // appliquerTendanceDaily). Pendant une annonce USD High :
      // consensus 9/9 exigé plus bas (règle du 30 décembre 2026).
      const rappelDaily = tendanceDaily.sensAutorise
        ? `Tendance daily ${motTendanceDaily} : sens principal ${tendanceDaily.sensAutorise} (AMD dans ce sens seulement) ; petit trade ICT contre la daily seulement si exceptionnel (sweep + displacement + FVG H1/M15 aux 50 % avec rejet + score ≥ 85/100 + objectif proche ratio 1,5–2,5), sinon contraire non tradé.`
        : "Tendance daily neutre : aucun sens imposé.";
      const etiquetteDaily = (sensCandidat, libelle, exceptionnel = false) => {
        if (!tendanceDaily.sensAutorise || (sensCandidat !== "BUY" && sensCandidat !== "SELL")) return rappelDaily;
        if (sensCandidat === tendanceDaily.sensAutorise) {
          return `${libelle} ${sensCandidat} dans le sens principal de la tendance daily ${motTendanceDaily} (${tendanceDaily.sensAutorise}).`;
        }
        return exceptionnel
          ? `${libelle} ${sensCandidat} : petit trade ICT contre daily, exceptionnel (fusion daily + ICT validée, toutes les conditions exceptionnelles réunies).`
          : `⚠️ ${libelle} ${sensCandidat} contraire à la tendance daily ${motTendanceDaily} (sens principal ${tendanceDaily.sensAutorise}) : non tradé.`;
      };
      const sensDepuisBiais = (biais) => (biais === "HAUSSIER" || biais === "BULLISH" || biais === "acheteur"
        ? "BUY" : biais === "BAISSIER" || biais === "BEARISH" || biais === "vendeur" ? "SELL" : null);
      const appliquerTendanceDaily = (info) => {
        if (!tendanceDaily.sensAutorise || (info.signal !== "BUY" && info.signal !== "SELL")
          || info.signal === tendanceDaily.sensAutorise) return info;
        // Fusion daily + ICT (30 décembre 2026, validée par
        // Ariirai) : l'AMD contraire reste refusé, toujours.
        // Un petit trade ICT contraire n'est autorisé que si
        // TOUT est exceptionnel : sweep clair + retour +
        // displacement (déjà exigés par evaluateIctGoldPetitTrade
        // pour produire le signal), FVG H1/M15 validé aux 50 %
        // avec rejet (l'order block M15 seul ne suffit pas contre
        // la daily), score renforcé ≥ 85/100 (le seuil de base
        // 70 % est inchangé dans le sens daily ; 85 correspond en
        // pratique au FVG validé, 90 de base, contre 83 avec order
        // block seul), objectif proche ratio 1,5–2,5 (objectif
        // 1,5R ou 50 % daily déjà calculés, order block H1 en face
        // appliqué ensuite si plus proche dans ces bornes).
        // Pendant une annonce, le consensus 9/9 plus bas décide.
        // Sinon NO_TRADE, condition manquante nommée.
        if (info.ictPetitTrade) {
          const manquantes = [];
          if (!info.fvgValidation?.ok) manquantes.push("FVG H1/M15 aux 50 % avec rejet manquant (order block M15 seul insuffisant contre la daily)");
          if (!(Number(info.score) >= 85)) manquantes.push(`score ${info.score ?? "--"}/100 sous le seuil exceptionnel 85/100`);
          if (!(Number(info.rr) >= 1.5 && Number(info.rr) <= 2.5)) manquantes.push(`objectif ratio 1:${info.rr ?? "--"} hors bornes proches 1,5–2,5`);
          if (!manquantes.length) {
            return {
              ...info, fusionDailyIct: true,
              reason: `Petit trade ICT contre daily, exceptionnel (fusion daily + ICT validée le 30 décembre 2026) : tendance daily ${motTendanceDaily}, sens principal ${tendanceDaily.sensAutorise}, mais sweep clair + retour + displacement + FVG H1/M15 aux 50 % avec rejet + score ${info.score}/100 ≥ 85 + objectif proche ratio 1:${Number(info.rr).toFixed(2)} : viser le plus ${info.signal === "BUY" ? "haut" : "bas"} avant reprise du sens daily. ${info.reason}`,
            };
          }
          return {
            ...info, signal: "NO_TRADE", entry: null, sl: null, tp: null,
            reason: `Petit trade ICT ${info.signal} contraire à la tendance daily ${motTendanceDaily} (sens principal ${tendanceDaily.sensAutorise}) refusé, pas exceptionnel : ${manquantes.join(" ; ")}. ${tendanceDaily.texte} Setup vu mais non tradé : ${info.reason}`,
          };
        }
        return {
          ...info, signal: "NO_TRADE", entry: null, sl: null, tp: null,
          reason: `Signal ${info.signal} refusé par la tendance daily (AMD strictement dans le sens principal ${tendanceDaily.sensAutorise}) : ${tendanceDaily.texte} Sens refusé : ${info.signal}, prix ${priceData.price.toFixed(2)}. Setup vu mais non tradé : ${info.reason}`,
        };
      };
      // Repérage H1 order blocks + FVG (29 décembre 2026, validé
      // par Ariirai) : zones H1 affichées dans Market Intel à
      // chaque cycle, confirmation +5 plus bas si l'entrée M5 du
      // signal AMD/ICT existant est dans une zone H1 du même sens
      // non mitigée. Jamais un déclencheur seul, aucun blocage.
      const reperageH1 = reperageZonesH1(candles1h, priceData.price, indicators?.atr14, tendanceDaily.sensAutorise);
      // Suivi retracement FVG Or en direct (H1/M15, frais d'abord).
      const suiviFvgOr = suiviRetracementFvg({
        listes: [
          { timeframe: "H1", candles: candles1h, fenetre: 120, ageMax: 72, minutes: 60 },
          { timeframe: "M15", candles: candlesM15, fenetre: 96, ageMax: 96, minutes: 15 },
        ],
        execCandles: candlesM5, price: priceData.price,
        sensPrefere: tendanceDaily.sensAutorise, decimales: 2, etiquette: "Or", h1Seul: true,
      });
      const suiviObOr = suiviOrderBlockFormation({
        listes: [
          { timeframe: "H1", candles: candles1h, fenetre: 120, ageMax: 72, minutes: 60 },
          { timeframe: "M15", candles: candlesM15, fenetre: 96, ageMax: 96, minutes: 15 },
        ],
        execCandles: candlesM5, price: priceData.price,
        sensPrefere: tendanceDaily.sensAutorise, decimales: 2, etiquette: "Or", h1Seul: true,
      });
      const liquiditeOr = liquiditeH1Or(candles1h, veilleOr);
      const preparationOr = preparationOuverture({
        suiviFvg: suiviFvgOr, suiviOb: suiviObOr, price: priceData.price,
        decimales: 2, etiquette: "Or", risqueParPoint: 1, liquidite: liquiditeOr, candlesM5,
      });
      const confM5Or = confirmationM5(candlesM5, preparationOr.sens, 2, preparationOr);
      // Phases AMD M5/M15/H1 (validé par Ariirai le 30 décembre
      // 2026) : accumulation, manipulation et distribution
      // visualisées sur les trois timeframes, BUY et SELL. H1
      // garde la tête/priorité, M15 prépare, M5 exécute vite ;
      // conflit supérieur contraire nommé et bloquant pour le
      // candidat inférieur. Lecture partagée par les 9 agents.
      const phasesOr = analyserPhasesAmdMultiTimeframes({
        candlesM5, candlesM15, candles1h, price: priceData.price,
      });
      // Fermeture automatique du trade de manipulation au retour
      // confirmé dans l'accumulation : commande dédiée, une seule
      // fois par signal, l'exécuteur PC ne ferme que la position
      // robot étiquetée manipulation. Le manuel n'est jamais touché.
      const posRobotOr = positionRobotOuverte(signauxRef.current.XAUUSD, "XAUUSD", battementRef.current);
      let texteFermetureManipulation = "";
      if (posRobotOr.ouverte && String(posRobotOr.robot.strategy || "").toUpperCase().includes("MANIPULATION")) {
        const retour = phasesOr.retours.find((x) => x.sens === posRobotOr.robot.type_signal);
        if (retour && !fermetureManipulationRef.current.has(posRobotOr.robot.id)) {
          fermetureManipulationRef.current.add(posRobotOr.robot.id);
          const { error: erreurFermeture } = await supabase.from("trade_commands").insert([
            { command: "CLOSE_MANIPULATION", symbol: "XAUUSD", status: "PENDING" },
          ]);
          texteFermetureManipulation = erreurFermeture
            ? `Retour ${retour.timeframe} confirmé dans l'accumulation (niveau ${retour.niveau.toFixed(2)}, il y a ${retour.age} bougie(s)) mais commande de fermeture manipulation refusée par la base (${erreurFermeture.message}) : fermeture automatique non prouvée, vérifier MT5.`
            : `Retour ${retour.timeframe} confirmé dans l'accumulation (niveau ${retour.niveau.toFixed(2)}, il y a ${retour.age} bougie(s)) : fermeture automatique du trade de manipulation demandée à l'exécuteur PC, puis attente de la distribution.`;
        }
      }
      // Stratégie principale Or : AMD (accumulation, manipulation,
      // distribution), sessions de Londres et New York.
      let goldInfo = evaluateAmdGold({
        candles1h, candlesM15, candlesM5, candlesM1,
        price: priceData.price,
        vwap: indicators?.vwap ?? null,
        poc: indicators?.poc ?? null,
      });
      // ICT petits trades à côté : seulement si l'AMD principal ne
      // donne pas de signal ce cycle. Décision d'Ariirai le
      // 2026-12-27 : trades NON limités. Quand une position se
      // termine, le robot peut reprendre une nouvelle position si
      // un nouveau setup ICT/AMD valide se présente. Les sécurités
      // qui restent : une seule position par symbole côté
      // exécuteur, anti-doublon du même signal, order flow,
      // Sniper Entry, Risk Guardian et limites de perte exécuteur.
      // PDH/PDL/50 % de la bougie daily de la veille (29 décembre
      // 2026) : confirmation ICT Or uniquement, jamais déclencheur,
      // jamais sur le BTC. Niveaux affichés dans les rapports.
      // veilleOr et tendanceDaily sont calculés plus haut, avant
      // le repérage H1, selon la hiérarchie daily → H1 → M15 → M5.
      goldInfo = appliquerTendanceDaily(goldInfo);

      // Liquidity Hunter branché pour de vrai (29 décembre 2026,
      // validé par Ariirai) : son détecteur dédié tourne sur les
      // bougies M5 fermées du cycle et son rapport dit le sweep
      // réel (sens, niveau, âge, heure de Polynésie, pénétration)
      // ou « aucun sweep ». RAPPORT SEULEMENT : aucun effet sur la
      // décision, les scores ou les seuils. On observe d'abord ;
      // confirmer ou bloquer se décidera plus tard avec Ariirai.
      const sweepHunter = detectLiquiditySweep(candlesM5);
      let texteHunter;
      if (sweepHunter.signal) {
        const bougieSweep = candlesM5[candlesM5.length - 1 - sweepHunter.age];
        const heureSweep = bougieSweep?.time
          ? new Date(bougieSweep.time).toLocaleTimeString("fr-FR", { timeZone: "Pacific/Tahiti", hour: "2-digit", minute: "2-digit" })
          : null;
        texteHunter = `Nouveau sweep repéré (repères H1, point d'entrée M15, exécution M5) : ${sweepHunter.signal === "BUY" ? "plus bas balayé, rebond haussier possible" : "plus haut balayé, repli baissier possible"} (candidat ${sweepHunter.signal} NON validé), niveau ${sweepHunter.level.toFixed(2)}, pénétration ${sweepHunter.penetration.toFixed(2)}, il y a ${sweepHunter.age} bougie(s)${heureSweep ? ` (${heureSweep} Polynésie)` : ""}, retour dans le range ${sweepHunter.reclaimConfirmed ? "confirmé" : "non confirmé"}. Observation seulement : décision inchangée.`;
      } else {
        texteHunter = `${sweepHunter.reason} (référence : extrême des 20 bougies d'exécution précédentes, dépassement ≥ 0,05 ATR, retour dedans, âge max 3 bougies ; repères H1, point d'entrée M15, exécution M5). Observation seulement : décision inchangée.`;
      }
      texteHunter = `${texteHunter} ${sweepHunter.signal ? etiquetteDaily(sweepHunter.signal, "Candidat Liquidity Hunter") : rappelDaily}`;
      if (goldInfo.signal === "NO_TRADE") {
        const ict = appliquerTendanceDaily(
          evaluateIctGoldPetitTrade({ candlesM5, candlesM15, candles1h, price: priceData.price }),
        );
        if (ict.signal === "BUY" || ict.signal === "SELL") {
          goldInfo = ict;
        } else {
          goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | ${ict.reason}` };
        }
      }
      // Trade manipulation/distribution M5/M15/H1 : seulement si
      // AMD principal et ICT ne donnent pas déjà un signal, et
      // seulement sans position robot déjà ouverte (aucun doublon
      // par symbole ; manuel parallèle inchangé). Manipulation
      // BUY/SELL dans les deux sens ; distribution en continuation
      // seulement dans le sens daily ou daily neutre, sinon
      // contraire nommé non tradé. Flux, Sniper, Risk,
      // auto-correction et consensus annonce s'appliquent ensuite.
      if (goldInfo.signal === "NO_TRADE" && phasesOr.candidat && !posRobotOr.ouverte) {
        const c = phasesOr.candidat;
        if (c.type === "DISTRIBUTION" && tendanceDaily.sensAutorise && c.sens !== tendanceDaily.sensAutorise) {
          goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | Distribution ${c.timeframe} ${c.sens} contraire à la tendance daily ${motTendanceDaily} (${tendanceDaily.sensAutorise} seulement) : non tradée.` };
        } else {
          goldInfo = { ...goldInfo, signal: c.sens, entry: c.entry, sl: c.sl, tp: c.tp,
            score: c.scorePct, scorePctOverride: c.scorePct, phaseTrade: c,
            phase: c.type === "MANIPULATION" ? "Manipulation" : "Distribution",
            reason: `${c.raison} | ${phasesOr.texte}` };
        }
      } else if (phasesOr.candidat && posRobotOr.ouverte) {
        goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | Candidat ${phasesOr.candidat.type.toLowerCase()} ${phasesOr.candidat.timeframe} ${phasesOr.candidat.sens} non doublé : une position robot XAUUSD est déjà ouverte.` };
      }
      if (texteFermetureManipulation) goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | ${texteFermetureManipulation}` };
      goldInfo = { ...goldInfo, phasesAmd: phasesOr, reason: goldInfo.reason.includes("Phases AMD M5/M15/H1") ? goldInfo.reason : `${goldInfo.reason} | ${phasesOr.texte}` };
      // Tendance daily affichée à chaque cycle dans la raison de
      // décision (sauf si elle y est déjà, cas du refus daily).
      if (!goldInfo.reason.includes("Tendance daily")) {
        goldInfo = { ...goldInfo, reason: `${tendanceDaily.texte} | ${goldInfo.reason}` };
      }
      goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | Validation H1 seule Or (FVG + order block + liquidité H1, M15 prépare, M5 point d'entrée) : ${suiviFvgOr.texte} | ${suiviObOr.texte} | ${liquiditeOr.texte} | ${preparationOr.texte} | ${confM5Or.texte}`, suiviFvg: suiviFvgOr, suiviOb: suiviObOr, liquiditeH1: liquiditeOr, preparationOuverture: preparationOr, confirmationM5: confM5Or };
      goldInfo = { ...goldInfo, tendanceDaily, tendanceExplicite: tendanceOr,
        reason: `${tendanceOr.texte} | ${goldInfo.reason}` };
      // Objectif avant le prochain order block H1 (30 décembre
      // 2026) : ajuste le TP du signal robot dans le sens daily,
      // ratio 1,5 à 2,5, 50 % daily prioritaires si plus proches.
      goldInfo = objectifOrderBlockH1(reperageH1, goldInfo, tendanceDaily.sensAutorise, veilleOr.ok ? veilleOr.milieu : null);

      // Order Flow + Volume Profile : analyse propre, prise en compte
      // par le robot. Un flux franchement contraire bloque le signal.
      // Confirmation renforcée approuvée par Ariirai le 2026-12-29 :
      // absorption/sweep récents (mêmes définitions que les bulles
      // du graphique) et position prix/POC cohérents renforcent le
      // score du signal AMD/ICT existant (+5 chacun, plafonné au
      // score max de la stratégie). Jamais un déclencheur seul :
      // sans signal AMD/ICT, rien ne part. Flux Or estimé — XM.
      // Une seule source Volume Profile décisionnelle Or : les
      // 100 dernières bougies M5, même fenêtre que le panneau
      // Order Flow M5 du graphique (fluxRecent). Avant, la
      // décision lisait tout l'historique M5 chargé (POC 3526)
      // pendant que le panneau affichait POC 3567 : le pending
      // FVG H1 était refusé "VP non cohérent" alors que l'entrée
      // était entre VAL et POC du panneau. Paramètres inchangés.
      const flux = analyserOrderFlowProfile(candlesM5.slice(-100));
      // Paramètres Volume Profile d'Ariirai (30 décembre 2026) :
      // les agents Or lisent le même delta estimé — XM, la Value
      // Area 70 %, le POC jaune, la VAH bleue et la VAL rouge.
      // Confirmation/encadrement seulement : aucun score ni seuil
      // ne change ici, le renfort POC existant reste inchangé.
      goldInfo = {
        ...goldInfo,
        reason: `${goldInfo.reason} | ${flux.ok ? flux.texteVolumeProfile : `Volume Profile delta (estimé — XM) : ${flux.raison} ; confirmation seulement, jamais déclencheur seul`}`,
      };
      if (goldInfo.signal === "NO_TRADE" && !posRobotOr.ouverte) {
        const opportuniteOr = opportuniteAgentFusionnee({
          etiquette: "Or", preparation: preparationOr, confM5: confM5Or,
          suiviFvg: suiviFvgOr, suiviOb: suiviObOr, profil: flux,
          fluxSens: flux.ok ? sensDepuisBiais(flux.sens) : null, fluxForce: Math.abs(Number(flux.biais) || 0),
          candlesM5, price: priceData.price, risqueParPoint: 1, pendingMax: 20,
          sensAutorise: tendanceOr.sens, decimales: 2, liquidite: liquiditeOr, tendance: tendanceOr,
        });
        if (opportuniteOr.signal === "BUY" || opportuniteOr.signal === "SELL") {
          goldInfo = { ...goldInfo, ...opportuniteOr, reason: `${opportuniteOr.reason} | Stratégies en attente ce cycle : ${goldInfo.reason}` };
        } else if (opportuniteOr.reasonRefusAgent) {
          goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | ${opportuniteOr.reasonRefusAgent}` };
        }
      }
      if ((goldInfo.signal === "BUY" || goldInfo.signal === "SELL") && !goldInfo.opportuniteAgent) {
        const confirmation = fluxConfirmeSignal(flux, goldInfo.signal);
        if (!confirmation.confirme) {
          goldInfo = {
            signal: "NO_TRADE",
            reason: `Signal ${goldInfo.signal} bloqué par l'order flow : ${confirmation.raison}`,
            entry: null, sl: null, tp: null,
          };
        } else {
          const renfort = confirmationOrderFlowRenforcee(flux, candlesM5, goldInfo.signal, priceData.price);
          const scoreMax = goldInfo.ictPetitTrade ? 100 : 125;
          goldInfo = {
            ...goldInfo,
            score: goldInfo.score == null ? goldInfo.score : Math.min(goldInfo.score + renfort.points, scoreMax),
            reason: `${goldInfo.reason} + order flow confirmé (${flux.raison}) + ${renfort.texte}`,
          };
        }
      }

      // Confirmation de structure M15 (29 décembre 2026, validée
      // par Ariirai) : si la structure M15 vient de casser dans le
      // sens du signal AMD/ICT existant, +5 points plafonnés au
      // score max de la stratégie, comme l'order flow. Si le M15
      // contredit, c'est dit dans la raison et le rapport Market
      // Intel, sans nouveau blocage. Jamais un déclencheur seul.
      let texteStructureM15 = "";
      let pointsStructureM15 = 0;
      if (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") {
        const structureM15 = confirmationStructureM15(candlesM15, goldInfo.signal);
        pointsStructureM15 = structureM15.points;
        texteStructureM15 = structureM15.texte;
        const scoreMax = goldInfo.ictPetitTrade ? 100 : 125;
        goldInfo = {
          ...goldInfo,
          score: goldInfo.score == null ? goldInfo.score : Math.min(goldInfo.score + structureM15.points, scoreMax),
          reason: `${goldInfo.reason} + ${structureM15.texte}${goldInfo.score == null && structureM15.points ? " (score absent : renfort non appliqué)" : ""}`,
        };
      }

      // Confirmation zone H1 (29 décembre 2026, validée par
      // Ariirai) : entrée M5 dans un order block/FVG H1 du même
      // sens non mitigé = +5 plafonnés, comme la structure M15.
      // Contraire ou hors zone : dit en clair, aucun blocage.
      let texteZonesH1 = "";
      let pointsZonesH1 = 0;
      if (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") {
        const zoneH1 = confirmationZonesH1(reperageH1, goldInfo.signal, goldInfo.entry ?? priceData.price);
        pointsZonesH1 = zoneH1.points;
        texteZonesH1 = zoneH1.texte;
        const scoreMax = goldInfo.ictPetitTrade ? 100 : 125;
        goldInfo = {
          ...goldInfo,
          score: goldInfo.score == null ? goldInfo.score : Math.min(goldInfo.score + zoneH1.points, scoreMax),
          reason: `${goldInfo.reason} + ${zoneH1.texte}${goldInfo.score == null && zoneH1.points ? " (score absent : renfort non appliqué)" : ""}`,
        };
      }

      // Confirmation proxy or réel (PAXG Binance, vrais trades) :
      // mentionnée dans le rapport Order Flow seulement. Ni
      // déclencheur ni veto, la décision ci-dessus est inchangée.
      // Ne lève jamais et cache 30 s : ne casse pas le cycle Or.
      const proxyOr = await chargerProxyOr();

      // Fenêtre d'annonce USD à fort impact (règle du 30 décembre
      // 2026) : le candidat AMD/ICT/fusion continue son parcours
      // (Sniper, Risk, auto-correction), puis le consensus 9/9 des
      // agents Or est compté plus bas depuis leurs lectures réelles.
      // Sans consensus 9/9 même direction + score renforcé ≥ 85 %,
      // NO_TRADE comme avant. Hors annonce : rien ne change.
      if (news.blocked && goldInfo.signal === "NO_TRADE") {
        goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | ${news.reason} annonce : pas de consensus, aucun candidat validé à faire voter les 9 agents.` };
      }

      // Sniper Entry : validation finale avant envoi du signal.
      const sniperOr = agentArrete("sniper_entry")
        ? { ok: false, report: "Sniper Entry coupé par son interrupteur : signal bloqué." }
        : validationSniper(goldInfo, priceData.price);
      if (!sniperOr.ok && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")) {
        goldInfo = { ...goldInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null, reason: sniperOr.report };
      }

      // Veto commun réel : Risk Guardian vérifie solde et pertes.
      // Prioritaire et inchangé : arrêt après 2 pertes, reprise >= 80 %.
      const scorePctOr = goldInfo.scorePctOverride ?? (goldInfo.score == null ? null : (goldInfo.ictPetitTrade || goldInfo.opportuniteAgent) ? goldInfo.score : (goldInfo.score / 125) * 100);
      const risque = await vetoRisque(scorePctOr);

      // Auto-correction encadrée (2026-12-29, demande d'Ariirai) :
      // après une perte fermée, le même motif (symbole + stratégie +
      // sens + session Tahiti) doit passer un seuil relevé de +5
      // points pendant 24 h (+10 après 2 pertes, plafond +15 ; un
      // gain du motif efface la pénalité, jamais de bonus). Signaux
      // robot uniquement : la prise manuelle n'est jamais bloquée.
      let texteCorrectionOr = "";
      if (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") {
        const strategieOr = goldInfo.opportuniteAgent ? `AGENT OR ${goldInfo.agentDeclencheur}` : goldInfo.phaseTrade ? `AMD ${goldInfo.phaseTrade.type} ${goldInfo.phaseTrade.timeframe}` : goldInfo.ictPetitTrade ? "ICT GOLD PETIT TRADE" : "AMD + ICT GOLD";
        const seuilBaseOr = goldInfo.opportuniteAgent ? 70 : goldInfo.phaseTrade ? 85 : goldInfo.ictPetitTrade ? 65 : 60; // phase 85/100, ICT 70/100, AMD 85/125
        const penaliteOr = penalitePourSignal(signauxRef.current.XAUUSD, {
          symbol: "XAUUSD", strategy: strategieOr, sens: goldInfo.signal,
        });
        if (penaliteOr) {
          texteCorrectionOr = textePenalite(penaliteOr);
          if (scorePctOr == null || scorePctOr < seuilBaseOr + penaliteOr.points) {
            goldInfo = {
              ...goldInfo,
              signal: "NO_TRADE",
              entry: null, sl: null, tp: null,
              reason: `Signal bloqué par l'${texteCorrectionOr} : score ${scorePctOr == null ? "inconnu" : `${Math.round(scorePctOr)} %`} sous le seuil relevé ${seuilBaseOr + penaliteOr.points} % (base ${seuilBaseOr} %). Le robot corrige son erreur : même motif, exigence plus haute.`,
            };
          } else {
            goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | ${texteCorrectionOr} : seuil relevé ${seuilBaseOr + penaliteOr.points} % franchi par le score ${Math.round(scorePctOr)} %.` };
          }
        }
      }
      // Ouverture préparée Or : confirmation M5 précise exigée
      // (mèche aux 50 % FVG/order block, puis deuxième bougie
      // M5 en continuation ; M5 = point d'entrée seulement)
      // quand FVG frais + order block alignés ont préparé
      // l'ouverture dans le sens du signal validé.
      if ((goldInfo.signal === "BUY" || goldInfo.signal === "SELL") && !goldInfo.phaseTrade
        && preparationOr.prete && preparationOr.sens === goldInfo.signal) {
        goldInfo = confM5Or.ok
          ? { ...goldInfo, reason: `${goldInfo.reason} | Ouverture autorisée : confirmation M5 précise passée.` }
          : { ...goldInfo, reason: `${goldInfo.reason} | Confirmation M5 pas encore là (${confM5Or.texte}) : note nommée, pas veto perfectionniste, le setup stratégie/agent cohérent part en démo ou pending préparé.` };
      }
      // Consensus annonce Or 9/9 : votes depuis les lectures
      // réelles de ce cycle, preuve nommée par agent.
      const volumeSniperOr = analyzeVolumeSniper(candlesM15);
      const mtfOr = analyzeMultiTimeframe(candlesM15, candlesM5, candlesM1);
      let texteAnnonceOr = "";
      if (news.blocked && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")) {
        const sensSignalOr = goldInfo.signal;
        const dataOr = sensBougiesRecentes(candlesM5);
        const etatPosOr = etatPositionMt5(signauxRef.current.XAUUSD, "XAUUSD", battementRef.current);
        const posOr = positionOuverteGraphique(signauxRef.current.XAUUSD, "XAUUSD", battementRef.current);
        const votesOr = [
          { nom: "Risk Guardian", sens: risque.approved ? sensSignalOr : null, preuve: `contrôle risque réel : ${risque.reason}` },
          { nom: "Data Engine", sens: dataOr.sens, preuve: `données XM ${priceData.status}, ${dataOr.preuve}` },
          { nom: "News Intelligence", sens: news.calendarConnected ? sensSignalOr : null, preuve: `contrôle calendrier réel (ne devine pas la direction) : ${news.reason}` },
          { nom: "Liquidity Hunter", sens: phasesOr.candidat?.sens || sweepHunter.signal || null, preuve: sweepHunter.signal ? `sweep réel niveau ${sweepHunter.level.toFixed(2)}, il y a ${sweepHunter.age} bougie(s), retour ${sweepHunter.reclaimConfirmed ? "confirmé" : "non confirmé"}` : sweepHunter.reason },
          { nom: "Volume Sniper", sens: volumeSniperOr.sniperSignal || sensDepuisBiais(flux.sens), preuve: `${volumeSniperOr.sniperSignal ? `absorption M15 réelle : ${volumeSniperOr.sniperReason}` : `pas d'absorption sniper, flux volume estimé — XM ${flux.sens || "illisible"} (biais ${flux.biais ?? "--"}/100)`} ; ${flux.ok ? flux.texteVolumeProfile : flux.raison}` },
          { nom: "Market Intel", sens: mtfOr.coherent ? mtfOr.direction : sensDepuisBiais(indicators.trend), preuve: mtfOr.coherent ? `cohérence M15/M5/M1 réelle : ${mtfOr.reason}` : `pas de cohérence M15/M5/M1, tendance EMA H1 ${indicators.trend}` },
          { nom: "Order Flow / Stratégie", sens: sensDepuisBiais(flux.sens), preuve: `flux estimé — XM réel du cycle : ${flux.raison} ; ${flux.ok ? flux.texteVolumeProfile : "Volume Profile delta illisible ce cycle"}` },
          { nom: "Trailing Stop", sens: !etatPosOr.verifiable ? null : etatPosOr.nombre === 0 ? sensSignalOr : posOr?.sens || null, preuve: !etatPosOr.verifiable ? "position MT5 non vérifiable : battement exécuteur absent ou périmé" : etatPosOr.nombre === 0 ? "battement frais : aucune position MT5 XAUUSD" : posOr ? `battement frais : position MT5 ${posOr.sens} confirmée` : "battement frais : position MT5 confirmée mais sens absent de la mémoire" },
          { nom: "Sniper Entry", sens: sniperOr.ok ? sensSignalOr : null, preuve: `validation réelle entrée/SL/TP/ratio : ${sniperOr.report}` },
        ];
        const consensusOr = consensusAnnonce(votesOr, sensSignalOr, scorePctOr);
        texteAnnonceOr = consensusOr.texte;
        goldInfo = consensusOr.ok
          ? { ...goldInfo, reason: `${goldInfo.reason} | ${news.reason} ${consensusOr.texte} Trade annonce autorisé par le consensus, protections inchangées.` }
          : { ...goldInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null, reason: `Signal ${sensSignalOr} bloqué pendant l'annonce : ${news.reason} ${consensusOr.texte} Setup vu mais non tradé : ${goldInfo.reason}` };
      } else if (news.blocked) {
        texteAnnonceOr = "annonce : pas de consensus, aucun candidat validé à faire voter les 9 agents.";
      }
      let veto = !risque.approved || goldInfo.signal === "NO_TRADE";

      // Simplification validée par Ariirai le 30 décembre 2026 :
      // hors annonce, trois rôles clairs — sens (daily), déclencheur
      // (AMD/ICT/manipulation/distribution), garde-fous (données
      // fraîches, risque, calendrier, Sniper). Volume Sniper et
      // Trailing confirment et expliquent, sans veto en plus ; flux
      // estimé XM = une seule voix Order Flow (poids plafonné 15),
      // niveaux/phases = une seule voix Liquidity Hunter. Pendant
      // une annonce, le consensus 9/9 + 85 % ci-dessus reste seul
      // juge, inchangé. ICT exceptionnel contre daily déjà validé
      // garde son sens. Aucun critère baissé quand les agents ne
      // sont pas d'accord ; exécution rapide quand ils le sont.
      const sensAutoriseRolesOr = (goldInfo.fusionDailyIct || goldInfo.opportuniteAgent || goldInfo.phaseTrade?.type === "MANIPULATION")
        && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")
        ? goldInfo.signal : tendanceDaily.sensAutorise;
      const verdictRolesOr = news.blocked ? null : verdictHorsAnnonce({
        sensAutorise: sensAutoriseRolesOr,
        sensSignal: (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") ? goldInfo.signal : null,
        declencheurOk: goldInfo.signal === "BUY" || goldInfo.signal === "SELL",
        gardeFous: [
          { nom: "Data Engine", veto: priceData.status !== "LIVE", raison: `données XM ${priceData.status}` },
          { nom: "Risk Guardian", veto: !risque.approved, raison: risque.reason },
          { nom: "News Intelligence", veto: false, raison: news.reason },
          { nom: "Sniper Entry", veto: !sniperOr.ok && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL"), raison: sniperOr.report },
        ],
        confirmations: [
          { nom: "Volume Sniper", sens: volumeSniperOr.sniperSignal || null },
          { nom: "Trailing Stop", sens: null },
        ],
      });
      if (verdictRolesOr && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")) {
        goldInfo = verdictRolesOr.ok
          ? { ...goldInfo, reason: `${goldInfo.reason} | Rôles hors annonce : ${verdictRolesOr.texte} ${TEXTE_VOIX_UNIQUES_OR}` }
          : { ...goldInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null, reason: `Rôles hors annonce : ${verdictRolesOr.texte} Setup vu mais non tradé : ${goldInfo.reason}` };
        veto = !risque.approved || goldInfo.signal === "NO_TRADE";
      }

      // Repères dessinés sur le graphique Or (29 décembre 2026,
      // demande d'Ariirai : « il faut qu'il dessine d'abord le
      // plus haut, le plus bas, comme la bougie journalière ») :
      // mêmes niveaux PDH/PDL/50 % et mêmes 3 zones H1 les plus
      // proches que les rapports, transmis au graphique pour
      // affichage seulement. Aucun effet sur la décision ; si
      // les niveaux sont indisponibles, rien n'est dessiné.
      goldInfo = {
        ...goldInfo,
        reperesGraphique: {
          pdhPdl: veilleOr.ok
            ? { pdh: veilleOr.pdh, pdl: veilleOr.pdl, milieu: veilleOr.milieu }
            : null,
          zonesH1: (reperageH1.zonesAffichage || reperageH1.zones || []).slice(0, 3).map((z) => ({
            type: z.type, sens: z.sens, bas: z.bas, haut: z.haut, mitigee: z.mitigee,
            suiviOb: Boolean(suiviObOr.zone && z.type === "OB" && suiviObOr.zone.timeframe === "H1"
              && z.sens === suiviObOr.zone.sens
              && Math.abs(z.bas - suiviObOr.zone.bas) < 0.01
              && Math.abs(z.haut - suiviObOr.zone.haut) < 0.01),
            suivi: Boolean(suiviFvgOr.zone && z.type === "FVG" && suiviFvgOr.zone.timeframe === "H1"
              && z.sens === suiviFvgOr.zone.sens
              && Math.abs(z.bas - suiviFvgOr.zone.bas) < 0.01
              && Math.abs(z.haut - suiviFvgOr.zone.haut) < 0.01),
          })),
          position: positionOuverteGraphique(signauxRef.current.XAUUSD, "XAUUSD", battementRef.current),
          positions: positionsOuvertesGraphique(signauxRef.current.XAUUSD, "XAUUSD", battementRef.current),
        },
      };

      patchRobot(ROBOT_OR, {
        dataSource: `${priceData.source || "XM"} — ${priceData.status}`,
        bougiesM5: candlesM5,
        strategyInfo: goldInfo,
        decision: {
          action: goldInfo.signal === "NO_TRADE" ? "NO_TRADE" : goldInfo.phaseTrade ? `${goldInfo.phaseTrade.type} ${goldInfo.phaseTrade.timeframe} ${goldInfo.signal}` : goldInfo.ictPetitTrade ? `ICT ${goldInfo.signal}` : `AMD+ICT ${goldInfo.signal}`,
          risk: "<= 0.50%",
          confidence: goldInfo.score != null ? goldInfo.phaseTrade ? `Score phase ${goldInfo.score}/100` : goldInfo.ictPetitTrade ? `Score ICT ${goldInfo.score}/100` : `Score AMD+ICT ${goldInfo.score}/125` : `Phase ${goldInfo.phase || "--"}`,
          veto,
        },
        cycle: {
          action: goldInfo.signal,
          signal: goldInfo.signal,
          logs: [`[AMD Gold] : ${goldInfo.signal} — ${goldInfo.reason}`],
        },
      });

      // Agents branchés pour de vrai (29 décembre 2026) : Volume
      // Sniper lit son détecteur d'absorption M15 et Trailing la
      // position EXECUTED de la mémoire, en rapport seulement.
      // Market Intel rapporte la cohérence M15/M5/M1, les EMA H1
      // et la confirmation de structure M15 appliquée plus haut
      // (+5 dans le sens du signal, contraire signalé sans blocage).
      const tendanceEmaOr = indicators.trend === "BULLISH" ? "haussière" : indicators.trend === "BEARISH" ? "baissière" : "range";
      const derniereM5Or = candlesM5[candlesM5.length - 1];
      // Étiquettes daily des rapports (affichage seulement, voir
      // etiquetteDaily plus haut) : Volume Sniper, flux Order
      // Flow, sentiment proxy PAXG, biais Market Intel.
      const etiquetteVolumeDaily = volumeSniperOr.sniperSignal
        ? etiquetteDaily(volumeSniperOr.sniperSignal, "Candidat Volume Sniper") : rappelDaily;
      const etiquetteFluxDaily = flux.ok
        ? etiquetteDaily(sensDepuisBiais(flux.sens), "Flux Order Flow") : rappelDaily;
      const etiquetteProxyDaily = proxyOr?.ok
        ? ` ${etiquetteDaily(sensDepuisBiais(proxyOr.sentiment), "Sentiment proxy PAXG")}` : "";
      const contrairesMarket = [
        ["biais AMD", sensDepuisBiais(goldInfo.biais)],
        ["tendance EMA H1", sensDepuisBiais(indicators.trend)],
        ["cohérence M15/M5/M1", mtfOr.coherent ? mtfOr.direction : null],
      ].filter(([, sens]) => tendanceDaily.sensAutorise
        && (sens === "BUY" || sens === "SELL") && sens !== tendanceDaily.sensAutorise);
      const texteCorrespondanceMarket = !tendanceDaily.sensAutorise
        ? ` | Correspondance daily : ${rappelDaily}`
        : contrairesMarket.length
          ? ` | ⚠️ Correspondance daily : ${contrairesMarket.map(([nom, sens]) => `${nom} ${sens}`).join(", ")} contraire(s) à la tendance daily ${motTendanceDaily} (${tendanceDaily.sensAutorise} seulement) : observation seulement, non tradé(s).`
          : ` | Correspondance daily : aucun biais contraire affiché ci-dessus, ${rappelDaily}`;
      const texteCorrespondanceStrategie = tendanceDaily.sensAutorise
        ? ` | Correspondance daily (fusion daily + ICT) : ${rappelDaily} Tout candidat/setup contraire mentionné ci-dessus est non tradé, sauf petit trade ICT exceptionnel étiqueté comme tel.`
        : ` | Correspondance daily : ${rappelDaily}`;
      const candidatContraireDaily = (sens) => Boolean(tendanceDaily.sensAutorise
        && (sens === "BUY" || sens === "SELL") && sens !== tendanceDaily.sensAutorise);
      const rapportsOr = {
        risk: { status: risque.approved ? "ok" : "veto", report: `${texteCorrectionOr ? `${risque.reason} | ${texteCorrectionOr}` : risque.reason} | ${rappelDaily}` },
        data: { status: "ok", report: `XM via Supabase ${priceData.status}, bougies 1h=${candles1h.length} M15=${candlesM15.length} M5=${candlesM5.length} M1=${candlesM1.length}${heureTahiti(derniereM5Or?.time) ? `, dernière M5 fermée ouverte à ${heureTahiti(derniereM5Or.time)} Polynésie, clôturée à ${heureTahiti(new Date(Date.parse(derniereM5Or.time) + 300000).toISOString())} (bougie en formation exclue des lectures, prix LIVE séparé : l'heure d'ouverture n'est pas un retard de données)` : ""}, prix ${priceData.price} | ${rappelDaily}` },
        news: { status: news.blocked ? "veto" : news.calendarConnected ? "ok" : "idle", report: `${news.reason} | ${rappelDaily}` },
        liquidity: { status: liquiditeOr.ok && !candidatContraireDaily(liquiditeOr.sens) ? "ok" : "idle", report: `${liquiditeOr.texte} | ${texteHunter} | ${veilleOr.texte} | ${phasesOr.texte}` },
        volume: flux.ok
          ? { status: volumeSniperOr.sniperSignal && !candidatContraireDaily(volumeSniperOr.sniperSignal) ? "ok" : "idle", report: `${flux.texteVolumeProfile} ; VWAP 24h indicateurs=${indicators.vwap} POC 24h indicateurs (24 bougies H1, source différente du POC profil agent Order Flow calculé sur les 100 dernières bougies M5, même fenêtre que le panneau Order Flow M5)=${indicators.poc} | Absorption M15 (estimé — XM) : volume dernière bougie ${volumeSniperOr.volumeRatio}x la moyenne${volumeSniperOr.sniperSignal ? `, ${volumeSniperOr.sniperReason} (candidat NON validé)` : ", aucune absorption sniper détectée"}. ${etiquetteVolumeDaily} Observation seulement : décision inchangée.` }
          : { status: "idle", report: `${flux.raison} | Absorption M15 (estimé — XM) : volume ${volumeSniperOr.volumeRatio}x la moyenne${volumeSniperOr.sniperSignal ? `, ${volumeSniperOr.sniperReason} (candidat NON validé)` : ", aucune absorption sniper détectée"}. ${etiquetteVolumeDaily} Observation seulement : décision inchangée.` },
        // Journal des presque-trades refusés (30 décembre 2026) :
        // sans SQL nouveau, la dernière raison de refus complète
        // est affichée ici et gardée dans l'historique des
        // rapports d'agents existant.
        strategie: flux.ok
          ? { status: goldInfo.signal === "NO_TRADE" ? "idle" : "ok", report: `Order Flow (estimé — XM) : ${flux.raison}. ${etiquetteFluxDaily} | ${texteProxyOr(proxyOr)}${etiquetteProxyDaily} | Stratégie : ${goldInfo.reason}${goldInfo.signal === "NO_TRADE" ? ` | Dernier refus (presque-trade) : ${goldInfo.reason}` : ""}${texteCorrespondanceStrategie}` }
          : { status: "idle", report: `${flux.raison}. ${etiquetteFluxDaily} | ${texteProxyOr(proxyOr)}${etiquetteProxyDaily} | Stratégie : ${goldInfo.reason}${goldInfo.signal === "NO_TRADE" ? ` | Dernier refus (presque-trade) : ${goldInfo.reason}` : ""}${texteCorrespondanceStrategie}` },
        market: { status: (mtfOr.coherent && !candidatContraireDaily(mtfOr.direction)) || pointsStructureM15 > 0 || pointsZonesH1 > 0 ? "ok" : "idle", report: `${tendanceDaily.texte} | Lecture technique Or : phase AMD ${goldInfo.phase || "--"}${goldInfo.biais ? `, biais ${goldInfo.biais.toLowerCase()}` : ""}, tendance EMA H1 ${tendanceEmaOr} (EMA20 ${indicators.ema20}, EMA50 ${indicators.ema50}, EMA200 ${indicators.ema200}), RSI H1 ${indicators?.rsi14 ?? "--"}, ATR H1 ${indicators?.atr14 ?? "--"}, VWAP 24h indicateurs ${indicators.vwap}, POC 24h indicateurs (24 bougies H1, source différente du POC profil du graphique selon timeframe affiché et du POC agent Order Flow sur les 100 dernières bougies M5, même fenêtre que le panneau M5) ${indicators.poc} | ${mtfOr.reason}${texteStructureM15 ? ` | ${texteStructureM15}.` : " Structure M15 : pas de signal AMD/ICT ce cycle, confirmation non appliquée (jamais un déclencheur seul)."} | ${reperageH1.texte} | Validation H1 seule Or : ${suiviFvgOr.texte} | ${suiviObOr.texte} | ${liquiditeOr.texte} | ${preparationOr.texte} | ${confM5Or.texte}${texteZonesH1 ? ` | ${texteZonesH1}.` : " Confirmation zone H1 : pas de signal AMD/ICT ce cycle, non appliquée (jamais un déclencheur seul)."}` + ` | ${phasesOr.texte}` + texteCorrespondanceMarket },
        trailing: rapportTrailing(signauxRef.current.XAUUSD, priceData.price, 2, tendanceDaily.sensAutorise, "XAUUSD", battementRef.current),
        sniper: { status: sniperOr.ok && goldInfo.signal !== "NO_TRADE" ? "ok" : "idle", report: `${sniperOr.report} ${(goldInfo.signal === "BUY" || goldInfo.signal === "SELL") ? etiquetteDaily(goldInfo.signal, "Signal validé", Boolean(goldInfo.fusionDailyIct)) : rappelDaily}` },
      };
      rapportsOr.volume = { ...rapportsOr.volume, report: `${rapportsOr.volume.report} | Rôle confirmation seulement : ${TEXTE_VOIX_UNIQUES_OR}` };
      rapportsOr.market = { ...rapportsOr.market, report: `${rapportsOr.market.report} | Rôle sens daily ; niveaux/phases en rapport seulement, voix Liquidity Hunter.` };
      if (texteAnnonceOr) {
        for (const cle of Object.keys(rapportsOr)) rapportsOr[cle] = { ...rapportsOr[cle], report: `${rapportsOr[cle].report} | ${texteAnnonceOr}` };
        if (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") rapportsOr.news = { ...rapportsOr.news, status: "ok" };
      }
      // Fusion des 9 agents Or + lecture Order Flow professionnelle
      // de chacun (validé par Ariirai le 30 décembre 2026) : même
      // contexte partagé du cycle, mêmes paramètres synchronisés,
      // chaque agent dit ce que le flux confirme ou contredit pour
      // son rôle, sans deviner. Aucun nouveau blocage ni point hors
      // annonce ; la décision reste celle d'AMD/ICT.
      const sensRefOr = (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")
        ? goldInfo.signal : tendanceDaily.sensAutorise;
      const fluxSensOr = flux.ok ? sensDepuisBiais(flux.sens) : null;
      const proOr = (role) => flux.ok
        ? `flux ${flux.sens} estimé — XM, biais ${flux.biais}/100, delta ${flux.deltaPct} % du volume, divergence ${flux.divergence}, prix ${flux.positionVA}, POC ${flux.poc ?? "--"} VAH ${flux.vaHigh ?? "--"} VAL ${flux.vaLow ?? "--"} (Value Area 70 %) ; pour ${role}, ${sensRefOr && fluxSensOr === sensRefOr ? "le flux confirme le sens de référence" : sensRefOr && fluxSensOr ? "le flux contredit le sens de référence, dit en clair sans blocage ajouté" : "le flux est neutre ou sans sens clair, aucune confirmation inventée"} ; ${texteParametresOrderFlow("XAUUSD")}.`
        : `Order Flow estimé — XM illisible ce cycle (${flux.raison}) ; pour ${role}, aucune confirmation de flux inventée.`;
      const etatPosFusionOr = etatPositionMt5(signauxRef.current.XAUUSD, "XAUUSD", battementRef.current);
      const posFusionOr = positionOuverteGraphique(signauxRef.current.XAUUSD, "XAUUSD", battementRef.current);
      const lecturesOr = {
        risk: { nom: "Risk Guardian", sens: risque.approved ? sensRefOr : null, statut: rapportsOr.risk.status, preuve: `contrôle risque réel : ${risque.reason}`, lectureOrderFlow: proOr("le risque") },
        data: { nom: "Data Engine", sens: sensBougiesRecentes(candlesM5).sens, statut: rapportsOr.data.status, preuve: sensBougiesRecentes(candlesM5).preuve, lectureOrderFlow: proOr("la qualité des données") },
        news: { nom: "News Intelligence", sens: news.calendarConnected ? sensRefOr : null, statut: rapportsOr.news.status, preuve: `contrôle calendrier réel : ${news.reason}`, lectureOrderFlow: proOr("le contexte d'annonce") },
        liquidity: { nom: "Liquidity Hunter", sens: sweepHunter.signal || liquiditeOr.sens || null, statut: rapportsOr.liquidity.status, preuve: sweepHunter.signal ? `sweep réel niveau ${sweepHunter.level.toFixed(2)}, retour ${sweepHunter.reclaimConfirmed ? "confirmé" : "non confirmé"}` : liquiditeOr.texte, lectureOrderFlow: proOr("la liquidité balayée") },
        volume: { nom: "Volume Sniper", sens: volumeSniperOr.sniperSignal || fluxSensOr, statut: rapportsOr.volume.status, preuve: volumeSniperOr.sniperSignal ? `absorption M15 : ${volumeSniperOr.sniperReason}` : `volume M15 ${volumeSniperOr.volumeRatio}x la moyenne, aucune absorption sniper`, lectureOrderFlow: proOr("l'absorption et le POC") },
        market: { nom: "Market Intel", sens: mtfOr.coherent ? mtfOr.direction : sensDepuisBiais(indicators.trend), statut: rapportsOr.market.status, preuve: mtfOr.coherent ? `cohérence M15/M5/M1 : ${mtfOr.reason}` : `tendance EMA H1 ${indicators.trend}`, lectureOrderFlow: proOr("la structure H1/M15/M5") },
        strategie: { nom: "Order Flow / Stratégie", sens: fluxSensOr, statut: rapportsOr.strategie.status, preuve: flux.ok ? flux.raison : flux.raison, lectureOrderFlow: proOr("la stratégie AMD/ICT") },
        trailing: { nom: "Trailing Stop", sens: !etatPosFusionOr.verifiable ? null : etatPosFusionOr.nombre === 0 ? sensRefOr : posFusionOr?.sens || null, statut: rapportsOr.trailing.status, preuve: !etatPosFusionOr.verifiable ? "position MT5 non vérifiable, battement absent ou périmé" : etatPosFusionOr.nombre === 0 ? "battement frais : aucune position MT5 XAUUSD" : `battement frais : ${etatPosFusionOr.nombre} position(s) MT5 XAUUSD robot/manuel en parallèle`, lectureOrderFlow: proOr("la gestion de la position ouverte") },
        sniper: { nom: "Sniper Entry", sens: sniperOr.ok ? sensRefOr : null, statut: rapportsOr.sniper.status, preuve: `validation entrée/SL/TP/ratio : ${sniperOr.report}`, lectureOrderFlow: proOr("le point d'entrée M5") },
      };
      const fusionOr = construireFusionEquipe({
        equipe: "Or", sensReference: sensRefOr,
        lectures: Object.values(lecturesOr),
        contexte: `${tendanceOr.texte} Tendance daily ${motTendanceDaily}, sens principal ${tendanceDaily.sensAutorise || "aucun"}, ${flux.ok ? flux.texteVolumeProfile : "flux estimé — XM illisible"}, annonce ${news.blocked ? "USD High en cours, consensus 9/9 exigé" : "hors fenêtre"}, position MT5 ${etatPosFusionOr.verifiable ? `${etatPosFusionOr.nombre} confirmée(s) par battement frais` : "non vérifiable"}.`,
      });
      const rapportsOrFusionnes = appliquerFusionRapports(rapportsOr, lecturesOr, fusionOr);
      patchRobot(ROBOT_OR, {
        cycle: {
          action: goldInfo.signal, signal: goldInfo.signal,
          logs: [`[AMD Gold] : ${goldInfo.signal} — ${goldInfo.reason}`, `[Fusion Or] ${fusionOr.verdict}`, `[Rôles Or] ${news.blocked ? "annonce : consensus 9/9 seul juge" : verdictRolesOr.texte}`],
        },
      });
      await ecrireRapportsAgents("XAUUSD", rapportsOrFusionnes);
      // Mesure agent par agent : ligne journal decision_roles,
      // lectures réelles du cycle, aucun résultat inventé.
      await ecrireRapportAgent("decision_roles", "Décision rôles Or", "XAUUSD",
        veto ? "idle" : "ok",
        ligneMesureDecision({
          equipe: "OR", signal: goldInfo.signal,
          sensAutorise: sensAutoriseRolesOr,
          verdict: news.blocked
            ? { ok: goldInfo.signal === "BUY" || goldInfo.signal === "SELL", bloqueurs: goldInfo.signal === "NO_TRADE" ? [texteAnnonceOr || "annonce sans consensus"] : [], notes: [] }
            : verdictRolesOr,
          lectures: Object.values(lecturesOr), annonce: news.blocked, agentDeclencheur: goldInfo.agentDeclencheur || goldInfo.phase || null, raison: goldInfo.reason,
        }));

      if (!veto && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") && !posRobotOr.ouverte) {
        await envoyerSignalValide({
          source: goldInfo.opportuniteAgent ? `AGENT OR ${goldInfo.agentDeclencheur}` : goldInfo.phaseTrade ? `AMD ${goldInfo.phaseTrade.type} ${goldInfo.phaseTrade.timeframe}` : goldInfo.ictPetitTrade ? "ICT GOLD PETIT TRADE" : "AMD + ICT GOLD",
          commentaire: `${goldInfo.agentDeclencheur ? `AGENT_DECLENCHEUR=${goldInfo.agentDeclencheur} | ` : ""}${goldInfo.phaseTrade ? `PHASE=${goldInfo.phaseTrade.type} TF=${goldInfo.phaseTrade.timeframe} H1_TETE=oui | ` : ""}${goldInfo.reason || ""}`,
          symbol: "XAUUSD",
          signal: goldInfo.signal,
          price: goldInfo.entry,
          sl: goldInfo.sl,
          tp: goldInfo.tp,
          scorePct: scorePctOr,
        });
      }
    } catch (err) {
      patchRobot(ROBOT_OR, { error: err?.message || "Erreur GOLD" });
    } finally {
      busyRef.current.XAUUSD = false;
      patchRobot(ROBOT_OR, { running: false });
    }
  }, [patchRobot, envoyerSignalValide, ecrireRapportsAgents, agentArrete, vetoRisque, validationSniper]);

  // ---- Cycle du robot BTC (stratégie actuelle, inchangée) ----
  const runBtcStrategy = useCallback(async (isAuto = false) => {
    if (busyRef.current.BTCUSD) return;
    if (controlsRef.current.btc_strategy_agent === false) {
      patchRobot(ROBOT_BTC, {
        strategyInfo: { signal: "NO_TRADE", reason: "Robot BTC arrêté" },
      });
      return;
    }

    busyRef.current.BTCUSD = true;
    patchRobot(ROBOT_BTC, {
      running: true,
      error: "",
      ...(isAuto ? { lastAutoRun: new Date() } : {}),
    });

    try {
      const priceData = await fetchMarketPrice("BTCUSD");
      if (priceData.status !== "LIVE" || !(priceData.price > 0)) {
        patchRobot(ROBOT_BTC, {
          strategyInfo: { signal: "NO_TRADE", reason: `Binance ${priceData.status} : pas de prix BTC réel, aucun repli sur un ancien prix` },
          decision: { action: "NO_TRADE", risk: "<= 0.50%", confidence: "--", veto: true },
        });
        return;
      }
      // Les 9 agents servent uniquement l'Or (décision d'Ariirai,
      // 2026-12-27) : aucun agent dans le cycle BTC.
      const [candles4h, candles1h, candlesM15, candlesM5] = await Promise.all([
        fetchHistoricalData("BTCUSD", "4h", 260),
        fetchHistoricalData("BTCUSD", "1h", 300),
        fetchHistoricalData("BTCUSD", "15m", 200),
        fetchHistoricalData("BTCUSD", "5m", 200),
      ]);

      // Stratégie BTC propre : Tendance H4, Cassure H1, Retest M15.
      // L'AMD/ICT reste réservée à l'Or, jamais sur le BTC.
      // Priorité absolue à la principale (30 décembre 2026,
      // Ariirai) : grande occasion validée = entrée directe via
      // la chaîne existante. Les petits trades BTC, très prudents
      // en contre-tendance, ne prennent le relais que si la
      // principale n'a pas de signal ; ils ne la bloquent ni ne
      // la retardent jamais. Une position par symbole inchangée
      // (exécuteur PC).
      let btcInfo = evaluateBtcTrend({
        candles4h, candles1h, candlesM15, candlesM5,
        price: priceData.price,
      });
      const petitBtc = evaluateBtcPetitTrade({
        candles4h, candlesM15, price: priceData.price,
      });
      // Tendance explicite BTC (30 décembre 2026 soir, Ariirai) :
      // régime H4 + court terme M15 réel. H4 neutre + M15 positif
      // = tendance BTC POSITIVE dite en clair ; un petit trade
      // agent SELL contre elle exige score renforcé >= 85 (le
      // SELL score 73 contre tendance positive de ce soir ne
      // passerait plus). Principale validée et manuel : jamais
      // bloqués par la tendance.
      const tendanceBtc = tendanceExplicite({
        equipe: "BTC",
        sensPrincipal: petitBtc.regime === "HAUSSIER" ? "BUY" : petitBtc.regime === "BAISSIER" ? "SELL" : null,
        preuvePrincipal: `régime H4 ${petitBtc.regime ? petitBtc.regime.toLowerCase() : "illisible"}`,
        candlesCourtTerme: candlesM15, etiquetteCourtTerme: "court terme M15", decimales: 0,
      });
      // Paramètres Volume Profile d'Ariirai (30 décembre 2026) :
      // Volume Cassure et le journal BTC lisent le même profil
      // delta Binance réel, Value Area 70 %, POC jaune, VAH bleue,
      // VAL rouge. Confirmation seulement : aucun score, aucun
      // seuil et aucune décision BTC ne changent ici.
      const profilBtc = calculerVolumeProfileDeltaBtc(candlesM5, priceData.price);
      // Lecture accumulation/manipulation/distribution M5/M15/H1
      // aussi visualisée par les agents BTC (H1 tête, M15 prépare,
      // M5 exécute), BUY et SELL, rapports seulement : l'AMD reste
      // Or uniquement, la décision BTC principale/petits trades
      // et ses seuils sont inchangés.
      const phasesBtc = analyserPhasesAmdMultiTimeframes({
        candlesM5, candlesM15, candles1h, price: priceData.price, risqueMaxPoints: 250,
      });
      const posRobotBtc = positionRobotOuverte(signauxRef.current.BTCUSD, "BTCUSD", battementRef.current);
      // Order Flow BTC réel du cycle (fusion synchronisée, validée
      // le 30 décembre 2026) : imbalance 3 fois/stacked 3 et big
      // trades notables 100 000 dollars depuis les aggTrades
      // Binance, en observation seulement. Échec Binance dit
      // honnêtement, jamais inventé, cycle BTC non cassé.
      let fluxBtcReel = null;
      try {
        fluxBtcReel = await chargerOrderFlowBtc("M5");
      } catch (errFluxBtc) {
        fluxBtcReel = { ok: false, raison: `Order Flow Binance réel indisponible ce cycle (${errFluxBtc?.message || "erreur"})` };
      }
      const texteImbalanceBtc = fluxBtcReel?.ok
        ? ` ${fluxBtcReel.imbalance.texte} ; big trades notables >= ${PARAMETRES_ORDER_FLOW.btc.bigTradeNotableUsdt.toLocaleString("fr-FR")} dollars dans la fenêtre récente : ${fluxBtcReel.bigTrades.length} print(s)${fluxBtcReel.bigTrades.length ? `, plus récent ${fluxBtcReel.bigTrades[0].sens} ${Math.round(fluxBtcReel.bigTrades[0].notionnel).toLocaleString("fr-FR")} dollars à ${Math.round(fluxBtcReel.bigTrades[0].prix)}` : ""} (robot seulement, manuel jamais bloqué par ce seuil).`
        : ` ${fluxBtcReel.raison} : imbalance et big trades non lus ce cycle, rien d'inventé.`;
      // Suivi retracement FVG BTC en direct (petit trade M15,
      // frais d'abord ; principale prioritaire inchangée).
      const suiviFvgBtc = suiviRetracementFvg({
        listes: [{ timeframe: "M15", candles: candlesM15, fenetre: 96, ageMax: 96, minutes: 15 }],
        execCandles: candlesM15, price: priceData.price,
        sensPrefere: petitBtc.regime === "HAUSSIER" ? "BUY" : petitBtc.regime === "BAISSIER" ? "SELL" : null,
        decimales: 0, etiquette: "BTC petit trade",
      });
      const suiviObBtc = suiviOrderBlockFormation({
        listes: [{ timeframe: "M15", candles: candlesM15, fenetre: 96, ageMax: 96, minutes: 15 }],
        execCandles: candlesM5, price: priceData.price,
        sensPrefere: petitBtc.regime === "HAUSSIER" ? "BUY" : petitBtc.regime === "BAISSIER" ? "SELL" : null,
        decimales: 0, etiquette: "BTC petit trade",
      });
      const preparationBtc = preparationOuverture({
        suiviFvg: suiviFvgBtc, suiviOb: suiviObBtc, price: priceData.price,
        decimales: 0, etiquette: "BTC petit trade", risqueParPoint: 0.01, candlesM5,
      });
      const confM5Btc = confirmationM5(candlesM5, preparationBtc.sens, 0, preparationBtc);
      const principaleValidee = btcInfo.signal === "BUY" || btcInfo.signal === "SELL";
      if (!principaleValidee && (petitBtc.signal === "BUY" || petitBtc.signal === "SELL")) {
        btcInfo = {
          ...petitBtc,
          niveau: btcInfo.niveau ?? null,
          touches: btcInfo.touches ?? null,
          reason: `${petitBtc.reason} | Principale en attente : ${btcInfo.reason}`,
        };
      } else if (!principaleValidee) {
        btcInfo = { ...btcInfo, reason: `${btcInfo.reason} | ${petitBtc.reason}` };
      } else {
        btcInfo = { ...btcInfo, reason: `${btcInfo.reason} | Grande occasion principale validée : entrée directe prioritaire, petit trade BTC en attente ce cycle.` };
      }
      btcInfo = { ...btcInfo, phasesLecture: phasesBtc, reason: `${btcInfo.reason} | Lecture phases BTC M5/M15/H1 (rapport seulement, AMD Or uniquement) : ${phasesBtc.texte} | ${profilBtc.texte} | ${suiviFvgBtc.texte} | ${suiviObBtc.texte} | ${preparationBtc.texte} | ${confM5Btc.texte}`, suiviFvg: suiviFvgBtc, suiviOb: suiviObBtc, preparationOuverture: preparationBtc, confirmationM5: confM5Btc, volumeProfile: profilBtc };
      if (btcInfo.signal === "NO_TRADE" && !posRobotBtc.ouverte) {
        const opportuniteBtc = opportuniteAgentFusionnee({
          etiquette: "BTC", preparation: preparationBtc, confM5: confM5Btc,
          suiviFvg: suiviFvgBtc, suiviOb: suiviObBtc, profil: profilBtc,
          fluxSens: petitBtc.petit?.fluxDansSens ? petitBtc.petit.sens : petitBtc.petit?.fluxContraireFort ? (petitBtc.petit.sens === "BUY" ? "SELL" : "BUY") : null,
          fluxForce: petitBtc.petit?.fluxContraireFort ? 70 : 30,
          candlesM5, price: priceData.price, risqueParPoint: 0.01, pendingMax: 500,
          sensAutorise: tendanceBtc.sens,
          decimales: 0, tendance: tendanceBtc,
        });
        if (opportuniteBtc.signal === "BUY" || opportuniteBtc.signal === "SELL") {
          btcInfo = { ...btcInfo, ...opportuniteBtc, reason: `${opportuniteBtc.reason} | Stratégies en attente ce cycle : ${btcInfo.reason}` };
        } else if (opportuniteBtc.reasonRefusAgent) {
          btcInfo = { ...btcInfo, reason: `${btcInfo.reason} | ${opportuniteBtc.reasonRefusAgent}` };
        }
      }
      // Petit trade BTC contre tendance explicite : score
      // renforcé >= 85 et conditions complètes déjà exigées par
      // evaluateBtcPetitTrade, sinon refus nommé. La principale
      // validée (btcPetitTrade absent) n'est pas touchée.
      if (btcInfo.btcPetitTrade && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")) {
        const refusTendanceBtc = refusContreTendance({
          tendance: tendanceBtc, signal: btcInfo.signal, score: btcInfo.score, nomTrade: "Petit trade BTC",
        });
        if (refusTendanceBtc) {
          btcInfo = { ...btcInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null,
            reason: `${refusTendanceBtc} Setup vu mais non tradé : ${btcInfo.reason}` };
        }
      }
      btcInfo = { ...btcInfo, tendanceExplicite: tendanceBtc,
        reason: `${tendanceBtc.texte} | ${btcInfo.reason}` };
      const strategieBtcNom = btcInfo.opportuniteAgent && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")
        ? `AGENT BTC ${btcInfo.agentDeclencheur}`
        : btcInfo.btcPetitTrade && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")
        ? "BTC PETIT TRADE"
        : "BTC TENDANCE CASSURE RETEST";
      const seuilBaseBtc = btcInfo.opportuniteAgent ? 70 : btcInfo.btcPetitTrade && btcInfo.contreTendance ? 80 : 65;

      // Validation finale BTC (agent BTC séparé, pas le Sniper Or).
      const validationBtc = validationSniper(btcInfo, priceData.price);
      if (!validationBtc.ok && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")) {
        btcInfo = { ...btcInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null, reason: validationBtc.report };
      }
      // Même calendrier économique que l'Or : fenêtre NO_TRADE
      // 30 min avant/après les annonces USD à fort impact.
      const newsBtc = await checkNews();
      // Règle annonce du 30 décembre 2026 : le candidat BTC
      // (principale prioritaire ou petit trade) continue son
      // parcours, puis consensus 9/9 des agents BTC compté plus
      // bas depuis leurs lectures réelles. Sans consensus 9/9
      // même direction + score renforcé ≥ 85/100, NO_TRADE.
      if (newsBtc.blocked && btcInfo.signal === "NO_TRADE") {
        btcInfo = { ...btcInfo, reason: `${btcInfo.reason} | ${newsBtc.reason} annonce : pas de consensus, aucun candidat validé à faire voter les 9 agents.` };
      }
      const risque = await vetoRisque(btcInfo.score ?? null);
      // Auto-correction encadrée (2026-12-29) : même règle que l'Or,
      // motif BTC + stratégie + sens + session Tahiti, seuil de base
      // 70/100 relevé de +5 points par perte du motif sur 24 h
      // (plafond +15, gain = pénalité effacée sans bonus). Risk
      // Guardian reste prioritaire ; le manuel n'est jamais bloqué.
      let texteCorrectionBtc = "";
      if (btcInfo.signal === "BUY" || btcInfo.signal === "SELL") {
        const penaliteBtc = penalitePourSignal(signauxRef.current.BTCUSD, {
          symbol: "BTCUSD", strategy: strategieBtcNom, sens: btcInfo.signal,
        });
        if (penaliteBtc) {
          texteCorrectionBtc = textePenalite(penaliteBtc);
          if (btcInfo.score == null || btcInfo.score < seuilBaseBtc + penaliteBtc.points) {
            btcInfo = {
              ...btcInfo,
              signal: "NO_TRADE",
              entry: null, sl: null, tp: null,
              reason: `Signal bloqué par l'${texteCorrectionBtc} : score ${btcInfo.score == null ? "inconnu" : `${btcInfo.score}/100`} sous le seuil relevé ${seuilBaseBtc + penaliteBtc.points}/100 (base ${seuilBaseBtc}/100). Le robot corrige son erreur : même motif, exigence plus haute.`,
            };
          } else {
            btcInfo = { ...btcInfo, reason: `${btcInfo.reason} | ${texteCorrectionBtc} : seuil relevé ${seuilBaseBtc + penaliteBtc.points}/100 franchi par le score ${btcInfo.score}/100.` };
          }
        }
      }
      // Ouverture préparée BTC : confirmation M5 précise exigée
      // (mèche aux 50 % FVG/order block, puis deuxième bougie
      // M5 en continuation ; M5 = point d'entrée seulement)
      // quand la préparation petit trade est alignée au signal.
      // La grande occasion principale sans préparation alignée
      // garde son entrée directe prioritaire inchangée.
      if ((btcInfo.signal === "BUY" || btcInfo.signal === "SELL")
        && preparationBtc.prete && preparationBtc.sens === btcInfo.signal) {
        btcInfo = confM5Btc.ok
          ? { ...btcInfo, reason: `${btcInfo.reason} | Ouverture autorisée : confirmation M5 précise passée.` }
          : { ...btcInfo, reason: `${btcInfo.reason} | Confirmation M5 pas encore là (${confM5Btc.texte}) : note nommée, pas veto perfectionniste, setup cohérent part en démo ou pending préparé.` };
      }
      let veto = !risque.approved || btcInfo.signal === "NO_TRADE";
      const phase = btcInfo.phase || "--";
      // Volume Cassure et Retest M15 branchés pour de vrai en
      // rapport seulement (29 décembre 2026) : vrais chiffres des
      // bougies Binance du cycle, au lieu de recopier la phase ou
      // la raison commune. Aucun effet sur la décision ci-dessus.
      const derniereH1Btc = candles1h[candles1h.length - 1];
      const volsH1Btc = candles1h.slice(-21, -1).map((c) => c.volume || 0);
      const volMoyenH1Btc = volsH1Btc.length ? volsH1Btc.reduce((a, x) => a + x, 0) / volsH1Btc.length : 0;
      const ratioVolBtc = volMoyenH1Btc > 0 ? (derniereH1Btc?.volume || 0) / volMoyenH1Btc : null;
      const sensBtc = btcInfo.regime === "HAUSSIER" ? "BUY" : btcInfo.regime === "BAISSIER" ? "SELL" : null;
      const cassureVueBtc = btcInfo.niveau && sensBtc
        ? (sensBtc === "BUY" ? derniereH1Btc.close > btcInfo.niveau : derniereH1Btc.close < btcInfo.niveau)
        : null;
      const texteVolumeBtc = `${profilBtc.texte} | Volume H1 Binance : dernière bougie fermée${heureTahiti(derniereH1Btc?.time) ? ` (${heureTahiti(derniereH1Btc.time)} Polynésie)` : ""} ${ratioVolBtc == null ? "ratio non calculable" : `${ratioVolBtc.toFixed(2)}x la moyenne des 20 précédentes (confirmation cassure > 1,5x : ${ratioVolBtc > 1.5 ? "oui" : "non"})`}${btcInfo.niveau ? ` ; clôture H1 ${Number(derniereH1Btc.close).toFixed(0)} vs niveau ${Number(btcInfo.niveau).toFixed(0)} : cassure ${cassureVueBtc ? "vue" : "pas encore"}` : " ; pas de niveau H1 net ce cycle"}. Phase stratégie : ${phase}. Observation seulement : décision inchangée.`;
      const derniereM15Btc = candlesM15[candlesM15.length - 1];
      const distanceNiveauBtc = btcInfo.niveau ? Math.abs(priceData.price - btcInfo.niveau) : null;
      const toucheRetestBtc = btcInfo.niveau && sensBtc
        ? candlesM15.slice(-16).some((c) => sensBtc === "BUY"
          ? c.low <= btcInfo.niveau * 1.0025 && c.close > btcInfo.niveau
          : c.high >= btcInfo.niveau * 0.9975 && c.close < btcInfo.niveau)
        : null;
      const rejetM15Btc = derniereM15Btc && sensBtc
        ? (sensBtc === "BUY" ? derniereM15Btc.close > derniereM15Btc.open : derniereM15Btc.close < derniereM15Btc.open)
        : null;
      const texteRetestBtc = btcInfo.niveau
        ? `Retest M15 : prix ${priceData.price.toFixed(0)}, niveau ${Number(btcInfo.niveau).toFixed(0)}, distance ${distanceNiveauBtc.toFixed(0)} (${(distanceNiveauBtc / priceData.price * 100).toFixed(2)} %) ; touche du niveau sur les 16 dernières M15 : ${toucheRetestBtc ? "oui" : "non"} ; dernière M15${heureTahiti(derniereM15Btc?.time) ? ` (${heureTahiti(derniereM15Btc.time)} Polynésie)` : ""} ${derniereM15Btc.close >= derniereM15Btc.open ? "verte" : "rouge"}, rejet dans le sens ${sensBtc || "--"} : ${rejetM15Btc ? "oui" : "non"}. Stratégie : ${btcInfo.reason} Observation seulement : décision inchangée.`
        : `Retest M15 : pas de niveau H1 net ce cycle, aucun retest à suivre (prix ${priceData.price.toFixed(0)}). Stratégie : ${btcInfo.reason} Observation seulement : décision inchangée.`;
      // Agents BTC opérationnels (30 décembre 2026, Ariirai) :
      // chaque agent rapporte sa vraie lecture du cycle, avec
      // l'heure du rapport affichée sur sa capsule ; aucun
      // rapport décoratif. Le petit trade est dit par les agents
      // concernés, étiqueté exceptionnel seulement si tout passe.
      const rappelPetitBtc = principaleValidee
        ? ` Grande occasion principale prioritaire ce cycle : petit trade BTC en attente, sans bloquer ni retarder la principale. ${suiviFvgBtc.texte} ${suiviObBtc.texte} ${preparationBtc.texte} ${confM5Btc.texte}`
        : ` ${petitBtc.textePetit} ${suiviFvgBtc.texte} ${suiviObBtc.texte} ${preparationBtc.texte} ${confM5Btc.texte}`;
      const deltaM15Btc = petitBtc.petit && petitBtc.petit.delta4 != null
        ? ` Order flow Binance réel (taker-buy, pas estimé) : delta M15 1 h ${petitBtc.petit.delta4.toFixed(1)}, CVD 3 h ${petitBtc.petit.delta12.toFixed(1)}, dans le sens du candidat ${petitBtc.petit.sens} : ${petitBtc.petit.fluxDansSens ? "oui" : "non"}.`
        : " Order flow Binance réel : delta taker-buy M15 absent ce cycle, dit honnêtement.";
      let texteAnnonceBtc = "";
      if (newsBtc.blocked && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")) {
        const sensSignalBtc = btcInfo.signal;
        const dataBtc = sensBougiesRecentes(candlesM5);
        const etatPosBtc = etatPositionMt5(signauxRef.current.BTCUSD, "BTCUSD", battementRef.current);
        const posBtc = positionOuverteGraphique(signauxRef.current.BTCUSD, "BTCUSD", battementRef.current);
        const deltaBtc = petitBtc.petit?.delta4;
        const votesBtc = [
          { nom: "Risk BTC", sens: risque.approved ? sensSignalBtc : null, preuve: `contrôle risque réel : ${risque.reason}` },
          { nom: "Data Binance", sens: dataBtc.sens, preuve: `données Binance ${priceData.status}, ${dataBtc.preuve}` },
          { nom: "News BTC", sens: newsBtc.calendarConnected ? sensSignalBtc : null, preuve: `contrôle calendrier réel (ne devine pas la direction) : ${newsBtc.reason}` },
          { nom: "Régime H4", sens: sensBtc, preuve: `régime H4 réel EMA50/EMA200 : ${btcInfo.regime || "illisible"}` },
          { nom: "Niveau / Consolidation", sens: petitBtc.petit?.sweep ? petitBtc.petit.sens : cassureVueBtc ? sensBtc : null, preuve: petitBtc.petit?.sweep ? `sweep M15 réel niveau ${petitBtc.petit.sweep.niveau.toFixed(0)}, retour confirmé` : btcInfo.niveau ? `niveau H1 ${Number(btcInfo.niveau).toFixed(0)}, cassure ${cassureVueBtc ? "vue en clôture H1" : "pas encore vue"}` : "aucun niveau H1 net ni sweep propre ce cycle" },
          { nom: "Volume Cassure", sens: deltaBtc == null || deltaBtc === 0 ? null : deltaBtc > 0 ? "BUY" : "SELL", preuve: `${deltaBtc == null ? "delta taker-buy Binance absent ce cycle" : `order flow Binance réel : delta M15 1 h ${deltaBtc.toFixed(1)}, CVD 3 h ${petitBtc.petit.delta12.toFixed(1)}, volume H1 ${ratioVolBtc == null ? "ratio illisible" : `${ratioVolBtc.toFixed(2)}x`}`} ; ${profilBtc.texte}` },
          { nom: "Retest M15", sens: petitBtc.signal === "BUY" || petitBtc.signal === "SELL" ? petitBtc.signal : toucheRetestBtc && rejetM15Btc ? sensBtc : null, preuve: petitBtc.signal === "BUY" || petitBtc.signal === "SELL" ? `petit trade M15 réel validé : ${petitBtc.textePetit}` : btcInfo.niveau ? `retest réel : touche du niveau ${toucheRetestBtc ? "oui" : "non"}, rejet dernière M15 ${rejetM15Btc ? "oui" : "non"}` : "aucun niveau à retester ce cycle" },
          { nom: "Validation Finale BTC", sens: validationBtc.ok ? sensSignalBtc : null, preuve: `validation réelle entrée/SL/TP/ratio : ${validationBtc.report}` },
          { nom: "Trailing BTC", sens: !etatPosBtc.verifiable ? null : etatPosBtc.nombre === 0 ? sensSignalBtc : posBtc?.sens || null, preuve: !etatPosBtc.verifiable ? "position MT5 non vérifiable : battement exécuteur absent ou périmé" : etatPosBtc.nombre === 0 ? "battement frais : aucune position MT5 BTCUSD" : posBtc ? `battement frais : position MT5 ${posBtc.sens} confirmée` : "battement frais : position MT5 confirmée mais sens absent de la mémoire" },
        ];
        const consensusBtc = consensusAnnonce(votesBtc, sensSignalBtc, btcInfo.score ?? null);
        texteAnnonceBtc = consensusBtc.texte;
        btcInfo = consensusBtc.ok
          ? { ...btcInfo, reason: `${btcInfo.reason} | ${newsBtc.reason} ${consensusBtc.texte} Trade annonce autorisé par le consensus, protections inchangées.` }
          : { ...btcInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null, reason: `Signal ${sensSignalBtc} bloqué pendant l'annonce : ${newsBtc.reason} ${consensusBtc.texte} Setup vu mais non tradé : ${btcInfo.reason}` };
        veto = !risque.approved || btcInfo.signal === "NO_TRADE";
      } else if (newsBtc.blocked) {
        texteAnnonceBtc = "annonce : pas de consensus, aucun candidat validé à faire voter les 9 agents.";
      }
      // Simplification validée par Ariirai le 30 décembre 2026 :
      // hors annonce, sens H4, déclencheur cassure/retest ou petit
      // trade, garde-fous données/risque/calendrier/validation ;
      // Trailing confirme sans veto en plus. Petit trade
      // contre-tendance exceptionnel déjà validé garde son sens.
      // Pendant une annonce, consensus 9/9 + 85 % inchangé.
      const sensAutoriseRolesBtc = (btcInfo.opportuniteAgent || (btcInfo.btcPetitTrade && btcInfo.contreTendance))
        && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")
        ? btcInfo.signal : sensBtc;
      const verdictRolesBtc = newsBtc.blocked ? null : verdictHorsAnnonce({
        sensAutorise: sensAutoriseRolesBtc,
        sensSignal: (btcInfo.signal === "BUY" || btcInfo.signal === "SELL") ? btcInfo.signal : null,
        declencheurOk: btcInfo.signal === "BUY" || btcInfo.signal === "SELL",
        gardeFous: [
          { nom: "Data Binance", veto: priceData.status !== "LIVE", raison: `données Binance ${priceData.status}` },
          { nom: "Risk BTC", veto: !risque.approved, raison: risque.reason },
          { nom: "News BTC", veto: false, raison: newsBtc.reason },
          { nom: "Validation Finale BTC", veto: !validationBtc.ok && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL"), raison: validationBtc.report },
        ],
        confirmations: [{ nom: "Trailing BTC", sens: null }],
      });
      if (verdictRolesBtc && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")) {
        btcInfo = verdictRolesBtc.ok
          ? { ...btcInfo, reason: `${btcInfo.reason} | Rôles hors annonce : ${verdictRolesBtc.texte}` }
          : { ...btcInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null, reason: `Rôles hors annonce : ${verdictRolesBtc.texte} Setup vu mais non tradé : ${btcInfo.reason}` };
        veto = !risque.approved || btcInfo.signal === "NO_TRADE";
      }
      const rapportsBtc = {
        risk: { status: risque.approved ? "ok" : "veto", report: `${texteCorrectionBtc ? `${risque.reason} | ${texteCorrectionBtc}` : risque.reason} Risque prévu robot plafonné à 2,50 USD (marge glissement sous plafond réel 3 USD) et 3 USD manuel, total ouvert 6 USD, plafond 6 USD/24 h comptant les positions robot ouvertes Or+BTC, une position robot et une manuelle en parallèle par symbole, arrêt après 2 pertes : principale et petit trade BTC sous les mêmes protections, manuel jamais bloqué par les agents.` },
        data: { status: "ok", report: `Binance ${priceData.status}, bougies H4=${candles4h.length} 1h=${candles1h.length} M15=${candlesM15.length} M5=${candlesM5.length}${heureTahiti(candlesM5[candlesM5.length - 1]?.time) ? `, dernière M5 ${heureTahiti(candlesM5[candlesM5.length - 1].time)} Polynésie` : ""}, prix ${priceData.price.toFixed(0)}.${deltaM15Btc}` },
        news: { status: newsBtc.blocked ? "veto" : newsBtc.calendarConnected ? "ok" : "idle", report: `${newsBtc.reason} Pendant une annonce USD à fort impact : trade BTC seulement si consensus 9/9 même direction + score renforcé ≥ 85/100, sinon NO_TRADE.` },
        regime: { status: btcInfo.regime && btcInfo.regime !== "NEUTRE" ? "ok" : "idle", report: `${tendanceBtc.texte} Régime H4 ${btcInfo.regime ? btcInfo.regime.toLowerCase() : "--"} : sens principal ${btcInfo.regime === "HAUSSIER" ? "BUY" : btcInfo.regime === "BAISSIER" ? "SELL" : "aucun (neutre, pas de trade)"}. Stratégie principale tendance/cassure/retest prioritaire ; petit trade contre-tendance seulement exceptionnel et très prudent (score >= 85/100, toutes conditions).${rappelPetitBtc}` },
        niveau: { status: btcInfo.niveau || petitBtc.petit?.sweep || petitBtc.petit?.fvg ? "ok" : "idle", report: `${btcInfo.niveau ? `Niveau H1 ${Number(btcInfo.niveau).toFixed(0)} touché ${btcInfo.touches || "--"} fois.` : "En attente d'une consolidation contre un niveau net."}${petitBtc.petit?.sweep ? ` Sweep M15 petit trade : niveau ${petitBtc.petit.sweep.niveau.toFixed(0)}, extrême ${petitBtc.petit.sweep.extreme.toFixed(0)}, retour confirmé.` : " Aucun sweep M15 propre pour un petit trade ce cycle."}${petitBtc.petit?.fvg ? ` FVG M15 ${petitBtc.petit.fvg.bas.toFixed(0)}-${petitBtc.petit.fvg.haut.toFixed(0)}, 50 % à ${petitBtc.petit.fvg.milieu.toFixed(0)}, rejet confirmé.` : " Aucun FVG M15 aux 50 % rejeté ce cycle."}` },
        volume: { status: (ratioVolBtc != null && ratioVolBtc > 1.5 && cassureVueBtc) || petitBtc.petit?.fluxDansSens ? "ok" : "idle", report: `${texteVolumeBtc}${deltaM15Btc}${texteImbalanceBtc}` },
        retest: { status: (toucheRetestBtc && rejetM15Btc) || petitBtc.signal === "BUY" || petitBtc.signal === "SELL" ? "ok" : "idle", report: `${texteRetestBtc}${rappelPetitBtc}` },
        validation: { status: validationBtc.ok && btcInfo.signal !== "NO_TRADE" ? "ok" : "idle", report: `${validationBtc.report}${btcInfo.signal === "BUY" || btcInfo.signal === "SELL" ? ` Signal ${strategieBtcNom} ${btcInfo.signal} score ${btcInfo.score}/100 (seuil de base ${seuilBaseBtc}/100) envoyé à la chaîne démo existante si aucun veto.` : ` Aucun signal BTC à envoyer ce cycle.${rappelPetitBtc}`}` },
        trailing: rapportTrailing(signauxRef.current.BTCUSD, priceData.price, 0, null, "BTCUSD", battementRef.current),
      };
      if (texteAnnonceBtc) {
        for (const cle of Object.keys(rapportsBtc)) rapportsBtc[cle] = { ...rapportsBtc[cle], report: `${rapportsBtc[cle].report} | ${texteAnnonceBtc}` };
        if (btcInfo.signal === "BUY" || btcInfo.signal === "SELL") rapportsBtc.news = { ...rapportsBtc.news, status: "ok" };
      }
      // Fusion des 9 agents BTC + lecture Order Flow professionnelle
      // de chacun (validé par Ariirai le 30 décembre 2026) : même
      // contexte partagé, flux Binance réel synchronisé, aucun
      // nouveau blocage ni point hors annonce.
      const sensRefBtc = (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")
        ? btcInfo.signal : sensBtc;
      const deltaSensBtc = petitBtc.petit?.delta4 == null || petitBtc.petit.delta4 === 0
        ? null : petitBtc.petit.delta4 > 0 ? "BUY" : "SELL";
      const proBtc = (role) => fluxBtcReel?.ok
        ? `flux Binance réel, delta M15 1 h ${petitBtc.petit?.delta4 != null ? petitBtc.petit.delta4.toFixed(1) : "illisible"}, CVD 3 h ${petitBtc.petit?.delta12 != null ? petitBtc.petit.delta12.toFixed(1) : "illisible"}, ${fluxBtcReel.imbalance.texte}, big trades notables >= ${PARAMETRES_ORDER_FLOW.btc.bigTradeNotableUsdt.toLocaleString("fr-FR")} dollars : ${fluxBtcReel.bigTrades.length} print(s) récent(s), ${profilBtc.texte} ; pour ${role}, ${sensRefBtc && deltaSensBtc === sensRefBtc ? "le delta confirme le sens de référence" : sensRefBtc && deltaSensBtc ? "le delta contredit le sens de référence, dit en clair sans blocage ajouté" : "le delta est neutre ou illisible, aucune confirmation inventée"} ; ${texteParametresOrderFlow("BTCUSD")}.`
        : `Order Flow Binance réel illisible ce cycle (${fluxBtcReel.raison}) ; pour ${role}, aucune confirmation de flux inventée.`;
      const etatPosFusionBtc = etatPositionMt5(signauxRef.current.BTCUSD, "BTCUSD", battementRef.current);
      const posFusionBtc = positionOuverteGraphique(signauxRef.current.BTCUSD, "BTCUSD", battementRef.current);
      const lecturesBtc = {
        risk: { nom: "Risk BTC", sens: risque.approved ? sensRefBtc : null, statut: rapportsBtc.risk.status, preuve: `contrôle risque réel : ${risque.reason}`, lectureOrderFlow: proBtc("le risque") },
        data: { nom: "Data Binance", sens: sensBougiesRecentes(candlesM5).sens, statut: rapportsBtc.data.status, preuve: sensBougiesRecentes(candlesM5).preuve, lectureOrderFlow: proBtc("la qualité des données Binance") },
        news: { nom: "News BTC", sens: newsBtc.calendarConnected ? sensRefBtc : null, statut: rapportsBtc.news.status, preuve: `contrôle calendrier réel : ${newsBtc.reason}`, lectureOrderFlow: proBtc("le contexte d'annonce") },
        regime: { nom: "Régime H4", sens: sensBtc, statut: rapportsBtc.regime.status, preuve: `régime H4 EMA50/EMA200 : ${btcInfo.regime || "illisible"}`, lectureOrderFlow: proBtc("le régime H4") },
        niveau: { nom: "Niveau / Consolidation", sens: petitBtc.petit?.sweep ? petitBtc.petit.sens : cassureVueBtc ? sensBtc : null, statut: rapportsBtc.niveau.status, preuve: petitBtc.petit?.sweep ? `sweep M15 réel niveau ${petitBtc.petit.sweep.niveau.toFixed(0)}, retour confirmé` : btcInfo.niveau ? `niveau H1 ${Number(btcInfo.niveau).toFixed(0)}, cassure ${cassureVueBtc ? "vue" : "pas encore"}` : "aucun niveau H1 net ni sweep propre", lectureOrderFlow: proBtc("le niveau et la liquidité") },
        volume: { nom: "Volume Cassure", sens: deltaSensBtc, statut: rapportsBtc.volume.status, preuve: `delta taker-buy Binance réel ${petitBtc.petit?.delta4 != null ? petitBtc.petit.delta4.toFixed(1) : "absent"}, volume H1 ${ratioVolBtc == null ? "ratio illisible" : `${ratioVolBtc.toFixed(2)}x`}`, lectureOrderFlow: proBtc("la cassure en volume") },
        retest: { nom: "Retest M15", sens: petitBtc.signal === "BUY" || petitBtc.signal === "SELL" ? petitBtc.signal : toucheRetestBtc && rejetM15Btc ? sensBtc : null, statut: rapportsBtc.retest.status, preuve: btcInfo.niveau ? `retest réel : touche ${toucheRetestBtc ? "oui" : "non"}, rejet M15 ${rejetM15Btc ? "oui" : "non"}` : "aucun niveau à retester", lectureOrderFlow: proBtc("le retest M15") },
        validation: { nom: "Validation Finale BTC", sens: validationBtc.ok ? sensRefBtc : null, statut: rapportsBtc.validation.status, preuve: `validation entrée/SL/TP/ratio : ${validationBtc.report}`, lectureOrderFlow: proBtc("le point d'entrée") },
        trailing: { nom: "Trailing BTC", sens: !etatPosFusionBtc.verifiable ? null : etatPosFusionBtc.nombre === 0 ? sensRefBtc : posFusionBtc?.sens || null, statut: rapportsBtc.trailing.status, preuve: !etatPosFusionBtc.verifiable ? "position MT5 non vérifiable, battement absent ou périmé" : etatPosFusionBtc.nombre === 0 ? "battement frais : aucune position MT5 BTCUSD" : `battement frais : ${etatPosFusionBtc.nombre} position(s) MT5 BTCUSD robot/manuel en parallèle`, lectureOrderFlow: proBtc("la gestion de la position ouverte") },
      };
      const fusionBtc = construireFusionEquipe({
        equipe: "BTC", sensReference: sensRefBtc,
        lectures: Object.values(lecturesBtc),
        contexte: `${tendanceBtc.texte} Régime H4 ${btcInfo.regime || "illisible"}, ${profilBtc.texte}, ${fluxBtcReel?.ok ? fluxBtcReel.imbalance.texte : "imbalance non lue ce cycle"}, annonce ${newsBtc.blocked ? "USD High en cours, consensus 9/9 exigé" : "hors fenêtre"}, position MT5 ${etatPosFusionBtc.verifiable ? `${etatPosFusionBtc.nombre} confirmée(s) par battement frais` : "non vérifiable"}.`,
      });
      const rapportsBtcFusionnes = appliquerFusionRapports(rapportsBtc, lecturesBtc, fusionBtc);
      ecrireRapportsBtc(rapportsBtcFusionnes);
      await ecrireRapportAgent("decision_roles", "Décision rôles BTC", "BTCUSD",
        veto ? "idle" : "ok",
        ligneMesureDecision({
          equipe: "BTC", signal: btcInfo.signal,
          sensAutorise: sensAutoriseRolesBtc,
          verdict: newsBtc.blocked
            ? { ok: btcInfo.signal === "BUY" || btcInfo.signal === "SELL", bloqueurs: btcInfo.signal === "NO_TRADE" ? [texteAnnonceBtc || "annonce sans consensus"] : [], notes: [] }
            : verdictRolesBtc,
          lectures: Object.values(lecturesBtc), annonce: newsBtc.blocked, agentDeclencheur: btcInfo.agentDeclencheur || strategieBtcNom, raison: btcInfo.reason,
        }));

      // Position ouverte BTC transmise au graphique (affichage
      // seulement, même mémoire que le rapport Trailing BTC).
      btcInfo = {
        ...btcInfo,
        reperesGraphique: { position: positionOuverteGraphique(signauxRef.current.BTCUSD, "BTCUSD", battementRef.current), positions: positionsOuvertesGraphique(signauxRef.current.BTCUSD, "BTCUSD", battementRef.current) },
      };

      patchRobot(ROBOT_BTC, {
        dataSource: `${priceData.source || "Binance"} — ${priceData.status}`,
        bougiesM5: candlesM5,
        strategyInfo: btcInfo,
        decision: {
          action: btcInfo.signal === "NO_TRADE" ? "NO_TRADE" : `BTC ${btcInfo.signal}`,
          risk: "<= 0.50%",
          confidence: btcInfo.score != null ? `Score ${btcInfo.score}/100` : `Phase ${btcInfo.phase || "--"}`,
          veto,
        },
        cycle: {
          action: btcInfo.signal,
          signal: btcInfo.signal,
          logs: [`[${strategieBtcNom}] : ${btcInfo.signal} — ${btcInfo.reason}`, `[Fusion BTC] ${fusionBtc.verdict}`, `[Rôles BTC] ${newsBtc.blocked ? "annonce : consensus 9/9 seul juge" : verdictRolesBtc.texte}`],
        },
      });


      if (!veto && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL") && !posRobotBtc.ouverte) {
        await envoyerSignalValide({
          source: strategieBtcNom,
          commentaire: `${btcInfo.agentDeclencheur ? `AGENT_DECLENCHEUR=${btcInfo.agentDeclencheur} | ` : ""}${btcInfo.reason || ""}`,
          symbol: "BTCUSD",
          signal: btcInfo.signal,
          price: btcInfo.entry ?? priceData.price,
          sl: btcInfo.sl ?? null,
          tp: btcInfo.tp ?? null,
          scorePct: btcInfo.score ?? null,
        });
      }
    } catch (err) {
      patchRobot(ROBOT_BTC, { error: err?.message || "Erreur BTC" });
    } finally {
      busyRef.current.BTCUSD = false;
      patchRobot(ROBOT_BTC, { running: false });
    }
  }, [patchRobot, envoyerSignalValide, vetoRisque, validationSniper, ecrireRapportsBtc]);

  const runRobot = useCallback((symbol, isAuto = false) => {
    if (symbol === ROBOT_OR) return runGoldStrategy(isAuto);
    if (symbol === ROBOT_BTC) return runBtcStrategy(isAuto);
  }, [runGoldStrategy, runBtcStrategy]);

  // Deux minuteurs indépendants de 10 secondes, décalés de 5 secondes
  // pour ne pas écrire dans Supabase au même instant. Aucun des deux
  // ne dépend de l'écran affiché.
  useEffect(() => {
    const ivOr = setInterval(() => {
      if (!autoRef.current.XAUUSD || isGoldMarketPaused()) return;
      runGoldStrategy(true);
    }, 10000);
    let ivBtc = null;
    const decalage = setTimeout(() => {
      ivBtc = setInterval(() => {
        if (!autoRef.current.BTCUSD) return;
        runBtcStrategy(true);
      }, 10000);
    }, 5000);
    return () => {
      clearInterval(ivOr);
      clearTimeout(decalage);
      if (ivBtc) clearInterval(ivBtc);
    };
  }, [runGoldStrategy, runBtcStrategy]);

  const value = {
    robots,
    goldPaused,
    xmBalance,
    xmBalanceAt,
    agentControls,
    rapportsAgents,
    battementExecuteur,
    chargerCapital,
    toggleAgent,
    setAuto,
    couperPositions,
    envoyerSignalValide,
    runRobot,
  };

  return <RobotsContext.Provider value={value}>{children}</RobotsContext.Provider>;
}
