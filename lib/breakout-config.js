// =====================================================================
// TRADEGENIUS AI - BREAKOUT CONFIG
// Paramètres centralisés pour le Breakout Validation System (BVS)
// =====================================================================

export const BREAKOUT_CONFIG = {
  // Seuils de décision
  THRESHOLDS: {
    BREAKOUT_CONFIRMED: 75, // Score minimum pour un breakout confirmé
    REJECTION_CONFIRMED: 75, // Score minimum pour un faux breakout
    CONFLICT: 75 // Si les deux scores dépassent ce seuil, c'est un conflit
  },

  // Pondération du Breakout Score (total = 100)
  BREAKOUT_WEIGHTS: {
    CLOSE_BEYOND_LEVEL: 20, // Clôture M5 au-delà du niveau
    STRONG_BODY: 10, // Corps de bougie > 50%
    VOLUME_CONFIRMED: 15, // Volume > moyenne 20
    CVD_CONFIRMED: 15, // CVD dans le sens de la cassure
    RETEST_SUCCESS: 20, // Retest réussi sur M1
    STRUCTURE_COHERENT: 10, // Structure M15/M5 cohérente
    ORDER_BOOK_COHERENT: 10 // Carnet d'ordres cohérent
  },

  // Pondération du Rejection Score (total = 100)
  REJECTION_WEIGHTS: {
    SWEEP_DETECTED: 20, // Sweep d'un sommet/creux
    REINTEGRATION: 25, // Réintégration du niveau
    ABSORPTION_DETECTED: 15, // Absorption opposée
    CVD_DIVERGENCE: 15, // Divergence CVD
    OPPOSITE_IMPULSE: 15, // Impulsion opposée
    OPPOSITE_STRUCTURE: 10 // Cassure de microstructure opposée
  },

  // Paramètres par défaut
  DEFAULTS: {
    ATR_PERIOD: 14,
    VOLUME_MA_PERIOD: 20,
    VOLUME_MULTIPLIER: 1.5,
    BODY_PERCENT: 0.5,
    LEVEL_TOLERANCE: 0.002, // 0.2% de tolérance autour d'un niveau
    SWEEP_WINDOW: 20 // Nombre de bougies pour chercher un sweep
  },

  // Timeframes
  TIMEFRAMES: {
    CONTEXT: 'M15', // Contexte et structure
    VALIDATION: 'M5', // Validation de la cassure
    TRIGGER: 'M1' // Déclenchement
  },

  // Mode de fonctionnement
  MODE: 'confirmation', // 'analysis' | 'confirmation' | 'automatic'

  // Symboles supportés
  SYMBOLS: {
    XAUUSD: {
      name: 'Or',
      isRealData: false, // ⚠️ Données simulées pour l'instant
      volatilityFactor: 1.0
    },
    BTCUSD: {
      name: 'Bitcoin',
      isRealData: true, // ✅ Données Binance réelles
      volatilityFactor: 10.0
    }
  }
};
