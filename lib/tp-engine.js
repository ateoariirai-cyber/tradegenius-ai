// =====================================================================
// TRADEGENIUS AI - TP ENGINE
// Calcule le Take-Profit en fonction des niveaux clés du marché.
// =====================================================================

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

    if (parseFloat(candle.close) < parseFloat(candle.open) && volume > avgVolume * 1.5 && nextBody > body * 1.5) {
      obs.push({ type: 'BULLISH', high: parseFloat(candle.high), low: parseFloat(candle.low), price: parseFloat(candle.low) });
    }

    if (parseFloat(candle.close) > parseFloat(candle.open) && volume > avgVolume * 1.5 && nextBody > body * 1.5) {
      obs.push({ type: 'BEARISH', high: parseFloat(candle.high), low: parseFloat(candle.low), price: parseFloat(candle.high) });
    }
  }

  return obs;
}

function detectFVGs(candles) {
  if (!candles || candles.length < 3) return [];

  const fvgs = [];

  for (let i = 1; i < candles.length - 1; i++) {
    const prevCandle = candles[i - 1];
    const nextCandle = candles[i + 1];

    if (parseFloat(nextCandle.low) > parseFloat(prevCandle.high)) {
      fvgs.push({ type: 'BULLISH', high: parseFloat(nextCandle.low), low: parseFloat(prevCandle.high), midpoint: (parseFloat(nextCandle.low) + parseFloat(prevCandle.high)) / 2 });
    }

    if (parseFloat(nextCandle.high) < parseFloat(prevCandle.low)) {
      fvgs.push({ type: 'BEARISH', high: parseFloat(prevCandle.low), low: parseFloat(nextCandle.high), midpoint: (parseFloat(prevCandle.low) + parseFloat(nextCandle.high)) / 2 });
    }
  }

  return fvgs;
}

export function calculateTakeProfit(direction, entryPrice, candles, indicators) {
  const obs = detectOrderBlocks(candles);
  const fvgs = detectFVGs(candles);
  const poc = indicators?.poc || null;

  if (direction === 'BUY') {
    const bearishOBs = obs.filter(ob => ob.type === 'BEARISH' && ob.high > entryPrice);
    if (bearishOBs.length > 0) {
      const nearestOB = bearishOBs.reduce((a, b) => a.high < b.high ? a : b);
      return nearestOB.low;
    }

    const bearishFVGs = fvgs.filter(fvg => fvg.type === 'BEARISH' && fvg.high > entryPrice);
    if (bearishFVGs.length > 0) {
      const nearestFVG = bearishFVGs.reduce((a, b) => a.low < b.low ? a : b);
      return nearestFVG.midpoint;
    }

    if (poc && poc > entryPrice) return poc;

    const point = 0.01;
    return entryPrice + (100000 * point);
  }

  if (direction === 'SELL') {
    const bullishOBs = obs.filter(ob => ob.type === 'BULLISH' && ob.low < entryPrice);
    if (bullishOBs.length > 0) {
      const nearestOB = bullishOBs.reduce((a, b) => a.low > b.low ? a : b);
      return nearestOB.high;
    }

    const bullishFVGs = fvgs.filter(fvg => fvg.type === 'BULLISH' && fvg.low < entryPrice);
    if (bullishFVGs.length > 0) {
      const nearestFVG = bullishFVGs.reduce((a, b) => a.low > b.low ? a : b);
      return nearestFVG.midpoint;
    }

    if (poc && poc < entryPrice) return poc;

    const point = 0.01;
    return entryPrice - (100000 * point);
  }

  return entryPrice;
}
