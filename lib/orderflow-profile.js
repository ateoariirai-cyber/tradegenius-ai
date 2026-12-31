// lib/orderflow-profile.js
// Analyse Order Flow + Volume Profile à partir des bougies XM (tick volume).
// Honnête sur la limite : XM ne donne pas le vrai delta acheteurs/vendeurs,
// le delta est estimé par la position de la clôture dans la bougie
// (clôture près du haut = pression acheteuse, près du bas = vendeuse).
// Paramètres Volume Profile d'Ariirai (30 décembre 2026) : delta,
// Value Area 70 %, POC jaune, VAH bleue, VAL rouge, niveaux non
// étendus à droite, pas de Developing POC/VA. Confirmation seulement.
import { PARAMETRES_VOLUME_PROFILE, texteVolumeProfile } from "./volume-profile-parametres";
import { PARAMETRES_ORDER_FLOW } from "./orderflow-parametres";

const P_OR = PARAMETRES_ORDER_FLOW.or;

function deltaBougie(c) {
  const range = Number(c.high) - Number(c.low);
  const vol = Number(c.volume) || 0;
  if (!range || range <= 0) return 0;
  const position = (Number(c.close) - Number(c.low)) / range; // 0..1
  return vol * (position * 2 - 1); // -vol .. +vol
}

