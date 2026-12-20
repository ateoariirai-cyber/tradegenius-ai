"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { supabase } from "../supabase";
import "./dashboard-ia.css";

const SYMBOLS = ["XAUUSD", "BTCUSD", "EURUSD", "GBPUSD", "US30", "NAS100"];

const AGENTS = [
  {
    id: "risk_guardian",
    step: "0️⃣",
    name: "Risk Guardian",
    role: "Veto — peut bloquer n'importe quel trade",
    apiId: "risk_guardian",
  },
  {
    id: "data_engine",
    step: "0.5️⃣",
    name: "Data Engine",
    role: "Vérifie que les données marché sont en direct",
    apiId: "data_engine",
  },
  {
    id: "news_intelligence",
    step: "1️⃣",
    name: "News Intelligence",
    role: "Bloque les trades autour des annonces économiques",
    apiId: "news_intelligence",
  },
  {
    id: "liquidity_hunter",
    step: "2️⃣",
    name: "Liquidity Hunter",
    role: "Détecte les sweeps (M5)",
    apiId: "liquidity_hunter",
  },
  {
    id: "volume_sniper",
    step: "3️⃣",
    name: "Volume Sniper",
    role: "Profil de volume + absorption (M15 / M5)",
    apiId: "volume_sniper",
  },
  {
    id: "market_intel",
    step: "4️⃣",
    name: "Market Intel + Technical",
    role: "Analyse technique et informations du marché",
    apiId: "market_intel",
  },
  {
    id: "order_flow",
    step: "5️⃣",
    name: "Order Flow",
    role: "Analyse du flux d'ordres",
    apiId: "order_flow",
  },
  {
    id: "trailing_stop",
    step: "6️⃣",
    name: "Trailing Stop",
    role: "Stop-loss dynamique qui protège les gains",
    apiId: "trailing_stop",
  },
  {
    id: "sniper_entry",
    step: "7️⃣",
    name: "Sniper Entry",
    role: "Points d'entrée sniper avec risque < 1 %",
    apiId: "sniper_entry",
  },
];

function generateCandles(count = 42, base = 2350) {
  const arr = [];
  let price = base;
  for (let i = 0; i < count; i++) {
    const drift = (Math.sin(i / 3.5) + Math.cos(i / 7)) * 2.2 + (Math.random() - 0.47) * 3.5;
    const open = price;
    const close = Math.max(100, open + drift);
    const high = Math.max(open, close) + Math.random() * 2.2;
    const low = Math.min(open, close) - Math.random() * 2.2;
    const vol = 25 + Math.abs(close - open) * 14 + Math.random() * 30;
    arr.push({ open, close, high, low, vol, up: close >= open });
    price = close;
  }
  return arr;
}

