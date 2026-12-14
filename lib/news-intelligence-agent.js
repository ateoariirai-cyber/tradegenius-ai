// =====================================================================
// TRADEGENIUS AI - AGENT 06 : NEWS INTELLIGENCE
// Rôle : Bloquer les trades autour des annonces majeures.
// =====================================================================

// Liste des événements majeurs (à remplacer par une vraie API plus tard)
// Heures en UTC
const EVENEMENTS_MAJEURS = [
  { heure: "13:30", nom: "NFP (Non-Farm Payrolls)" },
  { heure: "13:30", nom: "CPI US" },
  { heure: "19:00", nom: "FOMC (Décision de taux)" },
  { heure: "13:30", nom: "PCE US" }
];

const BLOCAGE_AVANT = 15; // minutes avant
const BLOCAGE_APRES = 15; // minutes après

export function checkNews() {
  const maintenant = new Date();
  const heureActuelle = maintenant.getUTCHours() * 60 + maintenant.getUTCMinutes();

  for (const event of EVENEMENTS_MAJEURS) {
    const [h, m] = event.heure.split(":").map(Number);
    const heureEvent = h * 60 + m;

    const debutBlocage = heureEvent - BLOCAGE_AVANT;
    const finBlocage = heureEvent + BLOCAGE_APRES;

    if (heureActuelle >= debutBlocage && heureActuelle <= finBlocage) {
      return {
        blocked: true,
        reason: `Annonce majeure : ${event.nom} à ${event.heure} UTC. Blocage de ${BLOCAGE_AVANT} min avant/après.`
      };
    }
  }

  return {
    blocked: false,
    reason: "Aucune annonce majeure dans la fenêtre de blocage."
  };
}
