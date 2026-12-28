// lib/xau-data.js
// Fournisseur de données du robot Or : XAUUSD = XM uniquement via Supabase
import { supabase } from "./supabase";

// Une bougie 1m XM plus vieille que 3 minutes n'est plus du LIVE :
// l'ancien seuil de 15 minutes laissait trader sur un prix périmé.
const MAX_AGE_SEC = 180;
const TF_MS = { "1m": 60000, "5m": 300000, "15m": 900000, "1h": 3600000, "4h": 14400000 };

export async function fetchXauPrice() {
  // L'ancien pont enregistrait les bougies à l'heure du serveur XM
  // (UTC+2) comme si c'était de l'UTC : il reste des bougies datées
  // dans le futur dans xm_candles. On les ignore (tolérance 60 s),
  // sinon la plus récente en tri décroissant est une bougie du futur
  // et le robot reste en XM STALE malgré un pont corrigé.
  const limiteFuture = new Date(Date.now() + 60000).toISOString();

  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", "XAUUSD")
    .eq("timeframe", "1m")
    .lte("time", limiteFuture)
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
    status: Number.isFinite(Number(c.close)) && Number(c.close) > 0 && ageSec <= MAX_AGE_SEC && ageSec >= -60 ? "LIVE" : "STALE",
    ageSec,
  };
}

export async function fetchXauHistorical(timeframe = "1h", limit = 200) {
  // Même protection que fetchXauPrice : sans ce filtre, les bougies
  // du futur de l'ancien pont prennent les places du limit et
  // l'historique réel est tronqué.
  const limiteFuture = new Date(Date.now() + 60000).toISOString();
  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", "XAUUSD")
    .eq("timeframe", timeframe)
    .lte("time", limiteFuture)
    .order("time", { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  const duree = TF_MS[timeframe] || 0;
  const maintenant = Date.now();
  const vues = new Set();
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
    .filter((c) => {
      const t = Date.parse(c.time);
      if (!Number.isFinite(t) || vues.has(t)) return false;
      vues.add(t);
      // Bougie encore en formation (ou horodatage futur) : exclue.
      if (duree && t + duree > maintenant) return false;
      if (![c.open, c.high, c.low, c.close].every((x) => Number.isFinite(x) && x > 0)) return false;
      if (!Number.isFinite(c.volume) || c.volume < 0) return false;
      if (c.high < Math.max(c.open, c.close, c.low)) return false;
      if (c.low > Math.min(c.open, c.close, c.high)) return false;
      return true;
    })
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}
