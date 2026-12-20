"use client";
export const dynamic = "force-dynamic";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../supabase";
import { fetchMarketPrice, fetchHistoricalData } from "../../lib/data-engine";
import { calculateAllIndicators } from "../../lib/indicators-engine";
import { orchestrateTradingCycle } from "../../lib/agents-engine";

const WITHDRAW_URL = "https://www.xm.com";
const DEVISE = "€";
const fmt = n => `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${DEVISE}`;

function normaliserBougies(raw) {
const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : Array.isArray(raw?.candles) ? raw.candles : [];
return arr
.map((c) => Array.isArray(c)
? { time: c[0], open: +c[1], high: +c[2], low: +c[3], close: +c[4], volume: Number(c[5]) || 0 }
: { time: c.time ?? c.t, open: +c.open, high: +c.high, low: +c.low, close: +c.close,
volume: Number(c.volume ?? c.v ?? c.tick_volume ?? c.tickVolume) || 0 })
.filter((c) => [c.open, c.high, c.low, c.close].every(Number.isFinite));
}

function Chart({ symbol }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.innerHTML = '<div class="tradingview-widget-container__widget" style="height:100%;width:100%"></div>';
    const s = document.createElement("script");
    s.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
    s.async = true;
    s.innerHTML = JSON.stringify({ autosize: true, symbol, interval: "15", timezone: "Europe/Paris", theme: "dark", locale: "fr", allow_symbol_change: false });
    ref.current.appendChild(s);
  }, [symbol]);
  return <div ref={ref} className="tradingview-widget-container" style={{ height: "100%", width: "100%" }} />;
}

