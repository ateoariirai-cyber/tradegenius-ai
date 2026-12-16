// =====================================================================
// TRADEGENIUS AI - VALIDATION ENGINE (V2) - le portier avant le signal
// Plus aucune donnée simulée. Vérifie : données réelles (LIVE), bougies fraîches, indicateurs valides.
// Le spread réel de XM n'est connu que sur le PC : s'il est absent, on le signale (avertissement) et
// c'est l'exécuteur (PC) qui tranche. Un signal du site reste une PROPOSITION.
// =====================================================================

export function validateTrade(marketData, cycleResult, indicators, opts = {}) {
  const { timeframeSec = 3600, nowMs = Date.now(), maxSpreadAtr = 0.2 } = opts;
  const warnings = [];
  const no = (reason) => ({ valid: false, reason, warnings });

  if (!marketData) return no("Données de marché manquantes.");
  if (marketData.status !== "LIVE") return no(`Données de marché non fiables (${marketData.status || "inconnu"}).`);
  if (!Number.isFinite(marketData.price) || marketData.price <= 0) return no("Prix de marché invalide.");

  const candles = marketData.candles || [];
  if (!candles.length) return no("Aucune bougie fournie : fraîcheur impossible à vérifier.");
  const t = candles[candles.length - 1].time;
  const openMs = typeof t === "number" ? (t > 1e12 ? t : t * 1000) : Date.parse(t);
  if (!Number.isFinite(openMs)) return no("Horodatage de la dernière bougie illisible.");
  const ageMs = nowMs - (openMs + timeframeSec * 1000);
  if (ageMs > 2 * timeframeSec * 1000) return no("Dernière bougie trop ancienne (Data Stale). NO TRADE.");
  if (ageMs < -5000) return no("Dernière bougie datée du futur : données incohérentes.");

  if (!cycleResult || cycleResult.action !== "TRADE_READY") return no("Le cycle n'a pas généré de signal valide.");
  if (!indicators || indicators.error) return no("Indicateurs techniques indisponibles ou invalides.");

  if (Number.isFinite(marketData.spread) && Number.isFinite(indicators.atr14) && indicators.atr14 > 0) {
    if (marketData.spread / indicators.atr14 > maxSpreadAtr) return no(`Spread trop élevé (${marketData.spread}).`);
  } else {
    warnings.push("Spread réel indisponible côté site : contrôlé par l'exécuteur sur le PC.");
  }
  return { valid: true, reason: "Conditions de données et d'indicateurs remplies.", warnings };
}
