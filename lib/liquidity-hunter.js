// =====================================================================
// TRADEGENIUS AI - LIQUIDITY HUNTER (Hybride Order Flow + ICT)
// Détecte les balayages de liquidité (ICT) sur les zones de volume.
// =====================================================================

/**
 * Détecte un Liquidity Sweep (balayage) sur les dernières bougies.
 * Un sweep se produit quand le prix dépasse un extrême récent mais clôture à l'intérieur.
 * @param {Array} candles - Les données historiques
 * @returns {Object} { signal: 'BUY' | 'SELL' | null, reason: string }
 */
export function detectLiquiditySweep(candles) {
  if (!candles || candles.length < 20) {
    return { signal: null, reason: "Pas assez de données pour détecter un sweep." };
  }

  // On regarde les 20 dernières bougies pour trouver un swing high/low
  const recentCandles = candles.slice(-20);
  const lastCandle = recentCandles[recentCandles.length - 1];
  
  // Trouver le plus bas et le plus haut récent (sur les 10 bougies avant la dernière)
  const lookback = recentCandles.slice(0, -1);
  const swingLow = Math.min(...lookback.map(c => c.low));
  const swingHigh = Math.max(...lookback.map(c => c.high));

  // --- DÉTECTION D'UN SWEEP BAISSIER (Signal BUY) ---
  // Le prix a cassé le swingLow (mèche) mais a clôturé au-dessus.
  if (lastCandle.low < swingLow && lastCandle.close > swingLow) {
    return { 
      signal: 'BUY', 
      reason: `Liquidity Sweep haussier détecté (balayage du plus bas à ${swingLow.toFixed(2)}).` 
    };
  }

  // --- DÉTECTION D'UN SWEEP HAUSSIER (Signal SELL) ---
  // Le prix a cassé le swingHigh (mèche) mais a clôturé en dessous.
  if (lastCandle.high > swingHigh && lastCandle.close < swingHigh) {
    return { 
      signal: 'SELL', 
      reason: `Liquidity Sweep baissier détecté (balayage du plus haut à ${swingHigh.toFixed(2)}).` 
    };
  }

  return { signal: null, reason: "Aucun sweep de liquidité détecté." };
}

/**
 * Combine le sweep ICT avec la zone de Volume Profile.
 * @param {Object} sweepResult - Le résultat de detectLiquiditySweep
 * @param {Object} volumeProfile - Les données du Volume Profile (POC, VAH, VAL)
 * @returns {Object} La décision finale de l'agent
 */
export function analyzeLiquidity(sweepResult, volumeProfile) {
  if (!sweepResult.signal) {
    return { approved: false, reason: sweepResult.reason };
  }

  // Vérifier que le prix actuel est proche d'une zone de volume significative
  // (POC = Point of Control, le prix où le volume est le plus élevé)
  const currentPrice = volumeProfile.currentPrice;
  const poc = volumeProfile.poc;
  const tolerance = currentPrice * 0.005; // Tolérance de 0.5%

  if (Math.abs(currentPrice - poc) > tolerance) {
    return { 
      approved: false, 
      reason: `Sweep détecté mais prix trop loin du POC (${poc}).` 
    };
  }

  return {
    approved: true,
    signal: sweepResult.signal,
    reason: `Sweep ICT confirmé par le Volume Profile (POC à ${poc}). Signal ${sweepResult.signal}.`
  };
}
