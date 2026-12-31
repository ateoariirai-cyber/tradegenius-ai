// lib/btc-orderflow.js
// Order Flow BTC RÉEL via l'API publique Binance (sans clé) :
// - klines 5m : volume + volume acheteur agressif (taker buy) par bougie,
//   donc delta et CVD réels par bougie ;
// - aggTrades (1000 derniers trades agrégés) : footprint bid/ask par
//   niveau de prix et big trades, sur la fenêtre récente couverte par
//   ces 1000 trades (quelques minutes selon l'activité) ;
// - depth : heatmap simplifiée du carnet ACTUEL uniquement (pas
//   d'historique du carnet, Binance ne le publie pas gratuitement).
// Aucun repli inventé : si Binance ne répond pas, l'appelant affiche
// « indisponible ».

import { PARAMETRES_VOLUME_PROFILE, texteVolumeProfile } from "./volume-profile-parametres";
import { PARAMETRES_ORDER_FLOW } from "./orderflow-parametres";

const P_BTC = PARAMETRES_ORDER_FLOW.btc;

const BINANCE = "https://api.binance.com/api/v3";

// Seuil « big trade » notable : source unique Order Flow
// synchronisée (100 000 USDT, validé par Ariirai le 30 décembre
// 2026, pour le robot seulement ; le manuel n'est jamais bloqué
// par ce seuil).
export const SEUIL_BIG_TRADE_USDT = P_BTC.bigTradeNotableUsdt;

