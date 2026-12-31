// lib/fusion-agents.js
// Fusion des 9 agents (validée par Ariirai le 30 décembre 2026) :
// à chaque cycle, les 9 lectures réelles de l'équipe sont mises dans
// un contexte partagé, chaque rapport porte la ligne de fusion, le
// journal porte le verdict commun. Aucune décision de trade ici :
// hors annonce, aucun nouveau blocage ni point ; pendant une annonce
// USD High, le consensus 9/9 déjà validé décide comme avant.
// Chaque agent sait aussi lire l'Order Flow synchronisé et le dit
// en langage clair de professionnel du marché, pour son rôle,
// sans deviner : ce que le flux confirme ou contredit.

const motSens = (sens) => (sens === "BUY" ? "hausse" : sens === "SELL" ? "baisse" : "neutre/sans sens clair");

// lectures : [{ nom, sens: "BUY"|"SELL"|null, statut, preuve,
//               lectureOrderFlow }]
// sensReference : sens du candidat validé, sinon sens principal
// (daily Or / régime H4 BTC), sinon null.
export function construireFusionEquipe({ equipe, sensReference, lectures, contexte = "" }) {
  const liste = (lectures || []).filter(Boolean);
  const accords = sensReference ? liste.filter((l) => l.sens === sensReference) : [];
  const contraires = sensReference
    ? liste.filter((l) => (l.sens === "BUY" || l.sens === "SELL") && l.sens !== sensReference)
    : liste.filter((l) => l.sens === "BUY" || l.sens === "SELL");
  const neutres = liste.filter((l) => l.sens !== "BUY" && l.sens !== "SELL");
  const bloqueurs = liste.filter((l) => l.statut === "veto");
  const nommer = (l) => `${l.nom} ${motSens(l.sens)} (${l.preuve})`;
  const ligne = sensReference
    ? `Fusion équipe ${equipe} : ${accords.length}/9 d'accord ${motSens(sensReference)}${contraires.length ? `, contraire(s) : ${contraires.map(nommer).join(" ; ")}` : ""}${neutres.length ? `, neutre(s)/en attente : ${neutres.map((l) => l.nom).join(", ")}` : ""}${bloqueurs.length ? `, bloque : ${bloqueurs.map(nommer).join(" ; ")}` : ""} ; lecture partagée du même cycle, décision selon la stratégie.`
    : `Fusion équipe ${equipe} : pas de sens de référence ce cycle, lectures réelles : ${liste.map(nommer).join(" ; ")} ; lecture partagée du même cycle, décision selon la stratégie.`;
  const verdict = `${ligne}${contexte ? ` Contexte partagé : ${contexte}` : ""}`;
  return { ligne, verdict, accords: accords.length, contraires, neutres, bloqueurs };
}

// Ajoute à chaque rapport sa lecture Order Flow pro (si fournie)
// puis la ligne de fusion de l'équipe. rapports : { cle: {status,
// report} } ; lecturesParCle : { cle: lecture }.
export function appliquerFusionRapports(rapports, lecturesParCle, fusion) {
  const sortie = {};
  for (const [cle, rapport] of Object.entries(rapports || {})) {
    if (!rapport) { sortie[cle] = rapport; continue; }
    const lecture = lecturesParCle?.[cle];
    const pro = lecture?.lectureOrderFlow
      ? ` Lecture Order Flow pro : ${lecture.lectureOrderFlow}`
      : "";
    sortie[cle] = { ...rapport, report: `${rapport.report}${pro} | ${fusion.ligne}` };
  }
  return sortie;
}
