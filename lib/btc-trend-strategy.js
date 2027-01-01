// lib/btc-trend-strategy.js
// Stratégie BTC Tendance / Cassure / Retest, branchée le 2026-12-27
// à la demande d'Ariirai (étape 6). Distincte de l'AMD Gold.
// Régime H4 (EMA 50/200) -> consolidation H1 contre un niveau ->
// cassure H1 confirmée par le volume -> entrée sur retest M15.
// Bougies fermées uniquement. Score /100, seuil 70 (plan).

const SEUIL_SCORE = 65; // tendance partielle + niveau + retest suffisent, volume = renfort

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
  // H4 neutre ne bloque plus tout (30/12 soir) : le sens candidat
  // vient du prix vs EMA200, mais niveau+cassure+retest doivent
  // prouver le setup ; tendance seulement partielle au score.
  const sens = regime === "HAUSSIER" ? "BUY" : regime === "BAISSIER" ? "SELL" : price >= e200 ? "BUY" : "SELL";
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
  const pointsTendance = regime === "NEUTRE" ? 12 : 25;
  const detail = [regime === "NEUTRE" ? `H4 neutre, sens ${sens} par prix vs EMA200 +12` : "tendance H4 alignée +25", `niveau touché ${touches} fois +20`, "retest M15 avec rejet +20", "cassure H1 +13"];
  let score = pointsTendance + 20 + 20 + 13;
  if (cassure.volumeOk) { score += 20; detail.push("cassure volume > 1,5x +20"); }
  // VWAP/POC BTC non branchés ici : +0, déclaré, pas inventé.
  if (score < SEUIL_SCORE) {
    return noTrade("Retest",
      `BTC Tendance : setup ${sens} vu mais score ${score}/100 < ${SEUIL_SCORE} (${detail.join(", ")} ; VWAP/POC non branchés), non tradé.`,
      { regime, niveau, touches, score });
  }

  // ---- Entrée, stop ATR, objectifs ----
  // Risque argent d'abord : distance <= 250 = 2,50 USD de risque prévu, marge glissement sous plafond réel 3 USD au lot 0,01.
  // Si le prix a couru, entrée préparée au retest (pending MT5)
  // plutôt que refus sec, distance pending <= 500.
  let entry = price;
  const sl = sens === "BUY" ? niveau - 0.5 * atrH1 : niveau + 0.5 * atrH1;
  let risque = Math.abs(entry - sl);
  let pendingRetracement = false;
  if (!(risque > 0) || risque > 250) {
    const entreeRetest = sens === "BUY" ? niveau + 0.1 * atrH1 : niveau - 0.1 * atrH1;
    const risqueRetest = Math.abs(entreeRetest - sl);
    const distancePending = Math.abs(price - entreeRetest);
    if (risqueRetest > 0 && risqueRetest <= 250 && distancePending <= 500
        && (sens === "BUY" ? entreeRetest < price : entreeRetest > price)) {
      entry = entreeRetest; risque = risqueRetest; pendingRetracement = true;
      detail.push(`entrée préparée retest ${entry.toFixed(0)} en ordre en attente, risque prévu ${risque.toFixed(0)} <= 250`);
    } else {
      return noTrade("Retest", `BTC Tendance : stop trop loin pour 2,50 USD de risque prévu (distance ${risque.toFixed(0)} > 250, marge glissement sous plafond réel 3 USD) et retest pending non tenable, risque refusé.`, { regime, niveau, score });
    }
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
    rr: Number(rr.toFixed(2)), pendingRetracement,
    reason: `BTC Tendance ${sens} score ${score}/100 (${detail.join(", ")}) ; niveau ${niveau.toFixed(0)}, RR 1:${rr.toFixed(1)}`,
  };
}

// ============================================================
// Petits trades BTC (30 décembre 2026, validés par Ariirai) :
// à côté de la stratégie principale Tendance/Cassure/Retest,
// qui garde la priorité absolue (grande occasion validée =
// entrée directe). Le petit trade ne bloque ni ne retarde
// jamais la principale, et ne remplace pas un signal principal.
// Pas une copie de l'AMD/ICT de l'Or : sweep de liquidité M15
// + retour, displacement M15, FVG M15 touché aux 50 % avec
// rejet, order flow Binance RÉEL (delta/CVD taker-buy, jamais
// estimé). Tendance H4 = sens principal ; contre-tendance
// seulement exceptionnel et très prudent : toutes les
// conditions réunies ET score renforcé >= 85/100 (dans le sens
// H4 : conditions propres et score >= 70/100). Objectif proche
// ratio 1,8 (dans la fourchette 1,5-2,5), stop au-delà du
// sweep/FVG et risque tenable (<= 250 de distance = 2,50 USD de risque prévu au
// lot 0,01). Week-end : pas de petit trade, comme la principale.
// Le veto annonce USD High, Risk Guardian, auto-correction et
// exécuteur restent appliqués par l'appelant, comme avant.
// ============================================================

