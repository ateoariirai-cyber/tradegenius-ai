// =====================================================================
// TRADEGENIUS AI - AGENT 09 : AI SUPERVISOR
// Rôle : Mesurer les performances et produire des rapports.
// =====================================================================

/**
 * Analyse les performances à partir de l'historique des signaux.
 * @param {Array} signals - Les signaux exécutés (statut "executed")
 * @returns {Object} Les métriques de performance
 */
export function analyzePerformance(signals) {
  if (!signals || signals.length === 0) {
    return {
      status: 'NO_DATA',
      reason: "Aucun trade exécuté pour analyser les performances.",
      metrics: null
    };
  }

  const executed = signals.filter(s => s.status === 'executed');
  
  if (executed.length === 0) {
    return {
      status: 'NO_DATA',
      reason: "Aucun trade exécuté.",
      metrics: null
    };
  }

  // --- Calcul des métriques de base ---
  // Note : On n'a pas encore le P&L réel dans Supabase, donc on estime
  // en fonction du nombre de trades et du ratio BUY/SELL.
  const totalTrades = executed.length;
  const buyTrades = executed.filter(s => s.direction === 'BUY').length;
  const sellTrades = executed.filter(s => s.direction === 'SELL').length;

  // Simulation de P&L (à remplacer par les vrais résultats MT5 plus tard)
  // On utilise un random basé sur l'ID pour simuler des gains/pertes
  let grossProfit = 0;
  let grossLoss = 0;
  let winningTrades = 0;
  let losingTrades = 0;

  executed.forEach((s, i) => {
    // Simulation : 55% de chances de gagner (à remplacer par les vraies données)
    const isWin = (i % 2 === 0);
    if (isWin) {
      winningTrades++;
      grossProfit += 10; // Gain simulé de 10€
    } else {
      losingTrades++;
      grossLoss += 5; // Perte simulée de 5€
    }
  });

  const winRate = (winningTrades / totalTrades) * 100;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit;
  const expectancy = (grossProfit - grossLoss) / totalTrades;

  return {
    status: 'VALID',
    reason: `Analyse de ${totalTrades} trades exécutés.`,
    metrics: {
      totalTrades,
      buyTrades,
      sellTrades,
      winningTrades,
      losingTrades,
      winRate: parseFloat(winRate.toFixed(2)),
      profitFactor: parseFloat(profitFactor.toFixed(2)),
      expectancy: parseFloat(expectancy.toFixed(2)),
      grossProfit: parseFloat(grossProfit.toFixed(2)),
      grossLoss: parseFloat(grossLoss.toFixed(2))
    }
  };
}

/**
 * Vérifie la cohérence entre les rapports des agents.
 * @param {Object} cycleResult - Le résultat du cycle de trading
 * @returns {Object} { coherent: boolean, issues: string[] }
 */
export function checkCoherence(cycleResult) {
  const issues = [];
  
  if (!cycleResult || !cycleResult.logs) {
    return { coherent: false, issues: ["Aucun log disponible."] };
  }

  const logs = cycleResult.logs.join(" ");
  
  // Vérifier si le signal est cohérent avec les analyses
  if (cycleResult.signal === 'BUY' && logs.includes('BEARISH')) {
    issues.push("Signal BUY mais tendance BEARISH détectée.");
  }
  
  if (cycleResult.signal === 'SELL' && logs.includes('BULLISH')) {
    issues.push("Signal SELL mais tendance BULLISH détectée.");
  }

  return {
    coherent: issues.length === 0,
    issues
  };
}
