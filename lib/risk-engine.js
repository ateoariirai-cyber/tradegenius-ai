// =====================================================================
// TRADEGENIUS AI - AGENT 07 : RISK GUARDIAN (V2 - Veto Absolu)
// 100% mathématique. Aucune intervention de l'IA.
// =====================================================================
import { supabase } from './supabase';

export const RISK_SETTINGS = {
  MAX_RISK_PER_TRADE_PERCENT: 0.25,   // 0.25% par trade
  REQUIRE_STOP_LOSS: true,
  MAX_DAILY_DRAWDOWN_PERCENT: 0.75,   // 0.75% de perte max par jour (3 trades perdants max)
  MAX_CONSECUTIVE_LOSSES: 3,          // Stop après 3 pertes d'affilée
};

/**
 * VETO ABSOLU : Vérifie l'état du compte dans Supabase avant toute analyse ou ordre.
 */
export async function checkRiskGuardianVeto(currentBalance) {
  try {
    // 1. Début de la journée UTC (00:00:00)
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);

    // 2. Récupérer le premier solde enregistré aujourd'hui dans account_snapshots
    const { data: snapshots } = await supabase
      .from('account_snapshots')
      .select('balance, created_at')
      .gte('created_at', startOfDay.toISOString())
      .order('created_at', { ascending: true })
      .limit(1);

    if (snapshots && snapshots.length > 0 && currentBalance) {
      const startBalance = Number(snapshots[0].balance);
      if (startBalance > 0) {
        const dailyDrawdownPct = ((startBalance - currentBalance) / startBalance) * 100;

        if (dailyDrawdownPct >= RISK_SETTINGS.MAX_DAILY_DRAWDOWN_PERCENT) {
          return {
            approved: false,
            reason: `VETO RISK GUARDIAN : Perte journalière max atteinte (-${dailyDrawdownPct.toFixed(2)}% / limite ${RISK_SETTINGS.MAX_DAILY_DRAWDOWN_PERCENT}%).`
          };
        }
      }
    }

    // 3. Vérifier les X derniers trades fermés dans signals pour détecter les pertes consécutives
    const { data: recentTrades } = await supabase
      .from('signals')
      .select('pnl, status')
      .eq('status', 'closed')
      .order('closed_at', { ascending: false })
      .limit(RISK_SETTINGS.MAX_CONSECUTIVE_LOSSES);

    if (recentTrades && recentTrades.length === RISK_SETTINGS.MAX_CONSECUTIVE_LOSSES) {
      const allLosses = recentTrades.every(trade => Number(trade.pnl) < 0);
      if (allLosses) {
        return {
          approved: false,
          reason: `VETO RISK GUARDIAN : ${RISK_SETTINGS.MAX_CONSECUTIVE_LOSSES} pertes consécutives atteintes. Pause obligatoire.`
        };
      }
    }

    return {
      approved: true,
      reason: "Veto Risk Guardian OK : Drawdown journalier et série de pertes dans les limites."
    };
  } catch (error) {
    // Par sécurité (Fail-Safe), en cas d'erreur de lecture DB, on bloque le trade
    return {
      approved: false,
      reason: `VETO RISK GUARDIAN (Erreur sécurité DB) : ${error.message}`
    };
  }
}

/**
 * Calcule la taille de la position et vérifie si le trade est autorisé.
 */
export function calculateRiskAndLots(params) {
  const { 
    accountBalance, 
    entryPrice, 
    stopLossPrice, 
    symbolSpecs 
  } = params;

  const minLot = symbolSpecs.minLot || 0.01;
  const lotStep = symbolSpecs.lotStep || 0.01;
  const tickSize = symbolSpecs.tickSize || 0.01; 
  const tickValue = symbolSpecs.tickValue || 1;

  // --- 1. VÉRIFICATIONS CRITIQUES (NO TRADE si échec) ---
  if (!entryPrice || !stopLossPrice) {
    return { approved: false, reason: "Prix d'entrée ou Stop-Loss manquant." };
  }

  if (RISK_SETTINGS.REQUIRE_STOP_LOSS && entryPrice === stopLossPrice) {
    return { approved: false, reason: "Stop-Loss obligatoire et ne peut pas être égal au prix d'entrée." };
  }

  // --- 2. CALCUL DU RISQUE THÉORIQUE ---
  const riskAmountUSD = accountBalance * (RISK_SETTINGS.MAX_RISK_PER_TRADE_PERCENT / 100);
  const distanceToSL = Math.abs(entryPrice - stopLossPrice);
  
  const valuePerTick = tickValue / tickSize;
  const riskPerLot = distanceToSL * valuePerTick;

  if (riskPerLot <= 0) {
    return { approved: false, reason: "Configuration du symbole invalide (risque par lot = 0)." };
  }

  // --- 3. CALCUL DE LA TAILLE DE POSITION ---
  let rawLotSize = riskAmountUSD / riskPerLot;
  let finalLotSize = Math.floor(rawLotSize / lotStep) * lotStep;

  // --- 4. VÉRIFICATION DU LOT MINIMUM DU BROKER ---
  if (finalLotSize < minLot) {
    return { 
      approved: false, 
      reason: `Lot minimum (${minLot}) trop grand pour le risque autorisé (${riskAmountUSD.toFixed(2)} USD).`,
      details: { riskAmountUSD, rawLotSize, minLot }
    };
  }

  finalLotSize = Math.round(finalLotSize * 100) / 100;

  // --- 5. AUTORISATION DU TRADE ---
  return {
    approved: true,
    lotSize: finalLotSize,
    riskAmountUSD: riskAmountUSD.toFixed(2),
    reason: "Trade validé par le Risk Engine.",
    details: {
      distanceToSL,
      riskPerLot: riskPerLot.toFixed(2),
      potentialLossUSD: (finalLotSize * riskPerLot).toFixed(2)
    }
  };
}
