// lib/amd-strategy.js
// Stratégie AMD Gold (Accumulation, Manipulation, Distribution),
// branchée le 2026-12-27 à la demande d'Ariirai (étape 6).
// Gold uniquement, sessions de Londres et New York.
// Décisions à la clôture des bougies uniquement (anti-repaint) :
// les bougies reçues sont déjà fermées (xau-data.js).
// Score AMD sur 90 (la divergence DXY, +10 dans le plan, n'est pas
// branchée : pas de flux DXY, on ne l'invente pas).
// Couche ICT ajoutée le 2026-12-27 à la demande d'Ariirai, Or
// uniquement, en plus de l'AMD : order block, premium/discount,
// displacement et fenêtre Silver Bullet. Bonus ICT jusqu'à +35,
// score total sur 125, seuil 85.

const SEUIL_SCORE = 85;

function ema(valeurs, n) {
  if (!valeurs.length) return null;
  const k = 2 / (n + 1);
  let e = valeurs[0];
  for (let i = 1; i < valeurs.length; i++) e = valeurs[i] * k + e * (1 - k);
  return e;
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

// Heure locale d'un fuseau IANA pour une date donnée.
function heureFuseau(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return {
    jour: get("weekday"),
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
    date: `${get("year")}-${get("month")}-${get("day")}`,
  };
}

// Session en cours : Londres 08h00-16h30, New York 09h30-16h00.
export function sessionAmd(date = new Date()) {
  const londres = heureFuseau(date, "Europe/London");
  const ny = heureFuseau(date, "America/New_York");
  const semaine = !["Sat", "Sun"].includes(londres.jour);
  if (semaine && ny.minutes >= 9 * 60 + 30 && ny.minutes < 16 * 60) {
    return { nom: "New York", cle: `NY-${ny.date}` };
  }
  if (semaine && londres.minutes >= 8 * 60 && londres.minutes < 16 * 60 + 30) {
    return { nom: "Londres", cle: `LDN-${londres.date}` };
  }
  return null;
}

function noTrade(phase, reason, extra = {}) {
  return { signal: "NO_TRADE", phase, reason, entry: null, sl: null, tp: null, score: null, ...extra };
}

export function evaluateAmdGold({ candles1h, candlesM15, candlesM5, candlesM1, price, vwap, poc, date = new Date() }) {
  const session = sessionAmd(date);
  if (!session) {
    return noTrade("Attente", "AMD : hors session de Londres/New York, observation seulement (accumulation en cours).");
  }
  if (!candlesM5?.length || candlesM5.length < 40 || !candles1h?.length || candles1h.length < 30) {
    return noTrade("Données", "AMD : pas assez de bougies fermées pour lire le range et le biais.");
  }
  const atrM5 = atr(candlesM5);
  const atrH1 = atr(candles1h);
  if (!atrM5 || !atrH1 || !(price > 0)) {
    return noTrade("Données", "AMD : ATR ou prix invalide.");
  }

  // ---- 1. Accumulation : range asiatique (00h00-08h00 Londres) ----
  const londres = heureFuseau(date, "Europe/London");
  const rangeCandles = (candlesM15 || []).filter((c) => {
    const h = heureFuseau(new Date(c.time), "Europe/London");
    return h.date === londres.date && h.minutes < 8 * 60;
  });
  let range;
  if (rangeCandles.length >= 8) {
    range = {
      haut: Math.max(...rangeCandles.map((c) => c.high)),
      bas: Math.min(...rangeCandles.map((c) => c.low)),
      source: `range asiatique ${rangeCandles.length} bougies M15`,
    };
  } else {
    // Repli honnête : les 32 bougies M15 qui précèdent la session.
    const avant = (candlesM15 || []).slice(-44, -12);
    if (avant.length < 12) return noTrade("Accumulation", "AMD : range d'accumulation illisible (historique M15 insuffisant).");
    range = {
      haut: Math.max(...avant.map((c) => c.high)),
      bas: Math.min(...avant.map((c) => c.low)),
      source: "range M15 avant session (repli)",
    };
  }
  range.milieu = (range.haut + range.bas) / 2;
  const amplitude = range.haut - range.bas;
  if (amplitude < 0.25 * atrH1 || amplitude > 2.5 * atrH1) {
    return noTrade("Accumulation",
      `AMD : range ${range.bas.toFixed(2)}→${range.haut.toFixed(2)} (${range.source}) trop ${amplitude < 0.25 * atrH1 ? "étroit" : "large"} vs ATR H1 ${atrH1.toFixed(2)}, pas de trade.`,
      { range, session: session.nom });
  }

  // ---- Biais du jour : EMA H1 + VWAP ----
  const closesH1 = candles1h.map((c) => c.close);
  const ema20 = ema(closesH1, 20), ema50 = ema(closesH1, 50);
  let biais = "NEUTRE";
  if (ema20 > ema50 && price > ema50) biais = "HAUSSIER";
  if (ema20 < ema50 && price < ema50) biais = "BAISSIER";
  if (biais === "NEUTRE") {
    return noTrade("Accumulation",
      `AMD ${session.nom} : range ${range.bas.toFixed(2)}→${range.haut.toFixed(2)}, biais H1 neutre (EMA20 ${ema20?.toFixed(2)} / EMA50 ${ema50?.toFixed(2)}), on attend.`,
      { range, session: session.nom, biais });
  }
  const sens = biais === "HAUSSIER" ? "BUY" : "SELL";

  // ---- 2. Manipulation : excursion hors range + retour dedans ----
  // Bougies M5 de la session (depuis 08h00 Londres aujourd'hui).
  const sessionM5 = candlesM5.filter((c) => {
    const h = heureFuseau(new Date(c.time), "Europe/London");
    return h.date === londres.date && h.minutes >= 8 * 60;
  });
  if (sessionM5.length < 3) {
    return noTrade("Manipulation", `AMD ${session.nom} : session trop jeune, manipulation pas encore lisible.`, { range, session: session.nom, biais });
  }
  // Pour un BUY on cherche une manipulation baissière (sous le bas),
  // pour un SELL une manipulation haussière (au-dessus du haut).
  const bord = sens === "BUY" ? range.bas : range.haut;
  let manip = null;
  for (let i = 0; i < sessionM5.length; i++) {
    const c = sessionM5[i];
    const dehors = sens === "BUY" ? c.low < bord : c.high > bord;
    if (!dehors) continue;
    // Retour clôturé dans le range sous 6 bougies M5 (30 min).
    for (let j = i; j < Math.min(sessionM5.length, i + 6); j++) {
      const r = sessionM5[j];
      const dedans = sens === "BUY" ? r.close > bord : r.close < bord;
      if (dedans) {
        const tranche = sessionM5.slice(i, j + 1);
        manip = {
          extreme: sens === "BUY" ? Math.min(...tranche.map((x) => x.low)) : Math.max(...tranche.map((x) => x.high)),
          debut: i, retour: j,
          volumePic: Math.max(...tranche.map((x) => x.volume || 0)),
        };
        break;
      }
    }
    if (manip) break;
    // Excursion sans retour rapide : possible vraie cassure.
    if (sessionM5.length - i >= 6) {
      return noTrade("Manipulation",
        `AMD ${session.nom} : prix accepté hors du range (${bord.toFixed(2)}), ce n'est plus une manipulation, stratégie annulée pour cette session.`,
        { range, session: session.nom, biais });
    }
  }
  if (!manip) {
    return noTrade("Manipulation",
      `AMD ${session.nom} : range ${range.bas.toFixed(2)}→${range.haut.toFixed(2)}, biais ${biais.toLowerCase()}, en attente de la manipulation ${sens === "BUY" ? "sous le bas" : "au-dessus du haut"} du range.`,
      { range, session: session.nom, biais });
  }

  // ---- 3. Distribution : cassure de structure M5/M1 ----
  const apres = sessionM5.slice(manip.retour + 1);
  if (!apres.length) {
    return noTrade("Distribution",
      `AMD ${session.nom} : manipulation détectée (extrême ${manip.extreme.toFixed(2)}), retour dans le range, en attente de la cassure de structure ${sens}.`,
      { range, session: session.nom, biais, manip });
  }
  // Micro-swing à casser : dernier extrême opposé depuis le retour.
  const swing = sens === "BUY"
    ? Math.max(...apres.slice(0, -1).map((c) => c.high), sessionM5[manip.retour].high)
    : Math.min(...apres.slice(0, -1).map((c) => c.low), sessionM5[manip.retour].low);
  const derniere = sessionM5[sessionM5.length - 1];
  const mss = sens === "BUY" ? derniere.close > swing : derniere.close < swing;
  if (!mss) {
    return noTrade("Distribution",
      `AMD ${session.nom} : manipulation ${manip.extreme.toFixed(2)} puis retour dans le range, cassure de structure ${sens} pas encore confirmée (swing ${swing.toFixed(2)}).`,
      { range, session: session.nom, biais, manip });
  }
  // FVG sur les 3 dernières bougies M5 dans le sens.
  let fvg = false;
  const trois = sessionM5.slice(-3);
  if (trois.length === 3) {
    fvg = sens === "BUY" ? trois[2].low > trois[0].high : trois[2].high < trois[0].low;
  }

  // ---- Couche ICT (Or uniquement, en plus de l'AMD) ----
  // 1. Displacement : la bougie de cassure doit être forte.
  const corpsMss = Math.abs(derniere.close - derniere.open);
  const displacement = corpsMss >= 0.6 * atrM5;
  if (corpsMss < 0.3 * atrM5) {
    return noTrade("Distribution",
      `AMD+ICT ${session.nom} : cassure sans displacement (corps ${corpsMss.toFixed(2)} vs ATR M5 ${atrM5.toFixed(2)}), mouvement trop mou, pas d'entrée.`,
      { range, session: session.nom, biais, manip });
  }
  // 2. Order block : dernière bougie opposée avant la cassure.
  let orderBlock = null;
  const avantMss = sessionM5.slice(manip.retour, -1);
  for (let i = avantMss.length - 1; i >= 0; i--) {
    const c = avantMss[i];
    const opposee = sens === "BUY" ? c.close < c.open : c.close > c.open;
    if (opposee) { orderBlock = { haut: c.high, bas: c.low }; break; }
  }
  const prixDansOb = orderBlock ? price >= orderBlock.bas && price <= orderBlock.haut : false;
  // 3. Premium / discount du range d'accumulation.
  const positionRange = amplitude > 0 ? (price - range.bas) / amplitude : 0.5;
  const zoneIct = positionRange < 0.5 ? "discount" : positionRange > 0.5 ? "premium" : "équilibre";
  const zoneOk = sens === "BUY" ? positionRange <= 0.62 : positionRange >= 0.38;
  if (sens === "BUY" && positionRange > 0.75) {
    return noTrade("Distribution",
      `AMD+ICT ${session.nom} : prix en plein premium du range (${Math.round(positionRange * 100)} %), on n'achète pas en premium, pas d'entrée.`,
      { range, session: session.nom, biais, manip });
  }
  if (sens === "SELL" && positionRange < 0.25) {
    return noTrade("Distribution",
      `AMD+ICT ${session.nom} : prix en plein discount du range (${Math.round(positionRange * 100)} %), on ne vend pas en discount, pas d'entrée.`,
      { range, session: session.nom, biais, manip });
  }
  // 4. Silver Bullet ICT : 10h00-11h00 New York.
  const nyIct = heureFuseau(date, "America/New_York");
  const silverBullet = nyIct.minutes >= 10 * 60 && nyIct.minutes < 11 * 60;
  const ict = { orderBlock, prixDansOb, zone: zoneIct, positionRange: Number(positionRange.toFixed(2)), displacement, silverBullet };

  // ---- Score AMD (plan, sans DXY) + bonus ICT ----
  const volMoyen = sessionM5.reduce((a, c) => a + (c.volume || 0), 0) / sessionM5.length;
  const detail = [];
  let score = 0;
  score += 20; detail.push("biais H1 aligné +20");
  score += 25; detail.push("manipulation + retour rapide +25");
  if (volMoyen > 0 && manip.volumePic > 1.3 * volMoyen) { score += 15; detail.push("pic de volume manipulation +15"); }
  score += fvg ? 20 : 12; detail.push(fvg ? "MSS + FVG +20" : "MSS sans FVG +12");
  const vwapOk = vwap == null ? false : (sens === "BUY" ? price >= vwap : price <= vwap);
  const pocOk = poc == null ? false : Math.abs(poc - range.milieu) <= amplitude / 2;
  if (vwapOk || pocOk) { score += 10; detail.push("confluence VWAP/POC +10"); }
  if (displacement) { score += 10; detail.push("ICT displacement +10"); }
  if (orderBlock) { score += prixDansOb ? 10 : 5; detail.push(prixDansOb ? "ICT prix dans l'order block +10" : "ICT order block présent +5"); }
  if (zoneOk) { score += 10; detail.push(`ICT zone ${zoneIct} favorable +10`); }
  if (silverBullet) { score += 5; detail.push("ICT Silver Bullet 10h-11h NY +5"); }

  // ---- Entrée, stop, objectif ----
  const entry = price;
  const marge = 0.15 * atrM5;
  const sl = sens === "BUY" ? manip.extreme - marge : manip.extreme + marge;
  const risque = Math.abs(entry - sl);
  if (!(risque > 0) || risque > 3 * atrH1) {
    return noTrade("Distribution", `AMD ${session.nom} : stop trop loin (${risque.toFixed(2)}), risque refusé.`, { range, session: session.nom, biais, manip, score });
  }
  const bordOppose = sens === "BUY" ? range.haut : range.bas;
  const tpExtension = sens === "BUY" ? entry + 2 * risque : entry - 2 * risque;
  const tp = sens === "BUY" ? Math.max(bordOppose, tpExtension) : Math.min(bordOppose, tpExtension);
  const rr = Math.abs(tp - entry) / risque;

  if (score < SEUIL_SCORE) {
    return noTrade("Distribution",
      `AMD+ICT ${session.nom} : setup ${sens} vu mais score ${score}/125 < ${SEUIL_SCORE} (${detail.join(", ")}), non tradé.`,
      { range, session: session.nom, biais, manip, score });
  }
  return {
    signal: sens,
    phase: "Distribution",
    score,
    session: session.nom,
    sessionCle: session.cle,
    biais,
    range,
    manip,
    entry: Number(entry.toFixed(2)),
    sl: Number(sl.toFixed(2)),
    tp: Number(tp.toFixed(2)),
    rr: Number(rr.toFixed(2)),
    ict,
    reason: `AMD+ICT ${session.nom} ${sens} score ${score}/125 (${detail.join(", ")}) ; range ${range.bas.toFixed(2)}→${range.haut.toFixed(2)}, manipulation ${manip.extreme.toFixed(2)}, RR 1:${rr.toFixed(1)}`,
  };
}

// ICT petits trades à côté (Or uniquement), demandé le 2026-12-27 :
// l'AMD reste la stratégie principale automatique des sessions
// (Londres dès 22h Tahiti en hiver, puis New York). L'ICT cherche
// de petits setups stricts pendant les killzones seulement :
// sweep de liquidité M5 + retour + displacement/MSS + FVG ou order
// block + premium/discount. Objectif 1,5R, max géré par l'appelant.
export function evaluateIctGoldPetitTrade({ candlesM5, price, date = new Date() }) {
  const londres = heureFuseau(date, "Europe/London");
  const ny = heureFuseau(date, "America/New_York");
  const semaine = !["Sat", "Sun"].includes(londres.jour);
  const killzoneLondres = semaine && londres.minutes >= 8 * 60 && londres.minutes < 10 * 60;
  const silverBullet = semaine && ny.minutes >= 10 * 60 && ny.minutes < 11 * 60;
  const killzoneNy = semaine && ny.minutes >= 9 * 60 + 30 && ny.minutes < 11 * 60;
  // Dès l'ouverture de l'Or (18h05 New York = 13h05 Tahiti en
  // hiver), fenêtre ICT de 2 heures demandée le 2026-12-27.
  const ouvertureOr = ny.minutes >= 18 * 60 + 5 && ny.minutes < 20 * 60 + 5;
  // Décision d'Ariirai le 2026-12-27 : l'ICT commence maintenant,
  // sans attendre 22h. Il est actif dès que le marché Or est ouvert
  // (le cycle Or est déjà en pause quand le marché est fermé).
  // Les killzones restent des moments forts, pas des barrières.
  if (!candlesM5?.length || candlesM5.length < 40 || !(price > 0)) {
    return noTrade("ICT", "ICT Or : pas assez de bougies M5 fermées.");
  }
  const atrM5 = atr(candlesM5);
  if (!atrM5) return noTrade("ICT", "ICT Or : ATR M5 invalide.");
  const fenetre = candlesM5.slice(-30);
  const avant = fenetre.slice(0, -6);
  const recentes = fenetre.slice(-6);
  const hautRef = Math.max(...avant.map((c) => c.high));
  const basRef = Math.min(...avant.map((c) => c.low));
  const milieu = (hautRef + basRef) / 2;
  const derniere = fenetre[fenetre.length - 1];
  const corps = Math.abs(derniere.close - derniere.open);
  const displacement = corps >= 0.6 * atrM5;
  const trois = fenetre.slice(-3);
  // Sweep bas puis retour = BUY ; sweep haut puis retour = SELL.
  const sweepBas = recentes.some((c) => c.low < basRef) && derniere.close > basRef;
  const sweepHaut = recentes.some((c) => c.high > hautRef) && derniere.close < hautRef;
  let sens = null;
  if (sweepBas && derniere.close > derniere.open) sens = "BUY";
  if (sweepHaut && derniere.close < derniere.open) sens = "SELL";
  if (!sens) {
    return noTrade("ICT", `ICT Or ${silverBullet ? "Silver Bullet " : ""}: en attente d'un sweep de liquidité M5 puis retour (références ${basRef.toFixed(2)} / ${hautRef.toFixed(2)}).`);
  }
  if (!displacement) {
    return noTrade("ICT", `ICT Or : sweep ${sens} vu mais sans displacement (corps ${corps.toFixed(2)} vs ATR M5 ${atrM5.toFixed(2)}), pas de petit trade.`);
  }
  const fvg = sens === "BUY" ? trois[2].low > trois[0].high : trois[2].high < trois[0].low;
  let orderBlock = null;
  for (let i = fenetre.length - 2; i >= 0; i--) {
    const c = fenetre[i];
    if (sens === "BUY" ? c.close < c.open : c.close > c.open) { orderBlock = { haut: c.high, bas: c.low }; break; }
  }
  if (!fvg && !orderBlock) {
    return noTrade("ICT", `ICT Or : sweep ${sens} sans FVG ni order block, pas de petit trade.`);
  }
  const zoneOk = sens === "BUY" ? price <= milieu : price >= milieu;
  if (!zoneOk) {
    return noTrade("ICT", `ICT Or : prix du mauvais côté de l'équilibre ${milieu.toFixed(2)} pour un ${sens} (premium/discount), pas de petit trade.`);
  }
  let score = 40 + 20 + (fvg ? 15 : 8) + 15 + (silverBullet ? 10 : 0);
  const extreme = sens === "BUY" ? Math.min(...recentes.map((c) => c.low)) : Math.max(...recentes.map((c) => c.high));
  const sl = sens === "BUY" ? extreme - 0.15 * atrM5 : extreme + 0.15 * atrM5;
  const risque = Math.abs(price - sl);
  if (!(risque > 0) || risque > 2 * atrM5) {
    return noTrade("ICT", `ICT Or : stop du petit trade trop loin (${risque.toFixed(2)}), refusé.`);
  }
  const tp = sens === "BUY" ? price + 1.5 * risque : price - 1.5 * risque;
  if (score < 70) return noTrade("ICT", `ICT Or : score ${score}/100 insuffisant.`);
  return {
    signal: sens, phase: "ICT petit trade", score, ictPetitTrade: true,
    session: silverBullet ? "Silver Bullet NY" : ouvertureOr ? "Ouverture Or" : killzoneLondres ? "Killzone Londres" : killzoneNy ? "Killzone New York" : "ICT continu (marché Or ouvert)",
    entry: Number(price.toFixed(2)), sl: Number(sl.toFixed(2)), tp: Number(tp.toFixed(2)), rr: 1.5,
    reason: `ICT Or petit trade ${sens} score ${score}/100 : sweep de liquidité M5, displacement, ${fvg ? "FVG" : "order block"}, ${sens === "BUY" ? "discount" : "premium"}, objectif 1,5R.`,
  };
}
