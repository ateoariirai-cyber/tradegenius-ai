"use client";
export const dynamic = "force-dynamic";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

const WITHDRAW_URL = "https://www.xm.com";
const DEVISE = "€";
const fmt = n => `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${DEVISE}`;

const AGENTS = [
  { id: "0", nom: "Risk Guardian", statut: "online", desc: "Sécurité & Veto" },
  { id: "0.5", nom: "Data Engine", statut: "online", desc: "Données temps réel" },
  { id: "1", nom: "News Intelligence", statut: "idle", desc: "Annonces économiques" },
  { id: "2", nom: "Liquidity Hunter", statut: "online", desc: "Balayages de liquidité" },
  { id: "3", nom: "Volume Sniper", statut: "busy", desc: "Profil & absorption" },
  { id: "4", nom: "Market Intel", statut: "online", desc: "Structure & tendance" },
  { id: "5", nom: "Order Flow", statut: "idle", desc: "Deltas & exécutions" },
  { id: "6", nom: "CVD Divergence", statut: "idle", desc: "Divergence volume" },
  { id: "7", nom: "Retest M1", statut: "idle", desc: "Confirmation M1" },
];

export default function Dashboard() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [solde, setSolde] = useState("");
  const [montant, setMontant] = useState("");
  const [soldes, setSoldes] = useState([]);
  const [retraits, setRetraits] = useState([]);
  const [signaux, setSignaux] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) router.replace("/");
      else { setUser(session.user); chargerDonnees(); }
    });
  }, []);

  async function chargerDonnees() {
    const [sols, rets, sigs] = await Promise.all([
      supabase.from("account_snapshots").select("*").order("created_at", { ascending: false }).limit(1),
      supabase.from("withdrawals").select("*").order("created_at", { ascending: false }).limit(5),
      supabase.from("signals").select("*").order("created_at", { ascending: false }).limit(5),
    ]);
    setSoldes(sols.data || []);
    setRetraits(rets.data || []);
    setSignaux(sigs.data || []);
  }

  async function lancerAnalyseComplete() {
    setLoading(true);
    setTimeout(() => setLoading(false), 2000);
  }

  async function enregistrerSolde(e) {
    e.preventDefault();
    if (!solde) return;
    await supabase.from("account_snapshots").insert({ user_id: user.id, balance: Number(solde) });
    setSolde(""); chargerDonnees();
  }

  async function enregistrerRetrait(e) {
    e.preventDefault();
    if (!montant) return;
    await supabase.from("withdrawals").insert({ user_id: user.id, amount: Number(montant) });
    setMontant(""); chargerDonnees();
  }

  async function quitter() { await supabase.auth.signOut(); router.replace("/"); }

  if (!user) return <div style={{padding:40,color:'#00ffff',background:'#050a12',minHeight:'100vh'}}>Initialisation du système...</div>;

  const actuel = soldes[0]?.balance;

  return (
    <div style={{minHeight:'100vh',background:'linear-gradient(135deg,#050a12,#0a1525,#051020)',color:'#e6f0f8',fontFamily:'system-ui,sans-serif',padding:'16px'}}>
      <header style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:'12px',background:'rgba(0,20,40,0.7)',border:'1px solid rgba(0,255,255,0.15)',borderRadius:'12px',padding:'14px 20px',marginBottom:'16px'}}>
        <div>
          <h1 style={{fontSize:'22px',fontWeight:800,color:'#fff',margin:0}}>TRADEGENIUS <span style={{color:'#00ffff'}}>AI</span></h1>
          <span style={{fontSize:'11px',color:'#22ff66',background:'rgba(34,255,102,0.1)',padding:'3px 10px',borderRadius:'12px',marginLeft:'8px'}}>SYSTÈME EN LIGNE</span>
        </div>
        <div style={{display:'flex',gap:'16px',flexWrap:'wrap'}}>
          <div style={{display:'flex',alignItems:'center',gap:'8px',background:'rgba(0,0,0,0.3)',padding:'6px 14px',borderRadius:'8px',border:'1px solid rgba(0,255,255,0.1)'}}>
            <span style={{color:'#00ffff',fontWeight:600}}>XAUUSD</span>
            <span style={{fontWeight:700}}>4148.50</span>
            <span style={{color:'#22ff66',fontSize:'12px'}}>+0.32%</span>
          </div>
          <div style={{display:'flex',alignItems:'center',gap:'8px',background:'rgba(0,0,0,0.3)',padding:'6px 14px',borderRadius:'8px',border:'1px solid rgba(0,255,255,0.1)'}}>
            <span style={{color:'#00ffff',fontWeight:600}}>BTCUSD</span>
            <span style={{fontWeight:700}}>102,450.00</span>
            <span style={{color:'#ff4444',fontSize:'12px'}}>-0.15%</span>
          </div>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:'12px'}}>
          <span style={{color:'#88aacc',fontSize:'13px',fontFamily:'monospace'}}>{new Date().toLocaleTimeString("fr-FR")}</span>
          <button onClick={quitter} style={{background:'rgba(255,68,68,0.15)',color:'#ff8888',border:'1px solid rgba(255,68,68,0.3)',padding:'8px 16px',borderRadius:'6px',cursor:'pointer'}}>Déconnexion</button>
        </div>
      </header>

      <div style={{display:'grid',gridTemplateColumns:'260px 1fr 280px',gap:'16px'}}>
        
        <aside style={{display:'flex',flexDirection:'column',gap:'16px'}}>
          <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
            <h3 style={{fontSize:'13px',color:'#00ffff',margin:'0 0 12px',fontWeight:600}}>🤖 AGENTS ACTIFS</h3>
            <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
              {AGENTS.map(agent => (
                <div key={agent.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'8px 10px',background:'rgba(0,0,0,0.2)',borderRadius:'6px',borderLeft:`2px solid ${agent.statut==='online'?'#22ff66':agent.statut==='busy'?'#ffcc00':'#444'}`}}>
                  <span style={{fontFamily:'monospace',fontSize:'11px',color:'#667',minWidth:'28px'}}>{agent.id}</span>
                  <div style={{flex:1}}>
                    <p style={{fontSize:'12px',fontWeight:500,margin:0}}>{agent.nom}</p>
                    <p style={{fontSize:'10px',color:'#778',margin:0}}>{agent.desc}</p>
                  </div>
                  <span style={{width:'8px',height:'8px',borderRadius:'50%',background:agent.statut==='online'?'#22ff66':agent.statut==='busy'?'#ffcc00':'#444',boxShadow:agent.statut!=='idle'?`0 0 6px ${agent.statut==='online'?'#22ff66':'#ffcc00'}`:'none'}}></span>
                </div>
              ))}
            </div>
          </div>

          <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
            <h3 style={{fontSize:'13px',color:'#00ffff',margin:'0 0 12px',fontWeight:600}}>💳 COMPTE</h3>
            <p style={{fontSize:'26px',fontWeight:800,color:'#00ffff',margin:'6px 0 12px'}}>{actuel ? fmt(actuel) : "—"}</p>
            <form onSubmit={enregistrerSolde} style={{display:'flex',gap:'6px',margin:'10px 0'}}>
              <input type="number" step="0.01" placeholder="Nouveau solde" value={solde} onChange={e => setSolde(e.target.value)} style={{flex:1,background:'rgba(0,0,0,0.3)',border:'1px solid #223',borderRadius:'4px',padding:'6px 8px',color:'#eef'}} />
              <button type="submit" style={{background:'#00ffff',color:'#000',border:'none',borderRadius:'4px',padding:'6px 10px',cursor:'pointer',fontWeight:'bold'}}>✓</button>
            </form>
            <a href={WITHDRAW_URL} target="_blank" rel="noreferrer" style={{display:'block',textAlign:'center',background:'#3fc3a8',color:'#050f19',fontWeight:'bold',padding:'10px',borderRadius:'6px',textDecoration:'none',margin:'10px 0'}}>Demander un retrait</a>
            <form onSubmit={enregistrerRetrait} style={{display:'flex',gap:'6px',margin:'10px 0'}}>
              <input type="number" step="0.01" placeholder="Montant retiré" value={montant} onChange={e => setMontant(e.target.value)} style={{flex:1,background:'rgba(0,0,0,0.3)',border:'1px solid #223',borderRadius:'4px',padding:'6px 8px',color:'#eef'}} />
              <button type="submit" style={{background:'#00ffff',color:'#000',border:'none',borderRadius:'4px',padding:'6px 10px',cursor:'pointer',fontWeight:'bold'}}>✓</button>
            </form>
          </div>

          <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
            <h3 style={{fontSize:'13px',color:'#00ffff',margin:'0 0 12px',fontWeight:600}}>📊 DERNIERS SIGNAUX</h3>
            {signaux.length === 0 ? <p style={{color:'#778',fontSize:'14px'}}>Aucun signal</p> : signaux.map(s => (
              <div key={s.id} style={{padding:'6px 0',borderBottom:'1px solid #223'}}>
                <b>{s.direction}</b> {s.symbol}
              </div>
            ))}
          </div>
        </aside>

        <main style={{display:'flex',flexDirection:'column',gap:'16px'}}>
          <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px',minHeight:'300px'}}>
            <h3 style={{fontSize:'13px',color:'#00ffff',margin:'0 0 12px',fontWeight:600}}>📊 MARCHÉ — XAUUSD / BTCUSD</h3>
            <div style={{height:'260px',background:'rgba(0,0,0,0.2)',borderRadius:'6px',display:'flex',alignItems:'center',justifyContent:'center',color:'#555'}}>
              Zone graphique TradingView
            </div>
          </div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'16px'}}>
            <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
              <p style={{fontSize:'12px',color:'#22ff66',margin:'0 0 8px'}}>VOLUME PROFIL</p>
              <div style={{height:'100px',background:'rgba(0,0,0,0.2)',borderRadius:'4px'}}></div>
            </div>
            <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
              <p style={{fontSize:'12px',color:'#ffcc00',margin:'0 0 8px'}}>ORDER FLOW / CVD</p>
              <div style={{height:'100px',background:'rgba(0,0,0,0.2)',borderRadius:'4px'}}></div>
            </div>
          </div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'16px'}}>
            <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
              <p style={{fontSize:'12px',color:'#ff4488',margin:'0 0 8px'}}>RSI / MOMENTUM</p>
              <div style={{height:'80px',background:'rgba(0,0,0,0.2)',borderRadius:'4px'}}></div>
            </div>
            <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
              <p style={{fontSize:'12px',color:'#00aaff',margin:'0 0 8px'}}>LIQUIDITÉS</p>
              <div style={{height:'80px',background:'rgba(0,0,0,0.2)',borderRadius:'4px'}}></div>
            </div>
            <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
              <p style={{fontSize:'12px',color:'#8844ff',margin:'0 0 8px'}}>TENDANCE</p>
              <div style={{height:'80px',background:'rgba(0,0,0,0.2)',borderRadius:'4px'}}></div>
            </div>
          </div>
        </main>

        <aside style={{display:'flex',flexDirection:'column',gap:'16px'}}>
          <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.3)',borderRadius:'10px',padding:'14px',boxShadow:'0 0 10px rgba(0,255,255,0.08)'}}>
            <h3 style={{fontSize:'13px',color:'#00ffff',margin:'0 0 12px',fontWeight:600}}>📍 ZONES CLÉS</h3>
            <div style={{display:'flex',justifyContent:'space-between',padding:'6px 0',borderBottom:'1px solid #223'}}>
              <span>RÉSISTANCE</span>
              <span style={{color:'#ff4444',fontWeight:600}}>4150.00</span>
            </div>
            <div style={{display:'flex',justifyContent:'space-between',padding:'6px 0',borderBottom:'1px solid #223'}}>
              <span>SUPPORT</span>
              <span style={{color:'#22ff66',fontWeight:600}}>4140.00</span>
            </div>
            <div style={{display:'flex',justifyContent:'space-between',padding:'6px 0'}}>
              <span>POINT SNIPER</span>
              <span style={{color:'#00ffff',fontWeight:600}}>4145.50</span>
            </div>
          </div>

          <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
            <h3 style={{fontSize:'13px',color:'#00ffff',margin:'0 0 12px',fontWeight:600}}>🎮 CONTRÔLES</h3>
            <button onClick={lancerAnalyseComplete} disabled={loading} style={{width:'100%',background:'#00ffff',color:'#000',border:'none',borderRadius:'6px',padding:'12px',fontWeight:'bold',cursor:'pointer',marginBottom:'10px',opacity:loading?0.7:1}}>
              {loading ? '⏳ ANALYSE EN COURS...' : '🔍 LANCER ANALYSE COMPLÈTE'}
            </button>
            <div style={{display:'flex',gap:'8px'}}>
              <button style={{flex:1,background:'#22ff66',color:'#000',border:'none',borderRadius:'6px',padding:'10px',fontWeight:'bold',cursor:'pointer'}}>✋ PRENDRE</button>
              <button style={{flex:1,background:'#ff4444',color:'#fff',border:'none',borderRadius:'6px',padding:'10px',fontWeight:'bold',cursor:'pointer'}}>⏳ IGNORER</button>
            </div>
          </div>

          <div style={{background:'rgba(0,20,40,0.4)',border:'1px solid rgba(0,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
            <h3 style={{fontSize:'13px',color:'#00ffff',margin:'0 0 12px',fontWeight:600}}>💭 DERNIÈRE PENSÉE IA</h3>
            <p style={{fontSize:'13px',color:'#b0d0e0',fontStyle:'italic',margin:'0 0 10px'}}>En attente de lancement de l'analyse...</p>
            <div>
              <span style={{fontSize:'12px
