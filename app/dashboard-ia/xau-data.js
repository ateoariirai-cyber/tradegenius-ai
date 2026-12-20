// app/dashboard-ia/xau-data.js
// Source temps réel pour XAUUSD via PAXGUSDT (Binance) — isolé, ne touche pas à lib/

const PAIR = "PAXGUSDT";
const BASE = "https://api.binance.com/api/v3";

export async function fetchXauPrice() {
  const timestamp = new Date().toISOString();
  try {
    const res = await fetch(`${BASE}/ticker/price?symbol=${PAIR}`);
    if (!res.ok) throw new Error("Erreur réseau Binance PAXG");
    const data = await res.json();
    const price = parseFloat(data.price);
    if (!Number.isFinite(price) || price <= 0) throw new Error("Prix PAXG invalide");
    return {
      symbol: "XAUUSD",
      price,
      timestamp,
      source: "Binance PAXGUSDT (proxy Or)",
      status: "LIVE",
    };
  } catch (error) {
    return {
      symbol: "XAUUSD",
      price: null,
      timestamp,
      source: "Binance PAXGUSDT",
      status: "ERROR",
      error: error.message,
    };
  }
}

export async function fetchXauHistorical(timeframe = "1h", limit = 200) {
  const mapTf = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1h" };
  const interval = mapTf[timeframe] || "1h";
  try {
    const res = await fetch(
      `${BASE}/klines?symbol=${PAIR}&interval=${interval}&limit=${limit + 1}`
    );
    if (!res.ok) throw new Error("Erreur réseau Binance Klines PAXG");
    const raw = await res.json();
    if (!Array.isArray(raw)) return [];

    const now = Date.now();
    const candles = [];
    let lastOpenTime = -Infinity;

    for (const k of raw) {
      const openTime = Number(k[0]);
      const closeTime = Number(k[6]);
      const open = parseFloat(k[1]);
      const high = parseFloat(k[2]);
      const low = parseFloat(k[3]);
      const close = parseFloat(k[4]);
      const volume = parseFloat(k[5]);

      if (!Number.isFinite(closeTime) || closeTime >= now) continue; // bougie non fermée
      if (![open, high, low, close].every((x) => Number.isFinite(x) && x > 0)) continue;
      if (openTime <= lastOpenTime) continue;

      lastOpenTime = openTime;
      candles.push({
        time: new Date(openTime).toISOString(),
        open,
        high,
        low,
        close,
        volume,
        closed: true,
      });
    }

    return candles.slice(-limit);
  } catch (error) {
    console.error("XAU Data Error:", error);
    return [];
  }
}
