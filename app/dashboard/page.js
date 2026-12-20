"use client";
export const dynamic = "force-dynamic";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../supabase";

const WITHDRAW_URL = "https://www.xm.com";
const DEVISE = "€";
const fmt = n => `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${DEVISE}`;

// 📊 Composant Graphique simplifié
function ChartCard({ titre, type = "line", hauteur = "140px", couleur = "#00ffff" }) {
  return (
    <div className="chart-card">
      <p className="chart-title">{titre}</p>
      <div className="chart-placeholder" style={{ height: hauteur }}>
        <div className={`chart-demo ${type}`} style={{ color: couleur }}></div>
      </div>
    </div>
  );
}

// 📋 Données des agents
const AGENTS = [
  { id: "0", nom: "Risk Guardian", statut: "online", desc: "Sécurité & Veto" },
  { id: "0.5", nom: "Data Engine", statut: "online", desc: "Données temps réel" },
  { id: "1", nom: "News Intelligence", statut: "idle", desc: "Annonces éco" },
  { id: "2", nom: "Liquidity Hunter", statut: "online", desc: "Balayages" },
  { id: "3", nom: "Volume Sniper", statut: "busy", desc: "Profil & absorption" },
  { id: "4", nom: "Market Intel", statut: "online", desc: "Structure & tendance" },
  { id: "5", nom: "Order Flow", statut: "idle", desc: "Deltas & exécutions" },
  { id: "6", nom: "CVD Divergence", statut: "idle", desc: "Divergence volume" },
  { id: "7", nom: "Retest M1", statut: "idle", desc: "Confirmation M1" },
];

