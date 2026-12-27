// =====================================================================
// TRADEGENIUS AI - AGENT 06 : NEWS INTELLIGENCE
// Rôle : Bloquer les trades autour des annonces majeures.
//
// État réel au 27 décembre 2026 : aucun calendrier économique n'est
// branché. L'ancienne version bloquait tous les jours à heures fixes
// (13h30 et 19h00 UTC) même sans annonce : c'était une donnée fausse.
// En attendant une vraie source (décision d'Ariirai), cet agent
// déclare honnêtement qu'il ne vérifie rien.
// =====================================================================

export function checkNews() {
  return {
    blocked: false,
    calendarConnected: false,
    reason: "Calendrier économique non branché : aucune annonce vérifiée.",
  };
}
