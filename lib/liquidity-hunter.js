// =====================================================================
// TRADEGENIUS AI - AGENT : LIQUIDITY HUNTER (V2)
// Détecte les balayages de liquidité (sweeps) : le prix dépasse un extrême récent d'au moins 0,05 ATR
// puis clôture de nouveau à l'intérieur. Un sweep est une PREUVE parmi d'autres, JAMAIS un ordre.
// À utiliser sur des bougies FERMÉES.
// =====================================================================

const f = (x) => parseFloat(x);

function atr14(cs, n = 14) {
  const tr = [];
  for (let i = 1; i < cs.length; i++) {
    const h = f(cs[i].high), l = f(cs[i].low), pc = f(cs[i - 1].close);
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  return tr.length >= n ? tr.slice(-n).reduce((a, b) => a + b, 0) / n : NaN;
}

/**
 * @param {Array} candles bougies fermées {open, high, low, close}
 * @param {Object} opts { lookback = 20, maxAge = 3, sweepAtr = 0.05 }
 * @returns {Object} { signal: 'BUY' | 'SELL' | null, level, age, penetration, reclaimConfirmed, reason }
 *   signal = sens du rebond éventuel (candidat seulement, non validé).
 */
export function detectLiquiditySweep(candles, opts = {}) {
  const { lookback = 20, maxAge = 3, sweepAtr = 0.05 } = opts;
  const none = (reason) => ({ signal: null, level: null, age: null, penetration: 0, reclaimConfirmed: false, reason });
  if (!candles || candles.length < lookback + maxAge + 15) return none("Pas assez de données pour détecter un sweep.");
  const atr = atr14(candles);
  if (!Number.isFinite(atr) || atr <= 0) return none("ATR indisponible : sweep non évalué.");
  const thr = sweepAtr * atr, n = candles.length, lastClose = f(candles[n - 1].close);

  for (let age = 0; age < maxAge; age++) {                       // le sweep peut dater des 3 dernières bougies
    const j = n - 1 - age, prev = candles.slice(j - lookback, j);
    const swingLow = Math.min(...prev.map((c) => f(c.low))), swingHigh = Math.max(...prev.map((c) => f(c.high)));
    const low = f(candles[j].low), high = f(candles[j].high), close = f(candles[j].close);
    if (low < swingLow - thr && close > swingLow) {
      return { signal: "BUY", level: swingLow, age, penetration: swingLow - low, reclaimConfirmed: lastClose > swingLow,
        reason: `Sweep du plus bas à ${swingLow.toFixed(2)} (il y a ${age} bougie(s)) : rebond haussier possible, NON validé.` };
    }
    if (high > swingHigh + thr && close < swingHigh) {
      return { signal: "SELL", level: swingHigh, age, penetration: high - swingHigh, reclaimConfirmed: lastClose < swingHigh,
        reason: `Sweep du plus haut à ${swingHigh.toFixed(2)} (il y a ${age} bougie(s)) : repli baissier possible, NON validé.` };
    }
  }
  return none("Aucun sweep de liquidité détecté.");
}

/**
 * Croise le sweep avec le profil de volume. volumeProfile : { currentPrice, poc, tolerance? }
 */
export function analyzeLiquidity(sweepResult, volumeProfile) {
  if (!sweepResult || !sweepResult.signal) return { approved: false, reason: sweepResult ? sweepResult.reason : "Pas de sweep." };
  const price = volumeProfile?.currentPrice, poc = volumeProfile?.poc;
  if (!Number.isFinite(price) || !Number.isFinite(poc)) return { approved: false, reason: "Profil de volume indisponible." };
  const tolerance = Number.isFinite(volumeProfile.tolerance) ? volumeProfile.tolerance : price * 0.005;
  if (Math.abs(price - poc) > tolerance) return { approved: false, reason: `Sweep détecté mais prix trop loin du POC (${poc}).` };
  return { approved: true, signal: sweepResult.signal, reason: `Sweep confirmé par le profil de volume (POC à ${poc}). Candidat ${sweepResult.signal}.` };
}
