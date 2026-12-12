'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

const AgentsEquipe = {
  orderFlow: {
    nom: 'Order Flow',
    analyser: function(paire) {
      const resultats = [
        {
          conclusion: 'haussière',
          message: 'Balayage de la liquidité basse, forte absorption des vendeurs',
          confiance: 86,
          entree: 2345.20,
          stopLossInitial: 2344.45,
          takeProfit: 2347.30,
          estZoneSniper: true
        },
        {
          conclusion: 'baissière',
          message: 'Balayage de la liquidité haute, forte absorption des acheteurs',
          confiance: 83,
          entree: 2350.75,
          stopLossInitial: 2351.40,
          takeProfit: 2348.60,
          estZoneSniper: true
        },
        {
          conclusion: 'indécis',
          message: 'Marché en consolidation, aucune impulsion claire',
          confiance: 50,
          entree: null,
          stopLossInitial: null,
          takeProfit: null,
          estZoneSniper: false
        }
      ];
      return resultats[Math.floor(Math.random() * resultats.length)];
    },
    reexaminerStructure: function(prixActuel, stopActuel, direction) {
      if (direction === 'haussière') {
        if (prixActuel > stopActuel + 0.50) {
          return {
            nouveauStop: stopActuel + 0.40,
            message: 'Nouveau swing bas formé → Stop remonté'
          };
        }
      }
      if (direction === 'baissière') {
        if (prixActuel < stopActuel - 0.50) {
          return {
            nouveauStop: stopActuel - 0.40,
            message: 'Nouveau swing haut formé → Stop descendu'
          };
        }
      }
      return {
        nouveauStop: stopActuel,
        message: 'Aucune nouvelle structure'
      };
    }
  },

  tendance: {
    nom: 'Analyste Tendance',
    analyser: function(direction) {
      const dAccord = Math.random() > 0.30;
      return {
        dAccord: dAccord,
        message: dAccord ? `Confirme la direction ${direction}` : 'Tendance différente, prudence'
      };
    }
  },

  correlation: {
    nom: 'Gestionnaire Corrélation',
    analyser: function() {
      const dAccord = Math.random() > 0.25;
      return {
        dAccord: dAccord,
        message: dAccord ? 'Pas de divergence XAU/BTC' : 'Divergence détectée'
      };
    }
  },

  statistiques: {
    nom: 'Analyste Statistiques',
    evaluer: function(estSniper) {
      const favorable = estSniper ? Math.random() > 0.15 : Math.random() > 0.45;
      return {
        favorable: favorable,
        message: favorable ? 'Bon taux de succès' : 'Faible probabilité'
      };
    }
  },

  validation: {
    nom: 'Validation Indépendante',
    verifier: function() {
      const valide = Math.random() > 0.18;
      return {
        valide: valide,
        message: valide ? 'Confirmation obtenue' : 'Non confirmé'
      };
    }
  },

  risque: {
    nom: 'Gestionnaire du Risque',
    evaluer: function(entree, stop, capitalTotal) {
      if (!entree || !stop) {
        return { risqueValide: false, message: 'Impossible de calculer' };
      }
      const distanceRisque = Math.abs(entree - stop);
      const risqueSurCapital = (distanceRisque / capitalTotal) * 100;
      const risqueValide = risqueSurCapital < 1;
      return {
        risqueSurCapital: risqueSurCapital.toFixed(2),
        risqueValide: risqueValide,
        message: risqueValide
          ? `✅ Risque = ${risqueSurCapital.toFixed(2)} % (< 1%)`
          : `❌ Risque = ${risqueSurCapital.toFixed(2)} % (> 1%) — REJETÉ`
      };
    }
  },

  decisionFinale: {
    nom: 'Décision Finale',
    decider: function(resultats, evaluationRisque) {
      const orderFlow = resultats.orderFlow;
      if (orderFlow.conclusion === 'indécis') {
        return { decision: '⏸️ PAS DE SIGNAL', justification: 'Order Flow indécis' };
      }
      let confirmations = 0;
      if (resultats.tendance.dAccord) confirmations++;
      if (resultats.correlation.dAccord) confirmations++;
      if (resultats.statistiques.favorable) confirmations++;
      if (resultats.validation.valide) confirmations++;
      if (!evaluationRisque.risqueValide) {
        return { decision: '❌ REJETÉ', justification: 'Risque supérieur à 1%' };
      }
      if (!orderFlow.estZoneSniper) {
        return { decision: '⚠️ PAS SNIPER', justification: 'Entrée pas assez précise' };
      }
      const distanceGain = Math.abs(orderFlow.entree - orderFlow.takeProfit);
      const distanceRisque = Math.abs(orderFlow.entree - orderFlow.stopLossInitial);
      const ratioRG = (distanceGain / distanceRisque).toFixed(2);
      let forceSignal = confirmations >= 3 ? 'FORT' : confirmations >= 2 ? 'MOYEN' : 'FAIBLE';
      return {
        decision: `✅ SNIPER ${orderFlow.conclusion.toUpperCase()}`,
        justification: `${confirmations}/4 confirment, R/G = ${ratioRG}`,
        forceSignal: forceSignal,
        ratioRG: ratioRG
      };
    }
  }
};

