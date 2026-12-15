// =====================================================================
// TRADEGENIUS AI - BREAKOUT CONFIG
// Paramètres centralisés pour le Breakout Validation System (BVS)
// =====================================================================

export const BREAKOUT_CONFIG = {
  // Seuils de décision
  THRESHOLDS: {
    BREAKOUT_CONFIRMED: 75,
    REJECTION_CONFIRMED: 75,
    CONFLICT: 75
  },

  // Pondération du Breakout Score (total = 100)
  BREAKOUT_WEIGHTS: {
    CLOSE_BEYOND_LEVEL: 20,
    STRONG_BODY: 10,
    VOLUME_CONFIRMED: 15,
    CVD_CONFIRMED: 15,
    RETEST_SUCCESS: 20,
    STRUCTURE_COHERENT: 10,
    ORDER_BOOK_COHERENT: 10
  },

  // Pondération du Rejection Score (total = 100)
  REJECTION_WEIGHTS: {
    SWEEP_DETECTED: 20,
    REINTEGRATION: 25,
    ABSORPTION_DETECTED: 15,
    CVD_DIVERGENCE: 15,
    OPPOSITE_IMPULSE: 15,
    OPPOSITE_STRUCTURE: 10
  },

  // Paramètres par défaut
  DEFAULTS: {
    ATR_PERIOD: 14,
    VOLUME_MA_PERIOD: 20,
    VOLUME_MULTIPLIER: 1.5,
    BODY_PERCENT: 0.5,
    LEVEL_TOLERANCE: 0.002,
    SWEEP_WINDOW: 20
  },

  // Timeframes
  TIMEFRAMES: {
    CONTEXT: 'M15',
    VALIDATION: 'M5',
    TRIGGER: 'M1'
  },

  // Mode de fonctionnement
  MODE: 'confirmation',

  // Symboles supportés
  SYMBOLS: {
    XAUUSD: {
      name: 'Or',
      isRealData: false,
      volatilityFactor: 1.0
    },
    BTCUSD: {
      name: 'Bitcoin',
      isRealData: true,
      volatilityFactor: 10.0
    }
  },

  // ⬇️ Pondération multi-timeframe (à l'INTÉRIEUR de l'objet)
  MULTI_TF_WEIGHTS: {
    M15_COHERENT: 15,
    M5_COHERENT: 15,
    M1_COHERENT: 20
  }
};
