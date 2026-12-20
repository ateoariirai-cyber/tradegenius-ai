"use client";
export const dynamic = "force-dynamic";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export default function Dashboard() {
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
      console.error("Erreur de lecture :", e);
    }
  }

  if (!user) return <div style={{padding:40,color:'#fff',background:'#050a12',minHeight:'100vh'}}>Chargement...</div>;

  return (
    <div style={{minHeight:'100vh',background:'#050a12',color:'#fff',padding:'20px'}}>
      <h1 style={{color:'#00ffff'}}>TRADEGENIUS — Tableau de bord</h1>
      
      {erreur && (
        <div style={{background:'rgba(255,68,68,0.2)',border:'1px solid #ff4444',padding:'15px',borderRadius:'8px',margin:'20px 0'}}>
          ⚠️ <strong>Erreur détectée :</strong> {erreur}
          <p style={{fontSize:'12px',marginTop:'8px'}}>Dis-moi ce message, et on corrige ensemble !</p>
        </div>
      )}

      <h2 style={{fontSize:'16px',marginTop:'30px',color:'#22ff66'}}>Derniers signaux</h2>
      
      {signaux.length === 0 ? (
        <p style={{color:'#888'}}>Aucun signal pour l'instant</p>
      ) : (
        <pre style={{background:'rgba(0,0,0,0.3)',padding:'15px',borderRadius:'6px',fontSize:'12px'}}>
          {JSON.stringify(signaux, null, 2)}
        </pre>
      )}
    </div>
  );
}
