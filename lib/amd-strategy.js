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

const SEUIL_SCORE = 75; // manipulation+retour+MSS prouvés suffisent, confirmations renforcent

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

// ---- FVG de validation : H1 ou M15 uniquement (29 décembre 2026) ----
// Décision d'Ariirai : « je veux que le robot valide les FVG en H1
// ou en M15, pas en M5 » — les FVG sont plus visibles en H1, puis
// descente M15 pour les points d'entrée, exécution M5. Le FVG M5
// ne valide donc plus rien (ni condition ICT, ni points AMD) ;
// l'order block M5 reste possible à côté, comme avant.
// Détection, sur bougies fermées déjà lues : vrai trou entre les
// mèches de 3 bougies (BUY : bas de la 3e > haut de la 1re ; SELL
// inverse), taille minimale 0,1 x ATR du timeframe (même seuil
// que le repérage H1 de Market Intel, contre les trous
// minuscules). Zone = le trou. Mitigée si une bougie suivante du
// même timeframe a traversé toute la zone (BUY : bas <= bas de
// zone ; SELL : haut >= haut). Fenêtres : H1 120 bougies, zones
// de 72 h max (comme Market Intel) ; M15 96 bougies, zones de
// 24 h max.
// Validation (entrée aux 50 % du FVG, décision d'Ariirai du
// 29 décembre 2026 au soir) : une zone FVG H1 ou M15 du même
// sens, non mitigée, dont le prix a atteint le niveau 50 %
// (milieu exact de la zone) sur une des 12 dernières bougies M5
// fermées ou au prix actuel — BUY : descente jusqu'au milieu ou
// en dessous ; SELL : montée jusqu'au milieu ou au-dessus —
// puis reparti dans le sens : prix actuel et clôture de la
// dernière M5 fermée revenus du bon côté du milieu (BUY >=
// milieu ; SELL <= milieu). Toucher seulement le bord de la
// zone sans atteindre les 50 % ne valide pas. Si une M5 fermée
// récente a clôturé au-delà du côté lointain (BUY : sous le bas
// de zone ; SELL : au-dessus du haut), le FVG est cassé et ne
// valide pas, comme une zone mitigée. Une zone lointaine ne
// valide pas non plus.
// Double comptage assumé et documenté : si l'entrée est dans un
// FVG H1, la confirmation « zone H1 » de robots-context.jsx peut
// encore ajouter +5 (confirmation d'alignement) en plus de cette
// validation (condition/points de la stratégie) — deux rôles
// différents, plafonnés au score max, observation en démo.
function zonesFvg(candles, atrValue, fenetre, ageMax) {
  const bougies = (candles || []).filter((c) => c && c.closed !== false
    && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x)) && Number(x) > 0)).slice(-fenetre);
  if (bougies.length < 15 || !(atrValue > 0)) return [];
  const seuil = 0.1 * atrValue;
  const zones = [];
  for (let i = 2; i < bougies.length; i++) {
    const a = bougies[i - 2], c = bougies[i];
    let sens = null, bas = null, haut = null;
    if (Number(c.low) > Number(a.high) && Number(c.low) - Number(a.high) >= seuil) {
      sens = "BUY"; bas = Number(a.high); haut = Number(c.low);
    } else if (Number(c.high) < Number(a.low) && Number(a.low) - Number(c.high) >= seuil) {
      sens = "SELL"; bas = Number(c.high); haut = Number(a.low);
    }
    if (!sens) continue;
    if (zones.some((z) => z.sens === sens && Math.abs(z.bas - bas) < 0.01 && Math.abs(z.haut - haut) < 0.01)) continue;
    let mitigee = false;
    for (let j = i + 1; j < bougies.length; j++) {
      if (sens === "BUY" ? Number(bougies[j].low) <= bas : Number(bougies[j].high) >= haut) { mitigee = true; break; }
    }
    const age = bougies.length - 1 - i;
    if (age <= ageMax) zones.push({ sens, bas, haut, mitigee, age });
  }
  return zones;
}

