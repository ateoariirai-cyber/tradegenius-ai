// =====================================================================
// TRADEGENIUS AI - TP ENGINE
// Calcule le Take-Profit en fonction des niveaux clés du marché.
// =====================================================================

/**
 * Détecte les Order Blocks (OB) simples.
 * Un OB est une bougie avec un fort volume et un fort mouvement.
 * @param {Array} candles
 * @returns {Array} Liste des OB (prix hauts et bas)
 */
function detectOrderBlocks(candles) {
  if (!candles || candles.length < 20) return [];

  const obs = [];
  const avgVolume = candles.reduce((a, c) => a + (parseFloat(c.volume) || 1), 0) / candles.length;

  for (let i = 1; i < candles.length - 1; i++) {
    const candle = candles[i];
    const nextCandle = candles[i + 1];
    const volume = parseFloat(candle.volume) || 1;
    const body = Math.abs(parseFloat(candle.close) - parseFloat(candle.open));
    const nextBody = Math.abs(parseFloat(nextCandle.close) - parseFloat(nextCandle.open));

    // OB bullish : bougie baissière avec fort volume, suivie d'une bougie haussière forte
    if (parseFloat(candle.close) < parseFloat(candle.open) && volume > avgVolume * 1.5 && nextBody > body * 1.5) {
      obs.push({
        type: 'BULLISH',
        high: parseFloat(candle.high),
        low: parseFloat(candle.low),
        price: parseFloat(candle.low) // Le prix de l'OB est le low
      });
    }

    // OB bearish : bougie haussière avec fort volume, suivie d'une bougie baissière forte
    if (parseFloat(candle.close) > parseFloat(candle.open) && volume > avgVolume * 1.5 && nextBody > body * 1.5) {
      obs.push({
        type: 'BEARISH',
        high: parseFloat(candle.high),
        low: parseFloat(candle.low),
        price: parseFloat(candle.high) // Le prix de l'OB est le high
      });
    }
  }

  return obs;
}

/**
 * Détecte les Fair Value Gaps (FVG).
 * Un FVG est un espace entre deux bougies où le prix n'a pas tradé.
 * @param {Array} candles
 * @returns {Array} Liste des FVG
 */
function detectFVGs(candles) {
  if (!candles || candles.length < 3) return [];

  const fvgs = [];

  for (let i = 1; i < candles.length - 1; i++) {
    const prevCandle = candles[i - 1];
    const nextCandle = candles[i + 1];
    const currentCandle = candles[i];

    // FVG bullish : low de la bougie suivante > high de la bougie précédente
    if (parseFloat(nextCandle.low) > parseFloat(prevCandle.high)) {
      fvgs.push({
        type: 'BULLISH',
        high: parseFloat(nextCandle.low),
        low: parseFloat(prevCandle.high),
        midpoint: (parseFloat(nextCandle.low) + parseFloat(prevCandle.high)) / 2
      });
    }

    // FVG bearish : high de la bougie suivante < low de la bougie précédente
    if (parseFloat(nextCandle.high) < parseFloat(prevCandle.low)) {
      fvgs.push({
        type: 'BEARISH',
        high: parseFloat(prevCandle.low),
        low: parseFloat(nextCandle.high),
        midpoint: (parseFloat(prevCandle.low) + parseFloat(nextCandle.high)) / 2
      });
    }
  }

  return fvgs;
}

/**
 * Calcule le Take-Profit en fonction de la direction et des niveaux clés.
 * @param {string} direction - 'BUY' ou 'SELL'
 * @param {number} entryPrice - Prix d'entrée
 * @param {Array} candles - Bougies
 * @param {Object} indicators - Indicateurs (pour le POC)
 * @returns {number} Le Take-Profit
 */
export function calculateTakeProfit(direction, entryPrice, candles, indicators) {
  const obs = detectOrderBlocks(candles);
  const fvgs = detectFVGs(candles);
  const poc = indicators?.poc || null;

  // Pour un BUY, on cherche un niveau au-dessus du prix d'entrée
  if (direction === 'BUY') {
    // 1. Chercher un OB bearish au-dessus (résistance)
    const bearishOBs = obs.filter(ob => ob.type === 'BEARISH' && ob.high > entryPrice);
    if (bearishOBs.length > 0) {
      const nearestOB = bearishOBs.reduce((a, b) => a.high < b.high ? a : b);
      return nearestOB.low; // On place le TP sous l'OB
    }

    // 2. Chercher un FVG bearish au-dessus
    const bearishFVGs = fvgs.filter(fvg => fvg.type === 'BEARISH' && fvg.high > entryPrice);
    if (bearishFVGs.length > 0) {
      const nearestFVG = bearishFVGs.reduce((a, b) => a.low < b.low ? a : b);
      return nearestFVG.midpoint;
    }

    // 3. Utiliser le POC si disponible
    if (poc && poc > entryPrice) {
      return poc;
    }

    // 4. Fallback : TP fixe (100000 points)
    const point = 0.01; // Pour le BTC
    return entryPrice + (100000 * point);
  }

  // Pour un SELL, on cherche un niveau en dessous du prix d'entrée
  if (direction === 'SELL') {
    // 1. Chercher un OB bullish en dessous (support)
    const bullishOBs = obs.filter(ob => ob.type === 'BULLISH' && ob.low < entryPrice);
    if (bullishOBs.length > 0) {
      const nearestOB = bullishOBs.reduce((a, b) => a.low > b.low ? a : b);
      return nearestOB.high; // On place le TP au-dessus de l'OB
    }

    // 2. Chercher un FVG bullish en dessous
    const bullishFVGs = fvgs.filter(fvg => fvg.type === 'BULLISH' && fvg.low < entryPrice);
    if (bullishFVGs.length > 0) {
      const nearestFVG = bullishFVGs.reduce((a, b) => a.low > b.low ? a : b);
      return nearestFVG.midpoint;
    }

    // 3. Utiliser le POC si disponible
    if (poc && poc < entryPrice) {
      return poc;
    }

    // 4. Fallback : TP fixe
    const point = 0.01;
    return entryPrice - (100000 * point);
  }

  return entryPrice;
}
