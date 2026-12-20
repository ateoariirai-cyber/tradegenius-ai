// app/dashboard-ia/btc-strategy.js
// Stratégie dédiée BTCUSD uniquement — n'affecte pas XAUUSD ni lib/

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
  atrSlMult: 1.8,
  atrTpMult: 4.5, // R:R ~ 2.5
  minVolumeMult: 1.35,
  sweepLookback: 20,
  blockWeekend: false, // mettre true en prod si vous voulez bloquer sam/dim UTC
  blockLowLiquidityHours: false // true pour bloquer 00h-06h UTC
};

function sma(values, period) {
  if (!values || values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

function ema(values, period) {
  if (!values || values.length < period) return null;
  const k = 2 / (period + 1);
  let e = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) {
    e = (values[i] - e) * k + e;
  }
  return e;
}

function calcATR(candles, period = 14) {
  if (!candles || candles.length <= period) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - p.close),
      Math.abs(c.low - p.close)
    );
    trs.push(tr);
  }
  return trs.slice(-period).reduce((a, b) => a + b, 0) / period;
}

function calcADX(candles, period = 14) {
  if (!candles || candles.length <= period * 2) return 20;
  const trs = [];
  const plusDM = [];
  const minusDM = [];

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const up = c.high - p.high;
    const down = p.low - c.low;
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
    trs.push(
      Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))
    );
  }

  const avgTR = sma(trs, period) || 1;
  const avgPlus = sma(plusDM, period) || 0;
  const avgMinus = sma(minusDM, period) || 0;
  const plusDI = (avgPlus / avgTR) * 100;
  const minusDI = (avgMinus / avgTR) * 100;
  const dx = (Math.abs(plusDI - minusDI) / Math.max(plusDI + minusDI, 0.0001)) * 100;

  // ADX simplifié lissé sur les dernières bougies DX
  const recentDX = [];
  for (let i = Math.max(0, candles.length - period * 2); i < candles.length; i++) {
    recentDX.push(dx);
  }
  return sma(recentDX, Math.min(period, recentDX.length)) || dx;
}

export function computeBtcIndicators(candles1h, currentPrice) {
  if (!candles1h || candles1h.length < 50) return {};
  const closes = candles1h.map((c) => c.close);
  const price = Number.isFinite(currentPrice) ? currentPrice : closes[closes.length - 1];

  return {
    price,
    ema20: ema(closes, BTC_STRATEGY_CONFIG.emaFast),
    ema50: ema(closes, BTC_STRATEGY_CONFIG.emaMid),
    ema200: ema(closes, BTC_STRATEGY_CONFIG.emaSlow),
    atr14: calcATR(candles1h, 14),
    adx14: calcADX(candles1h, 14)
  };
}

function isBadSession(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const day = d.getUTCDay(); // 0 = dimanche, 6 = samedi
  const hour = d.getUTCHours();

  if (BTC_STRATEGY_CONFIG.blockWeekend && (day === 0 || day === 6)) {
    return { bad: true, reason: "Week-end UTC (liquidité faible)" };
  }
  if (BTC_STRATEGY_CONFIG.blockLowLiquidityHours && hour >= 0 && hour < 6) {
    return { bad: true, reason: "Heures creuses UTC (00h-06h)" };
  }
  return { bad: false, reason: "" };
}

// 1) Génération de signal BTCUSD (Tendance HTF + RSI momentum + ADX)
export function btcGenerateSignal(indicators = {}) {
  const { price, ema20, ema50, ema200, rsi14, adx14 } = indicators;

  if (!Number.isFinite(price) || !ema50 || !ema200 || rsi14 == null) {
    return { signal: "NO_TRADE", reason: "BTC: indicateurs HTF incomplets" };
  }

  const adxVal = Number.isFinite(adx14) ? adx14 : 20;
  const session = isBadSession();
  if (session.bad) {
    return { signal: "NO_TRADE", reason: `BTC filtre session: ${session.reason}` };
  }

  // Tendance haussière claire
  const bullTrend = price > ema200 && ema50 > ema200 && (!ema20 || ema20 >= ema50 * 0.995);
  // Tendance baissière claire
  const bearTrend = price < ema200 && ema50 < ema200 && (!ema20 || ema20 <= ema50 * 1.005);

  if (adxVal < BTC_STRATEGY_CONFIG.adxMin) {
    return {
      signal: "NO_TRADE",
      reason: `BTC: ADX ${adxVal.toFixed(1)} < ${BTC_STRATEGY_CONFIG.adxMin} (marché en range)`
    };
  }

  if (bullTrend && rsi14 >= BTC_STRATEGY_CONFIG.rsiBuyMin && rsi14 <= BTC_STRATEGY_CONFIG.rsiBuyMax) {
    return {
      signal: "BUY",
      reason: `BTC Trend Following BUY: prix>EMA200, EMA50>EMA200, RSI=${rsi14}, ADX=${adxVal.toFixed(1)}`
    };
  }

  if (bearTrend && rsi14 >= BTC_STRATEGY_CONFIG.rsiSellMin && rsi14 <= BTC_STRATEGY_CONFIG.rsiSellMax) {
    return {
      signal: "SELL",
      reason: `BTC Trend Following SELL: prix<EMA200, EMA50<EMA200, RSI=${rsi14}, ADX=${adxVal.toFixed(1)}`
    };
  }

  return {
    signal: "NO_TRADE",
    reason: `BTC: pas de confluence tendance/RSI (RSI=${rsi14}, ADX=${adxVal.toFixed(1)})`
  };
}