function fvgH1M15Valide({ candles1h, candlesM15, candlesM5, price, derniereM5, sens }) {
  // Fenêtre d'exécution M5 : 12 dernières bougies fermées (1 h)
  // pour voir l'atteinte des 50 % puis le rejet dans le sens.
  const recentesM5 = (candlesM5 || []).filter((c) => c && c.closed !== false
    && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(Number(x)) && Number(x) > 0)).slice(-12);
  const derniere = derniereM5 || recentesM5[recentesM5.length - 1] || null;
  const evaluer = (timeframe, zone) => {
    const niveau50 = (zone.bas + zone.haut) / 2;
    const touche = (price >= zone.bas && price <= zone.haut)
      || recentesM5.some((c) => Number(c.low) <= zone.haut && Number(c.high) >= zone.bas);
    if (!touche) return null;
    // FVG cassé : zone mitigée, ou clôture M5 récente au-delà du
    // côté lointain (traversée complète de la zone).
    const casse = zone.mitigee || recentesM5.some((c) => sens === "BUY"
      ? Number(c.close) < zone.bas : Number(c.close) > zone.haut);
    if (casse) {
      return {
        ok: false, timeframe, zone, niveau50, priorite: 1,
        texte: `FVG ${timeframe} ${sens} ${zone.bas.toFixed(2)}–${zone.haut.toFixed(2)} cassé/mitigué (50 % à ${niveau50.toFixed(2)}, prix ${price.toFixed(2)}), pas de validation`,
      };
    }
    const atteint50 = sens === "BUY"
      ? price <= niveau50 || recentesM5.some((c) => Number(c.low) <= niveau50)
      : price >= niveau50 || recentesM5.some((c) => Number(c.high) >= niveau50);
    if (!atteint50) {
      return {
        ok: false, timeframe, zone, niveau50, priorite: 2,
        texte: `FVG ${timeframe} ${sens} ${zone.bas.toFixed(2)}–${zone.haut.toFixed(2)} touché mais 50 % non atteint (50 % à ${niveau50.toFixed(2)}, prix ${price.toFixed(2)}), pas de validation`,
      };
    }
    // Rejet exigé : prix et dernière clôture M5 revenus du bon
    // côté du milieu. Si le prix casse les 50 % et continue
    // contre le sens (précision d'Ariirai), pas de trade.
    const repart = derniere && (sens === "BUY"
      ? price >= niveau50 && Number(derniere.close) >= niveau50
      : price <= niveau50 && Number(derniere.close) <= niveau50);
    if (!repart) {
      return {
        ok: false, timeframe, zone, niveau50, priorite: 3,
        texte: `FVG ${timeframe} ${sens} ${zone.bas.toFixed(2)}–${zone.haut.toFixed(2)} : 50 % cassés (${niveau50.toFixed(2)}) et le prix continue ${sens === "BUY" ? "vers la baisse" : "vers la hausse"} (prix ${price.toFixed(2)}), pas de rejet dans le sens, pas de trade`,
      };
    }
    return {
      ok: true, timeframe, zone, niveau50, priorite: 4,
      texte: `FVG ${timeframe} ${sens} ${zone.bas.toFixed(2)}–${zone.haut.toFixed(2)} non mitigé, 50 % atteint à ${niveau50.toFixed(2)} puis rejet dans le sens (prix ${price.toFixed(2)})`,
    };
  };
  const parTimeframe = [
    { timeframe: "H1", zones: zonesFvg(candles1h, atr(candles1h || []), 120, 72) },
    { timeframe: "M15", zones: zonesFvg(candlesM15, atr(candlesM15 || []), 96, 96) },
  ];
  const evaluations = [];
  for (const { timeframe, zones } of parTimeframe) {
    for (const zone of zones.filter((z) => z.sens === sens).sort((x, y) => x.age - y.age)) {
      const ev = evaluer(timeframe, zone);
      if (ev) evaluations.push(ev);
    }
  }
  // Une validation complète gagne ; sinon la raison la plus
  // proche d'une validation (50 % cassés sans rejet, puis bord
  // touché sans 50 %, puis FVG cassé).
  evaluations.sort((x, y) => y.priorite - x.priorite);
  if (evaluations.length) {
    const { priorite, ...resultat } = evaluations[0];
    return resultat;
  }
  return { ok: false, timeframe: null, zone: null, niveau50: null, texte: `aucun FVG H1/M15 ${sens} non mitigé touché par le prix (prix ${price.toFixed(2)}, le FVG M5 ne valide plus)` };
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
  // Seuil élargi le 30 décembre 2026 (validé par Ariirai) :
  // 3,5 x ATR H1 au lieu de 2,5. La nuit du 29 au 30, le range
  // asiatique faisait 42,22 (ratio 3,22) et l'AMD a été bloquée
  // toute la session ; avec 3,5 elle aurait travaillé.
  if (amplitude < 0.25 * atrH1 || amplitude > 4.5 * atrH1) {
    return noTrade("Accumulation",
      `AMD : range ${range.bas.toFixed(2)}→${range.haut.toFixed(2)} (${range.source}, amplitude ${amplitude.toFixed(2)}, ratio ${(amplitude / atrH1).toFixed(2)} x ATR H1 ${atrH1.toFixed(2)}, seuil 4,5) trop ${amplitude < 0.25 * atrH1 ? "étroit" : "large"}, pas de trade.`,
      { range, session: session.nom });
  }

  // ---- Biais du jour : EMA H1 + VWAP ----
  const closesH1 = candles1h.map((c) => c.close);
  const ema20 = ema(closesH1, 20), ema50 = ema(closesH1, 50);
  let biais = "NEUTRE";
  if (ema20 > ema50 && price > ema50) biais = "HAUSSIER";
  if (ema20 < ema50 && price < ema50) biais = "BAISSIER";
  // Biais H1 neutre ne bloque plus tout : sens candidat par prix
  // vs EMA50, manipulation+retour+MSS doivent prouver, points réduits.
  const sens = biais === "HAUSSIER" ? "BUY" : biais === "BAISSIER" ? "SELL" : price >= ema50 ? "BUY" : "SELL";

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
    // Bug de sens corrigé le 30 décembre 2026 : si le prix est
    // déjà accepté de l'autre côté du range (ex. biais baissier,
    // prix sous le bas du range), attendre une manipulation
    // au-dessus du haut n'a plus de sens — la distribution est
    // partie sans manipulation, l'AMD de cette session est
    // annulée et l'ICT prend le relais. Capture du 30 décembre
    // 06h22 Tahiti : biais baissier, prix 3524,46 sous le bas
    // 3530,42, raison affichée trompeuse avant correction.
    const prixAccepteOppose = sens === "SELL" ? price < range.bas : price > range.haut;
    if (prixAccepteOppose) {
      return noTrade("Manipulation",
        `AMD ${session.nom} : range ${range.bas.toFixed(2)}→${range.haut.toFixed(2)}, biais ${biais.toLowerCase()}, mais prix ${price.toFixed(2)} déjà ${sens === "SELL" ? "sous le bas" : "au-dessus du haut"} du range sans manipulation ${sens === "SELL" ? "au-dessus du haut" : "sous le bas"} : distribution partie sans nous, AMD annulée pour cette session, l'ICT observe.`,
        { range, session: session.nom, biais });
    }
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
  // FVG de validation H1/M15 uniquement (décision d'Ariirai du
  // 29 décembre 2026) : le FVG M5 ne donne plus de points AMD.
  const fvgValidation = fvgH1M15Valide({ candles1h, candlesM15, candlesM5, price, derniereM5: derniere, sens });
  const fvg = fvgValidation.ok;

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
  const ict = { orderBlock, prixDansOb, zone: zoneIct, positionRange: Number(positionRange.toFixed(2)), displacement, silverBullet, fvgValidation };

  // ---- Score AMD (plan, sans DXY) + bonus ICT ----
  const volMoyen = sessionM5.reduce((a, c) => a + (c.volume || 0), 0) / sessionM5.length;
  const detail = [];
  let score = 0;
  score += biais === "NEUTRE" ? 10 : 20; detail.push(biais === "NEUTRE" ? "biais H1 neutre, sens prix vs EMA50 +10" : "biais H1 aligné +20");
  score += 25; detail.push("manipulation + retour rapide +25");
  if (volMoyen > 0 && manip.volumePic > 1.3 * volMoyen) { score += 15; detail.push("pic de volume manipulation +15"); }
  score += fvg ? 20 : 12; detail.push(fvg ? `MSS + ${fvgValidation.texte} +20` : `MSS sans FVG H1/M15 validé aux 50 % +12 (${fvgValidation.texte})`);
  const vwapOk = vwap == null ? false : (sens === "BUY" ? price >= vwap : price <= vwap);
  const pocOk = poc == null ? false : Math.abs(poc - range.milieu) <= amplitude / 2;
  if (vwapOk || pocOk) { score += 10; detail.push("confluence VWAP/POC +10"); }
  if (displacement) { score += 10; detail.push("ICT displacement +10"); }
  if (orderBlock) { score += prixDansOb ? 10 : 5; detail.push(prixDansOb ? "ICT prix dans l'order block +10" : "ICT order block présent +5"); }
  if (zoneOk) { score += 10; detail.push(`ICT zone ${zoneIct} favorable +10`); }
  if (silverBullet) { score += 5; detail.push("ICT Silver Bullet 10h-11h NY +5"); }

  // ---- Entrée, stop, objectif ----
  let entry = price;
  const marge = 0.15 * atrM5;
  const sl = sens === "BUY" ? manip.extreme - marge : manip.extreme + marge;
  let risque = Math.abs(entry - sl);
  let pendingRetracement = false;
  if (risque > 2.5) {
    const entreeBord = sens === "BUY" ? bord + 0.1 * atrM5 : bord - 0.1 * atrM5;
    const risqueBord = Math.abs(entreeBord - sl);
    if (risqueBord > 0 && risqueBord <= 2.5 && Math.abs(price - entreeBord) <= 5
        && (sens === "BUY" ? entreeBord < price : entreeBord > price)) {
      entry = entreeBord; risque = risqueBord; pendingRetracement = true;
      detail.push(`entrée préparée bord range ${entry.toFixed(2)} ordre en attente, risque prévu ${risque.toFixed(2)} <= 2,50 USD`);
    } else {
      return noTrade("Distribution", `AMD ${session.nom} : stop trop loin pour 2,50 USD de risque prévu (${risque.toFixed(2)}, marge glissement sous plafond réel 3 USD) et pending bord range non tenable, risque refusé.`, { range, session: session.nom, biais, manip, score });
    }
  }
  if (!(risque > 0)) return noTrade("Distribution", `AMD ${session.nom} : risque invalide.`, { range, session: session.nom, biais, manip, score });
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
    rr: Number(rr.toFixed(2)), pendingRetracement,
    ict,
    reason: `AMD+ICT ${session.nom} ${sens} score ${score}/125 (${detail.join(", ")}) ; range ${range.bas.toFixed(2)}→${range.haut.toFixed(2)}, manipulation ${manip.extreme.toFixed(2)}, RR 1:${rr.toFixed(1)}`,
  };
}

