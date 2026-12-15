// =====================================================================
// TRADEGENIUS AI - BREAKOUT VALIDATION SYSTEM (BVS) - V2
// Ajout : CVD confirmé + Retest M1 vérifié
// =====================================================================

import { BREAKOUT_CONFIG } from './breakout-config';
import { detectCVDDivergence, calculateCVD } from './orderflow-engine';

/**
 * Détecte le niveau de support/résistance le plus récent.
 */
function detectLevel(candles) {
  if (!candles || candles.length < 20) return { level: null, type: null };

  const recent = candles.slice(-20, -1);
  const highs = recent.map(c => parseFloat(c.high) || 0);
  const lows = recent.map(c => parseFloat(c.low) || 0);

  const resistance = Math.max(...highs);
  const support = Math.min(...lows);

  return {
    resistance,
    support,
    currentPrice: parseFloat(candles[candles.length - 1].close) || 0
  };
}

/**
 * Calcule le Breakout Score (qualité de la cassure).
 */
export function calculateBreakoutScore(candles, indicators) {
  const score = { total: 0, breakdown: {} };
  if (!candles || candles.length < 20) return score;

  const lastCandle = candles[candles.length - 1];
  const currentPrice = parseFloat(lastCandle.close) || 0;
  const levelData = detectLevel(candles);

  // 1. Clôture au-delà du niveau (20 pts)
  const closeBeyondResistance = currentPrice > levelData.resistance;
  const closeBeyondSupport = currentPrice < levelData.support;
  if (closeBeyondResistance || closeBeyondSupport) {
    score.total += BREAKOUT_CONFIG.BREAKOUT_WEIGHTS.CLOSE_BEYOND_LEVEL;
    score.breakdown.close_beyond = true;
  }

  // 2. Corps de bougie fort (10 pts)
  const body = Math.abs(parseFloat(lastCandle.close) - parseFloat(lastCandle.open));
  const range = parseFloat(lastCandle.high) - parseFloat(lastCandle.low);
  const bodyPercent = range > 0 ? body / range : 0;
  if (bodyPercent > BREAKOUT_CONFIG.DEFAULTS.BODY_PERCENT) {
    score.total += BREAKOUT_CONFIG.BREAKOUT_WEIGHTS.STRONG_BODY;
    score.breakdown.strong_body = true;
  }

  // 3. Volume confirmé (15 pts)
  const volumes = candles.map(c => parseFloat(c.volume) || 1);
  const avgVolume = volumes.reduce((a, b) => a + b, 0) / volumes.length;
  const lastVolume = parseFloat(lastCandle.volume) || 1;
  if (lastVolume > avgVolume * BREAKOUT_CONFIG.DEFAULTS.VOLUME_MULTIPLIER) {
    score.total += BREAKOUT_CONFIG.BREAKOUT_WEIGHTS.VOLUME_CONFIRMED;
    score.breakdown.volume_confirmed = true;
  }

  // 4. Structure cohérente (10 pts)
  const trend = indicators?.trend;
  const structureCoherent = 
    (trend === 'BULLISH' && closeBeyondResistance) ||
    (trend === 'BEARISH' && closeBeyondSupport);
  if (structureCoherent) {
    score.total += BREAKOUT_CONFIG.BREAKOUT_WEIGHTS.STRUCTURE_COHERENT;
    score.breakdown.structure_coherent = true;
  }

  // 5. CVD confirmé (15 pts) - NOUVEAU
  const cvdSeries = calculateCVD(candles);
  if (cvdSeries.length > 0) {
    const lastCVD = cvdSeries[cvdSeries.length - 1].cvd;
    const prevCVD = cvdSeries.length > 1 ? cvdSeries[cvdSeries.length - 2].cvd : 0;
    const cvdTrend = lastCVD > prevCVD;
    
    if ((closeBeyondResistance && cvdTrend) || (closeBeyondSupport && !cvdTrend)) {
      score.total += BREAKOUT_CONFIG.BREAKOUT_WEIGHTS.CVD_CONFIRMED;
      score.breakdown.cvd_confirmed = true;
    }
  }

  // 6. Retest M1 vérifié (20 pts) - NOUVEAU
  const recentCandles = candles.slice(-5); // Les 5 dernières bougies (M1 si timeframe M1)
  const retestLevel = closeBeyondResistance ? levelData.resistance : levelData.support;
  const tolerance = currentPrice * BREAKOUT_CONFIG.DEFAULTS.LEVEL_TOLERANCE;
  
  let retestSuccess = false;
  for (const candle of recentCandles) {
    const high = parseFloat(candle.high) || 0;
    const low = parseFloat(candle.low) || 0;
    const close = parseFloat(candle.close) || 0;
    
    // Le prix touche le niveau (high ou low) ET clôture dans le sens de la cassure
    const touchedLevel = (high >= retestLevel - tolerance && low <= retestLevel + tolerance);
    const closedInDirection = closeBeyondResistance ? (close > retestLevel) : (close < retestLevel);
    
    if (touchedLevel && closedInDirection) {
      retestSuccess = true;
      break;
    }
  }
  
  if (retestSuccess) {
    score.total += BREAKOUT_CONFIG.BREAKOUT_WEIGHTS.RETEST_SUCCESS;
    score.breakdown.retest_success = true;
  }

  return score;
}

