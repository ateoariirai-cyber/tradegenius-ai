// lib/gold-liquidity-strategy.js
export const GOLD_LIMITS = {
  riskPct: 0.005,          // 0.5 %
  dailyLossPct: 0.01,      // 1 %
  maxTradesPerDay: 2,
  maxConsecutiveLosses: 2,
  maxOpenPositions: 1,
  rrMin: 2,
};

function atr(candles, period = 14) {
  if (!candles || candles.length <= period) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const s = trs.slice(-period);
  return s.reduce((a, b) => a + b, 0) / s.length;
}

export function evaluateGoldLiquidityHunter({
  candlesM5 = [],
  candlesM1 = [],
  vwap = null,
  poc = null,
  accountBalance = 0,
  dailyTrades = 0,
  consecutiveLosses = 0,
  dailyLossPct = 0,
  openPositions = 0,
  newsBlocked = false,
}) {
  const no = (reason, meta = {}) => ({ signal: "NO_TRADE", reason, entry: null, sl: null, tp: null, meta });

  if (newsBlocked) return no("Annonce économique — trading bloqué");
  if (openPositions >= GOLD_LIMITS.maxOpenPositions) return no("Position déjà ouverte");
  if (dailyTrades >= GOLD_LIMITS.maxTradesPerDay) return no("Maximum 2 trades/jour atteint");
  if (consecutiveLosses >= GOLD_LIMITS.maxConsecutiveLosses) return no("2 pertes consécutives — arrêt");
  if (dailyLossPct >= GOLD_LIMITS.dailyLossPct) return no("Perte journalière max 1 % atteinte");
  if (!candlesM5 || candlesM5.length < 35) return no("Pas assez de bougies M5");
  if (!candlesM1 || candlesM1.length < 10) return no("Pas assez de bougies M1");

  const atr14 = atr(candlesM5, 14);
  if (!atr14) return no("ATR indisponible");

  const last = candlesM5[candlesM5.length - 1];
  const prev = candlesM5[candlesM5.length - 2];
  const swingWindow = candlesM5.slice(-25, -2);
  const swingHigh = Math.max(...swingWindow.map((c) => c.high));
  const swingLow = Math.min(...swingWindow.map((c) => c.low));

  const m1Last = candlesM1[candlesM1.length - 1];

  // Sweep + réintégration
  const sweepBuy = last.low < swingLow && last.close > swingLow;
  const sweepSell = last.high > swingHigh && last.close < swingHigh;

  // MSS simple : clôture au-delà de la structure précédente
  const mssBuy = last.close > candlesM5[candlesM5.length - 4].high;
  const mssSell = last.close < candlesM5[candlesM5.length - 4].low;

  // FVG récent (3 dernières bougies M5)
  let fvgBuy = null, fvgSell = null;
  for (let i = Math.max(2, candlesM5.length - 6); i < candlesM5.length; i++) {
    const a = candlesM5[i - 2], c = candlesM5[i];
    if (c.low > a.high) fvgBuy = { low: a.high, high: c.low, mid: (a.high + c.low) / 2 };
    if (c.high < a.low) fvgSell = { low: c.high, high: a.low, mid: (c.high + a.low) / 2 };
  }

  const vwapOkBuy = vwap == null || last.close >= vwap - atr14 * 0.5;
  const vwapOkSell = vwap == null || last.close <= vwap + atr14 * 0.5;
  const volumeOk = poc == null || Math.abs(last.close - poc) <= atr14 * 1.5;

  if (sweepBuy && mssBuy && fvgBuy && vwapOkBuy && volumeOk) {
    const entry = fvgBuy.mid;
    const sl = swingLow - atr14 * 0.5;
    const risk = entry - sl;
    const tp = entry + risk * GOLD_LIMITS.rrMin;
    if (risk <= 0) return no("Risque invalide");
    if (m1Last.close < fvgBuy.low) return no("Pas encore de retracement M1 dans le FVG");
    return {
      signal: "BUY",
      reason: `Sweep bas + MSS haussier + FVG ${fvgBuy.low.toFixed(2)}-${fvgBuy.high.toFixed(2)} + VWAP/volume OK`,
      entry, sl, tp, rr: (tp - entry) / risk,
      meta: { swingLow, swingHigh, atr14, vwap, poc },
    };
  }

  if (sweepSell && mssSell && fvgSell && vwapOkSell && volumeOk) {
    const entry = fvgSell.mid;
    const sl = swingHigh + atr14 * 0.5;
    const risk = sl - entry;
    const tp = entry - risk * GOLD_LIMITS.rrMin;
    if (risk <= 0) return no("Risque invalide");
    if (m1Last.close > fvgSell.high) return no("Pas encore de retracement M1 dans le FVG");
    return {
      signal: "SELL",
      reason: `Sweep haut + MSS baissier + FVG ${fvgSell.low.toFixed(2)}-${fvgSell.high.toFixed(2)} + VWAP/volume OK`,
      entry, sl, tp, rr: (entry - tp) / risk,
      meta: { swingLow, swingHigh, atr14, vwap, poc },
    };
  }

  return no("Aucune confluence complète (sweep/MSS/FVG/VWAP)");
}
