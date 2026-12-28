// lib/orderflow-profile.js
// Analyse Order Flow + Volume Profile à partir des bougies XM (tick volume).
// Honnête sur la limite : XM ne donne pas le vrai delta acheteurs/vendeurs,
// le delta est estimé par la position de la clôture dans la bougie
// (clôture près du haut = pression acheteuse, près du bas = vendeuse).

function deltaBougie(c) {
  const range = Number(c.high) - Number(c.low);
  const vol = Number(c.volume) || 0;
  if (!range || range <= 0) return 0;
  const position = (Number(c.close) - Number(c.low)) / range; // 0..1
  return vol * (position * 2 - 1); // -vol .. +vol
}

export function analyserOrderFlowProfile(candles = []) {
  const bougies = (candles || []).filter(
    (c) => c && Number.isFinite(Number(c.close)) && Number(c.volume) > 0
  );
  if (bougies.length < 20) {
    return { ok: false, raison: "Pas assez de bougies M5 avec volume pour l'order flow" };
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
  const fenetre = Math.min(12, bougies.length - 1);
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

  // --- Volume Profile : volume réparti sur les prix traversés ---
  const pas = 1; // tranches de 1 $
  const profile = new Map();
  for (const c of bougies) {
    const bas = Number(c.low);
    const haut = Number(c.high);
    const vol = Number(c.volume) || 0;
    const debut = Math.floor(bas / pas) * pas;
    const fin = Math.floor(haut / pas) * pas;
    const nbTranches = Math.max(1, Math.round((fin - debut) / pas) + 1);
    for (let p = debut; p <= fin; p += pas) {
      profile.set(p, (profile.get(p) || 0) + vol / nbTranches);
    }
  }
  const tranches = [...profile.entries()].sort((a, b) => b[1] - a[1]);
  const poc = tranches.length ? tranches[0][0] : null;
  const volumeTotal = tranches.reduce((a, [, v]) => a + v, 0);
  let cumul = 0;
  const va = [];
  for (const [prix, vol] of tranches) {
    cumul += vol;
    va.push(prix);
    if (cumul >= volumeTotal * 0.7) break;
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
    `divergence ${divergence}, POC ${poc ?? "—"}, Value Area ${vaLow ?? "—"}→${vaHigh ?? "—"}, prix ${positionVA}`;

  // Profil trié par prix pour l'affichage latéral du graphique.
  const profileTrie = [...profile.entries()]
    .map(([prix, volume]) => ({ prix, volume }))
    .sort((a, b) => a.prix - b.prix);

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
    raison,
  };
}

// Le flux confirme-t-il le signal de la stratégie ?
// Bloque seulement si le flux est franchement contraire.
export function fluxConfirmeSignal(flux, signal) {
  if (!flux?.ok) return { confirme: false, raison: flux?.raison || "Order flow indisponible" };
  if (signal === "BUY" && flux.biais <= -35) {
    return { confirme: false, raison: `Order flow contraire à l'achat : ${flux.raison}` };
  }
  if (signal === "SELL" && flux.biais >= 35) {
    return { confirme: false, raison: `Order flow contraire à la vente : ${flux.raison}` };
  }
  return { confirme: true, raison: flux.raison };
}