// `minBougies` : 20 par défaut (décision et graphique M5, inchangé).
// Le graphique daily reconstruit (affichage seulement) passe un
// minimum plus bas car l'historique 1h lu ne couvre que quelques
// journées ; les définitions de calcul restent les mêmes.
export function analyserOrderFlowProfile(candles = [], { minBougies = 20 } = {}) {
  const bougies = (candles || []).filter(
    (c) => c && Number.isFinite(Number(c.close)) && Number(c.volume) > 0
  );
  if (bougies.length < Math.max(minBougies, 2)) {
    return { ok: false, raison: "Pas assez de bougies avec volume pour l'order flow" };
  }

  // --- CVD et delta récent ---
  // Série complète pour le graphique Order Flow (estimé — XM) :
  // buy/sell estimés par la position de la clôture dans la bougie,
  // buy - sell = deltaBougie, buy + sell = tick volume.
  let cvd = 0;
  const serie = bougies.map((c) => {
    const range = Number(c.high) - Number(c.low);
    const vol = Number(c.volume) || 0;
    const position = range > 0 ? (Number(c.close) - Number(c.low)) / range : 0.5;
    const buy = vol * position;
    const sell = vol - buy;
    const delta = buy - sell;
    cvd += delta;
    const temps = c.time ? new Date(c.time).getTime() : null;
    return {
      time: Number.isFinite(temps) ? temps : null,
      open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close),
      volume: vol, buy, sell, delta, cvd,
    };
  });
  const cvdSeries = serie.map((s) => s.cvd);
  const fenetre = Math.min(P_OR.deltaFenetreBougies, bougies.length - 1);
  const deltaRecent = cvdSeries[cvdSeries.length - 1] - cvdSeries[cvdSeries.length - 1 - fenetre];
  const volumeRecent = bougies.slice(-fenetre).reduce((a, c) => a + (Number(c.volume) || 0), 0);
  const deltaPct = volumeRecent > 0 ? (deltaRecent / volumeRecent) * 100 : 0;

  // Divergence prix / CVD sur la fenêtre
  const prixDebut = Number(bougies[bougies.length - 1 - fenetre].close);
  const prixFin = Number(bougies[bougies.length - 1].close);
  const divergence =
    prixFin > prixDebut && deltaRecent < 0
      ? "baissière (prix monte, delta baisse)"
      : prixFin < prixDebut && deltaRecent > 0
        ? "haussière (prix baisse, delta monte)"
        : "aucune";

  // --- Volume Profile delta : volume réparti sur les prix
  // traversés, buy/sell estimés par la position de la clôture
  // (estimé — XM, jamais un vrai delta). Value Area 70 %. ---
  const pas = 1; // tranches de 1 $
  const profile = new Map();
  for (const c of bougies) {
    const bas = Number(c.low);
    const haut = Number(c.high);
    const vol = Number(c.volume) || 0;
    const range = haut - bas;
    const position = range > 0 ? (Number(c.close) - bas) / range : 0.5;
    const buy = vol * position;
    const sell = vol - buy;
    const debut = Math.floor(bas / pas) * pas;
    const fin = Math.floor(haut / pas) * pas;
    const nbTranches = Math.max(1, Math.round((fin - debut) / pas) + 1);
    for (let p = debut; p <= fin; p += pas) {
      const ligne = profile.get(p) || { prix: p, volume: 0, buy: 0, sell: 0, delta: 0 };
      ligne.volume += vol / nbTranches;
      ligne.buy += buy / nbTranches;
      ligne.sell += sell / nbTranches;
      ligne.delta = ligne.buy - ligne.sell;
      profile.set(p, ligne);
    }
  }
  const tranches = [...profile.values()].sort((a, b) => b.volume - a.volume);
  const poc = tranches.length ? tranches[0].prix : null;
  const volumeTotal = tranches.reduce((a, l) => a + l.volume, 0);
  let cumul = 0;
  const va = [];
  for (const ligne of tranches) {
    cumul += ligne.volume;
    va.push(ligne.prix);
    if (cumul >= volumeTotal * PARAMETRES_VOLUME_PROFILE.valueAreaRatio) break;
  }
  const vaHigh = va.length ? Math.max(...va) : null;
  const vaLow = va.length ? Math.min(...va) : null;
  const positionVA =
    vaLow == null ? "inconnue" : prixFin > vaHigh ? "au-dessus de la Value Area" : prixFin < vaLow ? "en dessous de la Value Area" : "dans la Value Area";

  // --- Biais de flux : -100 (vendeur) .. +100 (acheteur) ---
  let biais = Math.max(-60, Math.min(60, deltaPct * 1.5));
  if (divergence.startsWith("haussière")) biais += 25;
  if (divergence.startsWith("baissière")) biais -= 25;
  if (positionVA.startsWith("au-dessus")) biais += 15;
  if (positionVA.startsWith("en dessous")) biais -= 15;
  biais = Math.max(-100, Math.min(100, Math.round(biais)));

  const sens = biais >= 20 ? "acheteur" : biais <= -20 ? "vendeur" : "neutre";
  const raison =
    `Flux ${sens} (biais ${biais}/100), delta ${fenetre} bougies ${deltaRecent >= 0 ? "+" : ""}${deltaRecent.toFixed(0)} (${deltaPct.toFixed(0)} % du volume), ` +
    `divergence ${divergence}, POC jaune ${poc ?? "—"}, Value Area 70 % VAL rouge ${vaLow ?? "—"}→VAH bleue ${vaHigh ?? "—"}, prix ${positionVA}`;

  // Profil trié par prix pour l'affichage latéral du graphique,
  // avec buy/sell/delta estimés par tranche.
  const profileTrie = [...profile.values()].sort((a, b) => a.prix - b.prix);
  const texteProfil = texteVolumeProfile({
    source: "estimé — XM",
    poc,
    vaLow,
    vaHigh,
    prix: prixFin,
    delta: deltaRecent,
    decimalesDelta: 0,
    fenetreDelta: fenetre,
  });

  // Footprint estimé (— XM) des 6 dernières bougies : le buy/sell
  // estimé de chaque bougie est réparti sur les tranches de 1 $
  // traversées. C'est une estimation d'affichage, pas des trades réels.
  const footprintEstime = serie.slice(-6).map((s) => {
    const debut = Math.floor(s.low / pas) * pas;
    const fin = Math.floor(s.high / pas) * pas;
    const nb = Math.max(1, Math.round((fin - debut) / pas) + 1);
    const lignes = [];
    for (let p = fin; p >= debut; p -= pas) {
      lignes.push({ prix: p, bid: s.sell / nb, ask: s.buy / nb });
    }
    return { time: s.time, lignes };
  });

  return {
    ok: true,
    estime: true,
    serie,
    profile: profileTrie,
    footprintEstime,
    biais,
    sens,
    cvd: Math.round(cvd),
    deltaRecent: Math.round(deltaRecent),
    deltaPct: Math.round(deltaPct),
    divergence,
    poc,
    vaHigh,
    vaLow,
    positionVA,
    parametresVolumeProfile: PARAMETRES_VOLUME_PROFILE,
    texteVolumeProfile: texteProfil,
    raison,
  };
}

