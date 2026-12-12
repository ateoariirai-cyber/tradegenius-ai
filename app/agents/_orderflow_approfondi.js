// agent_orderflow_approfondi.js
const analyserOrderFlow = (donneesMarche) => {
  if (!donneesMarche.carnetOrdres || !donneesMarche.transactionsRecentes) {
    return {
      nomAgent: "Order Flow Analysis",
      statut: "analyse_partielle",
      conclusion: "indecis",
      message: "Données du carnet ou des transactions insuffisantes",
      confiance: 0,
      paire: donneesMarche.paire,
      timeframe: donneesMarche.timeframe,
      dateAnalyse: new Date()
    };
  }

  const agresseursAchat = donneesMarche.carnetOrdres.agresseursAchat;
  const agresseursVente = donneesMarche.carnetOrdres.agresseursVente;
  const absorptionAchat = donneesMarche.carnetOrdres.absorptionAchat;
  const absorptionVente = donneesMarche.carnetOrdres.absorptionVente;
  const balayageLiquidite = donneesMarche.transactionsRecentes.balayageLiquidite;

  let scoreAchat = 0;
  let scoreVente = 0;

  if (agresseursAchat > agresseursVente * 1.5) scoreAchat += 35;
  if (agresseursVente > agresseursAchat * 1.5) scoreVente += 35;
  if (absorptionVente > agresseursVente) scoreAchat += 30;
  if (absorptionAchat > agresseursAchat) scoreVente += 30;
  if (balayageLiquidite === "balayage_bas_rejet_haut") scoreAchat += 25;
  if (balayageLiquidite === "balayage_haut_rejet_bas") scoreVente += 25;

  let conclusion;
  let message;
  let confiance;

  if (scoreAchat >= 60) {
    conclusion = "flux_acheteur";
    message = "Forte pression acheteuse confirmée par l'Order Flow";
    confiance = scoreAchat;
  } else if (scoreVente >= 60) {
    conclusion = "flux_vendeur";
    message = "Forte pression vendeuse confirmée par l'Order Flow";
    confiance = scoreVente;
  } else {
    conclusion = "indecis";
    message = "Aucune pression claire, le flux est équilibré";
    confiance = 20;
  }

  return {
    nomAgent: "Order Flow Analysis",
    statut: "analyse_complete",
    conclusion: conclusion,
    message: message,
    confiance: confiance,
    scoreAchat: scoreAchat,
    scoreVente: scoreVente,
    paire: donneesMarche.paire,
    timeframe: donneesMarche.timeframe,
    dateAnalyse: new Date()
  };
};

module.exports = { analyserOrderFlow };
