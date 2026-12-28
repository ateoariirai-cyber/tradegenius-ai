// lib/btc-trend-strategy.js
// Stratégie BTC Tendance / Cassure / Retest, branchée le 2026-12-27
// à la demande d'Ariirai (étape 6). Distincte de l'AMD Gold.
// Régime H4 (EMA 50/200) -> consolidation H1 contre un niveau ->
// cassure H1 confirmée par le volume -> entrée sur retest M15.
// Bougies fermées uniquement. Score /100, seuil 70 (plan).

const SEUIL_SCORE = 70;

function emaSerie(valeurs, n) {
  const k = 2 / (n + 1);
  const out = [];
  let e = valeurs[0];
  for (let i = 0; i < valeurs.length; i++) {
    e = i === 0 ? valeurs[0] : valeurs[i] * k + e * (1 - k);
    out.push(e);
  }
  return out;
}

function atr(bougies, n = 14) {
  if (bougies.length < n + 1) return null;
  const trs = [];
  for (let i = 1; i < bougies.length; i++) {
    const b = bougies[i], p = bougies[i - 1];
    trs.push(Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close)));
  }
  return trs.slice(-n).reduce((a, x) => a + x, 0) / n;
}

function noTrade(phase, reason, extra = {}) {
  return { signal: "NO_TRADE", phase, reason, entry: null, sl: null, tp: null, score: null, ...extra };
}

