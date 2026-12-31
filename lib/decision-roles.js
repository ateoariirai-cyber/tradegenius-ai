// Simplification validée par Ariirai le 30 décembre 2026 (19 h 18 Tahiti) :
// trois rôles hors annonce — sens / déclencheur / garde-fous.
// Les autres agents confirment et expliquent, ils ne bloquent pas en plus.
// Pendant une annonce USD High, le consensus 9/9 + score renforcé >= 85 %
// existant reste inchangé : ce module ne le remplace pas, il ne sert
// qu'hors annonce. Volume Profile : non touché. Stratégies Or AMD/ICT
// et BTC séparées, manuel parallèle conservé, démo uniquement.
// Aucun gain promis : pertes petites coupées vite, gains visés plus
// grands que les pertes (objectif >= 1,5R déjà exigé par le Sniper).

export const ROLES_OR = {
  sens: ["Market Intel"],
  declencheur: ["Liquidity Hunter", "Order Flow / Stratégie", "Sniper Entry", "Volume Sniper/Volume Profile", "Préparation FVG-order block"],
  gardeFous: ["Data Engine", "Risk Guardian", "News Intelligence", "Sniper Entry"],
  confirmation: ["Volume Sniper", "Trailing"],
};

export const ROLES_BTC = {
  sens: ["Régime H4"],
  declencheur: ["Niveau/Consolidation", "Retest M15", "Volume Cassure/Volume Profile", "Validation Finale", "Préparation FVG-order block"],
  gardeFous: ["Data Engine BTC", "Risk Guardian BTC", "News BTC", "Validation Finale"],
  confirmation: ["Trailing BTC"],
};

// Une seule voix par lecture doublée : les rapports des deux agents restent
// affichés et journalisés, mais une seule compte dans la décision.
export const VOIX_UNIQUES_OR = [
  { lecture: "flux estimé XM", voix: "Order Flow / Stratégie", rapportSeul: "Volume Sniper", poidsMax: 15 },
  { lecture: "niveaux et phases AMD", voix: "Liquidity Hunter", rapportSeul: "Market Intel" },
];

export const TEXTE_VOIX_UNIQUES_OR =
  "Voix uniques Or : flux estimé XM = Order Flow / Stratégie seule (poids plafonné 15, Volume Sniper rapport seulement, pas de double comptage) ; niveaux et phases AMD = Liquidity Hunter seule (Market Intel rapport seulement pour cette lecture).";

// Verdict hors annonce : bloque seulement si sens contraire, déclencheur
// absent, ou garde-fou en veto. Les confirmations contraires sont nommées,
// jamais transformées en veto supplémentaire.
export function verdictHorsAnnonce({ sensAutorise, sensSignal, declencheurOk, gardeFous, confirmations }) {
  const bloqueurs = [];
  if (sensAutorise && sensSignal && sensAutorise !== sensSignal) {
    bloqueurs.push(`sens ${sensSignal} contraire au sens autorisé ${sensAutorise}`);
  }
  if (!declencheurOk) bloqueurs.push("déclencheur stratégie absent");
  for (const g of gardeFous || []) {
    if (g && g.veto) bloqueurs.push(`${g.nom} : ${g.raison || "veto"}`);
  }
  const notes = (confirmations || [])
    .filter((c) => c && c.sens && sensSignal && c.sens !== sensSignal)
    .map((c) => `${c.nom} contraire (${c.sens}), confirmation seulement, ne bloque pas`);
  return {
    ok: bloqueurs.length === 0,
    bloqueurs,
    notes,
    texte: bloqueurs.length
      ? `NO_TRADE — bloque : ${bloqueurs.join(" ; ")}${notes.length ? ` | ${notes.join(" ; ")}` : ""}`
      : `décision : sens + déclencheur + garde-fous OK${notes.length ? ` | ${notes.join(" ; ")}` : ""}`,
  };
}

// Mesure agent par agent (30 décembre 2026) : une ligne de journal par
// cycle et par équipe, prête à analyser dans agent_reports
// (agent_id = decision_roles). On compte qui bloque, qui confirme, qui
// contredit, avec la raison — aucun résultat n'est inventé : seules les
// lectures réelles du cycle sont écrites. L'écriture reste réduite par
// le mécanisme existant (changement de texte ou trace par minute).
export function ligneMesureDecision({ equipe, signal, sensAutorise, verdict, lectures, annonce, agentDeclencheur, raison }) {
  const detail = (lectures || [])
    .map((l) => `${l.nom}=${l.sens || "neutre"}/${l.statut || "?"}`)
    .join(", ");
  return [
    `MESURE ${equipe} signal=${signal || "NO_TRADE"}`,
    `sens_autorise=${sensAutorise || "aucun"}`,
    annonce ? "annonce=consensus_9_9" : "annonce=hors_fenetre",
    `verdict=${verdict?.ok ? "OK" : "BLOQUE"}`,
    `bloqueurs=${verdict?.bloqueurs?.length ? verdict.bloqueurs.join(" ; ") : "aucun"}`,
    `notes=${verdict?.notes?.length ? verdict.notes.join(" ; ") : "aucune"}`,
    `agents[${detail}]`,
    `agent_declencheur=${agentDeclencheur || "aucun"}`,
    raison ? `raison=${raison}` : "raison=aucune",
  ].join(" | ");
}
