// =====================================================================
// TRADEGENIUS AI - AGENT 07 : RISK GUARDIAN (V3 - Veto Absolu)
// 100% mathématique. Aucune intervention de l'IA.
// Règle d'or : en cas de doute ou d'erreur de lecture => NO TRADE.
// =====================================================================
import { supabase } from './supabase';

export const RISK_SETTINGS = {
  MAX_RISK_PER_TRADE_PERCENT: 0.25,   // 0.25% du solde par trade
  REQUIRE_STOP_LOSS: true,
  MAX_DAILY_DRAWDOWN_PERCENT: 1,      // 1% de perte max par jour (cahier des charges)
  MAX_CONSECUTIVE_LOSSES: 2,          // Stop après 2 trades perdants consécutifs (décision d'Ariirai le 2026-12-27)
};

const veto = (reason, extra = {}) => ({ approved: false, reason, ...extra });

/**
 * VETO ABSOLU : vérifie l'état du compte dans Supabase avant toute analyse ou ordre.
 * Toute erreur de lecture ou donnée manquante => trade refusé.
 * (Le 2e paramètre sert uniquement aux tests.)
 */
export async function checkRiskGuardianVeto(currentBalance, db = supabase, contexte = {}) {
  try {
    const balance = Number(currentBalance);
    if (!Number.isFinite(balance) || balance <= 0) {
      return veto("VETO RISK GUARDIAN : solde actuel absent ou invalide.");
    }

    // 1. Début de la journée UTC (00:00:00)
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);

    // 2. Premier solde enregistré aujourd'hui
    const { data: snapshots, error: snapError } = await db
      .from('account_snapshots')
      .select('balance, created_at')
      .gte('created_at', startOfDay.toISOString())
      .order('created_at', { ascending: true })
      .limit(1);

    if (snapError) {
      return veto(`VETO RISK GUARDIAN : lecture des soldes impossible (${snapError.message}).`);
    }
    if (!snapshots || snapshots.length === 0) {
      return veto("VETO RISK GUARDIAN : aucun solde enregistré aujourd'hui (UTC). Enregistre ton solde avant de trader.");
    }

    const startBalance = Number(snapshots[0].balance);
    if (!Number.isFinite(startBalance) || startBalance <= 0) {
      return veto("VETO RISK GUARDIAN : solde de début de journée invalide.");
    }

    const dailyDrawdownPct = ((startBalance - balance) / startBalance) * 100;
    if (dailyDrawdownPct >= RISK_SETTINGS.MAX_DAILY_DRAWDOWN_PERCENT) {
      return veto(
        `VETO RISK GUARDIAN : perte journalière max atteinte (-${dailyDrawdownPct.toFixed(2)}% / limite ${RISK_SETTINGS.MAX_DAILY_DRAWDOWN_PERCENT}%).`
      );
    }

    // 3. Pertes consécutives sur les derniers trades fermés
    const n = RISK_SETTINGS.MAX_CONSECUTIVE_LOSSES;
    const { data: recentTrades, error: tradesError } = await db
      .from('signals')
      .select('pnl, status')
      .eq('status', 'closed')
      .order('closed_at', { ascending: false })
      .limit(n);

    if (tradesError) {
      return veto(
        `VETO RISK GUARDIAN : lecture de l'historique impossible (${tradesError.message}). Vérifie que les colonnes status, pnl et closed_at existent dans la table signals.`
      );
    }
    if (recentTrades && recentTrades.length === n && recentTrades.every((t) => Number(t.pnl) < 0)) {
      // Décision d'Ariirai le 2026-12-27 : après 2 pertes, le robot
      // attend une nouvelle validation confirmée renforcée
      // (score >= 80 %) avant de reprendre un trade.
      const scorePct = Number(contexte.scorePct);
      if (Number.isFinite(scorePct) && scorePct >= 80) {
        return { approved: true, reason: `Reprise après ${n} pertes : validation renforcée confirmée (score ${Math.round(scorePct)} %).` };
      }
      return veto(`VETO RISK GUARDIAN : ${n} trades perdants consécutifs. Le robot attend une nouvelle validation confirmée renforcée (score >= 80 %) avant de reprendre.`);
    }

    return {
      approved: true,
      reason: "Veto Risk Guardian OK : perte journalière et série de pertes dans les limites.",
    };
  } catch (error) {
    // Fail-safe : toute erreur => on bloque
    return veto(`VETO RISK GUARDIAN (erreur de sécurité) : ${error.message}`);
  }
}