function tailleTranche(prixRef, nbTranches = 36, ecart = null) {
  const brut = ecart && ecart > 0 ? ecart / nbTranches : prixRef * 0.001;
  const puissance = Math.pow(10, Math.floor(Math.log10(brut || 1)));
  const ratio = brut / puissance;
  const pas = ratio >= 5 ? 5 : ratio >= 2 ? 2 : 1;
  return Math.max(pas * puissance, 0.01);
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance HTTP ${res.status}`);
  return res.json();
}

// Intervalles du graphique (affichage seulement, 29 décembre
// 2026) : le robot BTC continue ses cycles comme avant, changer
// de timeframe sur le graphique ne change aucune décision.
const INTERVALLES_BTC = {
  M1: { interval: "1m", ms: 60000 },
  M5: { interval: "5m", ms: 300000 },
  M15: { interval: "15m", ms: 900000 },
  H1: { interval: "1h", ms: 3600000 },
  D1: { interval: "1d", ms: 86400000 }, // journée Binance = UTC
};

// Lecture imbalance / stacked (Binance réel, aggTrades) : diagonale
// standard des professionnels, ask d'un niveau comparé au bid du
// niveau juste en dessous (achat agressif), bid comparé au ask du
// niveau juste au-dessus (vente agressive). Ratio en nombre depuis
// la source unique (3 fois), stacked 3 niveaux consécutifs même
// côté, cellule >= 2 % du volume de la bougie, zéros opposés
// ignorés. Observation et confirmation seulement : aucun blocage,
// aucun point. Fenêtre = 1000 derniers aggTrades, dite honnêtement.
export function lireImbalanceBtc(footprint = []) {
  const { ratio, stacked, celluleMinPctVolumeBougie } = P_BTC.imbalance;
  let meilleur = null;
  for (const bougie of footprint || []) {
    const lignes = [...(bougie.lignes || [])].sort((a, b) => a.prix - b.prix);
    const volumeBougie = lignes.reduce((a, l) => a + (l.bid || 0) + (l.ask || 0), 0);
    if (!(volumeBougie > 0) || lignes.length < stacked) continue;
    const celluleMin = volumeBougie * celluleMinPctVolumeBougie;
    const marques = lignes.map((l, i) => {
      const bidDessous = i > 0 ? lignes[i - 1].bid || 0 : 0;
      const askDessus = i < lignes.length - 1 ? lignes[i + 1].ask || 0 : 0;
      const achat = bidDessous > 0 && (l.ask || 0) >= ratio * bidDessous && (l.ask || 0) >= celluleMin;
      const vente = askDessus > 0 && (l.bid || 0) >= ratio * askDessus && (l.bid || 0) >= celluleMin;
      return achat ? "BUY" : vente ? "SELL" : null;
    });
    for (let i = 0; i + stacked <= marques.length; i++) {
      const sens = marques[i];
      if (sens && marques.slice(i, i + stacked).every((m) => m === sens)) {
        const niveau = lignes[i + stacked - 1].prix;
        if (!meilleur || bougie.time >= meilleur.time) {
          meilleur = { sens, niveau, time: bougie.time };
        }
      }
    }
  }
  if (!meilleur) {
    return {
      ok: true, stacked: false, sens: null,
      texte: `imbalance ${ratio} fois, stacked ${stacked} : non, aucun empilement de ${stacked} niveaux même côté dans la fenêtre aggTrades récente (observation seulement, aucun blocage ni point)`,
    };
  }
  return {
    ok: true, stacked: true, sens: meilleur.sens, niveau: meilleur.niveau,
    texte: `imbalance ${ratio} fois, stacked ${stacked} : oui, côté ${meilleur.sens === "BUY" ? "acheteur agressif" : "vendeur agressif"} autour de ${Math.round(meilleur.niveau)} (observation seulement, aucun blocage ni point)`,
  };
}

export async function chargerOrderFlowBtc(timeframe = "M5") {
  const tf = INTERVALLES_BTC[timeframe] || INTERVALLES_BTC.M5;
  const [klines, aggTrades, depth] = await Promise.all([
    // 288 bougies (M5 = 24 h), pour que les flèches ◀ ▶ du
    // graphique puissent décaler la fenêtre dans le passé.
    fetchJson(`${BINANCE}/klines?symbol=BTCUSDT&interval=${tf.interval}&limit=288`),
    fetchJson(`${BINANCE}/aggTrades?symbol=BTCUSDT&limit=1000`),
    fetchJson(`${BINANCE}/depth?symbol=BTCUSDT&limit=100`),
  ]);
  if (!Array.isArray(klines) || klines.length === 0) {
    throw new Error("Binance : aucune bougie BTC reçue");
  }
  if (!Array.isArray(aggTrades)) throw new Error("Binance : aggTrades illisible");
  if (!depth || !Array.isArray(depth.bids) || !Array.isArray(depth.asks)) {
    throw new Error("Binance : carnet d'ordres illisible");
  }

  // --- Bougies du timeframe affiché + delta/CVD réels (taker buy) ---
  let cvd = 0;
  const candles = klines.map((k) => {
    const volume = Number(k[5]) || 0;
    const takerBuy = Number(k[9]) || 0;
    const delta = 2 * takerBuy - volume;
    cvd += delta;
    return {
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume,
      delta,
      cvd,
    };
  }).filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));

  const prixRef = candles[candles.length - 1].close;
  // Volume Profile inchangé : calculé sur les 72 dernières bougies
  // comme avant ; seul l'historique affiché du graphique s'allonge.
  const candlesProfil = candles.slice(-72);
  const haut = Math.max(...candlesProfil.map((c) => c.high));
  const bas = Math.min(...candlesProfil.map((c) => c.low));
  const pas = tailleTranche(prixRef, 36, haut - bas);

  // --- Volume Profile réel : volume de chaque bougie réparti sur les
  // tranches traversées, pondéré acheteur/vendeur par le taker buy. ---
  const profilMap = new Map();
  for (const c of candlesProfil) {
    const debut = Math.floor(c.low / pas) * pas;
    const fin = Math.floor(c.high / pas) * pas;
    const nb = Math.max(1, Math.round((fin - debut) / pas) + 1);
    const partAchat = c.volume > 0 ? (c.volume + c.delta) / 2 / c.volume : 0.5;
    for (let p = debut; p <= fin; p += pas) {
      const ligne = profilMap.get(p) || { prix: p, volume: 0, buy: 0, sell: 0 };
      ligne.volume += c.volume / nb;
      ligne.buy += (c.volume / nb) * partAchat;
      ligne.sell += (c.volume / nb) * (1 - partAchat);
      ligne.delta = ligne.buy - ligne.sell;
      profilMap.set(p, ligne);
    }
  }
  const profile = [...profilMap.values()].sort((a, b) => a.prix - b.prix);
  const parVolume = [...profile].sort((a, b) => b.volume - a.volume);
  const poc = parVolume.length ? parVolume[0].prix : null;
  const volumeTotal = profile.reduce((a, l) => a + l.volume, 0);
  let cumul = 0;
  const va = [];
  for (const l of parVolume) {
    cumul += l.volume;
    va.push(l.prix);
    if (cumul >= volumeTotal * PARAMETRES_VOLUME_PROFILE.valueAreaRatio) break;
  }
  const vaHigh = va.length ? Math.max(...va) : null;
  const vaLow = va.length ? Math.min(...va) : null;

  // --- Footprint réel : aggTrades groupés par bougie du timeframe
  // affiché et tranche de
  // prix. m=true : l'acheteur est maker, donc vendeur agressif (bid).
  // m=false : acheteur agressif (ask). ---
  const pasFootprint = Math.max(pas / 2, 0.01);
  const footprintMap = new Map();
  const bigTrades = [];
  for (const t of aggTrades) {
    const prix = Number(t.p);
    const qte = Number(t.q);
    const temps = Number(t.T);
    if (!Number.isFinite(prix) || !Number.isFinite(qte) || !Number.isFinite(temps)) continue;
    const bougie = Math.floor(temps / tf.ms) * tf.ms;
    const tranche = Math.floor(prix / pasFootprint) * pasFootprint;
    if (!footprintMap.has(bougie)) footprintMap.set(bougie, new Map());
    const lignes = footprintMap.get(bougie);
    const ligne = lignes.get(tranche) || { prix: tranche, bid: 0, ask: 0 };
    if (t.m) ligne.bid += qte; else ligne.ask += qte;
    lignes.set(tranche, ligne);
    const notionnel = prix * qte;
    if (notionnel >= SEUIL_BIG_TRADE_USDT) {
      bigTrades.push({ time: temps, prix, qte, notionnel, sens: t.m ? "SELL" : "BUY" });
    }
  }
  const footprint = [...footprintMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(-6)
    .map(([time, lignes]) => ({
      time,
      lignes: [...lignes.values()].sort((a, b) => b.prix - a.prix),
    }));
  bigTrades.sort((a, b) => b.time - a.time);

  // --- Heatmap simplifiée : carnet actuel agrégé en tranches ---
  const agregerCarnet = (niveaux) => {
    const map = new Map();
    for (const [p, q] of niveaux) {
      const tranche = Math.floor(Number(p) / pas) * pas;
      map.set(tranche, (map.get(tranche) || 0) + Number(q));
    }
    return [...map.entries()]
      .map(([prix, qte]) => ({ prix, qte }))
      .sort((a, b) => b.prix - a.prix)
      .slice(0, 14);
  };
  const heatmap = { asks: agregerCarnet(depth.asks), bids: agregerCarnet(depth.bids) };

  return {
    ok: true,
    estime: false,
    source: "Binance public — réel (klines taker-buy + aggTrades + depth)",
    candles,
    profile,
    poc,
    vaHigh,
    vaLow,
    parametresVolumeProfile: PARAMETRES_VOLUME_PROFILE,
    deltaRecent: candlesProfil.slice(-12).reduce((a, c) => a + (Number(c.delta) || 0), 0),
    texteVolumeProfile: texteVolumeProfile({
      source: "Binance réel",
      poc,
      vaLow,
      vaHigh,
      prix: prixRef,
      delta: candlesProfil.slice(-12).reduce((a, c) => a + (Number(c.delta) || 0), 0),
      decimalesDelta: 1,
      fenetreDelta: 12,
    }),
    footprint,
    imbalance: lireImbalanceBtc(footprint),
    parametresOrderFlow: P_BTC,
    bigTrades: bigTrades.slice(0, 12),
    seuilBigTrade: SEUIL_BIG_TRADE_USDT,
    heatmap,
    tradesFenetre: aggTrades.length
      ? { count: aggTrades.length, from: Number(aggTrades[0].T), to: Number(aggTrades[aggTrades.length - 1].T) }
      : null,
    fetchedAt: Date.now(),
  };
}
