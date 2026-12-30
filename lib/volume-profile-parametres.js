// lib/volume-profile-parametres.js
// Paramètres Volume Profile demandés par Ariirai le 30 décembre 2026
// (deux captures TradingView), adaptés honnêtement à Tradegenius-AI.
// Or : delta estimé — XM. BTC : delta Binance réel (taker-buy).
// Le Volume Profile confirme et encadre les stratégies existantes ;
// il ne devient jamais un déclencheur seul.

export const PARAMETRES_VOLUME_PROFILE = {
  volume: "Delta",
  valueAreaVolume: 70,
  valueAreaRatio: 0.7,
  extendPocRight: false,
  extendVahRight: false,
  extendValRight: false,
  values: false,
  widthPctOfBox: 30,
  placement: "Left",
  developingPoc: false,
  developingVa: false,
  couleurs: {
    upVolume: "#2563eb",
    downVolume: "#1e40af",
    valueAreaUp: "#6b7280",
    valueAreaDown: "#4b5563",
    vah: "#2563eb",
    val: "#ef4444",
    poc: "#ffd60a",
  },
  // Row Size 1000 et les textes coupés Sessions / Rows Layout des
  // captures ne sont pas copiés tels quels : l'unité TradingView et
  // la fin des textes sont inconnues. La finesse reste plafonnée
  // pour garder le graphique lisible et rapide.
  maxLignesAffichees: 160,
};

export function positionPrixVolumeProfile(prix, poc, vaLow, vaHigh) {
  const p = Number(prix);
  if (!Number.isFinite(p) || poc == null || vaLow == null || vaHigh == null) {
    return "position prix/POC/Value Area 70 % inconnue";
  }
  const cotePoc = p > poc ? "au-dessus du POC" : p < poc ? "en dessous du POC" : "au POC";
  const coteVa = p > vaHigh
    ? "au-dessus de la Value Area 70 % (au-dessus de la VAH)"
    : p < vaLow
      ? "en dessous de la Value Area 70 % (en dessous de la VAL)"
      : "dans la Value Area 70 % (entre VAL et VAH)";
  return `prix ${cotePoc}, ${coteVa}`;
}

export function sensDeltaVolumeProfile(delta) {
  const d = Number(delta);
  if (!Number.isFinite(d)) return "delta illisible";
  if (d > 0) return "delta acheteur";
  if (d < 0) return "delta vendeur";
  return "delta neutre";
}

export function texteVolumeProfile({
  source,
  poc,
  vaLow,
  vaHigh,
  prix,
  delta,
  decimalesDelta = 0,
  fenetreDelta = null,
}) {
  const fmt = (v) => (v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 }));
  const deltaTexte = Number.isFinite(Number(delta))
    ? `${Number(delta) >= 0 ? "+" : ""}${Number(delta).toFixed(decimalesDelta)}`
    : "illisible";
  return (
    `Volume Profile delta (${source}) : Value Area 70 %, POC jaune ${fmt(poc)}, ` +
    `VAH bleue ${fmt(vaHigh)}, VAL rouge ${fmt(vaLow)}, ` +
    `${positionPrixVolumeProfile(prix, poc, vaLow, vaHigh)}, ` +
    `${sensDeltaVolumeProfile(delta)}${fenetreDelta ? ` sur ${fenetreDelta} bougies` : ""} (${deltaTexte}) ; ` +
    `niveaux non étendus à droite, pas de Developing POC/VA, confirmation seulement, jamais déclencheur seul`
  );
}

function tailleTranche(prixRef, nbTranches, ecart) {
  const brut = ecart && ecart > 0 ? ecart / nbTranches : prixRef * 0.001;
  const puissance = Math.pow(10, Math.floor(Math.log10(brut || 1)));
  const ratio = brut / puissance;
  const pas = ratio >= 5 ? 5 : ratio >= 2 ? 2 : 1;
  return Math.max(pas * puissance, 0.01);
}

// Profil BTC du cycle des agents : mêmes paramètres que le graphique
// BTC (72 dernières bougies M5, delta taker-buy Binance réel).
// Lecture de confirmation pour Volume Cassure / journal seulement :
// aucun score, aucun seuil et aucune décision ne changent ici.
export function calculerVolumeProfileDeltaBtc(candles = [], prix = null) {
  const bougies = (candles || [])
    .filter((c) => c && Number.isFinite(Number(c.close)) && Number(c.volume) > 0 && Number.isFinite(Number(c.delta)))
    .slice(-72);
  if (bougies.length < 20) {
    return {
      ok: false,
      parametres: PARAMETRES_VOLUME_PROFILE,
      texte: "Volume Profile delta (Binance réel) : pas assez de bougies M5 avec delta taker-buy ce cycle, dit honnêtement ; confirmation seulement, jamais déclencheur seul",
    };
  }
  const prixRef = Number(prix) || Number(bougies[bougies.length - 1].close);
  const haut = Math.max(...bougies.map((c) => Number(c.high)));
  const bas = Math.min(...bougies.map((c) => Number(c.low)));
  const pas = tailleTranche(prixRef, 36, haut - bas);
  const profilMap = new Map();
  for (const c of bougies) {
    const volume = Number(c.volume) || 0;
    const delta = Number(c.delta) || 0;
    const debut = Math.floor(Number(c.low) / pas) * pas;
    const fin = Math.floor(Number(c.high) / pas) * pas;
    const nb = Math.max(1, Math.round((fin - debut) / pas) + 1);
    const partAchat = volume > 0 ? (volume + delta) / 2 / volume : 0.5;
    for (let p = debut; p <= fin; p += pas) {
      const ligne = profilMap.get(p) || { prix: p, volume: 0, buy: 0, sell: 0, delta: 0 };
      ligne.volume += volume / nb;
      ligne.buy += (volume / nb) * partAchat;
      ligne.sell += (volume / nb) * (1 - partAchat);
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
  for (const ligne of parVolume) {
    cumul += ligne.volume;
    va.push(ligne.prix);
    if (cumul >= volumeTotal * PARAMETRES_VOLUME_PROFILE.valueAreaRatio) break;
  }
  const vaHigh = va.length ? Math.max(...va) : null;
  const vaLow = va.length ? Math.min(...va) : null;
  const deltaRecent = bougies.slice(-12).reduce((a, c) => a + (Number(c.delta) || 0), 0);
  return {
    ok: true,
    parametres: PARAMETRES_VOLUME_PROFILE,
    profile,
    poc,
    vaHigh,
    vaLow,
    deltaRecent,
    texte: texteVolumeProfile({
      source: "Binance réel",
      poc,
      vaLow,
      vaHigh,
      prix: prixRef,
      delta: deltaRecent,
      decimalesDelta: 1,
      fenetreDelta: 12,
    }),
  };
}