export default function Dashboard() {
const router = useRouter();
const [user, setUser] = useState(null);
const [symbole, setSymbole] = useState("OANDA:XAUUSD");
const [signaux, setSignaux] = useState([]);
const [soldes, setSoldes] = useState([]);
const [retraits, setRetraits] = useState([]);
const [solde, setSolde] = useState("");
const [montant, setMontant] = useState("");
const [analyseIA, setAnalyseIA] = useState(null);
const [loadingIA, setLoadingIA] = useState(false);
const [statutIA, setStatutIA] = useState('IDLE');

async function charger() {
const s = await supabase.from("signals").select("_").order("created_at", { ascending: false }).limit(8);
setSignaux(s.data || []);
const b = await supabase.from("account_snapshots").select("_").order("created_at", { ascending: false }).limit(60);
setSoldes(b.data || []);
const w = await supabase.from("withdrawals").select("*").order("created_at", { ascending: false }).limit(20);
setRetraits(w.data || []);
}

useEffect(() => {
supabase.auth.getSession()
.then(({ data: { session }, error }) => {
if (error) {
console.error("Erreur de session:", error);
router.replace("/");
return;
}
if (!session) {
router.replace("/");
} else {
setUser(session.user);
charger();
}
})
.catch((err) => {
console.error("Erreur inattendue:", err);
router.replace("/");
});
}, []);

async function lancerAnalyse() {
setLoadingIA(true);
setStatutIA('LOADING');
setAnalyseIA(null);
try {
const targetSymbol = symbole === "OANDA:XAUUSD" ? "XAUUSD" : "BTCUSD";

const liveData = await fetchMarketPrice(targetSymbol);
if (liveData.status !== 'LIVE') {
throw new Error(`Données non fiables pour ${targetSymbol} (${liveData.status}) : ${liveData.error || "source réelle absente"}`);
}

const [h1, m15, m5, m1] = await Promise.all(
['1h', '15m', '5m', '1m'].map((tf) => fetchHistoricalData(targetSymbol, tf, 250))
);
const historicalData = normaliserBougies(h1);
const indicators = calculateAllIndicators(historicalData);
if (indicators.error) throw new Error(`${indicators.error} (reçu : ${historicalData.length})`);

const marketDataWithIndicators = {
...liveData,
indicators: indicators,
candles: historicalData,
candlesM15: normaliserBougies(m15),
candlesM5: normaliserBougies(m5),
candlesM1: normaliserBougies(m1),
accountBalance: soldes[0]?.balance
};

const cycleResult = await orchestrateTradingCycle(marketDataWithIndicators);

if (cycleResult.action === 'TRADE_READY') {
await supabase.from("signals").insert({
user_id: user.id,
symbol: liveData.symbol,
direction: cycleResult.signal,
reason: cycleResult.logs.join(" | "),
status: "signal_only"
});
charger();
}

setAnalyseIA({
logs: cycleResult.logs,
action: cycleResult.action,
signal: cycleResult.signal
});
setStatutIA(cycleResult.signal || 'NO_TRADE');

} catch (err) {
console.error(err);
setAnalyseIA({ error: `❌ Erreur : ${err.message}` });
setStatutIA('NO_TRADE');
} finally {
setLoadingIA(false);
}
}

async function enregistrerSolde(e) {
e.preventDefault();
if (!solde) return;
await supabase.from("account_snapshots").insert({ user_id: user.id, balance: Number(solde) });
setSolde(""); charger();
}
async function enregistrerRetrait(e) {
e.preventDefault();
if (!montant) return;
await supabase.from("withdrawals").insert({ user_id: user.id, amount: Number(montant) });
setMontant(""); charger();
}
async function quitter() { await supabase.auth.signOut(); router.replace("/"); }

if (!user) return <p style={{ padding: 16, color: "#e6edf2" }}>Chargement…</p>;

const actuel = soldes[0]?.balance;
const debutMois = new Date(); debutMois.setDate(1); debutMois.setHours(0, 0, 0, 0);
const duMois = soldes.filter(x => new Date(x.created_at) >= debutMois);
const premier = duMois.length ? duMois[duMois.length - 1].balance : undefined;
const retiresMois = retraits.filter(r => new Date(r.created_at) >= debutMois).reduce((a, r) => a + Number(r.amount), 0);
const profitMois = actuel !== undefined && premier !== undefined ? actuel - premier + retiresMois : undefined;

return (
  <main className="wrap">
      <style>{css}</style>
      <header className="top"><b>TRADEGENIUS AI</b><button onClick={quitter}>Quitter</button></header>
      <div className="grid">
        <section className="card chart">
          <div className="tabs">
            <button className={symbole === "OANDA:XAUUSD" ? "on" : ""} onClick={() => setSymbole("OANDA:XAUUSD")}>Or</button>
            <button className={symbole === "BINANCE:BTCUSDT" ? "on" : ""} onClick={() => setSymbole("BINANCE:BTCUSDT")}>Bitcoin</button>
          </div>
          <div className="chartbox"><Chart symbol={symbole} /></div>
        </section>
        <aside className="side">

          {/* ✅ CARTE FUTURISTE — SYSTÈME IA */}
          <section className="card ai-panel">
            <h2 className="ai-title">🤖 SYSTÈME IA</h2>
            <div className="ai-status">
              <p className="ai-thought">💭 En attente de lancement…</p>
              <p className="ai-confidence">📊 Confiance : <span>-- %</span></p>
              <p className="ai-state">🟢 État : <span>Prêt</span></p>
              <p className="ai-time">⏱️ Mise à jour : <span>--:--</span></p>
            </div>
            <hr className="ai-divider" />
            <h3 className="zones-title">📍 Zones Clés</h3>
            <p className="zone-resistance">🔴 Résistance : <span>4150.00</span></p>
            <p className="zone-support">🟢 Support : <span>4140.00</span></p>
            <div className="ai-buttons">
              <button onClick={lancerAnalyse} disabled={loadingIA} className="btn-analyse">
                {loadingIA ? '⏳ Analyse...' : '🔍 Analyser'}
              </button>
              <button className="btn-take">✋ Prendre</button>
              <button className="btn-ignore">⏳ Ignorer</button>
            </div>
          </section>

          <section className="card">
            <h2>🤖 Analyse de l'IA {statutIA !== 'IDLE' && (
              <span style={{ padding: '2px 8px', borderRadius: '4px', fontSize: '12px',
                backgroundColor: statutIA === 'BUY' ? '#28a745' : statutIA === 'SELL' ? '#dc3545' : statutIA === 'LOADING' ? '#ffc107' : '#6c757d',
                color: 'white', marginLeft: '10px' }}>{statutIA}</span>
            )}</h2>
            <button onClick={lancerAnalyse} disabled={loadingIA} className="btn" style={{background: '#2563eb'}}>
              {loadingIA ? '⏳ Analyse en cours...' : "Lancer l'Analyse"}
            </button>
            {analyseIA && analyseIA.error && <p className="mute" style={{color: 'red'}}>{analyseIA.error}</p>}
            {analyseIA && Array.isArray(analyseIA.logs) && analyseIA.logs.length > 0 && (
              <div style={{ marginTop: '10px', fontSize: '12px', background: '#10181f', padding: '10px', borderRadius: '8px' }}>
                {analyseIA.logs.map((log, i) => <p key={i} style={{margin: '4px 0', color: '#00ff00'}}>{"> "} {log}</p>)}
              </div>
            )}
          </section>

          <section className="card">
            <h2>Mon compte</h2>
            <p className="big">{actuel !== undefined ? fmt(actuel) : "Solde non saisi"}</p>
            <p className="mute">Profit du mois : {profitMois !== undefined ? fmt(profitMois) : "En attente de 2 soldes"}</p>
            <form onSubmit={enregistrerSolde} className="row">
              <input inputMode="decimal" placeholder={`Solde actuel (${DEVISE})`} value={solde} onChange={e => setSolde(e.target.value)} />
              <button type="submit">Enregistrer</button>
            </form>
            <a className="btn" href={WITHDRAW_URL} target="_blank" rel="noopener noreferrer">Demander un retrait</a>
            <form onSubmit={enregistrerRetrait} className="row">
              <input inputMode="decimal" placeholder={`Retrait effectué (${DEVISE})`} value={montant} onChange={e => setMontant(e.target.value)} />
              <button type="submit">Noter</button>
            </form>
            <h3>Historique des retraits</h3>
            {retraits.length === 0 ? <p className="mute">Aucun retrait noté.</p> : retraits.map(r => <p key={r.id} className="line">{new Date(r.created_at).toLocaleDateString("fr-FR")} · {fmt(r.amount)}</p>)}
          </section>

          <section className="card">
            <h2>Derniers signaux</h2>
            {signaux.length === 0 ? <p className="mute">Aucun signal enregistré.</p> : signaux.map(s => (
              <p key={s.id} className="line"><b>{s.direction}</b> {s.symbol} · {new Date(s.created_at).toLocaleString("fr-FR")}<br /><span className="mute" style={{fontSize: '11px'}}>{s.reason}</span></p>
            ))}
          </section>
        </aside>
      </div>
    </main>
);
}

