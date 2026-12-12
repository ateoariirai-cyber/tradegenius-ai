// flux_decision_robot_final.js
const evaluerOpportuniteRobotFinal = (listeAnalyses, evaluationRisque, paireMarche) => {
  const pairesCibles = ["XAUUSD", "BTCUSD"];
  if (!pairesCibles.includes(paireMarche)) {
    return {
      decisionRobot: "NO_TRADE",
      justification: `Paire ${paireMarche} non prise en charge. Seules XAUUSD et BTCUSD sont analysées.`,
      source: "Filtre des paires",
      paire: paireMarche
    };
  }

  const analyseOrderFlow = listeAnalyses.find(a => a.nomAgent === "Order Flow Analysis");
  if (!analyseOrderFlow || analyseOrderFlow.conclusion === "indecis") {
    return {
      decisionRobot: "NO_TRADE",
      justification: "Order Flow est indécis, pas de direction claire",
      source: "Order Flow",
      paire: paireMarche
    };
  }

  const directionPrincipale = analyseOrderFlow.conclusion;
  const agentsSecondaires = listeAnalyses.filter(a => a.nomAgent !== "Order Flow Analysis");
  const confirmations = agentsSecondaires.filter(a => a.conclusion === directionPrincipale).length;
  const contradictions = agentsSecondaires.filter(a => a.conclusion !== directionPrincipale && a.conclusion !== "indecis").length;

  if (evaluationRisque.risqueTropEleve === true) {
    return {
      decisionRobot: "NO_TRADE",
      justification: `Order Flow = ${directionPrincipale}, MAIS Risk Manager bloque car le risque est trop élevé`,
      source: "Risk Manager",
      paire: paireMarche
    };
  }

  let forceSignal;
  if (confirmations >= 2) forceSignal = "FORT";
  else if (confirmations >= 1) forceSignal = "MOYEN";
  else forceSignal = "FAIBLE";

  return {
    decisionRobot: "TRADE",
    direction: directionPrincipale,
    forceSignal: forceSignal,
    justification: `Décision finale du robot sur ${paireMarche} : Order Flow donne la direction, confirmations = ${confirmations}, contradictions = ${contradictions}, risque acceptable`,
    source: "Robot (Order Flow + confirmations)",
    paire: paireMarche
  };
};

module.exports = { evaluerOpportuniteRobotFinal };
