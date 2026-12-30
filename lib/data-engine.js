// lib/data-engine.js  (V2 - AUCUNE donnée simulée)
// Règle : une donnée absente est déclarée absente. On n'invente jamais un prix.

const TF_MS = { '1m': 60000, '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000 };

export async function fetchMarketPrice(symbol) {
  const timestamp = new Date().toISOString();
  try {
    if (symbol === 'BTCUSD') {
      const response = await fetch('https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT');
      if (!response.ok) throw new Error("Erreur réseau Binance");
      const data = await response.json();
      const price = parseFloat(data.price);
      if (!Number.isFinite(price) || price <= 0) throw new Error("Prix Binance invalide");
      return { symbol: 'BTCUSD', price, timestamp, source: 'Binance API', status: 'LIVE' };
    }
    if (symbol === 'XAUUSD') {
      // Pas de source réelle accessible depuis le site : les prix de l'or viennent de MT5 (ton PC).
      // Tant que le pont MT5 n'est pas installé, on refuse de fabriquer un prix.
      return {
        symbol: 'XAUUSD', price: null, timestamp, source: 'MT5 (pont non installé)',
        status: 'UNAVAILABLE', error: "Aucune source de données réelle pour l'or."
      };
    }
    throw new Error("Symbole non supporté");
  } catch (error) {
    console.error("Data Engine Error:", error);
    return { symbol, price: null, timestamp, source: 'N/A', status: 'ERROR', error: error.message };
  }
}

// Bougies historiques FERMÉES et VALIDES uniquement (la bougie en cours est retirée).
export async function fetchHistoricalData(symbol, timeframe = '1h', limit = 200) {
  try {
    if (symbol === 'BTCUSD') {
      if (!TF_MS[timeframe]) throw new Error(`Timeframe non supporté : ${timeframe}`);
      const response = await fetch(`https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${timeframe}&limit=${limit + 1}`);
      if (!response.ok) throw new Error("Erreur réseau Binance Klines");
      const raw = await response.json();
      if (!Array.isArray(raw)) throw new Error("Réponse Binance invalide");

      const now = Date.now();
      const candles = [];
      let lastOpenTime = -Infinity;
      for (const k of raw) {
        const openTime = Number(k[0]), closeTime = Number(k[6]);
        const open = parseFloat(k[1]), high = parseFloat(k[2]), low = parseFloat(k[3]);
        const close = parseFloat(k[4]), volume = parseFloat(k[5]);
        // Order flow BTC réel Binance (30 décembre 2026) : k[9] =
        // volume acheteur agressif (taker buy), donc delta réel de
        // la bougie = 2 x taker buy - volume total. Rien d'estimé.
        const takerBuyVolume = parseFloat(k[9]);
        if (!Number.isFinite(closeTime) || closeTime >= now) continue;            // bougie encore ouverte
        if (![open, high, low, close].every((x) => Number.isFinite(x) && x > 0)) continue;
        if (!Number.isFinite(volume) || volume < 0) continue;
        if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) continue; // incohérente
        if (openTime <= lastOpenTime) continue;                                    // doublon ou désordre
        lastOpenTime = openTime;
        const delta = Number.isFinite(takerBuyVolume) ? 2 * takerBuyVolume - volume : null;
        candles.push({ time: new Date(openTime).toISOString(), open, high, low, close, volume, takerBuyVolume: Number.isFinite(takerBuyVolume) ? takerBuyVolume : null, delta, closed: true });
      }
      return candles.slice(-limit);
    }
    // Or : pas de simulation. Retour vide => les moteurs affichent « pas assez de données ».
    return [];
  } catch (error) {
    console.error("Historical Data Error:", error);
    return [];
  }
}
