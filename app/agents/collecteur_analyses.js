// collecteur_analyses.js
const { analyserOrderFlow } = require('./agent_orderflow_approfondi');

const recupererToutesAnalyses = (donneesMarche) => {
  const listeAnalyses = [];
  listeAnalyses.push( analyserOrderFlow(donneesMarche) );
  return listeAnalyses;
};

module.exports = { recupererToutesAnalyses };