const CAPITAL_DEMO = 1000;

export default function AgentsPage() {
  const [analyses, setAnalyses] = useState([]);
  const [chargement, setChargement] = useState(false);
  const [journal, setJournal] = useState([]);
  const [tradeEnCours, setTradeEnCours] = useState(null);

  useEffect(() => {
    const recuperer = async () => {
      const { data, error } = await supabase
        .from('analyses_agents')
        .select('*')
        .order('cree_le', { ascending: false })
        .limit(10);
      if (!error && data) setAnalyses(data);
    };
    recuperer();
  }, []);

  const ajouterAuJournal = (message) => {
    setJournal(prev => [...prev, { texte: message, heure: new Date().toLocaleTimeString() }]);
  };

  const lancerAnalyse = async () => {
    setChargement(true);
    setJournal([]);
    const paireActuelle = 'XAUUSD';
    ajouterAuJournal('🚀 DÉBUT ANALYSE — ' + paireActuelle);

    const resultatOrderFlow = AgentsEquipe.orderFlow.analyser(paireActuelle);
    ajouterAuJournal(`🤖 Order Flow : ${resultatOrderFlow.message}`);

    if (resultatOrderFlow.conclusion === 'indécis') {
      ajouterAuJournal('⏸️ Marché indécis');
      setChargement(false);
      return;
    }

    const resultatTendance = AgentsEquipe.tendance.analyser(resultatOrderFlow.conclusion);
    ajouterAuJournal(`📈 Tendance : ${resultatTendance.message}`);

    const resultatCorrelation = AgentsEquipe.correlation.analyser();
    ajouterAuJournal(`⚖️ Corrélation : ${resultatCorrelation.message}`);

    const resultatStats = AgentsEquipe.statistiques.evaluer(resultatOrderFlow.estZoneSniper);
    ajouterAuJournal(`📊 Statistiques : ${resultatStats.message}`);

    const resultatValidation = AgentsEquipe.validation.verifier();
    ajouterAuJournal(`✅ Validation : ${resultatValidation.message}`);

    ajouterAuJournal('🛡️ Calcul du risque...');
    const resultatRisque = AgentsEquipe.risque.evaluer(
      resultatOrderFlow.entree,
      resultatOrderFlow.stopLossInitial,
      CAPITAL_DEMO
    );
    ajouterAuJournal(`   → ${resultatRisque.message}`);

    const resultatFinal = AgentsEquipe.decisionFinale.decider({
      orderFlow: resultatOrderFlow,
      tendance: resultatTendance,
      correlation: resultatCorrelation,
      statistiques: resultatStats,
      validation: resultatValidation
    }, resultatRisque);

    ajouterAuJournal(`🤖 Décision : ${resultatFinal.decision}`);
    ajouterAuJournal(`📝 ${resultatFinal.justification}`);

    if (resultatFinal.decision.includes('SNIPER')) {
      ajouterAuJournal('🎯 TRADE VALIDÉ !');
      ajouterAuJournal(`   Entrée : ${resultatOrderFlow.entree}`);
      ajouterAuJournal(`   SL : ${resultatOrderFlow.stopLossInitial}`);
      ajouterAuJournal(`   TP : ${resultatOrderFlow.takeProfit}`);

      setTradeEnCours({
        entree: resultatOrderFlow.entree,
        stopActuel: resultatOrderFlow.stopLossInitial,
        tp: resultatOrderFlow.takeProfit,
        direction: resultatOrderFlow.conclusion
      });

      const nouvelleAnalyse = {
        nom_agent: 'Système Sniper + Trailing',
        paire_mar

        
