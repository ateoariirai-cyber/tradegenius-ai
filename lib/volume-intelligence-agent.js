// Seuil absorption synchronisé : source unique Order Flow.
import { PARAMETRES_ORDER_FLOW } from "./orderflow-parametres";

// =====================================================================
// TRADEGENIUS AI - AGENT 05 : VOLUME PROFILE SNIPER (V3)
// Localisation (POC/VAH/VAL) + Confirmation (Absorption)
// =====================================================================

export function analyzeVolumeSniper(candles) {
  if (!candles || candles.length < 20) {
    return { 
      status: 'UNSAFE', 
      reason: "Pas assez de bougies.", 
      sniperSignal: null,
      poc: null, vah: null, val: null, volumeRatio: 0
    };
  }

  // --- 1. VOLUME PROFILE (Localisation) ---
  const priceVolumeMap = {};
  candles.forEach(c => {
    const priceKey = Math.round((parseFloat(c.close) || 0) / 10) * 10;
    const vol = parseFloat(c.volume) || 1; // 1 par défaut si volume absent
    priceVolumeMap[priceKey] = (priceVolumeMap[priceKey] || 0) + vol;
  });
  
  const sortedByVolume = Object.entries(priceVolumeMap).sort((a, b) => b[1] - a[1]);
  const poc = sortedByVolume.length > 0 
    ? parseFloat(sortedByVolume[0][0]) 
    : (parseFloat(candles[candles.length - 1].close) || 0);

  const totalVolume = candles.reduce((a, c) => a + (parseFloat(c.volume) || 1), 0);
  const targetVolume = totalVolume * PARAMETRES_ORDER_FLOW.volumeProfile.valueAreaRatio;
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
  const currentPrice = parseFloat(lastCandle.close) || 0;
  const tolerance = currentPrice * 0.002;
  
  const isNearPOC = Math.abs(currentPrice - poc) <= tolerance;
  const isNearVAH = Math.abs(currentPrice - vah) <= tolerance;
  const isNearVAL = Math.abs(currentPrice - val) <= tolerance;

  // --- 3. ABSORPTION (Order Flow) ---
  const volumes = candles.map(c => parseFloat(c.volume) || 1);
  const avgVolume = volumes.length > 0 
    ? volumes.reduce((a, b) => a + b, 0) / volumes.length 
    : 1;
  const lastVolume = parseFloat(lastCandle.volume) || 1;
  const volumeRatio = avgVolume > 0 ? lastVolume / avgVolume : 0;
  
  const body = Math.abs((parseFloat(lastCandle.close) || 0) - (parseFloat(lastCandle.open) || 0));
  const upperWick = (parseFloat(lastCandle.high) || 0) - Math.max(parseFloat(lastCandle.open) || 0, parseFloat(lastCandle.close) || 0);
  const lowerWick = Math.min(parseFloat(lastCandle.open) || 0, parseFloat(lastCandle.close) || 0) - (parseFloat(lastCandle.low) || 0);
  
  const isHighVolume = volumeRatio > PARAMETRES_ORDER_FLOW.or.absorption.ratioVolume;
  const isBullishAbsorption = isHighVolume && (lowerWick > body * 2) && (lastCandle.close > lastCandle.open);
  const isBearishAbsorption = isHighVolume && (upperWick > body * 2) && (lastCandle.close < lastCandle.open);

  // --- 4. SIGNAL SNIPER (Localisation + Confirmation) ---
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

  return {
    status: 'VALID',
    poc, vah, val,
    volumeRatio: parseFloat(volumeRatio.toFixed(2)),
    sniperSignal,
    sniperReason,
    reason: sniperSignal 
      ? sniperReason 
      : `POC: ${poc} | VAH: ${vah} | VAL: ${val} | Vol: ${volumeRatio.toFixed(1)}x`
  };
}
