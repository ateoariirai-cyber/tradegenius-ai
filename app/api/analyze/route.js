// app/api/analyze/route.js
import { NextResponse } from 'next/server';
import { calculateEMA, calculateRSI, calculateATR } from '../../../lib/indicators-engine';

export async function POST(req) {
  try {
    const { agentId, marketData } = await req.json();

    const candles = marketData?.candles || marketData?.candles1h || [];
    const indicators = marketData?.indicators || {};
    const price = Number(marketData?.price) || 0;

    if (!candles.length && !indicators.rsi14) {
      return NextResponse.json({
        analysis: `Analyse ${agentId} : données insuffisantes (pas de bougies ni d'indicateurs).`,
      });
    }

    const closes = candles.map((c) => Number(c.close));
    const ema20 = indicators.ema20 ?? (closes.length >= 20 ? calculateEMA(closes, 20) : null);
    const ema50 = indicators.ema50 ?? (closes.length >= 50 ? calculateEMA(closes, 50) : null);
    const ema200 = indicators.ema200 ?? (closes.length >= 200 ? calculateEMA(closes, 200) : null);
    const rsi14 = indicators.rsi14 ?? (closes.length >= 15 ? calculateRSI(closes, 14) : null);
    const atr14 = indicators.atr14 ?? (candles.length >= 15 ? calculateATR(candles, 14) : null);
    const trend = indicators.trend || (ema20 && ema50 && ema200
      ? (ema20 > ema50 && ema50 > ema200 ? 'BULLISH' : ema20 < ema50 && ema50 < ema200 ? 'BEARISH' : 'RANGE')
      : 'RANGE');

    const fmt = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "--");

    if (agentId === 'market_intel') {
      const volMoy = candles.length
        ? candles.slice(-20).reduce((a, c) => a + Number(c.volume || 0), 0) / Math.min(20, candles.length)
        : 0;
      const lastVol = candles.length ? Number(candles[candles.length - 1].volume || 0) : 0;
      const volRatio = volMoy > 0 ? (lastVol / volMoy) : 0;

      const analysis =
        `Market Intelligence ${marketData?.symbol || ""} — Prix ${fmt(price)} · ` +
        `Tendance ${trend} (EMA20 ${fmt(ema20)} / EMA50 ${fmt(ema50)} / EMA200 ${fmt(ema200)}) · ` +
        `RSI14 ${fmt(rsi14, 1)} · ATR14 ${fmt(atr14)} · ` +
        `Volume dernier ${lastVol.toFixed(0)} (x${volRatio.toFixed(2)} moyenne 20) · ` +
        `Contexte : ${trend === 'BULLISH' ? 'acheteurs dominants, recherche de pullback' : trend === 'BEARISH' ? 'vendeurs dominants, recherche de rebond technique' : 'marché indécis, attendre cassure'}.`;
      return NextResponse.json({ analysis });
    }

    if (agentId === 'tech_analyst') {
      const bias =
        rsi14 >= 70 ? 'surachat — risque de correction' :
        rsi14 <= 30 ? 'survente — risque de rebond' :
        rsi14 >= 55 ? 'momentum haussier' :
        rsi14 <= 45 ? 'momentum baissier' : 'momentum neutre';

      const emaStack =
        ema20 > ema50 && ema50 > ema200 ? 'empilées haussières' :
        ema20 < ema50 && ema50 < ema200 ? 'empilées baissières' : 'mêlées (transition)';

      const analysis =
        `Technical Analyst ${marketData?.symbol || ""} — Structure ${trend}, EMA ${emaStack}, ` +
        `RSI14 ${fmt(rsi14, 1)} (${bias}), ATR14 ${fmt(atr14)} (volatilité ${atr14 && price ? (atr14 / price * 100).toFixed(2) + '%' : '--'}). ` +
        `Zones clés : support ${fmt(candles.length ? Math.min(...candles.slice(-20).map(c => c.low)) : null)}, ` +
        `résistance ${fmt(candles.length ? Math.max(...candles.slice(-20).map(c => c.high)) : null)}.`;
      return NextResponse.json({ analysis });
    }

    const analysis = `Analyse ${agentId} : ${marketData?.symbol || ""} @ ${fmt(price)} — tendance ${trend}, RSI ${fmt(rsi14, 1)}.`;
    return NextResponse.json({ analysis });
  } catch (error) {
    console.error("Erreur API:", error);
    return NextResponse.json({ analysis: `❌ Erreur Serveur : ${error.message}` });
  }
}
