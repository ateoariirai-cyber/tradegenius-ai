// lib/paxg-proxy.js
// Confirmation « proxy or réel » pour l'écran Or (demande d'Ariirai,
// 2026-12-28) : XM (CFD) ne transmet pas les trades individuels de
// l'Or, donc Big Trades / Heatmap Or restent « non disponibles sur
// XM », sans chiffres inventés. En confirmation seulement, on lit les
// VRAIS trades du jeton adossé à l'or PAXG (PAXGUSDT) sur l'API
// publique Binance, sans clé, comme le BTC.
//
// Rôle exact : confirmation de sentiment acheteur/vendeur affichée
// sur l'écran Or et mentionnée dans le rapport de l'agent Order Flow.
// Ce n'est NI un déclencheur de trade NI un veto : les stratégies
// AMD/ICT, les seuils de score et les blocages existants (order flow
// estimé XM, calendrier économique, Risk Guardian) sont inchangés.
// Le prix de référence du robot reste le prix XM.
//
// Liquidité vérifiée le 2026-12-28 : PAXGUSDT spot Binance autour de
// 3 570 USDT (proche de l'once d'or), environ 8 M USDT échangés sur
// 24 h. C'est réel mais bien plus petit que BTCUSDT, d'où un seuil
// « gros trade » adapté : notionnel >= 10 000 USDT (contre 50 000
// pour le BTC), assez haut pour ressortir, assez bas pour en voir
// dans la fenêtre récente. À ajuster ici, un seul endroit.
export const SEUIL_GROS_TRADE_PROXY_USDT = 10000;

const BINANCE = "https://api.binance.com/api/v3";

// Cache partagé graphique + agent : un seul appel Binance toutes les
// 30 s, malgré les cycles de 10 s des deux côtés.
let cache = null;
let cacheAt = 0;

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Binance HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Ne lève jamais : en cas de panne Binance/PAXG, retourne
// { ok:false, raison } pour un affichage honnête, sans casser le
// cycle Or.
export async function chargerProxyOr() {
  if (cache && Date.now() - cacheAt < 30000) return cache;
  try {
    const [klines, aggTrades] = await Promise.all([
      // 72 bougies M5 = 6 h : delta/CVD réels du proxy (taker buy).
      fetchJson(`${BINANCE}/klines?symbol=PAXGUSDT&interval=5m&limit=72`),
      fetchJson(`${BINANCE}/aggTrades?symbol=PAXGUSDT&limit=1000`),
    ]);
    if (!Array.isArray(klines) || klines.length === 0) {
      throw new Error("Binance : aucune bougie PAXG reçue");
    }
    if (!Array.isArray(aggTrades)) throw new Error("Binance : aggTrades PAXG illisible");

    let cvd = 0;
    const bougies = klines.map((k) => {
      const volume = Number(k[5]) || 0;
      const takerBuy = Number(k[9]) || 0;
      const delta = 2 * takerBuy - volume;
      cvd += delta;
      return { time: Number(k[0]), close: Number(k[4]), volume, delta, cvd };
    }).filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));
    if (!bougies.length) throw new Error("Binance : bougies PAXG illisibles");

    const derniere = bougies[bougies.length - 1];
    // Sentiment récent : delta rapporté au volume sur la dernière
    // heure (12 bougies M5), en pourcentage.
    const recentes = bougies.slice(-12);
    const volRecent = recentes.reduce((a, c) => a + c.volume, 0);
    const deltaRecent = recentes.reduce((a, c) => a + c.delta, 0);
    const biaisPct = volRecent > 0 ? (deltaRecent / volRecent) * 100 : 0;
    const sentiment =
      biaisPct >= 10 ? "acheteur" : biaisPct <= -10 ? "vendeur" : "neutre";

    // Gros trades réels du proxy : m=true, vendeur agressif ;
    // m=false, acheteur agressif.
    const grosTrades = [];
    for (const t of aggTrades) {
      const prix = Number(t.p);
      const qte = Number(t.q);
      const temps = Number(t.T);
      if (!Number.isFinite(prix) || !Number.isFinite(qte) || !Number.isFinite(temps)) continue;
      const notionnel = prix * qte;
      if (notionnel >= SEUIL_GROS_TRADE_PROXY_USDT) {
        grosTrades.push({ time: temps, prix, qte, notionnel, sens: t.m ? "SELL" : "BUY" });
      }
    }
    grosTrades.sort((a, b) => b.time - a.time);

    cache = {
      ok: true,
      source: "PAXG Binance — trades réels (proxy, confirmation seulement)",
      prix: derniere.close,
      deltaDerniere: derniere.delta,
      cvd: derniere.cvd,
      deltaRecent,
      biaisPct,
      sentiment,
      grosTrades: grosTrades.slice(0, 8),
      seuilGrosTrade: SEUIL_GROS_TRADE_PROXY_USDT,
      tradesFenetre: aggTrades.length
        ? { count: aggTrades.length, from: Number(aggTrades[0].T), to: Number(aggTrades[aggTrades.length - 1].T) }
        : null,
      fetchedAt: Date.now(),
    };
  } catch (err) {
    cache = {
      ok: false,
      raison: `Proxy PAXG Binance indisponible : ${err?.message || "erreur inconnue"}`,
      fetchedAt: Date.now(),
    };
  }
  cacheAt = Date.now();
  return cache;
}

// Phrase courte pour le rapport de l'agent Order Flow Or.
// Confirmation de sentiment seulement, jamais un signal.
export function texteProxyOr(proxy) {
  if (!proxy?.ok) {
    return `Proxy or réel PAXG : indisponible (${proxy?.raison || "source muette"}), confirmation absente, décision inchangée.`;
  }
  const signe = (v) => `${v >= 0 ? "+" : ""}${v.toFixed(3)}`;
  return (
    `Proxy or réel PAXG Binance (confirmation seulement, pas un signal) : ` +
    `sentiment ${proxy.sentiment} sur 1 h (biais delta ${proxy.biaisPct >= 0 ? "+" : ""}${proxy.biaisPct.toFixed(0)} %), ` +
    `CVD 6 h ${signe(proxy.cvd)} PAXG, delta dernière bougie M5 ${signe(proxy.deltaDerniere)} PAXG, ` +
    `${proxy.grosTrades.length} gros trade(s) récent(s) ≥ ${proxy.seuilGrosTrade.toLocaleString("fr-FR")} USDT.`
  );
}
