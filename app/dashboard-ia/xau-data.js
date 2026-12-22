// app/dashboard-ia/xau-data.js
// XAUUSD = XM uniquement via Supabase. PAXG = référence secondaire, jamais pour trader.
import { supabase } from "../supabase";

const MAX_AGE_SEC = 180; // bougie 1m max 3 min quand marché ouvert

// Pause Or : vendredi 11h00 heure de Polynésie française (UTC-10) -> dimanche 14h00 locale
export function isGoldMarketPaused(date = new Date()) {
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60000;
  const tahiti = new Date(utcMs - 10 * 3600000); // UTC-10
  const day = tahiti.getDay(); // 0=Dim, 5=Ven, 6=Sam
  const hour = tahiti.getHours();
  const min = tahiti.getMinutes();

  if (day === 5 && (hour > 11 || (hour === 11 && min >= 0))) return true; // Ven >= 11h00
  if (day === 6) return true; // Samedi
  if (day === 0 && hour < 14) return true; // Dimanche avant 14h00 locale
  return false;
}

function validCandle(r) {
  const o = Number(r.open), h = Number(r.high), l = Number(r.low), c = Number(r.close);
  const v = Number(r.volume ?? 0);
  if (![o, h, l, c].every((x) => Number.isFinite(x) && x > 0)) return false;
  if (h < Math.max(o, c) || l > Math.min(o, c)) return false;
  if (!Number.isFinite(v) || v < 0) return false;
  return true;
}

export async function fetchXauPrice() {
  const now = new Date();
  const paused = isGoldMarketPaused(now);

  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", "XAUUSD")
    .eq("timeframe", "1m")
    .order("time", { ascending: false })
    .limit(1);

  if (error) {
    return {
      symbol: "XAUUSD", price: null, timestamp: null,
      source: "XM Supabase", status: "ERROR", marketOpen: false, error: error.message,
    };
  }

  if (!data || data.length === 0) {
    return {
      symbol: "XAUUSD", price: null, timestamp: null,
      source: "XM Supabase", status: paused ? "MARKET_CLOSED" : "UNAVAILABLE",
      marketOpen: false, error: paused ? "Marché de l'or en pause (vendredi 11h -> dimanche 14h Tahiti)" : "Aucune bougie XM 1m",
    };
  }

  const c = data[0];
  if (!validCandle(c)) {
    return {
      symbol: "XAUUSD", price: null, timestamp: c.time,
      source: "XM Supabase", status: "INVALID_CANDLE", marketOpen: false,
      error: "OHLC/volume invalide",
    };
  }

  const candleMs = Date.parse(c.time);
  const ageSec = (Date.now() - candleMs) / 1000;

  if (paused) {
    return {
      symbol: "XAUUSD",
      price: Number(c.close),
      timestamp: c.time,
      source: "XM Supabase (pause vendredi 11h Tahiti)",
      status: "MARKET_CLOSED",
      marketOpen: false,
      ageSec,
    };
  }

  if (!Number.isFinite(ageSec) || ageSec > MAX_AGE_SEC) {
    return {
      symbol: "XAUUSD",
      price: Number(c.close),
      timestamp: c.time,
      source: "XM Supabase",
      status: "STALE",
      marketOpen: false,
      ageSec,
      error: "Données XM périmées / marché fermé",
    };
  }

  return {
    symbol: "XAUUSD",
    price: Number(c.close),
    timestamp: c.time, // timestamp de la bougie
    source: "XM via Supabase (Python)",
    status: "LIVE",
    marketOpen: true,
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