/**
 * Calcule le Rejection Score (risque de faux breakout).
 */
export function calculateRejectionScore(candles) {
  const score = { total: 0, breakdown: {} };
  if (!candles || candles.length < 20) return score;

  const lastCandle = candles[candles.length - 1];
  const currentPrice = parseFloat(lastCandle.close) || 0;
  const levelData = detectLevel(candles);

  // 1. Sweep détecté (20 pts)
  const high = parseFloat(lastCandle.high) || 0;
  const low = parseFloat(lastCandle.low) || 0;
  const sweptResistance = high > levelData.resistance && currentPrice < levelData.resistance;
  const sweptSupport = low < levelData.support && currentPrice > levelData.support;
  if (sweptResistance || sweptSupport) {
    score.total += BREAKOUT_CONFIG.REJECTION_WEIGHTS.SWEEP_DETECTED;
    score.breakdown.sweep_detected = true;
  }

  // 2. Réintégration du niveau (25 pts)
  if (sweptResistance || sweptSupport) {
    score.total += BREAKOUT_CONFIG.REJECTION_WEIGHTS.REINTEGRATION;
    score.breakdown.reintegration = true;
  }

  // 3. Impulsion opposée (15 pts)
  const body = parseFloat(lastCandle.close) - parseFloat(lastCandle.open);
  if ((sweptResistance && body < 0) || (sweptSupport && body > 0)) {
    score.total += BREAKOUT_CONFIG.REJECTION_WEIGHTS.OPPOSITE_IMPULSE;
    score.breakdown.opposite_impulse = true;
  }

  // 4. Divergence CVD (15 pts)
  const cvdDivergence = detectCVDDivergence(candles);
  if (cvdDivergence.divergence) {
    score.total += BREAKOUT_CONFIG.REJECTION_WEIGHTS.CVD_DIVERGENCE;
    score.breakdown.cvd_divergence = true;
  }

  return score;
}

/**
 * Décide si le breakout est confirmé, rejeté, ou incertain.
 */
export function validateBreakout(candles, indicators) {
  if (!candles || candles.length < 20) {
    return {
      decision: 'DATA_INVALID',
      breakoutScore: 0,
      rejectionScore: 0,
      reason: 'Pas assez de bougies pour valider.'
    };
  }

  const breakoutScore = calculateBreakoutScore(candles, indicators);
  const rejectionScore = calculateRejectionScore(candles);

  const thresholds = BREAKOUT_CONFIG.THRESHOLDS;

  let decision = 'WAIT';
  let reason = '';

  if (breakoutScore.total >= thresholds.BREAKOUT_CONFIRMED && rejectionScore.total < thresholds.REJECTION_CONFIRMED) {
    decision = 'BREAKOUT_CONFIRMED';
    reason = `Breakout confirmé (Score: ${breakoutScore.total}/100, Rejet: ${rejectionScore.total}/100).`;
  } else if (rejectionScore.total >= thresholds.REJECTION_CONFIRMED) {
    decision = 'FALSE_BREAKOUT';
    reason = `Faux breakout probable (Rejet: ${rejectionScore.total}/100).`;
  } else if (breakoutScore.total >= thresholds.CONFLICT && rejectionScore.total >= thresholds.CONFLICT) {
    decision = 'CONFLICT';
    reason = 'Scores contradictoires, attente.';
  } else {
    decision = 'WAIT';
    reason = `Situation incertaine (Breakout: ${breakoutScore.total}/100, Rejet: ${rejectionScore.total}/100).`;
  }

  return {
    decision,
    breakoutScore: breakoutScore.total,
    rejectionScore: rejectionScore.total,
    reason,
    breakdown: {
      breakout: breakoutScore.breakdown,
      rejection: rejectionScore.breakdown
    }
  };
}
