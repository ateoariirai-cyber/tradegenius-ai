// =====================================================================
// TRADEGENIUS AI - AGENT 05 : VOLUME PROFILE SNIPER (V3 - Corrigé NaN)
// Localisation (POC/VAH/VAL) + Confirmation (Absorption)
// =====================================================================

export function analyzeVolumeSniper(candles) {
  if (!candles || candles.length < 20) {
    return { status: 'UNSAFE', reason: "Pas assez de bougies.", sniperSignal: null };
  }

  // --- 1. VOLUME PROFILE (Localisation) ---
  const priceVolumeMap = {};
  candles.forEach(c => {
    const priceKey = Math.round(c.close / 10) * 10;
    const vol = parseFloat(c.volume) || 0; // Sécurité : forcer le nombre
    priceVolumeMap[priceKey] = (priceVolumeMap[priceKey] || 0) + vol;
  });
  
  const sortedByVolume = Object.entries(priceVolumeMap).sort((a, b) => b[1] - a[1]);
  const poc = sortedByVolume.length > 0 ? parseFloat(sortedByVolume[0][0]) : candles[candles.length - 1].close;

  const totalVolume = candles.reduce((a, c) => a + (parseFloat(c.volume) || 0), 0);
  const targetVolume = totalVolume * 0.7;
  let cumulative = 0, vah = poc, val = poc;
  
  for (const [price, vol] of sortedByVolume) {
    cumulative += vol;
    if (cumulative <= targetVolume) {
      const p = parseFloat(price);
      if (p > vah) vah = p;
      if (p < val) val = p;
    }
  }

  // --- 2. ZONE SNIPER ---
  const lastCandle = candles[candles.length - 1];
  const currentPrice = lastCandle.close;
  const tolerance = currentPrice * 0.002; // 0.2%
  
  const isNearPOC = Math.abs(currentPrice - poc) <= tolerance;
  const isNearVAH = Math.abs(currentPrice - vah) <= tolerance;
  const isNearVAL = Math.abs(currentPrice - val) <= tolerance;

  // --- 3. ABSORPTION (Order Flow) ---
  const avgVolume = candles.reduce((a, c) => a + (parseFloat(c.volume) || 0), 0) / candles.length;
  const lastVolume = parseFloat(lastCandle.volume) || 0;
  const volumeRatio = avgVolume > 0 ? lastVolume / avgVolume : 0;
  
  const body = Math.abs(lastCandle.close - lastCandle.open);
  const upperWick = lastCandle.high - Math.max(lastCandle.open, lastCandle.close);
  const lowerWick = Math.min(lastCandle.open, lastCandle.close) - lastCandle.low;
  
  const isHighVolume = volumeRatio > 1.5;
  const isBullishAbsorption = isHighVolume && (lowerWick > body * 2) && (lastCandle.close > lastCandle.open);
  const isBearishAbsorption = isHighVolume && (upperWick > body * 2) && (lastCandle.close < lastCandle.open);

  // --- 4. SIGNAL SNIPER ---
  let sniperSignal = null;
  let sniperReason = "";

  if (isNearPOC && isBullishAbsorption) {
    sniperSignal = "BUY";
    sniperReason = "🎯 SNIPER BUY : Prix sur le POC + Absorption acheteuse.";
  } else if (isNearPOC && isBearishAbsorption) {
    sniperSignal = "SELL";
    sniperReason = "🎯 SNIPER SELL : Prix sur le POC + Absorption vendeuse.";
  } else if (isNearVAL && isBullishAbsorption) {
    sniperSignal = "BUY";
    sniperReason = "🎯 SNIPER BUY : Prix sur le VAL + Absorption acheteuse.";
  } else if (isNearVAH && isBearishAbsorption) {
    sniperSignal = "SELL";
    sniperReason = "🎯 SNIPER SELL : Prix sur le VAH + Absorption vendeuse.";
  }

  // Sécurité : si volumeRatio est NaN, on le met à 0
  const safeVolumeRatio = isNaN(volumeRatio) ? 0 : volumeRatio;

  return {
    status: 'VALID',
    poc, vah, val,
    volumeRatio: parseFloat(safeVolumeRatio.toFixed(2)),
    sniperSignal,
    sniperReason,
    reason: sniperSignal ? sniperReason : `POC: ${poc} | VAH: ${vah} | VAL: ${val} | Vol: ${safeVolumeRatio.toFixed(1)}x`
  };
}
