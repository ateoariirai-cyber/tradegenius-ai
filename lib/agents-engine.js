"use client";

// =====================================================================
// TRADEGENIUS AI - MOTEUR D'AGENTS (V14 - Order Flow + details structurés)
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
import { calculateCVD, detectCVDDivergence } from './orderflow-engine';

export const ROLES = { ANALYST: 'ANALYST', SIGNAL: 'SIGNAL', RISK: 'RISK', EXECUTION: 'EXECUTION' };

export const AGENTS = {
  MARKET_INTELLIGENCE: { id: 'market_intel', name: 'Market Intelligence', role: ROLES.ANALYST },
  TECHNICAL_ANALYST: { id: 'tech_analyst', name: 'Technical Analyst', role: ROLES.ANALYST },
  NEWS_INTELLIGENCE: { id: 'news_intel', name: 'News Intelligence', role: ROLES.ANALYST },
  REGIME_DETECTOR: { id: 'regime_detect', name: 'Market Regime Detector', role: ROLES.ANALYST },
  LIQUIDITY_HUNTER: { id: 'liquidity_hunter', name: 'Liquidity Hunter', role: ROLES.ANALYST },
  VOLUME_SNIPER: { id: 'volume_sniper', name: 'Volume Sniper', role: ROLES.ANALYST },
  ORDER_FLOW: { id: 'order_flow', name: 'Order Flow Analyst', role: ROLES.ANALYST },
  RISK_GUARDIAN: { id: 'risk_guardian', name: 'Risk Guardian', role: ROLES.RISK },
  EXECUTION_TRADER: { id: 'exec_trader', name: 'Execution Trader', role: ROLES.EXECUTION },
  PERFORMANCE_COACH: { id: 'perf_coach', name: 'Performance Coach', role: ROLES.ANALYST },
  SECURITY_GUARDIAN: { id: 'sec_guardian', name: 'Security Guardian', role: ROLES.ANALYST },
  QUANT_RESEARCHER: { id: 'quant_research', name: 'Quantitative Researcher', role: ROLES.ANALYST },
  AI_SUPERVISOR: { id: 'ai_supervisor', name: 'AI Supervisor', role: ROLES.ANALYST }
};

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