const css = `
.wrap{min-height:100vh;background:#10181f;color:#e6edf2;font-family:system-ui,sans-serif;padding:12px;font-size:16px}
.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
.grid{display:grid;grid-template-columns:1fr;gap:12px}
.side{display:grid;gap:12px;align-content:start}
.card{background:#18232c;border:1px solid #2b3946;border-radius:10px;padding:14px}
.chartbox{height:420px;margin-top:8px}
h2{margin:0 0 8px;font-size:18px}h3{margin:14px 0 6px;font-size:15px}
.big{font-size:28px;font-weight:700;margin:4px 0}
.mute{color:#8fa1ae;font-size:14px;margin:4px 0}
.line{margin:6px 0;padding-bottom:6px;border-bottom:1px solid #2b3946}
.row{display:flex;gap:8px;margin:10px 0}
input{flex:1;min-width:0;min-height:48px;padding:0 12px;font-size:16px;border-radius:8px;border:1px solid #2b3946;background:#10181f;color:#e6edf2}
button,.btn{min-height:48px;padding:0 16px;font-size:16px;border-radius:8px;border:1px solid #2b3946;background:#18232c;color:#e6edf2;cursor:pointer}
.btn{display:flex;align-items:center;justify-content:center;text-decoration:none;background:#3fc3a8;color:#10181f;font-weight:700;margin:10px 0}
.tabs{display:flex;gap:8px}.tabs .on{background:#e6edf2;color:#10181f}

/* ✅ STYLE FUTURISTE — CARTE SYSTÈME IA */
.ai-panel{border:1px solid #00ffff;box-shadow:0 0 12px #00ffff,inset 0 0 10px rgba(0,255,255,0.08);background:linear-gradient(135deg,rgba(0,30,45,0.98),rgba(5,20,35,0.95))}
.ai-title{color:#00ffff;font-size:17px;font-weight:700;text-shadow:0 0 6px #00ffff;letter-spacing:1px}
.ai-status p{margin:6px 0;font-size:14px}
.ai-thought{color:#b0d0e0;font-style:italic}
.ai-confidence span{color:#ffcc00;font-weight:600;text-shadow:0 0 4px #ffcc00}
.ai-state span{color:#22ff66;font-weight:600;text-shadow:0 0 4px #22ff66}
.ai-time span{color:#88aacc}
.ai-divider{border:none;border-top:1px solid rgba(0,255,255,0.25);margin:12px 0}
.zones-title{color:#00ffff;font-size:15px;margin-bottom:8px}
.zone-resistance{margin:4px 0}
.zone-resistance span{color:#ff4444;font-weight:600;text-shadow:0 0 4px #ff4444}
.zone-support{margin:4px 0}
.zone-support span{color:#22ff66;font-weight:600;text-shadow:0 0 4px #22ff66}
.ai-buttons{display:flex;gap:8px;margin-top:14px}
.btn-analyse{flex:1;background:#00ffff;color:#050f19;font-weight:700;border:none;box-shadow:0 0 8px #00ffff;transition:all 0.2s}
.btn-analyse:hover{box-shadow:0 0 15px #00ffff;transform:translateY(-1px)}
.btn-take{flex:1;background:#22ff66;color:#050f19;font-weight:700;border:none;box-shadow:0 0 8px #22ff66;transition:all 0.2s}
.btn-take:hover{box-shadow:0 0 15px #22ff66;transform:translateY(-1px)}
.btn-ignore{flex:1;background:#ff4444;color:white;font-weight:700;border:none;box-shadow:0 0 8px #ff4444;transition:all 0.2s}
.btn-ignore:hover{box-shadow:0 0 15px #ff4444;transform:translateY(-1px)}

@media (min-width:1024px){
 .wrap{padding:20px 28px}
 .grid{grid-template-columns:minmax(0,2fr) minmax(320px,1fr);align-items:start}
 .chartbox{height:calc(100vh - 170px);min-height:520px}
}`;