// 2) Validation BVS BTCUSD : Sweep de liquidité + BOS + volume
export function btcValidateBreakout({ symbol, candlesM15, candlesM5, candlesM1, nowMs = Date.now() }) {
  const session = isBadSession(nowMs);
  if (session.bad) {
    return {
      decision: "NO_BREAKOUT",
      direction: null,
      candidateLevel: null,
      reason: `BTC filtre session: ${session.reason}`,
      breakout: { score: 0 },
      rejection: { score: 0 }
    };
  }

  const m15 = candlesM15 || [];
  const m5 = candlesM5 || [];
  const m1 = candlesM1 || [];

  if (m15.length < 25 || m5.length < 20 || m1.length < 10) {
    return {
      decision: "NO_BREAKOUT",
      direction: null,
      candidateLevel: null,
      reason: "BTC BVS: bougies M15/M5/M1 insuffisantes",
      breakout: { score: 0 },
      rejection: { score: 0 }
    };
  }

  const lookback = BTC_STRATEGY_CONFIG.sweepLookback;
  const recentM15 = m15.slice(-lookback - 1, -1); // exclut la bougie en cours
  const swingHigh = Math.max(...recentM15.map((c) => c.high));
  const swingLow = Math.min(...recentM15.map((c) => c.low));

  const lastM15 = m15[m15.length - 1];
  const lastM5 = m5[m5.length - 1];
  const prevM5 = m5[m5.length - 2];
  const lastM1 = m1[m1.length - 1];

  // Volume confirmation : volume > 1.35 * SMA20
  const volsM5 = m5.slice(-21, -1).map((c) => c.volume || 0);
  const avgVolM5 = volsM5.length ? volsM5.reduce((a, b) => a + b, 0) / volsM5.length : 1;
  const volOkM5 = (lastM5.volume || 0) >= avgVolM5 * BTC_STRATEGY_CONFIG.minVolumeMult;

  // Cas BUY : sweep du swing low (mèche sous le low puis clôture au-dessus) + BOS haussier
  const sweptLow =
    Math.min(lastM15.low, lastM5.low, lastM1.low) < swingLow &&
    lastM15.close > swingLow &&
    lastM5.close > swingLow;
  const bosUp =
    lastM15.close > lastM15.open &&
    lastM5.close > lastM5.open &&
    lastM5.close > prevM5.high &&
    lastM1.close >= lastM1.open;

  // Cas SELL : sweep du swing high (mèche au-dessus puis rejet) + BOS baissier
  const sweptHigh =
    Math.max(lastM15.high, lastM5.high, lastM1.high) > swingHigh &&
    lastM15.close < swingHigh &&
    lastM5.close < swingHigh;
  const bosDown =
    lastM15.close < lastM15.open &&
    lastM5.close < lastM5.open &&
    lastM5.close < prevM5.low &&
    lastM1.close <= lastM1.open;

  if (sweptLow && bosUp) {
    const score = 65 + (volOkM5 ? 25 : 0) + (lastM1.close > lastM1.open ? 10 : 0);
    return {
      decision: "BREAKOUT_CONFIRMED",
      direction: "BUY",
      candidateLevel: swingLow,
      reason: `BTC Sweep Low (${swingLow.toFixed(2)}) + BOS haussier M5/M15${volOkM5 ? " + Volume OK" : ""}`,
      breakout: { score: Math.min(100, score) },
      rejection: { score: 20 }
    };
  }

  if (sweptHigh && bosDown) {
    const score = 65 + (volOkM5 ? 25 : 0) + (lastM1.close < lastM1.open ? 10 : 0);
    return {
      decision: "BREAKOUT_CONFIRMED",
      direction: "SELL",
      candidateLevel: swingHigh,
      reason: `BTC Sweep High (${swingHigh.toFixed(2)}) + BOS baissier M5/M15${volOkM5 ? " + Volume OK" : ""}`,
      breakout: { score: Math.min(100, score) },
      rejection: { score: 20 }
    };
  }

  return {
    decision: "NO_BREAKOUT",
    direction: null,
    candidateLevel: null,
    reason: `BTC BVS: pas de sweep+BOS confirmé (High=${swingHigh.toFixed(2)}, Low=${swingLow.toFixed(2)}, VolOK=${volOkM5})`,
    breakout: { score: 0 },
    rejection: { score: 50 }
  };
}

// 3) TP/SL basés sur l'ATR pour BTCUSD
export function btcCalculateTakeProfit(signal, price, candles, indicators) {
  const atr =
    (indicators && indicators.atr14) ||
    calcATR(candles, 14) ||
    price * 0.004; // fallback 0.4% BTC

  const slDist = atr * BTC_STRATEGY_CONFIG.atrSlMult;
  const tpDist = atr * BTC_STRATEGY_CONFIG.atrTpMult;

  const sl = signal === "BUY" ? price - slDist : price + slDist;
  const tp = signal === "BUY" ? price + tpDist : price - tpDist;

  return {
    tp: Number(tp.toFixed(2)),
    sl: Number(sl.toFixed(2)),
    atr: Number(atr.toFixed(2)),
    rr: Number((tpDist / slDist).toFixed(2)),
    method: "BTC_ATR_SWEEP_BOS"
  };
}

export const BTC_OVERRIDES = {
  generateSignal: btcGenerateSignal,
  validateBreakout: btcValidateBreakout,
  calculateTakeProfit: btcCalculateTakeProfit
};
