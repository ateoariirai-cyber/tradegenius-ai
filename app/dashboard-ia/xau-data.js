// app/dashboard-ia/xau-data.js
// XAUUSD = XM uniquement via Supabase
import { supabase } from "../supabase";

const MAX_AGE_SEC = 900; // 15 minutes (large, pour éviter les faux STALE)

export async function fetchXauPrice() {
  const now = new Date();

  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", "XAUUSD")
    .eq("timeframe", "1m")
    .order("time", { ascending: false })
    .limit(1);

  if (error) {
    return {
      symbol: "XAUUSD",
      price: null,
      timestamp: null,
      source: "XM Supabase",
      status: "ERROR",
      error: error.message,
    };
  }

  if (!data || data.length === 0) {
    return {
      symbol: "XAUUSD",
      price: null,
      timestamp: null,
      source: "XM Supabase",
      status: "UNAVAILABLE",
      error: "Aucune bougie XM 1m",
    };
  }

  const c = data[0];
  const candleMs = Date.parse(c.time);
  const ageSec = (Date.now() - candleMs) / 1000;

  return {
    symbol: "XAUUSD",
    price: Number(c.close),
    timestamp: c.time,
    source: "XM via Supabase (Python)",
    status: ageSec <= MAX_AGE_SEC ? "LIVE" : "STALE",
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

  if (error || !data) return [];

  return data
    .map((r) => ({
      time: r.time,
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume ?? 0),
      closed: true,
    }))
    .reverse();
}