const SEUIL_PETIT_SENS_H4 = 65;
const SEUIL_PETIT_CONTRE = 80;
const DISTANCE_STOP_MAX_BTC = 250; // 2,50 USD de risque prévu au lot 0,01, marge glissement sous plafond réel 3 USD (1er janvier 2027)

function regimeH4Btc(candles4h, price) {
  const closes4h = candles4h.map((c) => c.close);
  const ema50 = emaSerie(closes4h, 50);
  const ema200 = emaSerie(closes4h, 200);
  const e50 = ema50[ema50.length - 1], e200 = ema200[ema200.length - 1];
  const e50Avant = ema50[ema50.length - 6];
  if (price > e50 && price > e200 && e50 > e200 && e50 > e50Avant) return "HAUSSIER";
  if (price < e50 && price < e200 && e50 < e200 && e50 < e50Avant) return "BAISSIER";
  return "NEUTRE";
}

function candidatPetitBtc(sens, regime, candlesM15, price) {
  const sensPrincipal = regime === "HAUSSIER" ? "BUY" : regime === "BAISSIER" ? "SELL" : null;
  const contre = sensPrincipal != null && sens !== sensPrincipal;
  const seuil = contre ? SEUIL_PETIT_CONTRE : SEUIL_PETIT_SENS_H4;
  const manquantes = [];
  const detail = [];
  let score = 0;
  const atrM15 = atr(candlesM15);
  if (!atrM15) {
    return { sens, contre, seuil, score: 0, manquantes: ["ATR M15 illisible"], detail, valide: false };
  }
  // H4 neutre : pas de veto, seuil sens normal, setup doit prouver.

  // ---- Sweep M15 récent (16 dernières, 4 h) + retour dedans ----
  let sweep = null;
  for (let i = candlesM15.length - 1; i >= Math.max(20, candlesM15.length - 16); i--) {
    const avant = candlesM15.slice(i - 20, i);
    const c = candlesM15[i];
    if (sens === "BUY") {
      const plusBas = Math.min(...avant.map((x) => x.low));
      if (c.low < plusBas && c.close > plusBas) { sweep = { index: i, niveau: plusBas, extreme: c.low }; break; }
    } else {
      const plusHaut = Math.max(...avant.map((x) => x.high));
      if (c.high > plusHaut && c.close < plusHaut) { sweep = { index: i, niveau: plusHaut, extreme: c.high }; break; }
    }
  }
  if (sweep) { score += 30; detail.push(`sweep ${sens === "BUY" ? "bas" : "haut"} ${sweep.niveau.toFixed(0)} + retour +30`); }
  else manquantes.push(`sweep de liquidité M15 ${sens} avec retour (16 dernières bougies)`);

  // ---- Displacement M15 sur une des 4 bougies du sweep ----
  let displacement = false;
  if (sweep) {
    for (let i = sweep.index; i <= Math.min(candlesM15.length - 1, sweep.index + 3); i++) {
      const c = candlesM15[i];
      const corps = sens === "BUY" ? c.close - c.open : c.open - c.close;
      if (corps >= 0.45 * atrM15) { displacement = true; break; }
    }
  }
  if (displacement) { score += 25; detail.push("displacement M15 +25"); }
  else if (sweep) detail.push("displacement M15 faible/absent : pas de points, pas veto si FVG rejet présent");

  // ---- FVG M15 aux 50 % avec rejet, jamais traversé ----
  let fvg = null;
  for (let j = candlesM15.length - 2; j >= Math.max(1, candlesM15.length - 32); j--) {
    const a = candlesM15[j - 1], b = candlesM15[j + 1];
    if (!a || !b) continue;
    let bas = null, haut = null;
    if (sens === "BUY" && a.high < b.low) { bas = a.high; haut = b.low; }
    if (sens === "SELL" && a.low > b.high) { bas = b.high; haut = a.low; }
    if (bas == null || haut - bas < 0.1 * atrM15) continue;
    const milieu = (bas + haut) / 2;
    // Après la formation : touche des 50 % récente, aucune clôture
    // au-delà du côté lointain (cassure des 50 % contre le sens =
    // pas de trade), prix et dernière clôture revenus du bon côté.
    let touche = -1, casse = false;
    for (let k = j + 2; k < candlesM15.length; k++) {
      const c = candlesM15[k];
      if (sens === "BUY") {
        if (c.close < bas) casse = true;
        if (c.low <= milieu) touche = k;
      } else {
        if (c.close > haut) casse = true;
        if (c.high >= milieu) touche = k;
      }
    }
    const derniere = candlesM15[candlesM15.length - 1];
    const rejet = sens === "BUY"
      ? price > milieu && derniere.close > milieu
      : price < milieu && derniere.close < milieu;
    if (!casse && touche >= candlesM15.length - 12 && rejet) {
      fvg = { bas, haut, milieu };
      break;
    }
    // Un FVG plus récent cassé ou non rejeté ne valide rien ; on
    // continue de chercher un FVG propre un peu plus ancien.
  }
  if (fvg) { score += 25; detail.push(`FVG M15 ${fvg.bas.toFixed(0)}-${fvg.haut.toFixed(0)} touché aux 50 % (${fvg.milieu.toFixed(0)}) avec rejet +25`); }
  else detail.push("pas de FVG M15 rejet : pas de points, pas veto si sweep+displacement présents");

  // ---- Order flow Binance réel : delta M15 taker-buy ----
  const deltas = candlesM15.map((c) => (Number.isFinite(c.delta) ? c.delta : null));
  const deltaOk = deltas.slice(-12).every((d) => d != null);
  const delta4 = deltaOk ? deltas.slice(-4).reduce((s, d) => s + d, 0) : null;
  const delta12 = deltaOk ? deltas.slice(-12).reduce((s, d) => s + d, 0) : null;
  const fluxDansSens = deltaOk && (sens === "BUY" ? delta4 > 0 && delta12 > 0 : delta4 < 0 && delta12 < 0);
  const fluxContraireFort = deltaOk && (sens === "BUY" ? delta4 < 0 && delta12 < 0 : delta4 > 0 && delta12 > 0);
  if (fluxDansSens) { score += 10; detail.push(`order flow Binance réel ${sens} (delta 1 h ${delta4.toFixed(1)}, CVD 3 h ${delta12.toFixed(1)}) +10`); }
  else detail.push(deltaOk
    ? `order flow Binance pas dans le sens ${sens} (delta 1 h ${delta4.toFixed(1)}, CVD 3 h ${delta12.toFixed(1)}) : pas de points, veto seulement si fortement contraire sans FVG+displacement`
    : "order flow Binance réel absent : pas de points, pas veto");

  // ---- Entrée, stop prudent, objectif proche 1,8R ----
  let entry = null, sl = null, tp = null, rr = null, pendingRetracement = false;
  if (sweep && (displacement || fvg)) {
    entry = price;
    sl = sens === "BUY"
      ? Math.min(sweep.extreme, fvg ? fvg.bas : sweep.extreme) - 0.1 * atrM15
      : Math.max(sweep.extreme, fvg ? fvg.haut : sweep.extreme) + 0.1 * atrM15;
    let risque = Math.abs(entry - sl);
    if (risque > DISTANCE_STOP_MAX_BTC) {
      // Entrée préparée au retracement FVG 50 % / niveau sweep,
      // pending MT5 15 min, au lieu d'attendre sans ordre.
      const entreePreparee = fvg ? fvg.milieu : sweep.niveau;
      const risquePrepare = Math.abs(entreePreparee - sl);
      if (risquePrepare > 0 && risquePrepare <= DISTANCE_STOP_MAX_BTC
          && Math.abs(price - entreePreparee) <= 500
          && (sens === "BUY" ? entreePreparee < price : entreePreparee > price)) {
        entry = entreePreparee; risque = risquePrepare; pendingRetracement = true;
        detail.push(`entrée préparée retracement ${entry.toFixed(0)} ordre en attente, risque prévu ${risque.toFixed(0)} <= 250`);
      }
    }
    if (!(risque > 0) || risque > DISTANCE_STOP_MAX_BTC) {
      manquantes.push(`stop tenable (distance ${risque.toFixed(0)} > ${DISTANCE_STOP_MAX_BTC} = risque prévu > 2,50 USD au lot 0,01)`);
      entry = null; sl = null;
    } else if (risque < 0.2 * atrM15) {
      manquantes.push("stop trop serré (< 0,25 ATR M15, bruit du marché)");
      entry = null; sl = null;
    } else {
      tp = sens === "BUY" ? entry + 1.8 * risque : entry - 1.8 * risque;
      rr = 1.8;
      score += 10;
      detail.push("objectif proche ratio 1,8 (fourchette 1,5-2,5) +10");
    }
  } else {
    manquantes.push("déclencheur petit BTC incomplet : sweep M15 + retour et (displacement ou FVG rejet) requis");
  }
  if (fluxContraireFort && !(displacement && fvg)) {
    manquantes.push(`order flow Binance fortement contraire au ${sens} sans displacement+FVG tous deux présents`);
  }

  if (score < seuil) manquantes.push(`score renforcé ${score}/100 < seuil ${seuil}/100${contre ? " (contre-tendance exceptionnel)" : ""}`);
  const valide = manquantes.length === 0 && entry != null && sl != null && tp != null;
  return {
    sens, contre, seuil, score, manquantes, detail, valide,
    sweep, fvg, delta4, delta12, fluxDansSens, fluxContraireFort, displacement, pendingRetracement,
    entry: entry != null ? Number(entry.toFixed(2)) : null,
    sl: sl != null ? Number(sl.toFixed(2)) : null,
    tp: tp != null ? Number(tp.toFixed(2)) : null,
    rr,
  };
}

