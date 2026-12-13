// lib/data-engine.js
export async function fetchMarketPrice(symbol) {
  const timestamp = new Date().toISOString();
  try {
    if (symbol === 'BTCUSD') {
      const response = await fetch('https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT');
      if (!response.ok) throw new Error("Erreur réseau Binance");
      const data = await response.json();
      return {
        symbol: 'BTCUSD',
        price: parseFloat(data.price),
        timestamp: timestamp,
        source: 'Binance API',
        status: 'LIVE'
      };
    } 
    if (symbol === 'XAUUSD') {
      // Pour l'Or, on garde la simulation pour l'instant
      // On la remplacera plus tard par les données MT5
      const basePrice = 2350; 
      const variation = (Math.random() - 0.5) * 5;
      return {
        symbol: 'XAUUSD',
        price: parseFloat((basePrice + variation).toFixed(2)),
        timestamp: timestamp,
        source: 'Simulateur Interne',
        status: 'SIMULATED'
      };
    }
    throw new Error("Symbole non supporté");
  } catch (error) {
    console.error("Data Engine Error:", error);
    return { symbol, price: null, timestamp, source: 'N/A', status: 'ERROR', error: error.message };
  }
}

// NOUVEAU : Vraies bougies historiques pour le BTC
export async function fetchHistoricalData(symbol, timeframe = '1h', limit = 200) {
  try {
    if (symbol === 'BTCUSD') {
      // On utilise l'API Binance pour les vraies bougies
      const response = await fetch(`https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${timeframe}&limit=${limit}`);
      if (!response.ok) throw new Error("Erreur réseau Binance Klines");
      
      const data = await response.json();
      // On formate les données de Binance au format attendu par nos indicateurs
      return data.map(candle => ({
        time: new Date(candle[0]).toISOString(),
        open: parseFloat(candle[1]),
        high: parseFloat(candle[2]),
        low: parseFloat(candle[3]),
        close: parseFloat(candle[4]),
        volume: parseFloat(candle[5])
      }));
    }
    
    // Pour l'Or, on garde le simulateur pour l'instant
    // (On le remplacera plus tard par les données MT5)
    const data = [];
    let price = 2350;
    for (let i = 0; i < limit; i++) {
      const change = (Math.random() - 0.5) * (price * 0.01);
      price += change;
      data.push({
        time: new Date(Date.now() - (limit - i) * 3600000).toISOString(),
        open: price, high: price + Math.random() * 10,
        low: price - Math.random() * 10, close: price + (Math.random() - 0.5) * 5,
        volume: Math.random() * 1000
      });
    }
    return data;
  } catch (error) {
    console.error("Historical Data Error:", error);
    return [];
  }
}
