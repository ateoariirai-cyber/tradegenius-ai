'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export default function AgentsPage() {
  const [analyses, setAnalyses] = useState([]);
  const [chargement, setChargement] = useState(false);
  const [journal, setJournal] = useState([]);

  useEffect(() => {
    recupererAnalyses();
  }, []);

  const recupererAnalyses = async () => {
    const { data, error } = await supabase
      .from('analyses_agents')
      .select('*')
      .order('cree_le', { ascending: false })
      .limit(10);
    
    if (!error && data) {
      setAnalyses(data);
    }
  };

  const ajouterAuJournal = (message) => {
    setJournal(prev => [...prev, { texte: message, heure: new Date().toLocaleTimeString() }]);
  };

  const lancerAnalyse = async () => {
    setChargement(true);
    setJournal([]);
    const paire = 'XAUUSD';
    
    ajouterAuJournal('🚀 Début de l\'analyse pour ' + paire);

    const orderFlowResultat = {
      conclusion: 'haussière',
      message: 'Balayage de liquidité basse détecté',
      entree: 2345.20,
      stopLoss: 2344.45,
      takeProfit: 2347.30
    };

    ajouterAuJournal('🤖 Order Flow : ' + orderFlowResultat.message);
    ajouterAuJournal('🎯 Entrée : ' + orderFlowResultat.entree);
    ajouterAuJournal('🛡️ Stop-Loss : ' + orderFlowResultat.stopLoss);
    ajouterAuJournal('🏁 Take-Profit : ' + orderFlowResultat.takeProfit);

    const nouvelleAnalyse = {
      nom_agent: 'Order Flow',
      paire_marche: paire,
      conclusion: orderFlowResultat.conclusion,
      message: orderFlowResultat.message,
      cree_le: new Date().toISOString()
    };

    const { error } = await supabase.from('analyses_agents').insert([nouvelleAnalyse]);
    if (!error) {
      await recupererAnalyses();
      ajouterAuJournal('✅ Analyse sauvegardée dans Supabase');
    } else {
      ajouterAuJournal('❌ Erreur de sauvegarde');
    }

    setChargement(false);
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#0f172a', color: 'white', padding: '1.5rem' }}>
      <div style={{ maxWidth: '900px', margin: '0 auto' }}>
        <h1 style={{ fontSize: '1.75rem', fontWeight: 'bold', marginBottom: '0.5rem' }}>
          🤖 TradeGenius AI — Agents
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
            marginBottom: '1.5rem',
            width: '100%'
          }}
        >
          {chargement ? '🤖 Analyse en cours...' : '🚀 Lancer l\'analyse'}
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
        
        <div style={{ backgroundColor: '#1e293b', borderRadius: '0.75rem', padding: '1.25rem' }}>
          <h2 style={{ fontSize: '1.1rem', fontWeight: '600', marginBottom: '1rem' }}>
            📊 Historique des analyses
          </h2>
          
          {analyses.length === 0 ? (
            <p style={{ color: '#64748b' }}>En attente de la première analyse...</p>
          ) : (
            analyses.map((a, i) => (
              <div key={i} style={{ borderBottom: '1px solid #334155', padding: '0.875rem 0' }}>
                <span style={{ fontWeight: '600' }}>{a.paire_marche}</span>
                <p style={{ color: '#94a3b8', fontSize: '0.85rem', marginTop: '0.5rem' }}>
                  {a.message}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

