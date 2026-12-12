'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export default function AgentsPage() {
  const [analyses, setAnalyses] = useState([]);

  useEffect(() => {
    const recupererAnalyses = async () => {
      const { data, error } = await supabase
        .from('analyses_agents')
        .select('*')
        .order('cree_le', { ascending: false })
        .limit(10);
      
      if (error) {
        console.error('Erreur :', error);
      } else {
        setAnalyses(data);
      }
    };

    recupererAnalyses();
  }, []);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#0f172a', color: 'white', padding: '2rem' }}>
      <div style={{ maxWidth: '800px', margin: '0 auto' }}>
        <h1 style={{ fontSize: '2rem', fontWeight: 'bold', marginBottom: '0.5rem' }}>
          🤖 Order Flow — Surveillance
        </h1>
        <p style={{ color: '#94a3b8', marginBottom: '2rem' }}>XAUUSD • BTCUSD</p>
        
        <div style={{ backgroundColor: '#1e293b', borderRadius: '0.75rem', padding: '1.5rem' }}>
          <h2 style={{ fontSize: '1.25rem', fontWeight: '600', marginBottom: '1rem' }}>
            📊 Dernières analyses
          </h2>
          
          {analyses.length === 0 ? (
            <p style={{ color: '#94a3b8' }}>En attente de la première analyse...</p>
          ) : (
            analyses.map((a, i) => (
              <div key={i} style={{ borderBottom: '1px solid #334155', padding: '1rem 0' }}>
                <strong>{a.paire_marche}</strong> — {a.conclusion}
                <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginTop: '0.5rem' }}>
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

  