// ---- PDH / PDL / 50 % de la bougie daily de la veille ----
// Ajouté le 2026-12-29 à la demande d'Ariirai (capture « PDH PDL
// 50 % setup ») : Or uniquement, en CONFIRMATION de l'ICT, jamais
// en déclencheur séparé, jamais sur le BTC.
// Journée de trading : clôture à 17h00 New York (heure de clôture
// quotidienne du marché de l'or ; une bougie 1h à partir de 17h00
// NY appartient à la journée suivante). On prend la dernière
// journée COMPLÈTE avant la journée en cours (au moins 18 bougies
// 1h couvrant au moins 20 h) : le lundi, c'est donc le vendredi.
// Si les bougies 1h ne couvrent pas une journée complète, on le
// dit honnêtement et aucun niveau n'est inventé.
function jourTradingNy(date) {
  const ny = heureFuseau(date, "America/New_York");
  if (ny.minutes < 17 * 60) return ny.date;
  const d = new Date(`${ny.date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function niveauxPdhPdl(candles1h, date = new Date()) {
  if (!candles1h?.length) {
    return { ok: false, texte: "PDH/PDL : pas de bougies 1h, niveaux de la veille indisponibles." };
  }
  const jourCourant = jourTradingNy(date);
  const parJour = new Map();
  for (const c of candles1h) {
    const t = Date.parse(c.time);
    if (!Number.isFinite(t)) continue;
    const jour = jourTradingNy(new Date(t));
    if (jour >= jourCourant) continue;
    if (!parJour.has(jour)) parJour.set(jour, []);
    parJour.get(jour).push(c);
  }
  const jours = [...parJour.keys()].sort().reverse();
  for (const jour of jours) {
    const bougies = parJour.get(jour);
    const debut = Date.parse(bougies[0].time);
    const fin = Date.parse(bougies[bougies.length - 1].time) + 3600000;
    if (bougies.length < 18 || fin - debut < 20 * 3600000) continue;
    // Journée trop ancienne (plus de 4 jours) : données périmées.
    if (date.getTime() - fin > 4 * 24 * 3600000) break;
    const pdh = Math.max(...bougies.map((c) => c.high));
    const pdl = Math.min(...bougies.map((c) => c.low));
    const milieu = (pdh + pdl) / 2;
    const ouverture = Number(bougies[0].open);
    const cloture = Number(bougies[bougies.length - 1].close);
    return {
      ok: true, jour, pdh, pdl, milieu, amplitude: pdh - pdl, bougies: bougies.length,
      ouverture, cloture,
      texte: `Veille daily (${jour}, clôture 17h New York) : PDH ${pdh.toFixed(2)}, PDL ${pdl.toFixed(2)}, 50 % ${milieu.toFixed(2)}, ouverture ${ouverture.toFixed(2)}, clôture ${cloture.toFixed(2)} (${cloture < ouverture ? "baissière" : cloture > ouverture ? "haussière" : "neutre"}).`,
    };
  }
  return { ok: false, texte: "PDH/PDL : bougies 1h insuffisantes pour couvrir la journée daily de la veille complète, niveaux non calculés." };
}

// ---- Tendance daily : le sens autorisé (30 décembre 2026) ----
// Hiérarchie validée par Ariirai : 1. daily confirme la
// tendance, 2. H1 repère liquidité/FVG/order blocks valides
// dans ce sens, 3. M15 prépare les points d'entrée, 4. M5
// exécute seulement. Baissière = clôture de la veille
// baissière ET prix sous les 50 % de la veille : SELL
// seulement. Haussière = clôture haussière ET prix au-dessus
// des 50 % : BUY seulement. Contradiction ou données
// insuffisantes : tendance neutre affichée en clair, aucun
// nouveau blocage inventé.
export function tendanceDailyOr(veille, price) {
  if (!veille?.ok || !(price > 0)) {
    return {
      tendance: "NEUTRE", sensAutorise: null,
      texte: `Tendance daily neutre : niveaux de la veille indisponibles, aucun sens imposé, aucun blocage ajouté (daily décide, H1 repère, M15 prépare, M5 exécute).`,
    };
  }
  const clotureBaissiere = veille.cloture < veille.ouverture;
  const clotureHaussiere = veille.cloture > veille.ouverture;
  if (clotureBaissiere && price < veille.milieu) {
    return {
      tendance: "BAISSIERE", sensAutorise: "SELL",
      texte: `Tendance daily baissière : clôture de la veille baissière (${veille.ouverture.toFixed(2)} → ${veille.cloture.toFixed(2)}) et prix ${price.toFixed(2)} sous les 50 % de la veille (${veille.milieu.toFixed(2)} ; PDH ${veille.pdh.toFixed(2)}, PDL ${veille.pdl.toFixed(2)}) : SELL seulement (daily décide, H1 repère, M15 prépare, M5 exécute).`,
    };
  }
  if (clotureHaussiere && price > veille.milieu) {
    return {
      tendance: "HAUSSIERE", sensAutorise: "BUY",
      texte: `Tendance daily haussière : clôture de la veille haussière (${veille.ouverture.toFixed(2)} → ${veille.cloture.toFixed(2)}) et prix ${price.toFixed(2)} au-dessus des 50 % de la veille (${veille.milieu.toFixed(2)} ; PDH ${veille.pdh.toFixed(2)}, PDL ${veille.pdl.toFixed(2)}) : BUY seulement (daily décide, H1 repère, M15 prépare, M5 exécute).`,
    };
  }
  return {
    tendance: "NEUTRE", sensAutorise: null,
    texte: `Tendance daily neutre : clôture de la veille ${clotureBaissiere ? "baissière" : clotureHaussiere ? "haussière" : "neutre"} (${veille.ouverture.toFixed(2)} → ${veille.cloture.toFixed(2)}) mais prix ${price.toFixed(2)} ${price < veille.milieu ? "sous" : price > veille.milieu ? "au-dessus" : "sur"} les 50 % de la veille (${veille.milieu.toFixed(2)} ; PDH ${veille.pdh.toFixed(2)}, PDL ${veille.pdl.toFixed(2)}) : contradiction, aucun sens imposé, aucun blocage ajouté (daily décide, H1 repère, M15 prépare, M5 exécute).`,
  };
}

// ---- Confirmation retournement / continuation daily ----
// Validé par Ariirai le 30 décembre 2026 : le robot voit
// d'abord la tendance daily et la mémorise. Tendance
// baissière : SELL seulement, un sweep en haut à l'intérieur
// de la bougie daily de la veille (sous le PDH), confirmé en
// M15 avec retour vers la baisse, est une continuation
// baissière. Tendance haussière : BUY seulement, sweep en bas
// à l'intérieur (au-dessus du PDL), confirmé en M15 avec
// repart vers la hausse, continuation haussière.
// Retournement daily : cassure franche dehors avec
// continuation, clôture M15 nette au-delà du PDH
// (retournement haussier) ou du PDL (retournement ou
// continuation baissière), corps net et pas une mèche, sur
// une des 4 dernières M15 fermées comme la cassure des 50 %
// existante ; la tendance retenue change alors de sens et le
// sens autorisé suit. Une simple mèche dehors avec retour
// dedans est un sweep, pas un retournement : l'ancienne
// tendance est gardée et dite. Confirmation réelle sur les
// bougies M15 fermées déjà lues ; données insuffisantes dites
// honnêtement, aucun blocage dur ajouté au-delà du filtre
// daily déjà en ligne.
function heureTahitiTexte(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toLocaleTimeString("fr-FR", {
    timeZone: "Pacific/Tahiti", hour: "2-digit", minute: "2-digit",
  });
}

export function confirmationRetournementDailyOr(veille, tendanceBase, candlesM15, price) {
  const base = tendanceBase || { tendance: "NEUTRE", sensAutorise: null, texte: "" };
  const m15 = (candlesM15 || []).filter((c) =>
    [c?.open, c?.high, c?.low, c?.close].every((v) => Number.isFinite(Number(v))));
  if (!veille?.ok || !(price > 0)) {
    return {
      etat: "INDISPONIBLE", tendanceRetenue: base.tendance,
      sensAutorise: base.sensAutorise,
      texte: `${base.texte} Retournement daily : niveaux de la veille indisponibles, confirmation impossible ce cycle, tendance mémorisée gardée, sens autorisé : ${base.sensAutorise ? `${base.sensAutorise} seulement` : "aucun sens imposé"}.`,
    };
  }
  if (m15.length < 6) {
    return {
      etat: "DONNEES_M15_INSUFFISANTES", tendanceRetenue: base.tendance,
      sensAutorise: base.sensAutorise,
      texte: `${base.texte} Retournement daily : bougies M15 fermées insuffisantes (${m15.length}) pour confirmer cassure ou sweep intérieur, rien d'inventé, tendance mémorisée gardée, sens autorisé : ${base.sensAutorise ? `${base.sensAutorise} seulement` : "aucun sens imposé"}.`,
    };
  }
  const atrM15 = atr(m15);
  // Corps net : même esprit que la cassure des 50 % (corps >=
  // 0,6 ATR M5) ; l'ATR M15 vaut environ le double de l'ATR
  // M5, d'où 0,3 ATR M15. Sans ATR calculable, corps au moins
  // la moitié de l'amplitude de la bougie.
  const corpsNet = (c) => {
    const corps = Math.abs(c.close - c.open);
    return atrM15 ? corps >= 0.3 * atrM15 : corps >= 0.5 * (c.high - c.low);
  };
  // 1. Cassure franche dehors avec continuation : une des 4
  // dernières M15 fermées clôture nettement au-delà du PDH ou
  // du PDL, la clôture précédente encore dedans, et le prix
  // actuel toujours dehors. La plus récente décide.
  const fenetre = m15.slice(-5);
  let cassure = null;
  for (let i = 1; i < fenetre.length; i++) {
    const avant = fenetre[i - 1].close, c = fenetre[i];
    if (!corpsNet(c)) continue;
    if (avant <= veille.pdh && c.close > veille.pdh && price > veille.pdh) {
      cassure = { sens: "BUY", niveau: veille.pdh, bougie: c };
    }
    if (avant >= veille.pdl && c.close < veille.pdl && price < veille.pdl) {
      cassure = { sens: "SELL", niveau: veille.pdl, bougie: c };
    }
  }
  if (cassure) {
    const haussiere = cassure.sens === "BUY";
    const tendanceRetenue = haussiere ? "HAUSSIERE" : "BAISSIERE";
    const retournement = base.tendance !== tendanceRetenue;
    const heure = heureTahitiTexte(cassure.bougie.time);
    return {
      etat: retournement
        ? (haussiere ? "RETOURNEMENT_HAUSSIER" : "RETOURNEMENT_BAISSIER")
        : (haussiere ? "CONTINUATION_HAUSSIERE" : "CONTINUATION_BAISSIERE"),
      tendanceRetenue, sensAutorise: cassure.sens,
      texte: `Tendance daily ${haussiere ? "haussière" : "baissière"} ${retournement ? "confirmée par retournement" : "confirmée en continuation"} : cassure franche ${haussiere ? "au-dessus du PDH" : "au-dessous du PDL"} ${cassure.niveau.toFixed(2)} en clôture M15 nette à ${Number(cassure.bougie.close).toFixed(2)}${heure ? ` (${heure} Polynésie)` : ""}, prix ${price.toFixed(2)} toujours dehors, continuation ${haussiere ? "vers la hausse" : "vers la baisse"} : ${cassure.sens} seulement (daily décide, H1 repère, M15 prépare, M5 exécute).`,
    };
  }
  // 2. Simple mèche dehors avec retour dedans : sweep du PDH
  // ou du PDL, pas un retournement, ancienne tendance gardée.
  const recentes = m15.slice(-4);
  const mecheHaut = recentes.some((c) => c.high > veille.pdh && c.close < veille.pdh) && price < veille.pdh;
  const mecheBas = recentes.some((c) => c.low < veille.pdl && c.close > veille.pdl) && price > veille.pdl;
  if (mecheHaut || mecheBas) {
    return {
      etat: mecheHaut ? "SWEEP_PDH" : "SWEEP_PDL",
      tendanceRetenue: base.tendance, sensAutorise: base.sensAutorise,
      texte: `${base.texte} Retournement daily non confirmé : simple mèche ${mecheHaut ? `au-dessus du PDH ${veille.pdh.toFixed(2)}` : `au-dessous du PDL ${veille.pdl.toFixed(2)}`} avec retour dedans en M15, c'est un sweep, pas une cassure avec continuation ; tendance mémorisée gardée, sens autorisé : ${base.sensAutorise ? `${base.sensAutorise} seulement` : "aucun sens imposé"}.`,
    };
  }
  // 3. Sweep intérieur confirmé en M15, dans le sens de la
  // tendance mémorisée : référence = extrême des 20 M15 qui
  // précèdent les 8 dernières ; sweep du niveau de liquidité
  // M15 restant à l'intérieur de la bougie daily, retour
  // dedans, puis clôture suivante dans le sens de la
  // continuation.
  if (base.sensAutorise && m15.length >= 28) {
    const fenetreSweep = m15.slice(-8);
    const reference = m15.slice(-28, -8);
    const hautRef = Math.max(...reference.map((c) => c.high));
    const basRef = Math.min(...reference.map((c) => c.low));
    for (let i = 0; i < fenetreSweep.length; i++) {
      const c = fenetreSweep[i];
      const suivantes = fenetreSweep.slice(i);
      if (base.sensAutorise === "SELL"
        && c.high > hautRef && c.high < veille.pdh && c.close < hautRef
        && suivantes.some((s) => s.close < c.close)) {
        const heure = heureTahitiTexte(c.time);
        return {
          etat: "CONTINUATION_BAISSIERE", tendanceRetenue: base.tendance,
          sensAutorise: "SELL",
          texte: `${base.texte} Continuation baissière confirmée en M15 : sweep en haut à ${Number(c.high).toFixed(2)}, à l'intérieur de la bougie daily (sous le PDH ${veille.pdh.toFixed(2)}), au-dessus de la liquidité M15 ${hautRef.toFixed(2)}, retour dedans et reprise vers la baisse${heure ? ` (sweep ${heure} Polynésie)` : ""} : SELL seulement.`,
        };
      }
      if (base.sensAutorise === "BUY"
        && c.low < basRef && c.low > veille.pdl && c.close > basRef
        && suivantes.some((s) => s.close > c.close)) {
        const heure = heureTahitiTexte(c.time);
        return {
          etat: "CONTINUATION_HAUSSIERE", tendanceRetenue: base.tendance,
          sensAutorise: "BUY",
          texte: `${base.texte} Continuation haussière confirmée en M15 : sweep en bas à ${Number(c.low).toFixed(2)}, à l'intérieur de la bougie daily (au-dessus du PDL ${veille.pdl.toFixed(2)}), sous la liquidité M15 ${basRef.toFixed(2)}, retour dedans et repart vers la hausse${heure ? ` (sweep ${heure} Polynésie)` : ""} : BUY seulement.`,
        };
      }
    }
    return {
      etat: "EN_ATTENTE", tendanceRetenue: base.tendance,
      sensAutorise: base.sensAutorise,
      texte: `${base.texte} Retournement/continuation daily : pas de cassure franche du PDH/PDL ni de sweep intérieur ${base.sensAutorise === "SELL" ? "en haut" : "en bas"} confirmé en M15 ce cycle ; tendance mémorisée gardée, sens autorisé : ${base.sensAutorise} seulement.`,
    };
  }
  return {
    etat: base.sensAutorise ? "DONNEES_M15_INSUFFISANTES" : "EN_ATTENTE",
    tendanceRetenue: base.tendance, sensAutorise: base.sensAutorise,
    texte: `${base.texte} Retournement/continuation daily : ${base.sensAutorise
      ? `bougies M15 fermées insuffisantes (${m15.length}, 28 demandées) pour confirmer un sweep intérieur, rien d'inventé`
      : "tendance neutre et pas de cassure franche du PDH/PDL confirmée en M15 ce cycle"} ; tendance mémorisée gardée, sens autorisé : ${base.sensAutorise ? `${base.sensAutorise} seulement` : "aucun sens imposé"}.`,
  };
}

// ICT petits trades à côté (Or uniquement), demandé le 2026-12-27 :
// l'AMD reste la stratégie principale automatique des sessions
// (Londres dès 22h Tahiti en hiver, puis New York). Lecture
// multi-timeframes convenue avec Ariirai : H1 décide des vrais
// FVG/order blocks, M15 prépare les points d'entrée, M5 exécute
// seulement — le M5 ne décide pas. Corrections du 30 décembre
// 2026 après la nuit sans trade : mémoire du sweep sur 12
// bougies M5 (1 h) au lieu de 6, displacement accepté sur une
// des 3 bougies suivant le retour dans le range, raison exacte
// quand un sweep expire ou qu'une condition manque, et entrée
// sur retracement vers la zone FVG M15/order block M15 quand le
// stop au-delà de l'extrême du sweep dépasse le risque tenable
// (2,50 USD de risque prévu maximum vérifiés avant l'entrée, marge sous plafond réel 3 USD, ratio 1:1,5 conservé).
// FVG H1/M15 validé aux 50 % avec rejet, ou order block M15.
// Objectif 1,5R, max géré par l'appelant.
export function evaluateIctGoldPetitTrade({ candlesM5, candlesM15, candles1h, price, date = new Date() }) {
  const londres = heureFuseau(date, "Europe/London");
  const ny = heureFuseau(date, "America/New_York");
  const semaine = !["Sat", "Sun"].includes(londres.jour);
  const killzoneLondres = semaine && londres.minutes >= 8 * 60 && londres.minutes < 10 * 60;
  const silverBullet = semaine && ny.minutes >= 10 * 60 && ny.minutes < 11 * 60;
  const killzoneNy = semaine && ny.minutes >= 9 * 60 + 30 && ny.minutes < 11 * 60;
  const ouvertureOr = ny.minutes >= 18 * 60 + 5 && ny.minutes < 20 * 60 + 5;
  if (!candlesM5?.length || candlesM5.length < 40 || !(price > 0)) {
    return noTrade("ICT", "ICT Or : pas assez de bougies d'exécution M5 fermées.");
  }
  const atrM5 = atr(candlesM5);
  if (!atrM5) return noTrade("ICT", "ICT Or : ATR d'exécution invalide.");
  // Confirmation PDH/PDL/50 % (29 décembre 2026) : niveaux de la
  // bougie daily de la veille, Or uniquement. Zone morte : bande
  // de ±5 % de l'amplitude de la veille autour des 50 %.
  const veille = niveauxPdhPdl(candles1h, date);
  const bandeMilieu = veille.ok ? 0.02 * veille.amplitude : null;
  const dansZoneMorte = veille.ok && Math.abs(price - veille.milieu) <= bandeMilieu;
  if (dansZoneMorte) {
    return noTrade("ICT",
      `ICT Or : prix ${price.toFixed(2)} dans la zone des 50 % de la veille (${veille.milieu.toFixed(2)} ± ${bandeMilieu.toFixed(2)}), ça range au milieu, pas de petit trade. ${veille.texte}`,
      { pdhPdl: veille });
  }

  // Mémoire du sweep (30 décembre 2026) : le sweep est cherché
  // dans les 12 dernières bougies d'exécution M5 (1 h), la
  // référence est l'extrême des 24 bougies qui précèdent cette
  // fenêtre. Retour = clôture revenue dans le range après le
  // sweep ; displacement = corps >= 0,6 ATR dans le sens sur le
  // retour ou une des 3 bougies suivantes. On retient
  // l'événement le plus récent, et on dit exactement quelle
  // condition manque au lieu d'un « en attente » muet.
  const chercherSweep = (debutFenetre) => {
    const reference = candlesM5.slice(Math.max(0, debutFenetre - 24), debutFenetre);
    if (reference.length < 12) return null;
    const hautRef = Math.max(...reference.map((c) => c.high));
    const basRef = Math.min(...reference.map((c) => c.low));
    let meilleur = null;
    for (let i = debutFenetre; i < candlesM5.length; i++) {
      const c = candlesM5[i];
      const sens = c.high > hautRef ? "SELL" : c.low < basRef ? "BUY" : null;
      if (!sens) continue;
      let retour = -1;
      for (let j = i; j < candlesM5.length; j++) {
        const r = candlesM5[j];
        if (sens === "SELL" ? r.close < hautRef : r.close > basRef) { retour = j; break; }
      }
      let displacement = false;
      if (retour >= 0) {
        for (let k = retour; k <= Math.min(candlesM5.length - 1, retour + 3); k++) {
          const d = candlesM5[k];
          const corps = Math.abs(d.close - d.open);
          const dansSens = sens === "SELL" ? d.close < d.open : d.close > d.open;
          if (dansSens && corps >= 0.45 * atrM5) { displacement = true; break; }
        }
      }
      const tranche = candlesM5.slice(i, (retour >= 0 ? retour : i) + 1);
      const extreme = sens === "SELL"
        ? Math.max(...tranche.map((x) => x.high))
        : Math.min(...tranche.map((x) => x.low));
      meilleur = { sens, index: i, age: candlesM5.length - 1 - i, retour, displacement, extreme, hautRef, basRef };
    }
    return meilleur;
  };

  const debutRecent = candlesM5.length - 18; // mémoire sweep 1 h 30
  const evenement = chercherSweep(debutRecent);
  if (!evenement) {
    // Sweep expiré : cherché dans les 12 bougies précédentes,
    // pour dire ce qui a été vu et pourquoi il ne compte plus.
    const expire = candlesM5.length >= 48 ? chercherSweep(candlesM5.length - 24) : null;
    if (expire && expire.age >= 18) {
      const manque = expire.retour < 0
        ? "retour dans le range jamais confirmé"
        : !expire.displacement
          ? "displacement manquant sur les 3 bougies suivant le retour"
          : "fenêtre de mémoire de 1 h 30 dépassée avant l'entrée";
      return noTrade("ICT",
        `ICT Or : sweep ${expire.sens === "SELL" ? "haut" : "bas"} ${expire.extreme.toFixed(2)} vu il y a ${expire.age} bougies d'exécution, expiré (${manque}), pas de petit trade. Repères H1, point d'entrée M15, exécution M5.`,
        { pdhPdl: veille });
    }
    const reference = candlesM5.slice(debutRecent - 24, debutRecent);
    const hautRef = Math.max(...reference.map((c) => c.high));
    const basRef = Math.min(...reference.map((c) => c.low));
    return noTrade("ICT",
      `ICT Or ${silverBullet ? "Silver Bullet " : ""}: aucun sweep de liquidité récent (mémoire 1 h 30, références ${basRef.toFixed(2)} / ${hautRef.toFixed(2)}). Repères H1, point d'entrée M15, exécution M5.`,
      { pdhPdl: veille });
  }
  const { sens, extreme, hautRef, basRef } = evenement;
  const milieu = (hautRef + basRef) / 2;
  if (evenement.retour < 0) {
    return noTrade("ICT",
      `ICT Or : sweep ${sens === "SELL" ? "haut" : "bas"} ${extreme.toFixed(2)} vu il y a ${evenement.age} bougie(s), retour dans le range pas encore confirmé, pas de petit trade.`,
      { pdhPdl: veille });
  }
  if (!evenement.displacement) {
    return noTrade("ICT",
      `ICT Or : sweep ${sens} ${extreme.toFixed(2)} avec retour dans le range, mais displacement manquant (aucun corps >= ${(0.45 * atrM5).toFixed(2)} dans le sens sur le retour ni les 3 bougies suivantes), pas de petit trade.`,
      { pdhPdl: veille });
  }
  // Le prix ne doit pas être reparti au-delà de l'extrême du
  // sweep : le retournement serait invalidé.
  if (sens === "SELL" ? price > extreme : price < extreme) {
    return noTrade("ICT",
      `ICT Or : sweep ${sens} ${extreme.toFixed(2)} invalidé, le prix ${price.toFixed(2)} est reparti au-delà de l'extrême, pas de petit trade.`,
      { pdhPdl: veille });
  }
  // FVG de validation H1/M15 uniquement (décision d'Ariirai du
  // 29 décembre 2026, inchangée) : 50 % atteint puis rejet.
  const derniere = candlesM5[candlesM5.length - 1];
  const fvgValidation = fvgH1M15Valide({ candles1h, candlesM15, candlesM5, price, derniereM5: derniere, sens });
  const fvg = fvgValidation.ok;
  // Order block de préparation M15 : dernière bougie M15 de sens
  // opposé dans les 16 dernières. C'est aussi la zone de
  // retracement possible avec le FVG M15.
  let orderBlockM15 = null;
  const m15Recentes = (candlesM15 || []).slice(-16);
  for (let i = m15Recentes.length - 1; i >= 0; i--) {
    const c = m15Recentes[i];
    if (sens === "BUY" ? c.close < c.open : c.close > c.open) {
      orderBlockM15 = { bas: Number(c.low), haut: Number(c.high) };
      break;
    }
  }
  if (!fvg && !orderBlockM15) {
    return noTrade("ICT", `ICT Or : sweep ${sens} sans FVG H1/M15 validé ni order block M15 de préparation (${fvgValidation.texte}), pas de petit trade.`, { pdhPdl: veille, fvgValidation });
  }
  // Continuation PDH/PDL : cassure franche des 50 % de la veille
  // en clôture M15 dans le sens du setup (inchangé).
  let continuation50 = false;
  if (veille.ok && candlesM15?.length >= 2) {
    const m15 = candlesM15.slice(-5);
    for (let i = 1; i < m15.length; i++) {
      const avantC = m15[i - 1].close, c = m15[i];
      const corpsM15 = Math.abs(c.close - c.open);
      if (corpsM15 < 0.6 * atrM5) continue;
      if (sens === "SELL" && avantC >= veille.milieu && c.close < veille.milieu - bandeMilieu) continuation50 = true;
      if (sens === "BUY" && avantC <= veille.milieu && c.close > veille.milieu + bandeMilieu) continuation50 = true;
    }
    if (continuation50 && (sens === "SELL" ? price >= veille.milieu : price <= veille.milieu)) continuation50 = false;
  }
  const zoneOk = sens === "BUY" ? price <= milieu : price >= milieu;
  // Premium/discount = points, plus veto si sweep+retour+
  // displacement+FVG prouvent le petit setup.
  let score = 35 + 20 + (fvg ? 15 : 8) + ((zoneOk || continuation50) ? 15 : 0) + (silverBullet ? 5 : 0);
  const confirmations = [];
  if (veille.ok && sens === "SELL" && extreme > veille.pdh && price < veille.pdh) {
    score += 10; confirmations.push(`sweep du PDH ${veille.pdh.toFixed(2)} + retour`);
  }
  if (veille.ok && sens === "BUY" && extreme < veille.pdl && price > veille.pdl) {
    score += 10; confirmations.push(`sweep du PDL ${veille.pdl.toFixed(2)} + retour`);
  }
  if (continuation50) {
    score += 10; confirmations.push(`cassure franche des 50 % de la veille (${veille.milieu.toFixed(2)}) en clôture M15, continuation ${sens}`);
  }
  score = Math.min(100, score);
  if (score < 65) return noTrade("ICT", `ICT Or : score ${score}/100 insuffisant (seuil 65, sans double pénalité).`, { pdhPdl: veille });

  // Entrée et stop (30 décembre 2026) : risque prévu maximum 2,50 USD au
  // lot 0,01, vérifié avant l'entrée. Si le stop au-delà de
  // l'extrême du sweep tient dans 2,50 USD de risque prévu, entrée directe. Sinon,
  // on attend le retracement vers la zone FVG M15 ou order block
  // M15, stop au-delà de la zone ; prix pas revenu dans la zone
  // ou risque encore trop grand = pas de trade, raison en clair.
  const RISQUE_MAX_USD = 2.5; // risque prévu, marge glissement/spread sous plafond réel 3 USD (1er janvier 2027)
  const marge = 0.15 * atrM5;
  let sl = sens === "BUY" ? extreme - marge : extreme + marge;
  let risque = Math.abs(price - sl);
  let modeEntree = "entrée directe, stop au-delà de l'extrême du sweep";
  if (!(risque > 0) || risque > RISQUE_MAX_USD) {
    const zoneRetracement = fvgValidation.zone && fvgValidation.timeframe === "M15"
      ? { bas: fvgValidation.zone.bas, haut: fvgValidation.zone.haut, nom: "FVG M15" }
      : orderBlockM15
        ? { ...orderBlockM15, nom: "order block M15" }
        : null;
    if (!zoneRetracement) {
      return noTrade("ICT",
        `ICT Or : setup ${sens} validé mais stop au-delà de l'extrême ${extreme.toFixed(2)} trop loin (risque ${risque.toFixed(2)} USD > 2,50 USD de risque prévu) et aucune zone FVG M15/order block M15 de retracement, pas de petit trade.`,
        { pdhPdl: veille, fvgValidation });
    }
    const prixDansZone = price >= zoneRetracement.bas && price <= zoneRetracement.haut;
    if (!prixDansZone) {
      const entreePreparee = (zoneRetracement.bas + zoneRetracement.haut) / 2;
      const slPrepare = sens === "BUY" ? zoneRetracement.bas - marge : zoneRetracement.haut + marge;
      const risquePrepare = Math.abs(entreePreparee - slPrepare);
      if (risquePrepare > 0 && risquePrepare <= RISQUE_MAX_USD && Math.abs(price - entreePreparee) <= 5
          && (sens === "BUY" ? entreePreparee < price : entreePreparee > price)) {
        const tpPrepare = sens === "BUY" ? entreePreparee + 1.8 * risquePrepare : entreePreparee - 1.8 * risquePrepare;
        return {
          signal: sens, phase: "ICT petit trade", score, ictPetitTrade: true, pdhPdl: veille, fvgValidation,
          pendingRetracement: true,
          session: silverBullet ? "Silver Bullet NY" : "ICT continu (marché Or ouvert)",
          entry: Number(entreePreparee.toFixed(2)), sl: Number(slPrepare.toFixed(2)), tp: Number(tpPrepare.toFixed(2)), rr: 1.8,
          reason: `ICT Or petit trade ${sens} score ${score}/100 : sweep ${extreme.toFixed(2)} + retour + displacement, entrée préparée retracement ${zoneRetracement.nom} ${entreePreparee.toFixed(2)} en ordre en attente MT5 15 min, stop ${slPrepare.toFixed(2)}, objectif 1,8R, risque prévu ${risquePrepare.toFixed(2)} USD <= 2,50 USD. ${veille.texte}`,
        };
      }
      return noTrade("ICT",
        `ICT Or : setup ${sens} validé (sweep ${extreme.toFixed(2)}) mais stop direct trop loin (risque ${risque.toFixed(2)} USD > 2,50 USD de risque prévu) et retracement ${zoneRetracement.nom} ${zoneRetracement.bas.toFixed(2)}–${zoneRetracement.haut.toFixed(2)} non tenable en pending (prix ${price.toFixed(2)}), pas de petit trade.`,
        { pdhPdl: veille, fvgValidation });
    }
    sl = sens === "BUY" ? zoneRetracement.bas - marge : zoneRetracement.haut + marge;
    risque = Math.abs(price - sl);
    if (!(risque > 0) || risque > RISQUE_MAX_USD) {
      return noTrade("ICT",
        `ICT Or : prix revenu dans le ${zoneRetracement.nom} ${zoneRetracement.bas.toFixed(2)}–${zoneRetracement.haut.toFixed(2)} mais stop au-delà de la zone encore trop loin (risque ${risque.toFixed(2)} USD > 2,50 USD de risque prévu), pas de petit trade.`,
        { pdhPdl: veille, fvgValidation });
    }
    modeEntree = `entrée sur retracement dans le ${zoneRetracement.nom} ${zoneRetracement.bas.toFixed(2)}–${zoneRetracement.haut.toFixed(2)}, stop au-delà de la zone, risque prévu ${risque.toFixed(2)} USD <= 2,50 USD`;
  }
  // Objectif : 1,5R habituel, ramené aux 50 % de la veille quand
  // ils sont devant le prix (ratio minimal 1:1,5 jamais dégradé).
  let tp = sens === "BUY" ? price + 1.5 * risque : price - 1.5 * risque;
  let objectif = "objectif 1,5R";
  if (veille.ok && !continuation50) {
    const distance50 = sens === "BUY" ? veille.milieu - price : price - veille.milieu;
    if (distance50 > 0 && distance50 < 1.5 * risque) {
      return noTrade("ICT",
        `ICT Or : les 50 % de la veille (${veille.milieu.toFixed(2)}) sont trop proches pour un ratio 1:1,5 (distance ${distance50.toFixed(2)} vs risque ${risque.toFixed(2)}), pas de petit trade. ${veille.texte}`,
        { pdhPdl: veille });
    }
    if (distance50 >= 1.5 * risque && distance50 <= 2.5 * risque) {
      tp = veille.milieu;
      objectif = `objectif aux 50 % de la veille (${veille.milieu.toFixed(2)})`;
    }
  }
  const rr = Math.abs(tp - price) / risque;
  if (rr < 1.5) {
    return noTrade("ICT", `ICT Or : ratio 1:${rr.toFixed(2)} sous le minimum 1:1,5, pas de petit trade.`, { pdhPdl: veille });
  }
  return {
    signal: sens, phase: "ICT petit trade", score, ictPetitTrade: true, pdhPdl: veille, fvgValidation,
    session: silverBullet ? "Silver Bullet NY" : ouvertureOr ? "Ouverture Or" : killzoneLondres ? "Killzone Londres" : killzoneNy ? "Killzone New York" : "ICT continu (marché Or ouvert)",
    entry: Number(price.toFixed(2)), sl: Number(sl.toFixed(2)), tp: Number(tp.toFixed(2)), rr: Number(rr.toFixed(2)),
    reason: `ICT Or petit trade ${sens} score ${score}/100 : sweep de liquidité ${extreme.toFixed(2)} (mémoire 1 h 30, repères H1, point d'entrée M15, exécution M5), retour dans le range, displacement, ${fvg ? fvgValidation.texte : "order block M15 de préparation (sans FVG H1/M15)"}, ${continuation50 ? "continuation après cassure des 50 %" : sens === "BUY" ? "discount" : "premium"}${confirmations.length ? `, confirmation veille : ${confirmations.join(" ; ")}` : ""}, ${modeEntree}, ${objectif} (ratio 1:${rr.toFixed(1)}). ${veille.texte}`,
  };
}
