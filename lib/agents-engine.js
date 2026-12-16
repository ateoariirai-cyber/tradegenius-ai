"use client";

// =====================================================================
// TRADEGENIUS AI - MOTEUR D'AGENTS (V13 - chaque agent a une mission claire)
//
//  0   Risk Guardian (veto)      : perte du jour, série de pertes, solde enregistré. Peut tout bloquer.
//  0.5 Data Engine               : données réelles (LIVE) sinon NO TRADE (jamais de prix simulé).
//  1   News Intelligence         : blocage autour des annonces.
//  2   Liquidity Hunter          : sweeps (preuve, jamais un ordre).            [bougies M5]
//  3   Volume Sniper             : profil de volume + absorption (heuristique). [bougies M15 / M5]
//  4   Market Intel + Technical  : textes de l'IA, informatifs seulement.
//  5   Strategy Engine           : propose BUY / SELL / NO_TRADE (tendance, RSI, bougies 1 h).
//  6   BVS                       : confirme ou refuse la cassure (M15 + M5 + M1). Doit confirmer le MÊME sens.
//  7   Conflits                  : un sweep ou un sniper de sens opposé annule le signal.
//  8   Validation Engine         : fraîcheur et validité des données.
//  9   AI Supervisor             : cohérence finale des rapports.
//  10  Risk / Exécution          : SL, lot et ordre sont décidés par l'exécuteur du PC (jamais depuis le site).
//
// Le site ne fait que PROPOSER (TRADE_READY = signal). Il n'envoie aucun ordre.
// =====================================================================
import { generateSignal } from './strategy-engine';
import { detectLiquiditySweep } from './liquidity-hunter';
import { analyzeVolumeSniper } from './volume-intelligence-agent';
import { checkNews } from './news-intelligence-agent';
import { validateBreakout } from './breakout-engine';
import { validateTrade } from './validation-engine';
import { calculateTakeProfit } from './tp-engine';
import { checkCoherence } from './ai-supervisor-agent';
import { checkRiskGuardianVeto } from './risk-engine';

export const ROLES = { ANALYST: 'ANALYST', SIGNAL: 'SIGNAL', RISK: 'RISK', EXECUTION: 'EXECUTION' };

export const AGENTS = {
  MARKET_INTELLIGENCE: { id: 'market_intel', name: 'Market Intelligence', role: ROLES.ANALYST },
  TECHNICAL_ANALYST: { id: 'tech_analyst', name: 'Technical Analyst', role: ROLES.ANALYST },
  NEWS_INTELLIGENCE: { id: 'news_intel', name: 'News Intelligence', role: ROLES.ANALYST },
  REGIME_DETECTOR: { id: 'regime_detect', name: 'Market Regime Detector', role: ROLES.ANALYST },
  LIQUIDITY_HUNTER: { id: 'liquidity_hunter', name: 'Liquidity Hunter', role: ROLES.ANALYST },
  VOLUME_SNIPER: { id: 'volume_sniper', name: 'Volume Sniper', role: ROLES.ANALYST },
  RISK_GUARDIAN: { id: 'risk_guardian', name: 'Risk Guardian', role: ROLES.RISK },
  EXECUTION_TRADER: { id: 'exec_trader', name: 'Execution Trader', role: ROLES.EXECUTION },
  PERFORMANCE_COACH: { id: 'perf_coach', name: 'Performance Coach', role: ROLES.ANALYST },
  SECURITY_GUARDIAN: { id: 'sec_guardian', name: 'Security Guardian', role: ROLES.ANALYST },
  QUANT_RESEARCHER: { id: 'quant_research', name: 'Quantitative Researcher', role: ROLES.ANALYST },
  AI_SUPERVISOR: { id: 'ai_supervisor', name: 'AI Supervisor', role: ROLES.ANALYST }
};