// --- Absorption et sweep : définitions PARTAGÉES graphique/décision ---
// Mêmes seuils que les bulles du graphique OrderFlowChart.jsx
// (volume durci à 1,5x le 2026-12-30, validé par Ariirai) :
// absorption volume >= 1,5x la médiane,
// |delta|/volume >= 0,20, mèche >= 30 % de la plage, progression
// <= 0,3 dans le sens agressif. Haut = achats agressifs absorbés en
// haut (contexte vendeur) ; bas = ventes agressives absorbées en bas
// (contexte acheteur). Or : delta estimé XM, jamais un vrai delta.
export function detecterAbsorptions(candles = []) {
  // Index préservés (bulles du graphique) : on ne filtre pas, on
  // saute les bougies invalides dans la détection.
  const bougies = candles || [];
  const volumesTries = bougies.map((c) => Number(c?.volume) || 0).filter((v) => v > 0).sort((a, b) => a - b);
  const volMedian = volumesTries[Math.floor(volumesTries.length / 2)] || 1e-9;
  return bougies.flatMap((c, i) => {
    if (!c || !Number.isFinite(Number(c.close))) return [];
    const open = Number(c.open), high = Number(c.high), low = Number(c.low), close = Number(c.close);
    const volume = Number(c.volume);
    const plage = high - low;
    if (!(plage > 0) || !(volume > 0)) return [];
    const delta = c.delta != null ? Number(c.delta) : deltaBougie(c);
    const ratioDelta = delta / volume;
    const forceVolume = volume / Math.max(volMedian, 1e-9);
    if (forceVolume < P_OR.absorption.ratioVolume || Math.abs(ratioDelta) < P_OR.absorption.ratioDeltaMin) return [];
    const mecheHaute = high - Math.max(open, close);
    const mecheBasse = Math.min(open, close) - low;
    const progression = (close - open) / plage;
    const intensite = Math.min(Math.abs(ratioDelta) * forceVolume, 3);
    if (ratioDelta > 0 && mecheHaute >= P_OR.absorption.mecheMin * plage && progression <= P_OR.absorption.progressionMax) {
      return [{ i, type: "haut", prix: high, intensite }];
    }
    if (ratioDelta < 0 && mecheBasse >= P_OR.absorption.mecheMin * plage && progression >= -P_OR.absorption.progressionMax) {
      return [{ i, type: "bas", prix: low, intensite }];
    }
    return [];
  });
}

// Sweep de liquidité : la mèche dépasse le plus haut (ou plus bas)
// des 20 bougies précédentes puis la bougie clôture de retour dans
// le range. `debutFenetre` : index de début de la fenêtre affichée
// dans l'historique complet (graphique) ; les index retournés sont
// relatifs à cette fenêtre. Décision : debutFenetre = 0.
export function detecterSweeps(candles = [], debutFenetre = 0) {
  const toutes = candles || []; // index préservés, voir ci-dessus
  const debut = Math.max(0, Math.min(debutFenetre, toutes.length));
  const resultat = [];
  for (let gi = debut; gi < toutes.length; gi++) {
    const c = toutes[gi];
    if (!c || !Number.isFinite(Number(c.close))) continue;
    const precedentes = toutes.slice(Math.max(0, gi - 20), gi);
    if (precedentes.length < 10) continue;
    const hautRecent = Math.max(...precedentes.map((p) => Number(p.high)));
    const basRecent = Math.min(...precedentes.map((p) => Number(p.low)));
    const high = Number(c.high), low = Number(c.low), close = Number(c.close);
    const plage = high - low;
    if (!(plage > 0)) continue;
    if (high > hautRecent && close < hautRecent) {
      resultat.push({ i: gi - debut, type: "haut", prix: high, depassement: (high - hautRecent) / plage });
    } else if (low < basRecent && close > basRecent) {
      resultat.push({ i: gi - debut, type: "bas", prix: low, depassement: (basRecent - low) / plage });
    }
  }
  return resultat;
}

