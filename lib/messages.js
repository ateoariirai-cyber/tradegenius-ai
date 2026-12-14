// Format standard des messages entre agents (cahier des charges, section 9)
export const AGENT_IDS = [
  "MARKET_INTEL", "TREND", "LIQUIDITY", "ICT_ENTRY", "VOLUME",
  "NEWS", "RISK_GUARDIAN", "EXECUTION", "SUPERVISOR",
];
const SYMBOLS = ["GOLD", "BTCUSD"];
const TIMEFRAMES = ["M1", "M5", "M15", "H1"];
const STATUSES = ["VALID", "BLOCKED"];
const DIRECTIONS = ["BUY", "SELL", "NONE"];

export function createMessage(fields, ttlSec = 60) {
  const now = new Date();
  return {
    timestamp: now.toISOString(),
    signal_id: `${fields.symbol}-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    expires_at: new Date(now.getTime() + ttlSec * 1000).toISOString(),
    reasons: [],
    ...fields,
  };
}

export function validateMessage(m, nowMs = Date.now()) {
  const errors = [];
  const isTime = (t) => typeof t === "string" && /(Z|[+-]\d{2}:\d{2})$/.test(t) && Number.isFinite(Date.parse(t));

  if (!m || typeof m !== "object") return { ok: false, errors: ["Message absent ou invalide"] };
  if (!AGENT_IDS.includes(m.agent)) errors.push("Agent inconnu");
  if (!SYMBOLS.includes(m.symbol)) errors.push("Symbole inconnu");
  if (!TIMEFRAMES.includes(m.timeframe)) errors.push("Timeframe invalide");
  if (!isTime(m.timestamp)) errors.push("Horodatage invalide (fuseau obligatoire)");
  if (typeof m.signal_id !== "string" || !m.signal_id) errors.push("Identifiant de signal manquant");
  if (!DIRECTIONS.includes(m.direction)) errors.push("Direction invalide");
  if (!STATUSES.includes(m.status)) errors.push("Statut invalide");
  if (!Number.isFinite(m.score) || m.score < 0 || m.score > 100) errors.push("Score invalide (0 à 100)");
  if (!Array.isArray(m.reasons) || m.reasons.length === 0) errors.push("Raisons manquantes");
  if (typeof m.invalidation !== "string" || !m.invalidation) errors.push("Invalidation manquante");
  if (!isTime(m.expires_at)) errors.push("Expiration invalide");
  else if (Date.parse(m.expires_at) <= nowMs) errors.push("Signal expiré");

  return { ok: errors.length === 0, errors };
}