/**
 * Calcule la taille de position (arrondie VERS LE BAS) et vérifie que le trade est autorisé.
 * symbolSpecs : { minLot, lotStep, maxLot, tickSize, tickValue }  (tous obligatoires)
 *   GOLD   : { minLot: 0.01, lotStep: 0.001, maxLot: 50, tickSize: 0.01, tickValue: 1 }
 *   BTCUSD : { minLot: 0.01, lotStep: 0.01,  maxLot: 80, tickSize: 0.01, tickValue: 0.01 }
 */
export function calculateRiskAndLots(params) {
  const { accountBalance, entryPrice, stopLossPrice, symbolSpecs } = params || {};
  const spec = symbolSpecs || {};
  const { minLot, lotStep, maxLot, tickSize, tickValue } = spec;

  // --- 1. VÉRIFICATIONS CRITIQUES (NO TRADE si échec) ---
  const positive = (x) => Number.isFinite(x) && x > 0;
  if (![minLot, lotStep, tickSize, tickValue].every(positive)) {
    return veto("Spécifications du symbole manquantes ou invalides (minLot, lotStep, tickSize, tickValue).");
  }
  if (!positive(Number(accountBalance))) {
    return veto("Solde du compte absent ou invalide.");
  }
  if (!positive(Number(entryPrice)) || !positive(Number(stopLossPrice))) {
    return veto("Prix d'entrée ou Stop-Loss manquant.");
  }
  if (RISK_SETTINGS.REQUIRE_STOP_LOSS && Number(entryPrice) === Number(stopLossPrice)) {
    return veto("Stop-Loss obligatoire et ne peut pas être égal au prix d'entrée.");
  }

  // --- 2. CALCUL DU RISQUE ---
  const riskAmountUSD = Number(accountBalance) * (RISK_SETTINGS.MAX_RISK_PER_TRADE_PERCENT / 100);
  const distanceToSL = Math.abs(Number(entryPrice) - Number(stopLossPrice));
  const riskPerLot = (distanceToSL / tickSize) * tickValue;

  if (!positive(riskPerLot)) {
    return veto("Configuration du symbole invalide (risque par lot = 0).");
  }

  // --- 3. TAILLE DE POSITION : TOUJOURS ARRONDIE VERS LE BAS ---
  const rawLotSize = riskAmountUSD / riskPerLot;
  const decimals = (String(lotStep).split('.')[1] || '').length;
  let finalLotSize = Number((Math.floor(rawLotSize / lotStep + 1e-9) * lotStep).toFixed(decimals));

  // --- 4. LOT MINIMUM DU BROKER ---
  if (finalLotSize < minLot) {
    return veto(
      `Lot minimum (${minLot}) trop risqué : ${(minLot * riskPerLot).toFixed(2)} USD au lieu de ${riskAmountUSD.toFixed(2)} USD autorisés.`,
      { details: { riskAmountUSD, rawLotSize, minLot } }
    );
  }
  if (positive(maxLot)) finalLotSize = Math.min(finalLotSize, maxLot);

  // --- 5. AUTORISATION ---
  return {
    approved: true,
    lotSize: finalLotSize,
    riskAmountUSD: riskAmountUSD.toFixed(2),
    reason: "Trade validé par le Risk Engine.",
    details: {
      distanceToSL,
      riskPerLot: riskPerLot.toFixed(2),
      potentialLossUSD: (finalLotSize * riskPerLot).toFixed(2),
    },
  };
}
