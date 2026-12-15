// =====================================================================
// TRADEGENIUS AI - BREAKOUT VALIDATION SYSTEM (BVS)
// Calcule les scores de cassure et de rejet, et donne la décision finale.
// =====================================================================

import { BREAKOUT_CONFIG } from './breakout-config';

/**
 * Détecte le niveau de support/résistance le plus récent.
 * @param {Array} candles
 * @returns {Object} { level: number, type: 'resistance' | 'support' | null }
 */
function detectLevel(candles) {
  if (!candles || candles.length < 20) return { level: null, type: null };

  const recent = candles.slice(-20, -1); // On exclut la dernière bougie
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
 * @param {Array} candles
 * @param {Object} indicators
 * @returns {Object} { score: number, breakdown: object }
 */
export function calculateBreakoutScore(candles, indicators) {
  const score = { total: 0, breakdown: {} };
  if (!candles || candles.length < 20) return score;

  const lastCandle = candles[candles.length - 1];
  const prevCandle = candles[candles.length - 2];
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

  // 5. Retest (20 pts) - simplifié : si le prix est revenu tester le niveau
  const retestDistance = Math.abs(currentPrice - (closeBeyondResistance ? levelData.resistance : levelData.support));
  const tolerance = currentPrice * BREAKOUT_CONFIG.DEFAULTS.LEVEL_TOLERANCE;
  if (retestDistance <= tolerance) {
    score.total += BREAKOUT_CONFIG.BREAKOUT_WEIGHTS.RETEST_SUCCESS;
    score.breakdown.retest_success = true;
  }

  return score;
}

/**
 * Calcule le Rejection Score (risque de faux breakout).
 * @param {Array} candles
 * @returns {Object} { score: number, breakdown: object }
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

  return score;
}

/**
 * Décide si le breakout est confirmé, rejeté, ou incertain.
 * @param {Array} candles
 * @param {Object} indicators
 * @returns {Object} { decision, breakoutScore, rejectionScore, reason }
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

  // Décision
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
