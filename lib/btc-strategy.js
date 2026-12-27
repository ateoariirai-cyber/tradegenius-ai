// lib/btc-strategy.js
// Stratégie actuelle du robot BTC (BTCUSD uniquement), rangée dans lib/
// lors de la séparation Or / BTC. Elle sera remplacée par
// lib/btc-trend-strategy.js à l'étape 6, après accord séparé.

export const BTC_STRATEGY_CONFIG = {
  emaFast: 20,
  emaMid: 50,
  emaSlow: 200,
  rsiPeriod: 14,
  adxMin: 20,
  rsiBuyMin: 42,
  rsiBuyMax: 74,
  rsiSellMin: 26,
  rsiSellMax: 58,
  atrMult: 1.6,
  atrTpMult: 4.5, // R:R ~ 2.5
};

function ema(values, period) {
  if (!values || values.length < period) return null;
  const k = 2 / (period + 1);
  let e = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) {
    e = (values[i] - e) * k + e;
  }
  return e;
}

function rsi(values, period = 14) {
  if (!values || values.length <= period) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let ag = gain / period;
  let al = loss / period;
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    ag = (ag * (period - 1) + g) / period;
    al = (al * (period - 1) + l) / period;
  }
  if (al === 0) return 100;
  const rs = ag / al;
  return 100 - 100 / (1 + rs);
}

function atr(candles, period = 14) {
  if (!candles || candles.length <= period) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(
      Math.max(
        c.high - c.low,
        Math.abs(c.high - p.close),
        Math.abs(c.low - p.close)
      )
    );
  }
  const slice = trs.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

function adxSimplified(candles, period = 14) {
  if (!candles || candles.length < period * 2) return null;
  const prices = candles.map((c) => c.close);
  let dmPlus = 0;
  let dmMinus = 0;
  for (let i = prices.length - period; i < prices.length; i++) {
    const d = prices[i] - prices[i - 1];
    if (d > 0) dmPlus += d;
    else dmMinus += -d;
  }
  const total = dmPlus + dmMinus;
  if (total === 0) return 0;
  return (Math.abs(dmPlus - dmMinus) / total) * 100;
}

/**
 * Analyse BTCUSD dédiée.
 * @param {Object} params { candles1h, candlesM15, candlesM5, price }
 */
export function analyzeBtcSignal({
  candles1h = [],
  candlesM15 = [],
  candlesM5 = [],
  price = null,
}) {
  const cfg = BTC_STRATEGY_CONFIG;
  const c1h = candles1h.length ? candles1h : candlesM15;

  if (!c1h.length) {
    return {
      signal: "NO_TRADE",
      reason: "Pas de bougies disponibles",
      indicators: {},
    };
  }

  const closes = c1h.map((c) => c.close);
  const eFast = ema(closes, cfg.emaFast);
  const eMid = ema(closes, cfg.emaMid);
  const eSlow = ema(closes, cfg.emaSlow);
  const rsiVal = rsi(closes, cfg.rsiPeriod);
  const atrVal = atr(c1h, 14);
  const adxVal = adxSimplified(c1h, 14);

  const indicators = {
    eFast,
    eMid,
    eSlow,
    rsi: rsiVal,
    atr: atrVal,
    adx: adxVal,
  };

  if ([eFast, eMid, eSlow, rsiVal, atrVal, adxVal].some((v) => v == null)) {
    return {
      signal: "NO_TRADE",
      reason: "Indicateurs incomplets (pas assez de bougies 1h)",
      indicators,
    };
  }

  if (adxVal < cfg.adxMin) {
    return {
      signal: "NO_TRADE",
      reason: `ADX faible (${adxVal.toFixed(1)} < ${cfg.adxMin}) — marché sans tendance`,
      indicators,
    };
  }

  const lastPrice = price ?? closes[closes.length - 1];
  const bullishTrend = eFast > eMid && eMid > eSlow;
  const bearishTrend = eFast < eMid && eMid < eSlow;

  if (bullishTrend && rsiVal >= cfg.rsiBuyMin && rsiVal <= cfg.rsiBuyMax) {
    const sl = lastPrice - atrVal * cfg.atrMult;
    const tp = lastPrice + atrVal * cfg.atrTpMult;
    return {
      signal: "BUY",
      reason: `Tendance haussière (EMA20>50>200), RSI ${rsiVal.toFixed(
        1
      )}, ADX ${adxVal.toFixed(1)}`,
      sl,
      tp,
      rr: ((tp - lastPrice) / (lastPrice - sl)).toFixed(2),
      indicators,
    };
  }

  if (bearishTrend && rsiVal >= cfg.rsiSellMin && rsiVal <= cfg.rsiSellMax) {
    const sl = lastPrice + atrVal * cfg.atrMult;
    const tp = lastPrice - atrVal * cfg.atrTpMult;
    return {
      signal: "SELL",
      reason: `Tendance baissière (EMA20<50<200), RSI ${rsiVal.toFixed(
        1
      )}, ADX ${adxVal.toFixed(1)}`,
      sl,
      tp,
      rr: ((lastPrice - tp) / (sl - lastPrice)).toFixed(2),
      indicators,
    };
  }

  return {
    signal: "NO_TRADE",
    reason: `Pas de confluence (EMA ${eFast.toFixed(0)}/${eMid.toFixed(
      0
    )}/${eSlow.toFixed(0)}, RSI ${rsiVal.toFixed(1)}, ADX ${adxVal.toFixed(
      1
    )})`,
    indicators,
  };
}