// Confirmation renforcée Order Flow (Or, estimé — XM), approuvée par
// Ariirai le 2026-12-29 : absorption/sweep récents (6 dernières
// bougies M5 fermées = 30 min) et position prix/POC cohérents avec
// le signal AMD/ICT renforcent la confiance (+5 points chacun,
// plafonnés par l'appelant au score max de la stratégie). Jamais un
// déclencheur seul : sans signal AMD/ICT, rien ne part. Un contexte
// franchement contraire est dit dans la raison, sans nouveau
// blocage : seul le veto flux existant (+/-35) bloque.
export function confirmationOrderFlowRenforcee(flux, candlesM5 = [], signal, price) {
  if (!flux?.ok || (signal !== "BUY" && signal !== "SELL")) {
    return { points: 0, texte: "" };
  }
  const bougies = (candlesM5 || []).filter(
    (c) => c && Number.isFinite(Number(c.close)) && Number(c.volume) > 0
  );
  const fenetre = bougies.slice(-100); // même fenêtre que le profil/POC
  const seuilRecent = fenetre.length - P_OR.absorption.recentBougiesM5;
  const absorptions = detecterAbsorptions(fenetre).filter((a) => a.i >= seuilRecent);
  const sweeps = detecterSweeps(fenetre).filter((s) => s.i >= seuilRecent);
  // Haut (absorption des achats / sweep du haut) = contexte SELL ;
  // bas = contexte BUY.
  const typeAligne = signal === "SELL" ? "haut" : "bas";
  const typeContraire = signal === "SELL" ? "bas" : "haut";
  const notes = [];
  let points = 0;
  if (absorptions.some((a) => a.type === typeAligne)) {
    points += P_OR.absorption.points;
    notes.push(`absorption ${typeAligne} récente dans le sens du ${signal} (+5)`);
  }
  if (sweeps.some((s) => s.type === typeAligne)) {
    points += P_OR.sweep.points;
    notes.push(`sweep ${typeAligne} récent dans le sens du ${signal} (+5)`);
  }
  const prix = Number(price);
  if (flux.poc != null && Number.isFinite(prix)) {
    const pocCoherent = signal === "BUY" ? prix >= flux.poc : prix <= flux.poc;
    if (pocCoherent) {
      points += P_OR.poc.points;
      notes.push(`prix ${signal === "BUY" ? "au-dessus" : "en dessous"} du POC ${flux.poc}, cohérent avec le ${signal} (+5)`);
    } else {
      notes.push(`prix du mauvais côté du POC ${flux.poc} pour un ${signal} (pas de renfort)`);
    }
  }
  if (absorptions.some((a) => a.type === typeContraire) || sweeps.some((s) => s.type === typeContraire)) {
    notes.push(`contexte absorption/sweep ${typeContraire} récent contraire au ${signal} (signalé, pas de blocage ajouté : seul un flux estimé très fortement contraire bloque)`);
  }
  return {
    points,
    texte: notes.length
      ? `confirmation renforcée order flow (estimé — XM) : ${notes.join(" ; ")}`
      : "confirmation renforcée order flow (estimé — XM) : aucune absorption ni sweep récent dans le sens du signal, pas de renfort",
  };
}

// Le flux confirme-t-il le signal de la stratégie ?
// Bloque seulement si le flux est franchement contraire.
export function fluxConfirmeSignal(flux, signal) {
  if (!flux?.ok) return { confirme: true, raison: `${flux?.raison || "Order flow indisponible"} : flux estimé indisponible, avertissement, pas veto` };
  if (signal === "BUY" && flux.biais <= -P_OR.vetoBiais) {
    return { confirme: false, raison: `Order flow contraire à l'achat : ${flux.raison}` };
  }
  if (signal === "SELL" && flux.biais >= P_OR.vetoBiais) {
    return { confirme: false, raison: `Order flow contraire à la vente : ${flux.raison}` };
  }
  return { confirme: true, raison: flux.raison };
}
