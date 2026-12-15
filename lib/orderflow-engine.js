// =====================================================================
// TRADEGENIUS AI - ORDER FLOW ENGINE
// Calcule le Delta et le CVD (Cumulative Volume Delta) à partir des bougies.
// =====================================================================

/**
 * Calcule le Delta (Volume acheteur - Volume vendeur) pour une bougie.
 * Méthode simplifiée : on utilise la position de la clôture dans la bougie.
 * @param {Object} candle
 * @returns {number} Delta estimé
 */
export function calculateDelta(candle) {
  const high = parseFloat(candle.high) || 0;
  const low = parseFloat(candle.low) || 0;
  const close = parseFloat(candle.close) || 0;
  const volume = parseFloat(candle.volume) || 0;

  const range = high - low;
  if (range === 0) return 0;

  // Position de la clôture dans la bougie (0 = plus bas, 1 = plus haut)
  const closePosition = (close - low) / range;
  
  // Delta estimé : (closePosition * 2 - 1) * volume
  // Si closePosition = 1 (clôture au plus haut) → Delta = +volume
  // Si closePosition = 0 (clôture au plus bas) → Delta = -volume
  return (closePosition * 2 - 1) * volume;
}

/**
 * Calcule le CVD (Cumulative Volume Delta) sur une série de bougies.
 * @param {Array} candles
 * @returns {Array} Tableau des CVD (un par bougie)
 */
export function calculateCVD(candles) {
  if (!candles || candles.length === 0) return [];

  let cvd = 0;
  const cvdSeries = [];

  candles.forEach(candle => {
    const delta = calculateDelta(candle);
    cvd += delta;
    cvdSeries.push({
      time: candle.time,
      cvd: cvd,
      delta: delta
    });
  });

  return cvdSeries;
}

/**
 * Détecte une divergence entre le prix et le CVD.
 * @param {Array} candles
 * @returns {Object} { divergence: boolean, type: 'bullish' | 'bearish' | null, reason: string }
 */
export function detectCVDDivergence(candles) {
  if (!candles || candles.length < 10) {
    return { divergence: false, type: null, reason: "Pas assez de données." };
  }

  const cvdSeries = calculateCVD(candles);
  const lastCandle = candles[candles.length - 1];
  const lastCVD = cvdSeries[cvdSeries.length - 1].cvd;

  // On regarde les 10 dernières bougies
  const recentCandles = candles.slice(-10);
  const recentCVD = cvdSeries.slice(-10);

  const maxPrice = Math.max(...recentCandles.map(c => parseFloat(c.high) || 0));
  const maxCVD = Math.max(...recentCVD.map(d => d.cvd));

  const currentPrice = parseFloat(lastCandle.close) || 0;

  // Divergence baissière : le prix fait un nouveau plus haut, mais le CVD ne suit pas
  if (currentPrice >= maxPrice * 0.999 && lastCVD < maxCVD * 0.99) {
    return {
      divergence: true,
      type: 'bearish',
      reason: "Divergence baissière CVD : prix en nouveau plus haut, CVD en baisse."
    };
  }

  // Divergence haussière : le prix fait un nouveau plus bas, mais le CVD ne suit pas
  const minPrice = Math.min(...recentCandles.map(c => parseFloat(c.low) || 0));
  const minCVD = Math.min(...recentCVD.map(d => d.cvd));

  if (currentPrice <= minPrice * 1.001 && lastCVD > minCVD * 1.01) {
    return {
      divergence: true,
      type: 'bullish',
      reason: "Divergence haussière CVD : prix en nouveau plus bas, CVD en hausse."
    };
  }

  return {
    divergence: false,
    type: null,
    reason: "Aucune divergence CVD détectée."
  };
}
