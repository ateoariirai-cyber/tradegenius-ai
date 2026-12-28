// lib/amd-strategy.js
// Stratégie AMD Gold (Accumulation, Manipulation, Distribution),
// branchée le 2026-12-27 à la demande d'Ariirai (étape 6).
// Gold uniquement, sessions de Londres et New York.
// Décisions à la clôture des bougies uniquement (anti-repaint) :
// les bougies reçues sont déjà fermées (xau-data.js).
// Score sur 90 (la divergence DXY, +10 dans le plan, n'est pas
// branchée : pas de flux DXY, on ne l'invente pas). Seuil 63/90,
// équivalent au 70/100 du plan.

const SEUIL_SCORE = 63;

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

  // ---- Score (plan, sans DXY) ----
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
      `AMD ${session.nom} : setup ${sens} vu mais score ${score}/90 < ${SEUIL_SCORE} (${detail.join(", ")}), non tradé.`,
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
    reason: `AMD ${session.nom} ${sens} score ${score}/90 (${detail.join(", ")}) ; range ${range.bas.toFixed(2)}→${range.haut.toFixed(2)}, manipulation ${manip.extreme.toFixed(2)}, RR 1:${rr.toFixed(1)}`,
  };
}