export default function FuturisticDashboard() {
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

  if (!user) return <div className="futur-wrap" style={{padding:40,color:'#00ffff'}}>Initialisation du système...</div>;

  const actuel = soldes[0]?.balance;

  return (
    <div className="futur-wrap">
      <style>{styleFuturiste}</style>
      
      {/* 🔝 EN-TÊTE */}
      <header className="futur-header">
        <div className="header-left">
          <h1 className="logo">TRADEGENIUS <span>AI</span></h1>
          <span className="status-system">SYSTÈME EN LIGNE</span>
        </div>
        <div className="header-center">
          <div className="price-ticker">
            <span className="pair">XAUUSD</span>
            <span className="price">4148.50</span>
            <span className="change up">+0.32%</span>
          </div>
          <div className="price-ticker">
            <span className="pair">BTCUSD</span>
            <span className="price">102,450.00</span>
            <span className="change down">-0.15%</span>
          </div>
        </div>
        <div className="header-right">
          <span className="time-live">{new Date().toLocaleTimeString("fr-FR")}</span>
          <button onClick={quitter} className="btn-exit">Déconnexion</button>
        </div>
      </header>

      <div className="futur-grid">
        
        {/* 📌 COLONNE GAUCHE — AGENTS & INFOS SYSTÈME */}
        <aside className="side-left">
          <div className="panel-glow">
            <h3 className="panel-title">🤖 AGENTS ACTIFS</h3>
            <div className="agents-list">
              {AGENTS.map(agent => (
                <div key={agent.id} className={`agent-item ${agent.statut}`}>
                  <span className="agent-id">{agent.id}</span>
                  <div className="agent-info">
                    <p className="agent-name">{agent.nom}</p>
                    <p className="agent-desc">{agent.desc}</p>
                  </div>
                  <span className={`agent-dot ${agent.statut}`}></span>
                </div>
              ))}
            </div>
          </div>

          <div className="panel-glow">
            <h3 className="panel-title">💳 COMPTE</h3>
            <p className="solde-grand">{actuel ? fmt(actuel) : "—"}</p>
            <form onSubmit={enregistrerSolde} className="mini-form">
              <input type="number" step="0.01" placeholder="Nouveau solde" 
                value={solde} onChange={e => setSolde(e.target.value)} />
              <button type="submit">✓</button>
            </form>
            <a href={WITHDRAW_URL} target="_blank" rel="noreferrer" className="btn-block">
              Demander un retrait
            </a>
            <form onSubmit={enregistrerRetrait} className="mini-form" style={{marginTop:10}}>
              <input type="number" step="0.01" placeholder="Montant retiré" 
                value={montant} onChange={e => setMontant(e.target.value)} />
              <button type="submit">✓</button>
            </form>
          </div>

          <div className="panel-glow">
            <h3 className="panel-title">📊 DERNIERS SIGNAUX</h3>
            {signaux.length === 0 ? (
              <p className="text-muted">Aucun signal</p>
            ) : signaux.map(s => (
              <div key={s.id} className="signal-mini">
                <b>{s.direction}</b> {s.symbol}
              </div>
            ))}
          </div>
        </aside>

        {/* 📈 COLONNE CENTRALE — GRAPHIQUES PRINCIPAUX */}
        <main className="main-charts">
          <div className="panel-glow full-height">
            <div className="chart-header-bar">
              <h3 className="panel-title">📊 MARCHÉ — XAUUSD / BTCUSD</h3>
              <div className="chart-controls">
                <span className="timeframe active">M15</span>
                <span className="timeframe">H1</span>
                <span className="timeframe">H4</span>
                <span className="timeframe">D1</span>
              </div>
            </div>
            <div className="main-chart-zone">
              <ChartCard titre="PRIX & VOLUME" type="candles" hauteur="260px" couleur="#00ffff" />
            </div>
          </div>

          <div className="grid-duo">
            <div className="panel-glow">
              <ChartCard titre="VOLUME PROFIL" type="area" couleur="#22ff66" />
            </div>
            <div className="panel-glow">
              <ChartCard titre="ORDER FLOW / CVD" type="bar" couleur="#ffcc00" />
            </div>
          </div>

          <div className="grid-trio">
            <div className="panel-glow">
              <ChartCard titre="RSI / MOMENTUM" type="line" couleur="#ff4488" />
            </div>
            <div className="panel-glow">
              <ChartCard titre="LIQUIDITÉS" type="line" couleur="#00aaff" />
            </div>
            <div className="panel-glow">
              <ChartCard titre="TENDANCE" type="area" couleur="#8844ff" />
            </div>
          </div>

          <div className="grid-duo">
            <div className="panel-glow">
              <ChartCard titre="PROFIT / RISQUE" type="bar" couleur="#00ffff" />
            </div>
            <div className="panel-glow">
              <ChartCard titre="HISTORIQUE PERFORMANCE" type="area" couleur="#22ff66" />
            </div>
          </div>
        </main>

        {/* 📌 COLONNE DROITE — CONTRÔLES & ZONES */}
        <aside className="side-right">
          <div className="panel-glow accent-cyan">
            <h3 className="panel-title">📍 ZONES CLÉS</h3>
            <div className="zone-item resistance">
              <span>RÉSISTANCE</span>
              <span className="price-val">4150.00</span>
            </div>
            <div className="zone-item support">
              <span>SUPPORT</span>
              <span className="price-val">4140.00</span>
            </div>
            <div className="zone-item entry">
              <span>POINT SNIPER</span>
              <span className="price-val">4145.50</span>
            </div>
          </div>

          <div className="panel-glow">
            <h3 className="panel-title">🎮 CONTRÔLES</h3>
            <button onClick={lancerAnalyseComplete} disabled={loading} 
              className={`btn-main ${loading ? 'loading' : ''}`}>
              {loading ? '⏳ ANALYSE EN COURS...' : '🔍 LANCER ANALYSE COMPLÈTE'}
            </button>
            <div className="btn-duo">
              <button className="btn-buy">✋ PRENDRE LE TRADE</button>
              <button className="btn-skip">⏳ IGNORER</button>
            </div>
          </div>

          <div className="panel-glow">
            <h3 className="panel-title">💭 DERNIÈRE PENSÉE IA</h3>
            <p className="ia-thought">En attente de lancement de l'analyse...</p>
            <div className="confidence-bar">
              <span>Confiance</span>
              <div className="bar-bg"><div className="bar-fill" style={{width:'0%'}}></div></div>
            </div>
          </div>

          <div className="panel-glow">
            <h3 className="panel-title">⚠️ JOURNAL</h3>
            <div className="log-box">
              <p className="log-line">[SYSTÈME] Prêt — en attente de commande</p>
              <p className="log-line ok">[RISK GUARDIAN] Vérifications OK</p>
              <p className="log-line wait">[DATA] Connexion source établie</p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

// 🎨 STYLE FUTURISTE COMPLET
const styleFuturiste = `
* { box-sizing: border-box; margin: 0; padding: 0; }
.futur-wrap { 
  min-height: 100vh; 
  background: linear-gradient(135deg, #050a12 0%, #0a1525 50%, #051020 100%);
  color: #e6f0f8; 
  font-family: 'Segoe UI', system-ui, sans-serif;
  padding: 16px;
}

/* EN-TÊTE */
.futur-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: rgba(0, 20, 40, 0.7);
  border: 1px solid rgba(0, 255, 255, 0.15);
  border-radius: 12px;
  padding: 14px 20px;
  margin-bottom: 16px;
  box-shadow: 0 0 15px rgba(0, 255, 255, 0.05);
}
.header-left .logo { 
  font-size: 22px; 
  font-weight: 800; 
  color: #fff; 
  letter-spacing: 1px;
}
.header-left .logo span { color: #00ffff; text-shadow: 0 0 8px #00ffff; }
.status-system { 
  font-size: 11px; 
  color: #22ff66; 
  background: rgba(34,255,102,0.1);
  padding: 3px 10px;
  border-radius: 12px;
  margin-left: 12px;
  border: 1px solid rgba(34,255,102,0.2);
}
.header-center { display: flex; gap: 16px; }
.price-ticker {
  display: flex;
  align-items: center;
  gap: 8px;
  background: rgba(0,0,0,0.3);
  padding: 6px 14px;
  border-radius: 8px;
  border: 1px solid rgba(0,255,255,0.1);
}
.price-ticker .pair { font-weight: 600; color: #00ffff; font-size: 13px; }
.price-ticker .price { font-weight: 700; font-size: 15px; }
.change.up { color: #22ff66; font-size: 12px; }
.change.down { color: #ff4444; font-size: 12px; }
.time-live { color: #88aacc; font-size: 13px; font-family: monospace; }
.btn-exit { 
  background: rgba(255,68,68,0.15); 
  color: #ff8888; 
  border: 1px solid rgba(255,68,68,0.3);
  padding: 8px 16px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s;
}
.btn-exit:hover { background: rgba(255,68,68,0.25); }

/* GRILLE PRINCIPALE */
.futur-grid {
  display: grid;
  grid-template-columns: 260px 1fr 280px;
  gap: 16px;
}
.side-left, .side-right { display: flex; flex-direction: column; gap: 16px; }
.main-charts { display: flex; flex-direction: column; gap: 16px; }

/* PANNEAU LUMINEUX */
.panel-glow {
  background: rgba(0, 20, 40, 0.4);
  border: 1px solid rgba(0, 255, 255, 0.12);
  border-radius: 10px;
  padding: 14px;
  box-shadow: inset 0 0 20px rgba(0, 255, 255, 0.02);
  transition: all 0.25s;
}
.panel-glow:hover { border-color: rgba(0, 255, 255, 0.25); box-shadow: inset 0 0 25px rgba(0,255,255,0.04), 0 0 8px rgba(0,255,255,0.05); }
.accent-cyan { border-color: rgba(0, 255, 255, 0.3); box-shadow: 0 0 10px rgba(0,255,255,0.08); }
.panel-title { 
  font-size: 13px; 
  color: #00ffff; 
  margin-bottom: 12px; 
  font-weight: 600;
  letter-spacing: 0.5px;
  display: flex;
  align-items: center;
  gap: 6px;
}

/* AGENTS */
.agents-list { display: flex; flex-direction: column; gap: 8px; }
.agent-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: rgba(0,0,0,0.2);
  border-radius: 6px;
  border-left: 2px solid #333;
}
.agent-item.online { border-left-color: #22ff66; }
.agent-item.busy { border-left-color: #ffcc00; }
.agent-item.idle { border-left-color: #555; opacity: 0.7; }
.agent-id { font-family: monospace; font-size: 11px; color: #667; min-width: 28px; }
.agent-info { flex: 1; }
.agent-name { font-size: 12px; font-weight: 500; }
.agent-desc { font-size: 10px; color: #778; }
.agent-dot { 
  width: 8px; height: 8px; border-radius: 50%; 
  animation: pulse 2s infinite;
}
.agent-dot.online { background: #22ff66; box-shadow: 0 0 6px #22ff66; }
.agent-dot.busy { background: #ffcc00; box-shadow: 0 0 6px #ffcc00; }
.agent-dot.idle { background: #444; animation: none; }
@keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }

/* SOLDE */
.solde-grand { font-size: 26px; font-weight: 800; color: #00ffff; margin: 6px 0 12px; text-shadow: 0 0 6px rgba(0,255,255,0.3); }
.mini-form { display: flex; gap: 6px; }
.mini-form input { 
  flex:1; background: rgba(0,0,0,0.3); border: 1px solid #223; 
  border-radius: 4px; padding: 6px 8px; color: #eef; font-size: 13px;
}
.mini-form button { 
  background: #00ffff; color: #000; border: none; 