export function evaluateBtcTrend({ candles4h, candles1h, candlesM15, candlesM5, price, date = new Date() }) {
  const jour = date.getUTCDay();
  if (jour === 0 || jour === 6) {
    return noTrade("Week-end", "BTC Tendance : week-end, liquidité faible, observation seulement.");
  }
  if (!candles4h?.length || candles4h.length < 210 || !candles1h?.length || candles1h.length < 60 || !candlesM15?.length || candlesM15.length < 20) {
    return noTrade("Données", "BTC Tendance : pas assez de bougies fermées (H4/H1/M15).");
  }
  if (!(price > 0)) return noTrade("Données", "BTC Tendance : prix invalide.");

  // ---- 1. Régime H4 ----
  const closes4h = candles4h.map((c) => c.close);
  const ema50 = emaSerie(closes4h, 50);
  const ema200 = emaSerie(closes4h, 200);
  const e50 = ema50[ema50.length - 1], e200 = ema200[ema200.length - 1];
  const e50Avant = ema50[ema50.length - 6];
  let regime = "NEUTRE";
  if (price > e50 && price > e200 && e50 > e200 && e50 > e50Avant) regime = "HAUSSIER";
  if (price < e50 && price < e200 && e50 < e200 && e50 < e50Avant) regime = "BAISSIER";
  if (regime === "NEUTRE") {
    return noTrade("Régime",
      `BTC Tendance : régime H4 neutre (prix ${price.toFixed(0)}, EMA50 ${e50.toFixed(0)}, EMA200 ${e200.toFixed(0)}), pas de trade sans tendance.`,
      { regime });
  }
  const sens = regime === "HAUSSIER" ? "BUY" : "SELL";
  const atrH1 = atr(candles1h);
  if (!atrH1) return noTrade("Données", "BTC Tendance : ATR H1 invalide.", { regime });

  // ---- 2. Niveau de consolidation H1 touché au moins 2 fois ----
  const fenetre = candles1h.slice(-72);
  const extremes = fenetre.map((c) => (sens === "BUY" ? c.high : c.low));
  let niveau = null, touches = 0;
  for (const candidat of extremes) {
    const t = extremes.filter((x) => Math.abs(x - candidat) <= 0.25 * atrH1).length;
    // Niveau dans le sens de la tendance, pas déjà loin derrière.
    const devant = sens === "BUY" ? candidat > price - 2 * atrH1 : candidat < price + 2 * atrH1;
    if (devant && t > touches) { touches = t; niveau = candidat; }
  }
  if (niveau == null || touches < 2) {
    return noTrade("Consolidation",
      `BTC Tendance ${regime.toLowerCase()} : pas de niveau H1 touché 2 fois dans le sens, on attend une consolidation propre.`,
      { regime });
  }

  // ---- 3. Cassure H1 confirmée par le volume ----
  const vols = candles1h.map((c) => c.volume || 0);
  let cassure = null;
  for (let i = Math.max(20, candles1h.length - 24); i < candles1h.length; i++) {
    const c = candles1h[i];
    const casse = sens === "BUY" ? c.close > niveau + 0.1 * atrH1 : c.close < niveau - 0.1 * atrH1;
    if (!casse) continue;
    const volMoyen = vols.slice(i - 20, i).reduce((a, x) => a + x, 0) / 20;
    cassure = { index: i, volumeOk: volMoyen > 0 && (c.volume || 0) > 1.5 * volMoyen, heure: c.time };
    break;
  }
  if (!cassure) {
    return noTrade("Cassure",
      `BTC Tendance ${regime.toLowerCase()} : niveau ${niveau.toFixed(0)} touché ${touches} fois, en attente d'une clôture H1 ${sens === "BUY" ? "au-dessus" : "en dessous"}.`,
      { regime, niveau, touches });
  }
  const distanceNiveau = Math.abs(price - niveau);
  if (distanceNiveau > 1.5 * atrH1) {
    return noTrade("Retest",
      `BTC Tendance : cassure ${sens} de ${niveau.toFixed(0)} mais prix déjà loin (${distanceNiveau.toFixed(0)} > 1,5 ATR), pas de course après le prix.`,
      { regime, niveau, touches });
  }

  // ---- 4. Retest M15 avec rejet ----
  const m15 = candlesM15.slice(-16);
  const toucheNiveau = m15.some((c) => sens === "BUY"
    ? c.low <= niveau + 0.25 * atrH1 && c.close > niveau
    : c.high >= niveau - 0.25 * atrH1 && c.close < niveau);
  const derniereM15 = m15[m15.length - 1];
  const rejet = sens === "BUY"
    ? derniereM15.close > derniereM15.open && derniereM15.close > niveau
    : derniereM15.close < derniereM15.open && derniereM15.close < niveau;
  if (!toucheNiveau || !rejet) {
    return noTrade("Retest",
      `BTC Tendance : cassure ${sens} de ${niveau.toFixed(0)} confirmée, en attente du retest M15 avec rejet.`,
      { regime, niveau, touches });
  }

  // ---- Score (plan) ----
  const detail = ["tendance H4 alignée +25", `niveau touché ${touches} fois +20`, "retest M15 avec rejet +20"];
  let score = 25 + 20 + 20;
  if (cassure.volumeOk) { score += 20; detail.push("cassure volume > 1,5x +20"); }
  // VWAP/POC BTC non branchés ici : +0, déclaré, pas inventé.
  if (score < SEUIL_SCORE) {
    return noTrade("Retest",
      `BTC Tendance : setup ${sens} vu mais score ${score}/100 < ${SEUIL_SCORE} (${detail.join(", ")} ; VWAP/POC non branchés), non tradé.`,
      { regime, niveau, touches, score });
  }

  // ---- Entrée, stop ATR, objectifs ----
  const entry = price;
  const sl = sens === "BUY" ? niveau - 0.5 * atrH1 : niveau + 0.5 * atrH1;
  const risque = Math.abs(entry - sl);
  if (!(risque > 0) || risque > 2 * atrH1) {
    return noTrade("Retest", `BTC Tendance : stop trop loin (${risque.toFixed(0)}), risque refusé.`, { regime, niveau, score });
  }
  const hauteur = Math.abs(niveau - (sens === "BUY"
    ? Math.min(...fenetre.map((c) => c.low))
    : Math.max(...fenetre.map((c) => c.high))));
  const tpMesure = sens === "BUY" ? niveau + hauteur : niveau - hauteur;
  const tpMin = sens === "BUY" ? entry + 2 * risque : entry - 2 * risque;
  const tp = sens === "BUY" ? Math.max(tpMesure, tpMin) : Math.min(tpMesure, tpMin);
  const rr = Math.abs(tp - entry) / risque;
  return {
    signal: sens,
    phase: "Retest",
    score,
    regime,
    niveau,
    touches,
    entry: Number(entry.toFixed(2)),
    sl: Number(sl.toFixed(2)),
    tp: Number(tp.toFixed(2)),
    rr: Number(rr.toFixed(2)),
    reason: `BTC Tendance ${sens} score ${score}/100 (${detail.join(", ")}) ; niveau ${niveau.toFixed(0)}, RR 1:${rr.toFixed(1)}`,
  };
}
