// =====================================================================
// TRADEGENIUS AI - MULTI-TIMEFRAME ANALYZER
// Vérifie que M15, M5 et M1 sont cohérents.
// =====================================================================

/**
 * Analyse un timeframe et retourne sa tendance.
 * @param {Array} candles
 * @returns {Object} { trend: 'BULLISH' | 'BEARISH' | 'RANGE' | 'UNKNOWN', strength: number }
 */
function analyzeTimeframe(candles) {
  if (!candles || candles.length < 20) {
    return { trend: 'UNKNOWN', strength: 0 };
  }

  const closes = candles.map(c => parseFloat(c.close) || 0);
  const lastPrice = closes[closes.length - 1];
  const sma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  
  if (lastPrice > sma20 * 1.001) {
    return { trend: 'BULLISH', strength: (lastPrice - sma20) / sma20 };
  } else if (lastPrice < sma20 * 0.999) {
    return { trend: 'BEARISH', strength: (sma20 - lastPrice) / sma20 };
  }
  
  return { trend: 'RANGE', strength: 0 };
}

/**
 * Vérifie la cohérence multi-timeframe.
 * @param {Array} candlesM15
 * @param {Array} candlesM5
 * @param {Array} candlesM1
 * @returns {Object} { coherent, direction, score, reason, details }
 */
export function analyzeMultiTimeframe(candlesM15, candlesM5, candlesM1) {
  const m15 = analyzeTimeframe(candlesM15);
  const m5 = analyzeTimeframe(candlesM5);
  const m1 = analyzeTimeframe(candlesM1);

  // Vérifier si les trois timeframes sont dans le même sens
  const allBullish = m15.trend === 'BULLISH' && m5.trend === 'BULLISH' && m1.trend === 'BULLISH';
  const allBearish = m15.trend === 'BEARISH' && m5.trend === 'BEARISH' && m1.trend === 'BEARISH';

  if (allBullish) {
    return {
      coherent: true,
      direction: 'BUY',
      score: 100,
      reason: "Cohérence multi-timeframe : M15, M5 et M1 sont tous haussiers.",
      details: { m15, m5, m1 }
    };
  }

  if (allBearish) {
    return {
      coherent: true,
      direction: 'SELL',
      score: 100,
      reason: "Cohérence multi-timeframe : M15, M5 et M1 sont tous baissiers.",
      details: { m15, m5, m1 }
    };
  }

  // Si les timeframes ne sont pas tous d'accord
  const score = (
    (m15.trend === m5.trend ? 30 : 0) +
    (m5.trend === m1.trend ? 30 : 0) +
    (m15.trend === m1.trend ? 20 : 0)
  );

  return {
    coherent: false,
    direction: 'NONE',
    score,
    reason: `Incohérence multi-timeframe : M15=${m15.trend}, M5=${m5.trend}, M1=${m1.trend}.`,
    details: { m15, m5, m1 }
  };
}
