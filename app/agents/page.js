'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

// 🧠 L'ÉQUIPE DES 7 AGENTS — AVEC SNIPER, SL, TP ET TRAILING STOP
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

    // 📈 NOUVELLE FONCTION : RÉEXAMINER LA STRUCTURE POUR LE TRAILING STOP
    reexaminerStructure: function(prixActuel, stopActuel, direction) {
      if (direction === 'haussière') {
        if (prixActuel > stopActuel + 0.50) {
          return {
            nouveauStop: stopActuel + 0.40,
            message: 'Nouveau swing bas formé → Stop remonté (Trailing Stop activé)'
          };
        }
      }
      if (direction === 'baissière') {
        if (prixActuel < stopActuel - 0.50) {
          return {
            nouveauStop: stopActuel - 0.40,
            message: 'Nouveau swing haut formé → Stop descendu (Trailing Stop activé)'
          };
        }
      }
      return {
        nouveauStop: stopActuel,
        message: 'Aucune nouvelle structure, le stop reste pour l\'instant'
      };
    }
  },

  tendance: {
    nom: 'Analyste Tendance',
    analyser: function(direction) {
      const dAccord = Math.random() > 0.30;
      return {
        dAccord,
        message: dAccord ? `Confirme la direction ${direction}` : 'Tendance générale différente, prudence'
      };
    }
  },

  correlation: {
    nom: 'Gestionnaire Corrélation',
    analyser: function() {
      const dAccord = Math.random() > 0.25;
      return {
        dAccord,
        message: dAccord ? 'Pas de divergence XAU / BTC' : 'Divergence détectée'
      };
    }
  },

  statistiques: {
    nom: 'Analyste Statistiques',
    evaluer: function(estSniper) {
      const favorable = estSniper ? Math.random() > 0.15 : Math.random() > 0.45;
      return {
        favorable,
        message: favorable ? 'Bon taux de succès historique' : 'Faible probabilité'
      };
    }
  },

  validation: {
    nom: 'Validation Indépendante',
    verifier: function() {
      const valide = Math.random() > 0.18;
      return {
        valide,
        message: valide ? 'Lecture indépendante confirmée' : 'Non confirmé'
      };
    }
  },

  risque: {
    nom: 'Gestionnaire du Risque',
    evaluer: function(entree, stop, capitalTotal) {
      if (!entree || !stop) {
        return {
          risqueValide: false,
          message: 'Impossible de calculer le risque'
        };
      }

      const distanceRisque = Math.abs(entree - stop);
      const risqueSurCapital = (distanceRisque / capitalTotal) * 100;
      const risqueValide = risqueSurCapital < 1;

      return {
        risqueSurCapital: risqueSurCapital.toFixed(2),
        risqueValide,
        message: risqueValide
          ? `✅ Risque = ${risqueSurCapital.toFixed(2)} % (< 1 %)`
          : `❌ Risque = ${risqueSurCapital.toFixed(2)} % (> 1 %) — REJETÉ`
      };
    }
  },

  decisionFinale: {
    nom: 'Décision Finale',
    decider: function(resultats, evaluationRisque) {
      const orderFlow = resultats.orderFlow;

      if (orderFlow.conclusion === 'indécis') {
        return {
          decision: '⏸️ PAS DE SIGNAL',
          justification: 'Order Flow est indécis'
        };
      }

      let confirmations = 0;
      if (resultats.tendance.dAccord) confirmations++;
      if (resultats.correlation.dAccord) confirmations++;
      if (resultats.statistiques.favorable) confirmations++;
      if (resultats.validation.valide) confirmations++;

      if (!evaluationRisque.risqueValide) {
        return {
          decision: '❌ REJETÉ PAR LE RISQUE',
          justification: 'Le risque dépasse 1 %, même si la configuration est belle'
        };
      }

      if (!orderFlow.estZoneSniper) {
        return {
          decision: '⚠️ ZONE NON SNIPER',
          justification: 'Configuration valide mais entrée pas assez précise'
        };
      }

      const distanceGain = Math.abs(orderFlow.entree - orderFlow.takeProfit);
      const distanceRisque = Math.abs(orderFlow.entree - orderFlow.stopLossInitial);
      const ratioRG = (distanceGain / distanceRisque).toFixed(2);

      let forceSignal;
      if (confirmations >= 3) forceSignal = 'FORT';
      else if (confirmations >= 2) forceSignal = 'MOYEN';
      else forceSignal = 'FAIBLE';

      return {
        decision: `✅ SNIPER ${orderFlow.conclusion.toUpperCase()}`,
        justification: `${confirmations}/4 agents confirment, ratio R/G = ${ratioRG}`,
        forceSignal,
        ratioRG
      };
    }
  }
};

