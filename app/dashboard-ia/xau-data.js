// app/dashboard-ia/xau-data.js
// XAUUSD = XM uniquement via Supabase. PAXG = référence secondaire, jamais pour trader.
import { supabase } from "../supabase";

const MAX_AGE_SEC = 180; // bougie 1m max 3 min

function validCandle(r) {
  const o = Number(r.open), h = Number(r.high), l = Number(r.low), c = Number(r.close);
  const v = Number(r.volume ?? 0);
  if (![o, h, l, c].every((x) => Number.isFinite(x) && x > 0)) return false;
  if (h < Math.max(o, c) || l > Math.min(o, c)) return false;
  if (!Number.isFinite(v) || v < 0) return false;
  return true;
}

export async function fetchXauPrice() {
  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", "XAUUSD")
    .eq("timeframe", "1m")
    .order("time", { ascending: false })
    .limit(1);

  if (error) {
    return { symbol: "XAUUSD", price: null, timestamp: null, source: "XM Supabase", status: "ERROR", error: error.message };
  }
  if (!data || data.length === 0) {
    return { symbol: "XAUUSD", price: null, timestamp: null, source: "XM Supabase", status: "UNAVAILABLE", error: "Aucune bougie XM 1m" };
  }

  const c = data[0];
  if (!validCandle(c)) {
    return { symbol: "XAUUSD", price: null, timestamp: c.time, source: "XM Supabase", status: "INVALID_CANDLE", error: "OHLC/volume invalide" };
  }

  const candleMs = Date.parse(c.time);
  const ageSec = (Date.now() - candleMs) / 1000;
  if (!Number.isFinite(ageSec) || ageSec > MAX_AGE_SEC) {
    return { symbol: "XAUUSD", price: null, timestamp: c.time, source: "XM Supabase", status: "STALE", ageSec, error: "Données XM périmées" };
  }

  return {
    symbol: "XAUUSD",
    price: Number(c.close),
    timestamp: c.time, // timestamp de la bougie, pas de la lecture
    source: "XM via Supabase (Python)",
    status: "LIVE",
    ageSec,
  };
}

export async function fetchXauHistorical(timeframe = "1h", limit = 200) {
  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", "XAUUSD")
    .eq("timeframe", timeframe)
    .order("time", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("XM historical error:", error.message);
    return [];
  }

  const map = new Map();
  for (const r of data || []) {
    if (!validCandle(r)) continue;
    map.set(r.time, {
      time: r.time,
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume ?? 0),
      closed: true,
    });
  }
  return Array.from(map.values()).sort((a, b) => new Date(a.time) - new Date(b.time));
}

// Référence secondaire uniquement — jamais utilisée pour valider un trade XAUUSD
export async function fetchPaxgReference() {
  try {
    const res = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=PAXGUSDT");
    if (!res.ok) throw new Error("Erreur PAXG");
    const j = await res.json();
    return { symbol: "PAXG", price: Number(j.price), source: "Binance PAXGUSDT", status: "REFERENCE_ONLY" };
  } catch (e) {
    return { symbol: "PAXG", price: null, source: "Binance PAXGUSDT", status: "ERROR", error: e.message };
  }
}