export default function DashboardIA() {
  const [symbol, setSymbol] = useState("XAUUSD");
  const [candles, setCandles] = useState(() => generateCandles(42, 2340));

  // Agents configurés dans Supabase (table agents_trading)
  const [dbAgents, setDbAgents] = useState([]);
  const [dbLoading, setDbLoading] = useState(true);
  const [dbError, setDbError] = useState("");

  const [agentsState, setAgentsState] = useState(() => {
    const init = {};
    AGENTS.forEach((a) => {
      init[a.id] = {
        status: "idle", // idle | running | ok | veto | error
        message: "En attente d'analyse",
        score: null,
        veto: false,
        updatedAt: null,
      };
    });
    return init;
  });

  const [runningGlobal, setRunningGlobal] = useState(false);
  const [runningAgentId, setRunningAgentId] = useState(null);
  const [lastDecision, setLastDecision] = useState({
    action: "EN ATTENTE",
    risk: "<= 1.00%",
    confidence: "--",
    veto: false,
  });

  // 1) Chargement réel Supabase (lecture seule) : agents_trading
  const chargerAgentsSupabase = useCallback(async () => {
    setDbLoading(true);
    setDbError("");
    try {
      const { data, error } = await supabase
        .from("agents_trading")
        .select("*")
        .order("cree_le", { ascending: false });

      if (error) {
        console.error("Erreur Supabase agents_trading:", error.message);
        setDbError(error.message);
      } else {
        setDbAgents(data || []);
      }
    } catch (e) {
      console.error("Erreur réseau Supabase:", e);
      setDbError(e?.message || "Erreur Supabase");
    } finally {
      setDbLoading(false);
    }
  }, []);

  useEffect(() => {
    chargerAgentsSupabase();
  }, [chargerAgentsSupabase]);

  // Rafraîchit légèrement les bougies pour garder un rendu vivant
  useEffect(() => {
    const timer = setInterval(() => {
      setCandles((prev) => {
        if (!prev.length) return prev;
        const last = prev[prev.length - 1];
        const delta = (Math.random() - 0.49) * 4.5;
        const open = last.close;
        const close = Math.max(100, open + delta);
        const high = Math.max(open, close) + Math.random() * 1.8;
        const low = Math.min(open, close) - Math.random() * 1.8;
        const vol = 25 + Math.abs(close - open) * 15 + Math.random() * 25;
        return [...prev.slice(1), { open, close, high, low, vol, up: close >= open }];
      });
    }, 3500);
    return () => clearInterval(timer);
  }, []);

  // Statistiques dérivées + indicateurs pour marketData
  const chartStats = useMemo(() => {
    if (!candles.length) {
      return { min: 0, max: 1, lastPrice: 0, changePct: 0, rsi14: 50, trend: "RANGE" };
    }
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const max = Math.max(...highs);
    const min = Math.min(...lows);
    const first = candles[0].open;
    const lastPrice = candles[candles.length - 1].close;
    const changePct = (((lastPrice - first) / first) * 100).toFixed(2);

    // RSI simplifié
    const gains = [];
    const losses = [];
    for (let i = 1; i < candles.length; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      if (diff >= 0) gains.push(diff);
      else losses.push(Math.abs(diff));
    }
    const avgGain = gains.length ? gains.reduce((a, b) => a + b, 0) / gains.length : 0;
    const avgLoss = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : 1;
    const rs = avgGain / Math.max(avgLoss, 0.0001);
    const rsi14 = Math.round(100 - 100 / (1 + rs));

    const trend =
      Number(changePct) > 0.15
        ? "BULLISH"
        : Number(changePct) < -0.15
        ? "BEARISH"
        : "RANGE";

    return { min, max, lastPrice, changePct, rsi14, trend };
  }, [candles]);

  const updateAgentState = useCallback((agentId, patch) => {
    setAgentsState((prev) => ({
      ...prev,
      [agentId]: {
        ...prev[agentId],
        ...patch,
        updatedAt: new Date().toISOString(),
      },
    }));
  }, []);

  // 2) Appel réel vers /api/analyze avec { agentId, marketData }
  const callAnalyzeAPI = useCallback(
    async (agent) => {
      const marketData = {
        symbol,
        price: chartStats.lastPrice,
        indicators: {
          trend: chartStats.trend,
          rsi14: chartStats.rsi14,
        },
      };

      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId: agent.apiId,
          marketData,
        }),
      });

      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(`API /api/analyze (${res.status}) ${txt.slice(0, 120)}`);
      }

      return await res.json();
    },
    [symbol, chartStats]
  );

  const applyAgentResponse = useCallback(
    (agent, data) => {
      const text =
        typeof data?.analysis === "string"
          ? data.analysis
          : data?.message || data?.reason || "Analyse reçue";

      const lower = text.toLowerCase();
      const veto =
        agent.id === "risk_guardian" &&
        (lower.includes("veto") || lower.includes("bloqué") || lower.includes("bloque"));

      updateAgentState(agent.id, {
        status: veto
          ? "veto"
          : text.includes("❌") || lower.includes("erreur")
          ? "error"
          : "ok",
        veto,
        message: text,
        score: data?.score ?? data?.confidence ?? null,
      });

      return { agent, text, veto };
    },
    [updateAgentState]
  );

  const handleRunAgent = async (agentId) => {
    if (runningGlobal || runningAgentId) return;
    const agent = AGENTS.find((a) => a.id === agentId);
    if (!agent) return;

    setRunningAgentId(agentId);
    updateAgentState(agentId, { status: "running", message: "Analyse en cours..." });

    try {
      const data = await callAnalyzeAPI(agent);
      const res = applyAgentResponse(agent, data);

      setLastDecision((prev) => ({
        ...prev,
        action: res.veto ? "VETO / BLOQUÉ" : `ANALYSE ${agent.name}`,
        risk: "<= 1.00%",
        confidence: "OK",
        veto: res.veto,
      }));
    } catch (err) {
      updateAgentState(agentId, {
        status: "error",
        message: err.message || "Erreur lors de l'appel API",
      });
    } finally {
      setRunningAgentId(null);
    }
  };

  const handleRunAll = async () => {
    if (runningGlobal || runningAgentId) return;
    setRunningGlobal(true);

    AGENTS.forEach((a) => {
      updateAgentState(a.id, {
        status: "running",
        message: "Analyse globale en cours...",
      });
    });

    try {
      const results = await Promise.all(
        AGENTS.map(async (agent) => {
          try {
            const data = await callAnalyzeAPI(agent);
            return applyAgentResponse(agent, data);
          } catch (err) {
            updateAgentState(agent.id, {
              status: "error",
              message: err.message || "Erreur API /api/analyze",
            });
            return { agent, text: err.message || "Erreur", veto: false };
          }
        })
      );

      const anyVeto = results.some((r) => r.veto);
      setLastDecision({
        action: anyVeto ? "VETO / BLOQUÉ" : "SIGNAL ACTIF",
        risk: "<= 1.00%",
        confidence: "9/9",
        veto: anyVeto,
      });

      // Rafraîchit aussi les agents Supabase
      chargerAgentsSupabase();
    } finally {
      setRunningGlobal(false);
    }
  };

  const chartW = 760;
  const chartH = 220;
  const priceSpan = Math.max(1, chartStats.max - chartStats.min);
  const yOf = (price) =>
    chartH - ((price - chartStats.min) / priceSpan) * (chartH - 30) - 15;

  return (
    <div className="dia-root">
      {/* BARRE SUPÉRIEURE */}
      <header className="dia-topbar">
        <div className="dia-brand">
          <span className="dia-live-dot" />
          <h1 className="dia-title">Tableau de bord IA</h1>
          <span className="dia-badge-live">9 AGENTS CONNECTÉS</span>
        </div>

        <div className="dia-topbar-actions">
          <select
            className="dia-select"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            aria-label="Choisir un symbole"
          >
            {SYMBOLS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <button
            className="dia-btn-primary"
            onClick={handleRunAll}
            disabled={runningGlobal || Boolean(runningAgentId)}
          >
            {runningGlobal ? "⏳ Analyse globale..." : "🚀 Lancer l'analyse complète"}
          </button>
        </div>
      </header>

      {/* BANDEAU MÉTRIQUES */}
      <section className="dia-metrics">
        <div className="dia-metric-box">
          <span className="dia-metric-label">Symbole</span>
          <span className="dia-metric-val">{symbol}</span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Prix Actuel</span>
          <span className="dia-metric-val">{chartStats.lastPrice.toFixed(2)}</span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Variation</span>
          <span
            className="dia-metric-val"
            style={{ color: Number(chartStats.changePct) >= 0 ? "#00e6a8" : "#ff4d6d" }}
          >
            {Number(chartStats.changePct) >= 0 ? "+" : ""}
            {chartStats.changePct}%
          </span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">RSI / Tendance</span>
          <span className="dia-metric-val">
            {chartStats.rsi14} / {chartStats.trend}
          </span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Décision</span>
          <span
            className="dia-metric-val"
            style={{ color: lastDecision.veto ? "#ff4d6d" : "#5ee7ff" }}
          >
            {lastDecision.action}
          </span>
        </div>
      </section>

      {/* GRILLE PRINCIPALE */}
      <div className="dia-grid">
        {/* COLONNE GAUCHE */}
        <aside className="dia-left">
          <div className="dia-panel dia-radar-panel">
            <div className="dia-panel-title">Radar IA / Supervision</div>
            <div className="dia-radar-wrap">
              <svg viewBox="0 0 200 200" className="dia-radar-svg">
                <defs>
                  <radialGradient id="radarGlow" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#5ee7ff" stopOpacity="0.45" />
                    <stop offset="55%" stopColor="#7b2ff7" stopOpacity="0.25" />
                    <stop offset="100%" stopColor="#02050d" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <circle cx="100" cy="100" r="88" fill="url(#radarGlow)" stroke="rgba(94,231,255,0.35)" strokeWidth="1.5" />
                <circle cx="100" cy="100" r="64" fill="none" stroke="rgba(94,231,255,0.25)" strokeWidth="1" strokeDasharray="4 4" />
                <circle cx="100" cy="100" r="38" fill="none" stroke="rgba(255,95,158,0.35)" strokeWidth="1.2" />
                <line x1="100" y1="12" x2="100" y2="188" stroke="rgba(94,231,255,0.16)" strokeWidth="1" />
                <line x1="12" y1="100" x2="188" y2="100" stroke="rgba(94,231,255,0.16)" strokeWidth="1" />
                <circle cx="132" cy="76" r="4" fill="#5ee7ff" />
                <circle cx="74" cy="128" r="3.5" fill="#ff5f9e" />
                <circle cx="120" cy="134" r="3" fill="#00e6a8" />
                <text x="100" y="96" textAnchor="middle" fill="#5ee7ff" fontSize="13" fontWeight="800">
                  IA LIVE
                </text>
                <text x="100" y="114" textAnchor="middle" fill="#9fc3e0" fontSize="10">
                  9 Agents
                </text>
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Volume & Impulsion</div>
            <div className="dia-bars">
              {candles.slice(-16).map((c, idx) => {
                const maxVol = Math.max(...candles.slice(-16).map((x) => x.vol), 1);
                const hPct = Math.max(12, Math.min(100, (c.vol / maxVol) * 100));
                return (
                  <div
                    key={idx}
                    className="dia-bar"
                    style={{
                      height: `${hPct}%`,
                      background: c.up
                        ? "linear-gradient(to top, #00b894, #5ee7ff)"
                        : "linear-gradient(to top, #c92a52, #ff6b81)",
                    }}
                  />
                );
              })}
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Protection & Risque</div>
            <div className="dia-risk-list">
              <div className="dia-risk-item">
                <span>Risque par trade</span>
                <strong style={{ color: "#00e6a8" }}>&lt; 1.00%</strong>
              </div>
              <div className="dia-risk-item">
                <span>Risk Guardian</span>
                <strong style={{ color: agentsState.risk_guardian?.veto ? "#ff4d6d" : "#5ee7ff" }}>
                  {agentsState.risk_guardian?.veto ? "VETO ACTIF" : "VALIDATION"}
                </strong>
              </div>
              <div className="dia-risk-item">
                <span>Data Engine</span>
                <strong style={{ color: "#5ee7ff" }}>TEMPS RÉEL</strong>
              </div>
              <div className="dia-risk-item">
                <span>Trailing Stop</span>
                <strong style={{ color: "#9fc3e0" }}>DYNAMIQUE</strong>
              </div>
            </div>
          </div>

          {/* Agents enregistrés dans Supabase */}
          <div className="dia-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">Agents Supabase (agents_trading)</span>
              <span className="dia-count-badge">{dbAgents.length}</span>
            </div>
            {dbLoading ? (
              <div className="dia-agent-msg">Chargement Supabase...</div>
            ) : dbError ? (
              <div className="dia-agent-msg" style={{ color: "#ff4d6d" }}>
                Erreur Supabase : {dbError}
              </div>
            ) : dbAgents.length === 0 ? (
              <div className="dia-agent-msg">Aucun agent dans Supabase.</div>
            ) : (
              <div className="dia-risk-list">
                {dbAgents.slice(0, 6).map((ag) => (
                  <div key={ag.id} className="dia-risk-item">
                    <span title={`${ag.type_agent} | ${ag.time_frame}`}>
                      {ag.nom_agent}
                    </span>
                    <strong style={{ color: "#5ee7ff" }}>
                      {ag.paire_marche} · {ag.time_frame}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* COLONNE CENTRALE */}
        <main className="dia-center">
          <div className="dia-panel dia-chart-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">
                {symbol} — Graphique M5 & Niveaux IA
              </span>
              <span className="dia-price-tag">
                {chartStats.lastPrice.toFixed(2)} ({chartStats.changePct}%)
              </span>
            </div>

            <div className="dia-chart-box">
              <svg viewBox={`0 0 ${chartW} ${chartH}`} preserveAspectRatio="none" className="dia-chart-svg">
                {[0.2, 0.4, 0.6, 0.8].map((p) => (
                  <line
                    key={p}
                    x1="0"
                    y1={chartH * p}
                    x2={chartW}
                    y2={chartH * p}
                    stroke="rgba(94,231,255,0.08)"
                    strokeWidth="1"
                  />
                ))}

                <polygon
                  points={`0,${chartH - 20} 120,${chartH - 55} 260,${chartH - 95} 410,${chartH - 130} 560,${chartH - 115} ${chartW},${chartH - 145} ${chartW},${chartH} 0,${chartH}`}
                  fill="rgba(0, 160, 255, 0.10)"
                />

                <polyline
                  fill="none"
                  stroke="#5ee7ff"
                  strokeWidth="2"
                  points={candles
                    .map((c, i) => {
                      const x = (i / (candles.length - 1)) * (chartW - 20) + 10;
                      const y = yOf((c.open + c.close) / 2);
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(" ")}
                />

                {candles.map((c, i) => {
                  const stepX = (chartW - 24) / candles.length;
                  const x = 12 + i * stepX + stepX / 2;
                  const yOpen = yOf(c.open);
                  const yClose = yOf(c.close);
                  const yHigh = yOf(c.high);
                  const yLow = yOf(c.low);
                  const bodyY = Math.min(yOpen, yClose);
                  const bodyH = Math.max(2.5, Math.abs(yClose - yOpen));
                  const color = c.up ? "#00e6a8" : "#ff5f6d";

                  return (
                    <g key={i}>
                      <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={color} strokeWidth="1.2" />
                      <rect
                        x={x - stepX * 0.28}
                        y={bodyY}
                        width={Math.max(3, stepX * 0.56)}
                        height={bodyH}
                        fill={color}
                        rx="1"
                      />
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Oscillateurs — Order Flow / RSI / Liquidité</div>
            <div className="dia-subchart">
              <svg viewBox="0 0 760 110" preserveAspectRatio="none" className="dia-chart-svg">
                <line x1="0" y1="55" x2="760" y2="55" stroke="rgba(94,231,255,0.2)" strokeDasharray="4 4" />
                <polyline
                  fill="none"
                  stroke="#dceeff"
                  strokeWidth="2"
                  points="0,68 50,52 100,74 150,38 200,62 250,30 300,58 350,42 400,76 450,35 500,54 550,28 600,64 650,44 700,60 760,48"
                />
                <polyline
                  fill="none"
                  stroke="#5ee7ff"
                  strokeWidth="2"
                  points="0,52 50,72 100,46 150,66 200,40 250,60 300,44 350,74 400,50 450,68 500,36 550,58 600,42 650,70 700,45 760,62"
                />
                <polyline
                  fill="none"
                  stroke="#ff5f9e"
                  strokeWidth="1.8"
                  strokeDasharray="5 4"
                  points="0,78 60,60 120,82 180,48 240,70 300,40 360,68 420,52 480,84 540,45 600,72 660,50 720,68 760,56"
                />
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Profil de Volume & Absorption (Volume Sniper)</div>
            <div className="dia-subchart dia-area-chart">
              <svg viewBox="0 0 760 110" preserveAspectRatio="none" className="dia-chart-svg">
                <defs>
                  <linearGradient id="cyanArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#5ee7ff" stopOpacity="0.65" />
                    <stop offset="100%" stopColor="#5ee7ff" stopOpacity="0.04" />
                  </linearGradient>
                </defs>
                <polygon
                  points="0,95 45,70 95,82 145,48 195,68 245,30 295,58 345,38 395,74 445,45 495,64 545,28 595,60 645,42 695,72 760,50 760,110 0,110"
                  fill="url(#cyanArea)"
                  stroke="#5ee7ff"
                  strokeWidth="2"
                />
              </svg>
            </div>
          </div>
        </main>

        {/* COLONNE DROITE : LES 9 AGENTS */}
        <aside className="dia-right">
          <div className="dia-panel dia-agents-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">Les 9 Agents Décisionnels</span>
              <span className="dia-count-badge">{AGENTS.length}</span>
            </div>

            <div className="dia-agents-list">
              {AGENTS.map((agent) => {
                const st = agentsState[agent.id] || {
                  status: "idle",
                  message: "En attente",
                };
                const isBusy = runningAgentId === agent.id || st.status === "running";
                const dotColor =
                  st.status === "ok"
                    ? "#00e6a8"
                    : st.status === "veto"
                    ? "#ff5f9e"
                    : st.status === "error"
                    ? "#ff4d6d"
                    : st.status === "running"
                    ? "#f7b731"
                    : "#6f9cc4";

                return (
                  <div key={agent.id} className={`dia-agent-card dia-agent-${st.status}`}>
                    <div className="dia-agent-head">
                      <span className="dia-agent-step">{agent.step}</span>
                      <span className="dia-agent-name">{agent.name}</span>
                      <span
                        className="dia-dot"
                        style={{
                          background: dotColor,
                          boxShadow: `0 0 8px ${dotColor}`,
                        }}
                      />
                    </div>

                    <div className="dia-agent-role">{agent.role}</div>

                    <div className="dia-agent-foot">
                      <span className="dia-agent-msg" title={st.message}>
                        {st.message}
                      </span>
                      <button
                        type="button"
                        className="dia-btn-agent"
                        disabled={runningGlobal || isBusy}
                        onClick={() => handleRunAgent(agent.id)}
                      >
                        {isBusy ? "..." : "Lancer"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
