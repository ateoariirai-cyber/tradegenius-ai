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
  // dans le futur dans xm_candles. On les ignore pour le prix
  // (tolérance 60 s), sinon la plus récente en tri décroissant est
  // une bougie du futur et le robot reste en XM STALE malgré un
  // pont corrigé.
  // Diagnostic du 28/12/2026 (Or figé alors que le pont envoie) :
  // on lit aussi les bougies futures éventuelles pour DIRE la cause
  // à l'écran au lieu d'un simple « XM STALE » :
  // - bougies futures présentes => le pont PC écrit encore à
  //   l'heure serveur XM (ancienne version / offset non soustrait) ;
  //   le prix « éligible » serait alors un prix vieux de ~2 h qui
  //   arrive à échéance, donc on refuse le LIVE par sécurité.
  // - aucune bougie future et dernière bougie vieille => le pont
  //   n'écrit plus (fenêtre en pause « Sélection », PC en veille,
  //   MT5 fermé...).
  const maintenant = Date.now();
  const limiteFuture = maintenant + 60000;

  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", "XAUUSD")
    .eq("timeframe", "1m")
    .order("time", { ascending: false })
    .limit(5);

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

  const lignes = data
    .map((r) => ({ ...r, ms: Date.parse(r.time) }))
    .filter((r) => Number.isFinite(r.ms));
  const futures = lignes.filter((r) => r.ms > limiteFuture);
  const eligibles = lignes.filter((r) => r.ms <= limiteFuture);
  // Décalage de la bougie la plus future (secondes devant l'heure
  // réelle). Un pont qui écrit à l'heure serveur XM donne ~7200 s
  // en hiver. Tolérance : on ne signale qu'au-delà de 10 minutes,
  // pour ne pas crier au loup sur un simple écart d'horloge.
  const futureOffsetSec = futures.length
    ? Math.round((futures[0].ms - maintenant) / 1000)
    : 0;
  const pontFutur = futureOffsetSec > 600;

  if (eligibles.length === 0) {
    return {
      symbol: "XAUUSD",
      price: null,
      timestamp: null,
      source: "XM Supabase",
      status: "STALE",
      ageSec: null,
      futureOffsetSec,
      diagnostic: pontFutur
        ? `Bougies XM datées dans le futur (+${Math.round(futureOffsetSec / 3600 * 10) / 10} h) : le pont PC écrit à l'heure serveur XM, corriger push_mt5_to_supabase.py`
        : "Aucune bougie XM 1m éligible",
    };
  }

  const c = eligibles[0];
  const ageSec = (maintenant - c.ms) / 1000;
  const prixValide = Number.isFinite(Number(c.close)) && Number(c.close) > 0;
  const live = prixValide && ageSec <= MAX_AGE_SEC && ageSec >= -60 && !pontFutur;

  let diagnostic = null;
  if (pontFutur) {
    diagnostic = `Bougies XM datées dans le futur (+${Math.round(futureOffsetSec / 3600 * 10) / 10} h) : le pont PC écrit à l'heure serveur XM, corriger push_mt5_to_supabase.py`;
  } else if (!live) {
    diagnostic = `Dernière bougie XM 1m il y a ${Math.max(0, Math.round(ageSec / 60))} min : le pont PC n'écrit plus (fenêtre en pause, PC en veille ou MT5 fermé)`;
  }

  return {
    symbol: "XAUUSD",
    price: Number(c.close),
    timestamp: c.time,
    source: "XM via Supabase (Python)",
    status: live ? "LIVE" : "STALE",
    ageSec,
    futureOffsetSec,
    diagnostic,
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