export async function orchestrateTradingCycle(marketData, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const D = {
    checkRiskGuardianVeto, checkNews, detectLiquiditySweep, analyzeVolumeSniper, runAgent,
    generateSignal, validateBreakout, validateTrade, calculateTakeProfit, checkCoherence,
    calculateCVD, detectCVDDivergence,
    ...(options.overrides || {})
  };
  const logs = [];
  const details = {};
  logs.push("Démarrage du cycle d'analyse...");

  // --- 0 : RISK GUARDIAN ---
  const vetoCheck = await D.checkRiskGuardianVeto(marketData?.accountBalance);
  logs.push(`[Risk Guardian] : ${vetoCheck.reason}`);
  details.risk_guardian = {
    approved: vetoCheck.approved,
    reason: vetoCheck.reason,
    accountBalance: marketData?.accountBalance,
  };
  if (!vetoCheck.approved) {
    logs.push("Cycle interrompu par sécurité (Veto Risk Guardian).");
    return { action: "NO_TRADE", logs, details };
  }

  // --- 0.5 : DATA ENGINE ---
  if (marketData?.status !== 'LIVE') {
    logs.push(`[Data Engine] : ⛔ Données non fiables (${marketData?.status || 'inconnu'}). NO TRADE.`);
    details.data_engine = { status: marketData?.status || "UNKNOWN", live: false };
    return { action: "NO_TRADE", logs, details };
  }
  details.data_engine = { status: "LIVE", source: marketData?.source || "XM", price: marketData?.price };

  const candlesM15 = marketData.candlesM15 || [];
  const candlesM5 = marketData.candlesM5 || [];
  const candlesM1 = marketData.candlesM1 || [];

  // --- 1 : NEWS ---
  const newsCheck = await D.checkNews();
  if (newsCheck.blocked) {
    logs.push(`[News Intelligence] : ⛔ ${newsCheck.reason}`);
    details.news_intelligence = { blocked: true, reason: newsCheck.reason };
    return { action: "NO_TRADE", logs, details };
  }
  logs.push(`[News Intelligence] : ✅ ${newsCheck.reason}`);
  details.news_intelligence = { blocked: false, reason: newsCheck.reason };

  // --- 2 : LIQUIDITY HUNTER ---
  const sweep = D.detectLiquiditySweep(candlesM5);
  logs.push(`[Liquidity Hunter] : ${sweep.reason}`);
  details.liquidity_hunter = {
    signal: sweep.signal,
    level: sweep.level,
    age: sweep.age,
    penetration: sweep.penetration,
    reclaimConfirmed: sweep.reclaimConfirmed,
    reason: sweep.reason,
  };

  // --- 3 : VOLUME SNIPER ---
  const volume = D.analyzeVolumeSniper(candlesM15, candlesM5.length ? candlesM5 : candlesM15);
  logs.push(`[Volume Sniper] : ${volume.reason}`);
  details.volume_sniper = {
    reason: volume.reason,
    poc: volume.poc ?? volume.profile?.poc ?? null,
    vah: volume.vah ?? volume.profile?.vah ?? null,
    val: volume.val ?? volume.profile?.val ?? null,
    absorption: volume.absorption ?? null,
    sniperSignal: volume.sniperSignal ?? null,
  };

  // --- 3.5 : ORDER FLOW ---
  const cvdSeriesM5 = D.calculateCVD(candlesM5);
  const lastCVD = cvdSeriesM5.length ? cvdSeriesM5[cvdSeriesM5.length - 1] : { cvd: 0, delta: 0 };
  const divergence = D.detectCVDDivergence(candlesM5);
  const cvdTrend = cvdSeriesM5.length >= 5
    ? (lastCVD.cvd > cvdSeriesM5[cvdSeriesM5.length - 5].cvd ? "RISING" : "FALLING")
    : "FLAT";
  const orderFlowSignal =
    divergence.divergence && divergence.type === "bullish" ? "BUY" :
    divergence.divergence && divergence.type === "bearish" ? "SELL" : null;

  logs.push(
    `[Order Flow] : CVD=${lastCVD.cvd.toFixed(2)}, Delta=${lastCVD.delta.toFixed(2)}, Tendance=${cvdTrend}, Divergence=${divergence.type || "aucune"} — ${divergence.reason}`
  );
  details.order_flow = {
    cvd: lastCVD.cvd,
    delta: lastCVD.delta,
    cvdTrend,
    divergence: divergence.divergence,
    divergenceType: divergence.type,
    divergenceReason: divergence.reason,
    signal: orderFlowSignal,
  };

  // --- 4 : TEXTES IA (informatifs) ---
  const intelReport = await D.runAgent(AGENTS.MARKET_INTELLIGENCE.id, marketData);
  logs.push(`[${AGENTS.MARKET_INTELLIGENCE.name}] : ${intelReport.data.analysis}`);
  details.market_intel = { analysis: intelReport.data.analysis };

  const techReport = await D.runAgent(AGENTS.TECHNICAL_ANALYST.id, marketData);
  logs.push(`[${AGENTS.TECHNICAL_ANALYST.name}] : ${techReport.data.analysis}`);
  details.market_intel.technicalAnalysis = techReport.data.analysis;

  // --- 5 : STRATÉGIE ---
  const strategyResult = D.generateSignal(marketData.indicators);
  const finalSignal = strategyResult.signal;
  logs.push(`[Moteur de Stratégie] : Signal = ${finalSignal} (${strategyResult.reason})`);
  details.order_flow.strategySignal = finalSignal;
  details.order_flow.strategyReason = strategyResult.reason;

  if (finalSignal !== "BUY" && finalSignal !== "SELL") {
    logs.push("Fin du cycle : Aucun signal valide (NO_TRADE).");
    return { action: "WAIT", logs, details };
  }

  // --- 6 : BVS ---
  if (!candlesM15.length || !candlesM5.length || !candlesM1.length) {
    logs.push("[BVS] : ⛔ Bougies M15 / M5 / M1 indisponibles : cassure non vérifiable. NO TRADE.");
    return { action: "NO_TRADE", logs, details };
  }
  const bvs = D.validateBreakout({ symbol: marketData.symbol, candlesM15, candlesM5, candlesM1, spread: marketData.spread ?? null, nowMs });
  const bvsScores = bvs.breakout ? ` (cassure ${bvs.breakout.score}/100, rejet ${bvs.rejection.score}/100)` : "";
  const bvsWhere = bvs.direction ? ` | sens ${bvs.direction}, niveau ${bvs.candidateLevel}` : "";
  logs.push(`[BVS] : ${bvs.decision} - ${bvs.reason}${bvsScores}${bvsWhere}`);
  details.bvs = {
    decision: bvs.decision,
    reason: bvs.reason,
    marketContext: bvs.marketContext,
    direction: bvs.direction,
    candidateLevel: bvs.candidateLevel,
    breakout: bvs.breakout || null,
    rejection: bvs.rejection || null,
    confirmation: bvs.confirmation || null,
    criteria: bvs.criteria || null,
    confidence: bvs.confidence || null,
    dataQuality: bvs.dataQuality || null,
    timeframes: bvs.timeframes || null,
  };
  if (bvs.decision !== 'BREAKOUT_CONFIRMED') {
    logs.push(`[BVS] : ⛔ Signal annulé (${bvs.decision}).`);
    return { action: "NO_TRADE", logs, details };
  }
  if (bvs.direction !== finalSignal) {
    logs.push(`[BVS] : ⛔ Le BVS confirme ${bvs.direction} mais la stratégie propose ${finalSignal}. Signal annulé.`);
    return { action: "NO_TRADE", logs, details };
  }

  // --- 7 : CONFLITS ---
  const opposite = (s) => (s === "BUY" ? "SELL" : "BUY");
  if (sweep.signal && sweep.signal === opposite(finalSignal)) {
    logs.push(`[Conflit] : ⛔ Le Liquidity Hunter voit un sweep de sens opposé (${sweep.signal}). Signal annulé.`);
    return { action: "NO_TRADE", logs, details };
  }
  if (volume.sniperSignal && volume.sniperSignal === opposite(finalSignal)) {
    logs.push(`[Conflit] : ⛔ Le Volume Sniper voit un signal de sens opposé (${volume.sniperSignal}). Signal annulé.`);
    return { action: "NO_TRADE", logs, details };
  }
  if (orderFlowSignal && orderFlowSignal === opposite(finalSignal)) {
    logs.push(`[Conflit] : ⛔ Divergence CVD ${divergence.type} opposée au signal ${finalSignal}. Signal annulé.`);
    return { action: "NO_TRADE", logs, details };
  }

  // --- 8 : VALIDATION ---
  const pre = { action: "TRADE_READY", signal: finalSignal };
  const validation = D.validateTrade(marketData, pre, marketData.indicators, { nowMs });
  logs.push(`[Validation] : ${validation.valid ? '✅' : '⛔'} ${validation.reason}`);
  (validation.warnings || []).forEach((w) => logs.push(`[Validation] : ⚠️ ${w}`));
  details.validation = { valid: validation.valid, reason: validation.reason, warnings: validation.warnings || [] };
  if (!validation.valid) return { action: "NO_TRADE", logs, details };

  // --- 9 : AI SUPERVISOR ---
  let coherence;
  try { coherence = D.checkCoherence({ signal: finalSignal, logs }); }
  catch (e) { coherence = { coherent: false, issues: [`erreur du superviseur : ${e.message}`] }; }
  if (!coherence || !coherence.coherent) {
    logs.push(`[AI Supervisor] : ⛔ Incohérence : ${(coherence?.issues || ["inconnue"]).join(", ")}. Signal annulé.`);
    details.ai_supervisor = { coherent: false, issues: coherence?.issues || [] };
    return { action: "NO_TRADE", logs, details };
  }
  logs.push(`[AI Supervisor] : ✅ Rapports cohérents.`);
  details.ai_supervisor = { coherent: true };

  // --- 10 : RISQUE & TP ---
  let tp = null;
  try { tp = D.calculateTakeProfit(finalSignal, marketData.price, marketData.candles || [], marketData.indicators); } catch (e) { tp = null; }
  logs.push(`[Risk Engine] : stop-loss et lot calculés par l'exécuteur (PC) sur le solde réel MT5.`);
  logs.push(`[Execution Trader] : aucun ordre envoyé depuis le site (signal seulement).`);
  details.trailing_stop = { tp };

  return {
    action: "TRADE_READY",
    signal: finalSignal,
    tp,
    bvs: { decision: bvs.decision, level: bvs.candidateLevel },
    logs,
    details,
  };
}
