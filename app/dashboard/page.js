"use client";
export const dynamic = "force-dynamic";

import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

export default function DashboardPage() {
  const [user, setUser] = useState(null);
  const [signaux, setSignaux] = useState([]);
  const [erreur, setErreur] = useState(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user || null);
      if (session?.user) chargerDonnees();
    });
  }, []);

  async function chargerDonnees() {
    try {
      const { data, error } = await supabase
        .from("signaux")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(10);
      
      if (error) throw error;
      setSignaux(data || []);
    } catch (e) {
      setErreur(e.message);
      console.error("Erreur :", e);
    }
  }

  if (!user) return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #050a12 0%, #0f1729 100%)',
      color: '#00ffff',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'system-ui, sans-serif'
    }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: '24px', marginBottom: '12px' }}>⚡</div>
        <div>Initialisation de TRADEGENIUS.AI...</div>
      </div>
    </div>
  );

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #050a12 0%, #0a1628 50%, #0f1729 100%)',
      color: '#e6f0f8',
      fontFamily: 'system-ui, sans-serif',
      padding: '24px'
    }}>
      {/* En-tête */}
      <header style={{
        borderBottom: '1px solid rgba(0, 255, 255, 0.15)',
        paddingBottom: '20px',
        marginBottom: '24px'
      }}>
        <h1 style={{
          color: '#00ffff',
          fontSize: '28px',
          fontWeight: 600,
          margin: 0,
          letterSpacing: '1px'
        }}>
          TRADEGENIUS.AI — Tableau de bord IA
        </h1>
        <p style={{
          color: '#6b8a9c',
          marginTop: '6px',
          fontSize: '14px'
        }}>
          Surveillance intelligente • Marchés XAUUSD / BTCUSD
        </p>
      </header>

      {/* Message d'erreur s'il y en a un */}
      {erreur && (
        <div style={{
          background: 'rgba(255, 68, 68, 0.08)',
          border: '1px solid rgba(255, 68, 68, 0.3)',
          padding: '14px 18px',
          borderRadius: '8px',
          marginBottom: '24px',
          color: '#ff7777'
        }}>
          <strong>⚠️ Erreur de connexion :</strong> {erreur}
        </div>
      )}

      {/* Contenu principal */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '24px' }}>
        {/* Section Signaux */}
        <div style={{
          background: 'rgba(0, 40, 70, 0.15)',
          border: '1px solid rgba(0, 255, 255, 0.1)',
          borderRadius: '12px',
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0, 100, 150, 0.05)'
        }}>
          <h2 style={{
            fontSize: '18px',
            marginBottom: '18px',
            color: '#22ff66',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <span>📡</span> Derniers signaux générés
          </h2>
          
          {signaux.length === 0 ? (
            <div style={{
              textAlign: 'center',
              padding: '40px 20px',
              color: '#5a7a8c'
            }}>
              <div style={{ fontSize: '32px', marginBottom: '12px' }}>📭</div>
              <p>Aucun signal pour l'instant</p>
              <p style={{ fontSize: '13px', marginTop: '4px' }}>
                Les signaux apparaîtront ici une fois générés par les agents
              </p>
            </div>
          ) : (
            <pre style={{
              background: 'rgba(0, 0, 0, 0.25)',
              padding: '18px',
              borderRadius: '8px',
              fontSize: '13px',
              overflowX: 'auto',
              color: '#b8e8f0',
              maxHeight: '400px',
              overflowY: 'auto'
            }}>
              {JSON.stringify(signaux, null, 2)}
            </pre>
          )}
        </div>

        {/* Infos système */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '16px'
        }}>
          <div style={{
            background: 'rgba(0, 80, 120, 0.1)',
            border: '1px solid rgba(0, 200, 255, 0.15)',
            borderRadius: '10px',
            padding: '16px'
          }}>
            <div style={{ fontSize: '13px', color: '#6b9aac', marginBottom: '6px' }}>Statut système</div>
            <div style={{ fontSize: '18px', color: '#22ff66', fontWeight: 500 }}>✅ En ligne</div>
          </div>
          <div style={{
            background: 'rgba(0, 80, 120, 0.1)',
            border: '1px solid rgba(0, 200, 255, 0.15)',
            borderRadius: '10px',
            padding: '16px'
          }}>
            <div style={{ fontSize: '13px', color: '#6b9aac', marginBottom: '6px' }}>Signaux visibles</div>
            <div style={{ fontSize: '18px', color: '#00ffff', fontWeight: 500 }}>{signaux.length}</div>
          </div>
          <div style={{
            background: 'rgba(0, 80, 120, 0.1)',
            border: '1px solid rgba(0, 200, 255, 0.15)',
            borderRadius: '10px',
            padding: '16px'
          }}>
            <div style={{ fontSize: '13px', color: '#6b9aac', marginBottom: '6px' }}>Connecté en tant que</div>
            <div style={{ fontSize: '15px', color: '#ffffff', fontWeight: 500 }}>
              {user?.email?.split('@')[0] || 'Utilisateur'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
