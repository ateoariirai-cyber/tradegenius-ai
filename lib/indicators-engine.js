// =====================================================================
// TRADEGENIUS AI - INDICATORS ENGINE (V1)
// Calculs mathématiques purs. Aucun appel IA ici.
// =====================================================================

/**
 * Calcule l'Exponential Moving Average (EMA)
 * @param {Array} prices - Tableau de prix (clôtures)
 * @param {number} period - Période (ex: 20, 50, 200)
 */
export function calculateEMA(prices, period) {
  if (prices.length < period) return null;
  
  const k = 2 / (period + 1);
  // On initialise avec la moyenne simple (SMA) des premiers prix
  let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
  
  for (let i = period; i < prices.length; i++) {
    ema = (prices[i] - ema) * k + ema;
  }
  return parseFloat(ema.toFixed(2));
}

/**
 * Calcule le Relative Strength Index (RSI)
 * @param {Array} prices - Tableau de prix (clôtures)
 * @param {number} period - Période (généralement 14)
 */
export function calculateRSI(prices, period = 14) {
  if (prices.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const difference = prices[i] - prices[i - 1];
    if (difference >= 0) gains += difference;
    else losses -= difference;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < prices.length; i++) {
    const difference = prices[i] - prices[i - 1];
    const gain = difference > 0 ? difference : 0;
    const loss = difference < 0 ? -difference : 0;
    
    avgGain = ((avgGain * (period - 1)) + gain) / period;
    avgLoss = ((avgLoss * (period - 1)) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  const rsi = 100 - (100 / (1 + rs));
  
  return parseFloat(rsi.toFixed(2));
}

/**
 * Calcule l'Average True Range (ATR) pour la volatilité
 * @param {Array} candles - Tableau d'objets {high, low, close}
 * @param {number} period - Période (généralement 14)
 */
export function calculateATR(candles, period = 14) {
  if (candles.length <= period) return null;

  const trueRanges = [];
  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];
    
    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    );
    trueRanges.push(tr);
  }

  // Moyenne simple des True Ranges (SMA de l'ATR)
  const atr = trueRanges.slice(-period).reduce((a, b) => a + b, 0) / period;
  return parseFloat(atr.toFixed(2));
}

/**
 * Calcule le VWAP (prix moyen pondéré par le volume) sur les bougies fournies.
 * Retourne null si les volumes sont absents ou nuls : le filtre VWAP du
 * moteur Gold reste alors neutre au lieu d'utiliser une valeur fausse.
 * @param {Array} candles - Bougies {high, low, close, volume}
 */
export function calculateVWAP(candles) {
  let volumeTotal = 0;
  let prixPondere = 0;
  for (const c of candles) {
    const volume = Number(c.volume);
    if (!Number.isFinite(volume) || volume <= 0) continue;
    const prixTypique = (c.high + c.low + c.close) / 3;
    prixPondere += prixTypique * volume;
    volumeTotal += volume;
  }
  if (volumeTotal <= 0) return null;
  return parseFloat((prixPondere / volumeTotal).toFixed(2));
}

/**
 * Calcule le POC (Point of Control) : le niveau de prix où le volume
 * échangé est le plus élevé. La fourchette de prix est découpée en
 * 50 tranches ; le volume de chaque bougie est attribué à la tranche
 * de son prix typique. Retourne null sans volumes exploitables.
 * @param {Array} candles - Bougies {high, low, close, volume}
 */
export function calculatePOC(candles) {
  const valides = candles.filter((c) => Number.isFinite(Number(c.volume)) && Number(c.volume) > 0);
  if (valides.length === 0) return null;

  const prixMin = Math.min(...valides.map((c) => c.low));
  const prixMax = Math.max(...valides.map((c) => c.high));
  if (!(prixMax > prixMin)) return parseFloat(prixMax.toFixed(2));

  const NB_TRANCHES = 50;
  const tailleTranche = (prixMax - prixMin) / NB_TRANCHES;
  const volumes = new Array(NB_TRANCHES).fill(0);

  for (const c of valides) {
    const prixTypique = (c.high + c.low + c.close) / 3;
    let index = Math.floor((prixTypique - prixMin) / tailleTranche);
    if (index >= NB_TRANCHES) index = NB_TRANCHES - 1;
    if (index < 0) index = 0;
    volumes[index] += Number(c.volume);
  }

  let indexMax = 0;
  for (let i = 1; i < NB_TRANCHES; i++) {
    if (volumes[i] > volumes[indexMax]) indexMax = i;
  }
  const poc = prixMin + (indexMax + 0.5) * tailleTranche;
  return parseFloat(poc.toFixed(2));
}

/**
 * Fonction principale qui calcule tous les indicateurs d'un coup
 * @param {Array} candles - Les données historiques
 */
export function calculateAllIndicators(candles) {
  if (!candles || candles.length < 200) {
    return { error: "Pas assez de données historiques (200 bougies requises)." };
  }

  const closePrices = candles.map(c => c.close);

  const ema20 = calculateEMA(closePrices, 20);
  const ema50 = calculateEMA(closePrices, 50);
  const ema200 = calculateEMA(closePrices, 200);
  const rsi14 = calculateRSI(closePrices, 14);
  const atr14 = calculateATR(candles, 14);
  // VWAP/POC de session : dernières 24 bougies (24 h en 1h), pas 200 h.
  const fenetreSession = candles.slice(-24);
  const vwap = calculateVWAP(fenetreSession);
  const poc = calculatePOC(fenetreSession);

  // Déduction basique du régime de marché
  let trend = "RANGE";
  if (ema20 > ema50 && ema50 > ema200) trend = "BULLISH";
  if (ema20 < ema50 && ema50 < ema200) trend = "BEARISH";

  return {
    ema20,
    ema50,
    ema200,
    rsi14,
    atr14,
    vwap,
    poc,
    trend,
    timestamp: new Date().toISOString()
  };
}