export default function AgentsPage() {
  const [analyses, setAnalyses] = useState([]);
  const [chargement, setChargement] = useState(false);
  const [journal, setJournal] = useState([]);
  const [tradeEnCours, setTradeEnCours] = useState(null);

  const CAPITAL_DEMO = 1000;

  useEffect(() => {
    recupererAnalyses();
  }, []);

  const recupererAnalyses = async () => {
    const { data, error } = await supabase
      .from('analyses_agents')
      .select('*')
      .order('cree_le', { ascending: false })
      .limit(10);
    
    if (!error && data) setAnalyses(data);
  };

  const ajouterAuJournal = (message) => {
    setJournal(prev => [...prev, { texte: message, heure: new Date().toLocaleTimeString() }]);
  };

  const lancerAnalyse = async () => {
    setChargement(true);
    setJournal([]);
    const paireActuelle = 'XAUUSD';
    
    ajouterAuJournal('🚀 DÉBUT DE L\'ANALYSE — ' + paireActuelle);
    
    const resultatOrderFlow = AgentsEquipe.orderFlow.analyser(paireActuelle);
    ajouterAuJournal(`🤖 Order Flow : ${resultatOrderFlow.message}`);

    if (resultatOrderFlow.conclusion === 'indécis') {
      ajouterAuJournal('⏸️ Marché indécis, on attend');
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
    ajouterAuJournal(`✅ Validation Indépendante : ${resultatValidation.message}`);

    ajouterAuJournal('🛡️ Gestion du Risque calcule le risque initial...');
    const resultatRisque = AgentsEquipe.risque.evaluer(resultatOrderFlow.entree, resultatOrderFlow.stopLossInitial, CAPITAL_DEMO);
    ajouterAuJournal(`   → ${resultatRisque.message}`);

    const resultatFinal = AgentsEquipe.decisionFinale.decider({
      orderFlow: resultatOrderFlow,
      tendance: resultatTendance,
      correlation: resultatCorrelation,
      statistiques: resultatStats,
      validation: resultatValidation
    }, resultatRisque);

    ajouterAuJournal(`🤖 Décision Finale : ${resultatFinal.decision}`);
    ajouterAuJournal(`📝 ${resultatFinal.justification}`);

    if (resultatFinal.decision.includes('SNIPER')) {
      ajouterAuJournal('🎯 TRADE SNIPER VALIDÉ !');
      ajouterAuJournal(`   Entrée : ${resultatOrderFlow.entree}`);
      ajouterAuJournal(`   SL Initial : ${resultatOrderFlow.stopLossInitial}`);
      ajouterAuJournal(`   TP : ${resultatOrderFlow.takeProfit}`);
      ajouterAuJournal('📌 Le Trailing Stop surveillera la structure en temps réel');

      setTradeEnCours({
        entree: resultatOrderFlow.entree,
        stopActuel: resultatOrderFlow.stopLossInitial,
        tp: resultatOrderFlow.takeProfit,
        direction: resultatOrderFlow.conclusion
      });

      const nouvelleAnalyse = {
        nom_agent: 'Équipe complète + Sniper + Trailing',
        paire_marche: paireActuelle,
        conclusion: resultatFinal.decision,
        message: resultatFinal.justification,
        confiance: resultatOrderFlow.confiance,
        cree_le: new Date().toISOString()
      };

      const { error } = await supabase.from('analyses_agents').insert([nouvelleAnalyse]);
      if (!error) await recupererAnalyses();
    } else {
      ajouterAuJournal('⏹️ Aucun trade validé');
      setTradeEnCours(null);
    }

    ajouterAuJournal('✅ TRAITEMENT TERMINÉ');
    setChargement(false);
  };

  const verifierTrailing = () => {
    if (!tradeEnCours) return;
    const prixSimule = tradeEnCours.direction === 'haussière' 
      ? tradeEnCours.entree + 0.60 
      : tradeEnCours.entree - 0.60;

    const resultatTrailing = AgentsEquipe.orderFlow.reexaminerStructure(prixSimule, tradeEnCours.stopActuel, tradeEnCours.direction);
    
    ajouterAuJournal(`📈 Réexamen de la structure : ${resultatTrailing.message}`);

    if (resultatTrailing.nouveauStop !== tradeEnCours.stopActuel) {
      setTradeEnCours(prev => ({ ...prev, stopActuel: resultatTrailing.nouveauStop }));
      ajouterAuJournal(`🛡️ STOP SÉCURISÉ : nouveau SL = ${resultatTrailing.nouveauStop}`);
    }
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#0f172a', color: 'white', padding: '1.5rem' }}>
      <div style={{ maxWidth: '900px', margin: '0 auto' }}>
        <h1 style={{ fontSize: '1.75rem', fontWeight: 'bold', marginBottom: '0.5rem' }}>
          🎯 TradeGenius AI — Sniper, SL, TP & Trailing Stop
        </h1>
        <p style={{ color: '#94a3b8', marginBottom: '1.5rem' }}>XAUUSD • BTCUSD</p>
        
        <button
          onClick={lancerAnalyse}
          disabled={chargement}
          style={{
            backgroundColor: chargement ? '#475569' : '#10b981',
            color: 'white',
            border: 'none',
            padding: '1rem 2rem',
            fontSize: '1.1rem',
            fontWeight: '600',
            borderRadius: '0.5rem',
            cursor: chargement ? 'not-allowed' : 'pointer',
            marginBottom: '1rem',
            width: '100%'
          }}
        >
          {chargement ? '🤖 Analyse en cours...' : '🚀 Lancer l\'Analyse Sniper Complète'}
        </button>

        <button
          onClick={verifierTrailing}
          disabled={!tradeEnCours}
          style={{
            backgroundColor: !tradeEnCours ? '#334155' : '#2563eb',
            color: 'white',
            border: 'none',
            padding: '0.75rem 2rem',
            fontSize: '1rem',
            fontWeight: '600',
            borderRadius: '0.5rem',
            cursor: !tradeEnCours ? 'not-allowed' : 'pointer',
            marginBottom: '1.5rem',
            width: '100%'
          }}
        >
          🔍 Vérifier le Trailing Stop (Réexamen de la structure)
        </button>
        
        <div style={{ backgroundColor: '#1e293b', borderRadius: '0.75rem', padding: '1.25rem', marginBottom: '1.5rem' }}>
          <h2 style={{ fontSize: '1.1rem', fontWeight: '600', marginBottom: '1rem', color: '#6ee7b7' }}>
            📋 Journal de bord
          </h2>
          <div style={{ fontFamily: 'monospace', fontSize: '0.85rem', lineHeight: '1.6', maxHeight: '300px', overflowY: 'auto' }}>
            {journal.length === 0 ? (
              <p style={{ color: '#64748b' }}>Cliquez sur lancer l'analyse...</p>
            ) : (
              journal.map((ligne, i) => (
                <div key={i} style={{ color: '#cbd5e1', marginBottom: '0.25rem' }}>
                  <span style={{ color: '#64748b', fontSize: '0.75rem' }}>[{ligne.heure}]</span> {ligne.texte}
                </div>
              ))
            )}
          </div>
        </div>

        {tradeEnCours && (
          <div style={{ backgroundColor: '#1e3a2f', borderRadius: '0.75rem', padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: '1.1rem', fontWeight: '600', marginBottom: '1rem', color: '#6ee7b7' }}>
              📊 TRADE EN COURS
            </h2>
            <p>🎯 Entrée : <strong>{tradeEnCours.entree}</strong></p>
            <p>🛡️ Stop‑Actuel : <strong>{tradeEnCours.stopActuel}</strong></p>
            <p>🏁 Take‑Profit : <strong>{tradeEnCours.tp}</strong></p>
            <p>📈 Direction : <strong>{tradeEnCours.direction}</strong></p>
          </div>
        )}
        
        <div style={{ backgroundColor: '#1e293b', borderRadius: '0.75rem', padding: '1.25rem' }}>
          <h2 style={{ fontSize: '1.1rem', fontWeight: '600', marginBottom: '1rem' }}>
            📊 Historique des analyses sauvegardées
          </h2>
          
          {analyses.length === 0 ? (
            <p style={{ color: '#64748b' }}>En attente de la première analyse validée...</p>
          ) : (
            analyses.map((a, i) => (
              <div key={i} style={{ borderBottom: '1px solid #334155', padding: '0.875rem 0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span style={{ fontWeight: '600' }}>{a.paire_marche}</span>
                  <span style={{
                    fontSize: '0.8rem',
                    backgroundColor: a.conclusion.includes('✅') ? '#1e3a2f' : '#3b1f1f',
                    color: a.conclusion.includes('✅') ? '#6ee7b7' : '#fca5a5',
                    padding: '0.25rem 0.75rem',
                    borderRadius: '9999px'
                  }}>
                    {a.conclusion}
                  </span>
                </div>
                <p style={{ color: '#94a3b8', fontSize: '0.85rem', marginTop: '0.5rem' }}>
                  {a.message}
                </p>
              </div>
            ))
          )}
        </