// Appel à l'API de l'IA (textes explicatifs seulement : l'IA ne décide jamais)
export async function runAgent(agentId, marketData) {
  try {
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId, marketData })
    });
    if (!response.ok) throw new Error("Erreur réseau");
    const data = await response.json();
    return { agentId, status: 'SUCCESS', data: { analysis: data.analysis || "Analyse vide." } };
  } catch (error) {
    return { agentId, status: 'ERROR', data: { analysis: "Erreur de connexion à l'IA." } };
  }
}

/**
 * @param {Object} marketData  { status, price, candles (1h), candlesM15, candlesM5, candlesM1, indicators, accountBalance }
 * @param {Object} options     { nowMs, overrides }  (réservé aux tests)
 */
export async function orchestrateTradingCycle(marketData, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const D = {
    checkRiskGuardianVeto, checkNews, detectLiquiditySweep, analyzeVolumeSniper, runAgent, generateSignal,
    validateBreakout, validateTrade, calculateTakeProfit, checkCoherence, ...(options.overrides || {})
  };
  const logs = [];
  logs.push("Démarrage du cycle d'analyse...");

  // --- 0 : VETO ABSOLU DU RISK GUARDIAN (avant TOUT le reste) ---
  const vetoCheck = await D.checkRiskGuardianVeto(marketData?.accountBalance);
  logs.push(`[${AGENTS.RISK_GUARDIAN.name}] : ${vetoCheck.reason}`);
  if (!vetoCheck.approved) {
    logs.push("Cycle interrompu par sécurité (Veto Risk Guardian).");
    return { action: "NO_TRADE", logs };
  }

  // --- 0.5 : DONNÉES RÉELLES ? ---
  if (marketData?.status !== 'LIVE') {
    logs.push(`[Data Engine] : ⛔ Données non fiables (${marketData?.status || 'inconnu'}). NO TRADE.`);
    return { action: "NO_TRADE", logs };
  }
  const candlesM15 = marketData.candlesM15 || [], candlesM5 = marketData.candlesM5 || [], candlesM1 = marketData.candlesM1 || [];

  // --- 1 : NEWS ---
  const newsCheck = D.checkNews();
  if (newsCheck.blocked) {
    logs.push(`[News Intelligence] : ⛔ ${newsCheck.reason}`);
    return { action: "NO_TRADE", logs };
  }
  logs.push(`[News Intelligence] : ✅ ${newsCheck.reason}`);

  // --- 2 : LIQUIDITY HUNTER (preuve) ---
  const sweep = D.detectLiquiditySweep(candlesM5);
  logs.push(`[Liquidity Hunter] : ${sweep.reason}`);

  // --- 3 : VOLUME SNIPER (preuve, heuristique) ---
  const volume = D.analyzeVolumeSniper(candlesM15, candlesM5.length ? candlesM5 : candlesM15);
  logs.push(`[Volume Sniper] : ${volume.reason}`);

  // --- 4 : TEXTES IA (informatifs) ---
  const intelReport = await D.runAgent(AGENTS.MARKET_INTELLIGENCE.id, marketData);
  logs.push(`[${AGENTS.MARKET_INTELLIGENCE.name}] : ${intelReport.data.analysis}`);
  const techReport = await D.runAgent(AGENTS.TECHNICAL_ANALYST.id, marketData);
  logs.push(`[${AGENTS.TECHNICAL_ANALYST.name}] : ${techReport.data.analysis}`);

  // --- 5 : STRATÉGIE (propose) ---
  const strategyResult = D.generateSignal(marketData.indicators);
  const finalSignal = strategyResult.signal;
  logs.push(`[Moteur de Stratégie] : Signal = ${finalSignal} (${strategyResult.reason})`);
  if (finalSignal !== "BUY" && finalSignal !== "SELL") {
    logs.push("Fin du cycle : Aucun signal valide (NO_TRADE).");
    return { action: "WAIT", logs };
  }

  // --- 6 : BVS (confirme ou refuse, dans le même sens) ---
  if (!candlesM15.length || !candlesM5.length || !candlesM1.length) {
    logs.push("[BVS] : ⛔ Bougies M15 / M5 / M1 indisponibles : cassure non vérifiable. NO TRADE.");
    return { action: "NO_TRADE", logs };
  }
  const bvs = D.validateBreakout({ symbol: marketData.symbol, candlesM15, candlesM5, candlesM1, spread: marketData.spread ?? null, nowMs });
  const bvsScores = bvs.breakout ? ` (cassure ${bvs.breakout.score}/100, rejet ${bvs.rejection.score}/100)` : "";
   const bvsWhere = bvs.direction ? ` | sens ${bvs.direction}, niveau ${bvs.candidateLevel}` : "";
  logs.push(`[BVS] : ${bvs.decision} - ${bvs.reason}${bvsScores}${bvsWhere}`);
  if (bvs.decision !== 'BREAKOUT_CONFIRMED') {
    logs.push(`[BVS] : ⛔ Signal annulé (${bvs.decision}).`);
    return { action: "NO_TRADE", logs };
  }
  if (bvs.direction !== finalSignal) {
    logs.push(`[BVS] : ⛔ Le BVS confirme ${bvs.direction} mais la stratégie propose ${finalSignal}. Signal annulé.`);
    return { action: "NO_TRADE", logs };
  }

  // --- 7 : CONFLITS ENTRE AGENTS ---
  const opposite = (s) => (s === "BUY" ? "SELL" : "BUY");
  if (sweep.signal && sweep.signal === opposite(finalSignal)) {
    logs.push(`[Conflit] : ⛔ Le Liquidity Hunter voit un sweep de sens opposé (${sweep.signal}). Signal annulé.`);
    return { action: "NO_TRADE", logs };
  }
  if (volume.sniperSignal && volume.sniperSignal === opposite(finalSignal)) {
    logs.push(`[Conflit] : ⛔ Le Volume Sniper voit un signal de sens opposé (${volume.sniperSignal}). Signal annulé.`);
    return { action: "NO_TRADE", logs };
  }

  // --- 8 : VALIDATION DES DONNÉES ---
  const pre = { action: "TRADE_READY", signal: finalSignal };
  const validation = D.validateTrade(marketData, pre, marketData.indicators, { nowMs });
  logs.push(`[Validation] : ${validation.valid ? '✅' : '⛔'} ${validation.reason}`);
  (validation.warnings || []).forEach((w) => logs.push(`[Validation] : ⚠️ ${w}`));
  if (!validation.valid) return { action: "NO_TRADE", logs };

  // --- 9 : AI SUPERVISOR (en cas de doute ou d'erreur : on bloque) ---
  let coherence;
  try { coherence = D.checkCoherence({ signal: finalSignal, logs }); }
  catch (e) { coherence = { coherent: false, issues: [`erreur du superviseur : ${e.message}`] }; }
  if (!coherence || !coherence.coherent) {
    logs.push(`[AI Supervisor] : ⛔ Incohérence : ${(coherence?.issues || ["inconnue"]).join(", ")}. Signal annulé.`);
    return { action: "NO_TRADE", logs };
  }
  logs.push(`[AI Supervisor] : ✅ Rapports cohérents.`);

  // --- 10 : RISQUE ET EXÉCUTION = PC ---
  let tp = null;
  try { tp = D.calculateTakeProfit(finalSignal, marketData.price, marketData.candles || [], marketData.indicators); } catch (e) { tp = null; }
  logs.push(`[Risk Engine] : stop-loss et lot calculés par l'exécuteur (PC) sur le solde réel MT5.`);
  logs.push(`[Execution Trader] : aucun ordre envoyé depuis le site (signal seulement).`);

  return { action: "TRADE_READY", signal: finalSignal, tp, bvs: { decision: bvs.decision, level: bvs.candidateLevel }, logs };
}
