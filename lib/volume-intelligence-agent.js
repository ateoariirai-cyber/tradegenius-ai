// =====================================================================
// TRADEGENIUS AI - AGENT 05 : VOLUME PROFILE SNIPER (V3 - Fix Volume)
// =====================================================================

export function analyzeVolumeSniper(candles) {
  if (!candles || candles.length < 20) {
    return { status: 'UNSAFE', reason: "Pas assez de bougies.", sniperSignal: null };
  }

  // --- 1. VOLUME PROFILE (Localisation) ---
  const priceVolumeMap = {};
  candles.forEach(c => {
    const priceKey = Math.round(c.close / 10) * 10;
    const vol = parseFloat(c.volume) || 0;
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

  // --- 2. ZONE SNIPER (Tolérance) ---
  const lastCandle = candles[candles.length - 1];
  const currentPrice = parseFloat(lastCandle.close);
  const tolerance = currentPrice * 0.002;
  
  const isNearPOC = Math.abs(currentPrice - poc) <= tolerance;
  const isNearVAH = Math.abs(currentPrice - vah) <= tolerance;
  const isNearVAL = Math.abs(currentPrice - val) <= tolerance;

  // --- 3. ABSORPTION (Order Flow) ---
  // Calcul de la moyenne sur les 20 dernières bougies (plus fiable)
  const recentCandles = candles.slice(-20);
  const avgVolume = recentCandles.reduce((a, c) => a + (parseFloat(c.volume) || 0), 0) / recentCandles.length;
  const lastVolume = parseFloat(lastCandle.volume) || 0;
  
  // Sécurité : si avgVolume est 0, on met le ratio à 1 (neutre)
  const volumeRatio = avgVolume > 0 ? lastVolume / avgVolume : 1;
  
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

  // Affichage propre du volume (N/A si indisponible)
  const volumeDisplay = avgVolume > 0 ? `${volumeRatio.toFixed(1)}x` : "N/A";

  return {
    status: 'VALID',
    poc, vah, val,
    volumeRatio: avgVolume > 0 ? parseFloat(volumeRatio.toFixed(2)) : null,
    sniperSignal,
    sniperReason,
    reason: sniperSignal 
      ? sniperReason 
      : `POC: ${poc} | VAH: ${vah} | VAL: ${val} | Vol: ${volumeDisplay}`
  };
}