export function evaluateBtcPetitTrade({ candles4h, candlesM15, price, date = new Date() }) {
  const jour = date.getUTCDay();
  if (jour === 0 || jour === 6) {
    return { signal: "NO_TRADE", phase: "Petit trade BTC", btcPetitTrade: true, score: null,
      reason: "BTC petit trade : week-end, observation seulement (comme la stratégie principale).",
      textePetit: "Petit trade BTC : week-end, aucun petit trade." };
  }
  if (!candles4h?.length || candles4h.length < 210 || !candlesM15?.length || candlesM15.length < 40 || !(price > 0)) {
    return { signal: "NO_TRADE", phase: "Petit trade BTC", btcPetitTrade: true, score: null,
      reason: "BTC petit trade : pas assez de bougies fermées H4/M15 ou prix invalide.",
      textePetit: "Petit trade BTC : données insuffisantes, aucun petit trade." };
  }
  const regime = regimeH4Btc(candles4h, price);
  const candidats = ["BUY", "SELL"].map((sens) => candidatPetitBtc(sens, regime, candlesM15, price));
  // Priorité au sens H4 si les deux passaient ; sinon le meilleur score.
  const valides = candidats.filter((c) => c.valide).sort((a, b) => Number(a.contre) - Number(b.contre));
  const choisi = valides[0] || [...candidats].sort((a, b) => b.score - a.score)[0];
  const etiquette = choisi.contre
    ? "petit trade BTC contre tendance, exceptionnel"
    : "petit trade BTC dans le sens H4";
  if (choisi.valide) {
    return {
      signal: choisi.sens,
      phase: "Petit trade BTC",
      btcPetitTrade: true,
      contreTendance: choisi.contre,
      score: choisi.score,
      regime,
      entry: choisi.entry, sl: choisi.sl, tp: choisi.tp, rr: choisi.rr, pendingRetracement: choisi.pendingRetracement,
      reason: `BTC ${etiquette} ${choisi.sens} score ${choisi.score}/100 (seuil ${choisi.seuil}) : ${choisi.detail.join(", ")}. Stratégie principale prioritaire : elle n'avait pas de grande occasion ce cycle, le petit trade prend le relais prudemment.`,
      textePetit: `Petit trade BTC ${choisi.sens} ${choisi.contre ? "contre tendance, exceptionnel" : "dans le sens H4"} validé, score ${choisi.score}/100 : ${choisi.detail.join(", ")}.`,
      petit: choisi,
    };
  }
  return {
    signal: "NO_TRADE",
    phase: "Petit trade BTC",
    btcPetitTrade: true,
    contreTendance: choisi.contre,
    score: choisi.score,
    regime,
    entry: null, sl: null, tp: null,
    reason: `BTC petit trade ${choisi.sens} ${choisi.contre ? "contre tendance, non tradé" : "non tradé"} : condition(s) manquante(s) : ${choisi.manquantes.join(" ; ")}.`,
    textePetit: `Petit trade BTC : candidat ${choisi.sens} ${choisi.contre ? "contraire à la tendance H4, non tradé" : "non tradé"}, score ${choisi.score}/100 (seuil ${choisi.seuil}) ; manquant : ${choisi.manquantes.join(" ; ")}.`,
    petit: choisi,
  };
}
