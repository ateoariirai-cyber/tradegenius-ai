// Agent 07 — Risk Guardian (veto absolu)
export const SYMBOL_SPECS = {
    GOLD:   { tickSize: 0.01, tickValue: 1,    volMin: 0.01, volStep: 0.001, volMax: 50, maxSpread: 0.5 },
  BTCUSD: { tickSize: 0.01, tickValue: 0.01, volMin: 0.01, volStep: 0.01,  volMax: 80, maxSpread: 50 },
};
export const LIMITS = { riskPct: 0.0025, dailyLossPct: 0.01, maxLosses: 3, maxPositions: 1, maxDataAgeSec: 10 };

export function evaluateRisk(p) {
  const { symbol, direction, equity, entry, stopLoss, spread, dailyLoss, consecutiveLosses, openPositions, dataAgeSec } = p;
  const veto = (reason) => ({ status: "BLOCKED", approved: false, reason });
  const spec = SYMBOL_SPECS[symbol];

  if (!spec) return veto("Symbole inconnu");
  if (![equity, entry, stopLoss, spread, dataAgeSec].every(Number.isFinite) || equity <= 0) return veto("Données invalides");
  if (dataAgeSec > LIMITS.maxDataAgeSec) return veto("Données périmées");
  if (spread > spec.maxSpread) return veto("Spread trop élevé");
  if (openPositions >= LIMITS.maxPositions) return veto("Position déjà ouverte");
  if (consecutiveLosses >= LIMITS.maxLosses) return veto("3 pertes consécutives");
  if (dailyLoss >= equity * LIMITS.dailyLossPct) return veto("Perte journalière maximale atteinte");
  if (direction === "BUY" && stopLoss >= entry) return veto("Stop Loss invalide pour un achat");
  if (direction === "SELL" && stopLoss <= entry) return veto("Stop Loss invalide pour une vente");

  const slDistance = Math.abs(entry - stopLoss);
  const riskMoney = equity * LIMITS.riskPct;
  const lossPerLot = (slDistance / spec.tickSize) * spec.tickValue;
  const rawLots = riskMoney / lossPerLot;
    const decimals = (String(spec.volStep).split(".")[1] || "").length;
  const lots = Number((Math.floor(rawLots / spec.volStep + 1e-9) * spec.volStep).toFixed(decimals));

  if (lots < spec.volMin) {
    const risqueMin = (spec.volMin * lossPerLot).toFixed(2);
    return veto(`Lot minimum trop risqué : ${risqueMin} USD au lieu de ${riskMoney.toFixed(2)} USD`);
  }
  const finalLots = Math.min(lots, spec.volMax);
  return {
    status: "VALID", approved: true, lots: finalLots,
    riskMoney: Number((finalLots * lossPerLot).toFixed(2)),
  };
    }
