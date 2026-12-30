// Classement des raisons de sortie (2026-12-29, validé par Ariirai) :
// à chaque trade fermé, dire pourquoi il a gagné ou perdu, à partir
// des données déjà en mémoire (entrée, SL, TP, prix de sortie, pnl,
// heures) et des bougies M5 déjà lues par les cycles quand elles
// couvrent la durée du trade. Affichage et débrief seulement : aucun
// seuil n'est modifié ici, l'auto-correction garde ses règles.
// Si les données manquent, la raison le dit honnêtement, rien n'est
// inventé. L'annonce économique n'est jamais affirmée ici : le
// calendrier branché ne prouve pas l'heure de fermeture passée.

function nombre(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function instant(v) {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
function pct(v) {
  return `${Math.round(v * 100)} %`;
}

// Progression maximale favorable (part du chemin entrée -> TP)
// d'après les bougies M5 couvrant le trade. Null si les bougies ne
// couvrent pas la période : on ne devine pas.
function progressionMax(signal, bougies, sens, entree, distTp) {
  const debut = instant(signal.cree_le || signal.created_at);
  const fin = instant(signal.closed_at);
  if (debut == null || fin == null || !Array.isArray(bougies) || !bougies.length) return null;
  const dans = bougies
    .map((b) => ({ t: instant(b.time), high: nombre(b.high), low: nombre(b.low) }))
    .filter((b) => b.t != null && b.high != null && b.low != null && b.t >= debut - 5 * 60 * 1000 && b.t <= fin);
  if (!dans.length) return null;
  const couvreDebut = Math.min(...dans.map((b) => b.t)) <= debut + 10 * 60 * 1000;
  const couvreFin = Math.max(...dans.map((b) => b.t)) >= fin - 10 * 60 * 1000;
  if (!couvreDebut || !couvreFin) return null;
  const extreme = sens > 0
    ? Math.max(...dans.map((b) => b.high))
    : Math.min(...dans.map((b) => b.low));
  return (sens * (extreme - entree)) / distTp;
}

export function classerRaisonSortie(signal, bougiesM5) {
  const pnl = nombre(signal.pnl ?? signal.resultat ?? signal.profit);
  const entree = nombre(signal.prix_entree);
  const sortie = nombre(signal.prix_sortie);
  const sl = nombre(signal.stop_loss);
  const tp = nombre(signal.take_profit);
  const sens = signal.type_signal === "BUY" ? 1 : signal.type_signal === "SELL" ? -1 : 0;

  const manquants = [];
  if (pnl == null) manquants.push("résultat");
  if (entree == null) manquants.push("prix d'entrée");
  if (sortie == null) manquants.push("prix de sortie");
  if (!sens) manquants.push("sens");
  if (manquants.length) {
    return {
      categorie: "Données insuffisantes pour classer",
      texte: `Données insuffisantes pour classer : ${manquants.join(", ")} non enregistré(s).`,
    };
  }

  const debut = instant(signal.cree_le || signal.created_at);
  const fin = instant(signal.closed_at);
  const dureeMin = debut != null && fin != null && fin >= debut
    ? Math.round((fin - debut) / 60000)
    : null;
  const distTp = tp != null ? sens * (tp - entree) : null;
  const distSl = sl != null ? sens * (entree - sl) : null;
  const cheminTp = distTp != null && distTp > 0 ? (sens * (sortie - entree)) / distTp : null;
  const cheminSl = distSl != null && distSl > 0 ? (sens * (entree - sortie)) / distSl : null;
  const progMax = distTp != null && distTp > 0
    ? progressionMax(signal, bougiesM5, sens, entree, distTp)
    : null;

  const faits = [];
  if (dureeMin != null) faits.push(`durée ${dureeMin} min`);
  if (cheminTp != null) faits.push(`sortie à ${pct(cheminTp)} du chemin vers le TP`);
  if (cheminSl != null && pnl < 0) faits.push(`${pct(cheminSl)} du risque SL`);
  faits.push(progMax != null
    ? `progression max ${pct(progMax)} vers le TP (bougies M5)`
    : "progression max non calculable (bougies ne couvrent pas le trade)");
  const suffixe = ` (${faits.join(" · ")})`;

  const presTp = cheminTp != null && cheminTp >= 0.9;
  const presSl = cheminSl != null && cheminSl >= 0.85;

  let categorie;
  if (pnl > 0 && presTp) categorie = "Objectif atteint";
  else if (pnl < 0 && progMax != null && progMax >= 0.8) categorie = "Objectif presque touché puis retour";
  else if (pnl < 0 && progMax != null && progMax >= 0.4) categorie = "Retournement après bon départ";
  else if (pnl < 0 && presSl && dureeMin != null && dureeMin <= 30) categorie = "Stop touché vite";
  else if (pnl < 0 && presSl) categorie = "Stop touché";
  else if (pnl === 0) categorie = "Sortie à zéro";
  else categorie = "Fermeture manuelle ou sortie entre SL et TP";

  return { categorie, texte: `${categorie}${suffixe}` };
}
