"use client";

// =====================================================================
// TRADEGENIUS AI - MOTEUR D'AGENTS (V12 - avec AI Supervisor)
// =====================================================================
import { generateSignal } from './strategy-engine';
import { detectLiquiditySweep } from './liquidity-hunter';
import { analyzeVolumeSniper } from './volume-intelligence-agent';
import { checkNews } from './news-intelligence-agent';
import { validateBreakout } from './breakout-engine';
import { analyzeMultiTimeframe } from './multi-timeframe-analyzer';
import { calculateTakeProfit } from './tp-engine';
import { analyzePerformance, checkCoherence } from './ai-supervisor-agent';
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

export async function orchestrateTradingCycle(marketData) {
  const logs = [];
  logs.push("Démarrage du cycle d'analyse...");
  // --- ÉTAPE 0 : VETO ABSOLU DU RISK GUARDIAN (avant TOUT le reste) ---
  const vetoCheck = await checkRiskGuardianVeto(marketData?.accountBalance);
  logs.push(`[${AGENTS.RISK_GUARDIAN.name}] : ${vetoCheck.reason}`);
  if (!vetoCheck.approved) {
    logs.push("Cycle interrompu par sécurité (Veto Risk Guardian).");
    return { action: "NO_TRADE", logs };
  }

  // --- ÉTAPE 0.5 : DONNÉES DE MARCHÉ FIABLES ? ---
  if (marketData?.status !== 'LIVE') {
    logs.push(`[Data Engine] : ⛔ Données non fiables (${marketData?.status || 'inconnu'}). NO TRADE.`);
    return { action: "NO_TRADE", logs };
  }
  const sweepResult = detectLiquiditySweep(marketData.candles || []);
  logs.push(`[Liquidity Hunter] : ${sweepResult.reason}`);

  const volumeAnalysis = analyzeVolumeSniper(marketData.candles || []);
  logs.push(`[Volume Sniper] : ${volumeAnalysis.reason}`);
  if (volumeAnalysis.sniperSignal) logs.push(`[Volume Sniper] : 🎯 ${volumeAnalysis.sniperReason}`);

  const newsCheck = checkNews();
  if (newsCheck.blocked) {
    logs.push(`[News Intelligence] : ⛔ ${newsCheck.reason}`);
    return { action: "NO_TRADE", logs };
  }
  logs.push(`[News Intelligence] : ✅ ${newsCheck.reason}`);

  const intelReport = await runAgent(AGENTS.MARKET_INTELLIGENCE.id, marketData);
  logs.push(`[${AGENTS.MARKET_INTELLIGENCE.name}] : ${intelReport.data.analysis}`);
  
  const techReport = await runAgent(AGENTS.TECHNICAL_ANALYST.id, marketData);
  logs.push(`[${AGENTS.TECHNICAL_ANALYST.name}] : ${techReport.data.analysis}`);

  const strategyResult = generateSignal(marketData.indicators);
  let finalSignal = strategyResult.signal;
  logs.push(`[Moteur de Stratégie] : Signal = ${finalSignal} (${strategyResult.reason})`);

  if (finalSignal === "NO_TRADE") {
    logs.push("Fin du cycle : Aucun signal valide (NO_TRADE).");
    return { action: "WAIT", logs }; 
  }

  const bvsResult = validateBreakout(marketData.candles || [], marketData.indicators);
  logs.push(`[BVS] : ${bvsResult.reason}`);
  
  if (bvsResult.decision === 'FALSE_BREAKOUT' || bvsResult.decision === 'WAIT' || bvsResult.decision === 'CONFLICT') {
    logs.push(`[BVS] : ⛔ Signal annulé par le BVS (${bvsResult.decision}).`);
    return { action: "NO_TRADE", logs };
  }
  
  if (bvsResult.decision === 'BREAKOUT_CONFIRMED') {
    logs.push(`[BVS] : ✅ Breakout confirmé (Score: ${bvsResult.breakoutScore}/100, Rejet: ${bvsResult.rejectionScore}/100).`);
  }

  const mtfResult = analyzeMultiTimeframe(
    marketData.candlesM15 || [],
    marketData.candlesM5 || marketData.candles || [],
    marketData.candlesM1 || []
  );
  logs.push(`[Multi-TF] : ${mtfResult.reason}`);
  
  if (!mtfResult.coherent) {
    logs.push(`[Multi-TF] : ⛔ Incohérence multi-timeframe. Signal annulé.`);
    return { action: "NO_TRADE", logs };
  }
  
  logs.push(`[Multi-TF] : ✅ Cohérence confirmée (${mtfResult.direction}).`);

  const tp = calculateTakeProfit(finalSignal, marketData.price, marketData.candles || [], marketData.indicators);
  logs.push(`[TP Engine] : Take-Profit calculé à ${tp}`);

  // --- AI SUPERVISOR (cohérence) ---
  const coherenceCheck = checkCoherence({ signal: finalSignal, logs });
  if (!coherenceCheck.coherent) {
    logs.push(`[AI Supervisor] : ⚠️ Incohérence détectée : ${coherenceCheck.issues.join(", ")}`);
    logs.push(`[AI Supervisor] : ⛔ Signal annulé pour incohérence.`);
    return { action: "NO_TRADE", logs };
  }
  logs.push(`[AI Supervisor] : ✅ Rapports cohérents.`);

  logs.push(`[Risk Engine] : ⚠️ Stop-loss et taille de lot non calculés : signal NON exécutable.`);
  logs.push(`[Execution Trader] : ⛔ Aucun ordre envoyé (mode signal seulement).`);

  return {
    action: "TRADE_READY",
    signal: finalSignal,
    tp: tp,
    logs: logs
  };
}
