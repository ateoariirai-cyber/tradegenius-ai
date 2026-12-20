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
    <div style={{minHeight:'100vh',background:'#050a12',color:'#00ffff',display:'flex',alignItems:'center',justifyContent:'center'}}>
      Initialisation du système...
    </div>
  );

  return (
    <div style={{minHeight:'100vh',background:'#050a12',color:'#e6f0f8',padding:'24px'}}>
      <h1 style={{color:'#00ffff',marginBottom:'24px'}}>TRADEGENIUS — Tableau de bord</h1>
      
      {erreur && (
        <div style={{background:'rgba(255,68,68,0.15)',border:'1px solid #ff4444',padding:'16px',borderRadius:'8px',marginBottom:'24px'}}>
          <strong>⚠️ Erreur :</strong> {erreur}
        </div>
      )}

      <h2 style={{fontSize:'18px',marginBottom:'12px',color:'#22ff66'}}>Derniers signaux</h2>
      
      {signaux.length === 0 ? (
        <p style={{color:'#777'}}>Aucun signal pour l'instant</p>
      ) : (
        <pre style={{background:'rgba(0,0,0,0.3)',padding:'16px',borderRadius:'6px',fontSize:'12px',overflowX:'auto'}}>
          {JSON.stringify(signaux, null, 2)}
        </pre>
      )}
    </div>
  );
}
