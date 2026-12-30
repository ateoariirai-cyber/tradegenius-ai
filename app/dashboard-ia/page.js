"use client";

// Écran commun des deux robots (séparation Or / BTC, 27 décembre 2026).
// Cette page ne pilote plus les cycles et ne mélange plus les robots :
// elle ne garde que ce qui est commun — capital, risque global,
// interrupteurs des agents et kill switch général — plus une carte
// d'état par robot qui mène à son écran séparé :
//   Or  -> /dashboard-ia/or
//   BTC -> /dashboard-ia/btc
// Les cycles vivent dans robots-context.jsx (monté dans le layout) et
// tournent en parallèle quel que soit l'écran affiché.

import React, { useState } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import { useRobots, ROBOT_OR, ROBOT_BTC, ROBOT_SWITCH } from "./robots-context";
import FullscreenButton from "./FullscreenButton";
import EclairButton from "./EclairButton";
import AgentAvatar from "./AgentAvatar";

const AGENTS = [
  { id: "risk_guardian", step: "0️⃣", name: "Risk Guardian", role: "Veto absolu — peut bloquer les deux robots" },
  { id: "data_engine", step: "0.5️⃣", name: "Data Engine", role: "Vérifie que les données XM sont LIVE" },
  { id: "news_intelligence", step: "1️⃣", name: "News Intelligence", role: "Bloque les trades autour des annonces" },
  { id: "liquidity_hunter", step: "2️⃣", name: "Liquidity Hunter", role: "Détecte les sweeps M5" },
  { id: "volume_sniper", step: "3️⃣", name: "Volume Sniper", role: "Volume Profile + absorption" },
  { id: "market_intel", step: "4️⃣", name: "Market Intel + Technical", role: "MSS, FVG, EMA, analyse marché" },
  { id: "order_flow", step: "5️⃣", name: "Order Flow / Stratégie", role: "Moteur de stratégie : BUY / SELL / NO_TRADE" },
  { id: "trailing_stop", step: "6️⃣", name: "Trailing Stop", role: "Break-even + trailing (PC)" },
  { id: "sniper_entry", step: "7️⃣", name: "Sniper Entry", role: "Validation finale + AI Supervisor" },
];

const CARTES = [
  {
    symbol: ROBOT_OR,
    titre: "🥇 Robot Or — XAUUSD",
    href: "/dashboard-ia/or",
    couleur: "#f7b731",
    description: "Stratégie Or actuelle, sessions Londres / New York, pause week-end.",
  },
  {
    symbol: ROBOT_BTC,
    titre: "₿ Robot BTC — BTCUSD",
    href: "/dashboard-ia/btc",
    couleur: "#f7931a",
    description: "Stratégie BTC actuelle, données Binance, 24h/24.",
  },
];

export default function DashboardIA() {
  const {
    robots,
    goldPaused,
    xmBalance,
    agentControls,
    chargerCapital,
    toggleAgent,
    couperPositions,
  } = useRobots();

  const [capitalInput, setCapitalInput] = useState("");
  const [savingCapital, setSavingCapital] = useState(false);
  const [capitalMessage, setCapitalMessage] = useState("");

  const enregistrerCapital = async () => {
    const amount = Number(capitalInput);
    if (!Number.isFinite(amount) || amount <= 0) {
      setCapitalMessage("❌ Montant invalide.");
      return;
    }
    setSavingCapital(true);
    setCapitalMessage("");
    try {
      const { error } = await supabase.from("account_snapshots").insert([{ balance: amount }]);
      if (error) throw error;
      await chargerCapital();
      setCapitalMessage(`✅ Capital de ${amount} enregistré.`);
      setCapitalInput("");
    } catch (err) {
      setCapitalMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setSavingCapital(false);
    }
  };

  return (
    <div className="dia-root">
      <header className="dia-topbar">
        <div className="dia-brand">
          <span className="dia-live-dot" />
          <h1 className="dia-title">Tableau de bord IA — Commun</h1>
          <span className="dia-badge-live">Or et BTC séparés, risque commun</span>
        </div>
        <div className="dia-topbar-actions">
          <EclairButton />
          <FullscreenButton />
          <button
            type="button"
            className="dia-btn-agent"
            onClick={() => couperPositions(null)}
            style={{ borderColor: "#ff4d6d", color: "#ff4d6d" }}
          >
            🛑 Tout couper (Or + BTC)
          </button>
        </div>
      </header>

      <div style={{ margin: "6px 0 10px", fontSize: 11, color: "#5ee7ff" }}>
        Les deux robots tournent en parallèle, quel que soit l'écran affiché.
        {xmBalance != null && <> — Capital XM (commun) : <strong>{xmBalance.toFixed(2)} USD</strong></>}
      </div>

      {/* Une carte par robot, chacune vers son écran séparé */}
      <section
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: 12,
          marginBottom: 12,
        }}
      >
        {CARTES.map((carte) => {
          const robot = robots[carte.symbol];
          const actif = agentControls[ROBOT_SWITCH[carte.symbol]] !== false;
          const enPause = carte.symbol === ROBOT_OR && goldPaused;
          return (
            <div
              key={carte.symbol}
              className="dia-panel"
              style={{ borderColor: carte.couleur }}
            >
              <div className="dia-panel-header">
                <span className="dia-panel-title">{carte.titre}</span>
                <span
                  className="dia-price-tag"
                  style={{ color: enPause ? "#f7b731" : actif ? "#00e6a8" : "#ff4d6d" }}
                >
                  {enPause ? "MARCHÉ FERMÉ" : actif ? "ON" : "OFF"}
                </span>
              </div>
              <div style={{ fontSize: 12, color: "#9fc3e0", marginBottom: 8 }}>
                {carte.description}
              </div>
              <div className="dia-risk-list" style={{ marginBottom: 10 }}>
                <div className="dia-risk-item">
                  <span>Prix LIVE</span>
                  <strong style={{ color: "#5ee7ff" }}>
                    {robot.livePrice ? robot.livePrice.toFixed(2) : "--"}
                  </strong>
                </div>
                <div className="dia-risk-item">
                  <span>Décision</span>
                  <strong style={{ color: robot.decision.veto ? "#ff4d6d" : "#5ee7ff" }}>
                    {robot.decision.action}
                  </strong>
                </div>
                <div className="dia-risk-item">
                  <span>Signaux (BUY / SELL)</span>
                  <strong style={{ color: "#5ee7ff" }}>
                    {robot.stats.total ?? "--"} ({robot.stats.buy ?? "--"} / {robot.stats.sell ?? "--"})
                  </strong>
                </div>
                <div className="dia-risk-item">
                  <span>Cycle auto 10s</span>
                  <strong style={{ color: robot.auto ? "#00e6a8" : "#ff4d6d" }}>
                    {robot.auto ? "ON" : "OFF"}
                  </strong>
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <Link
                  href={carte.href}
                  className="dia-btn-primary"
                  style={{ textDecoration: "none", display: "inline-block" }}
                >
                  Ouvrir l'écran {carte.symbol === ROBOT_OR ? "Or" : "BTC"}
                </Link>
                <button
                  type="button"
                  className="dia-btn-agent"
                  onClick={() => toggleAgent(ROBOT_SWITCH[carte.symbol])}
                  style={{
                    borderColor: actif ? "#ff4d6d" : "#00e6a8",
                    color: actif ? "#ff4d6d" : "#00e6a8",
                  }}
                >
                  {actif ? "Arrêter ce robot" : "Relancer ce robot"}
                </button>
              </div>
            </div>
          );
        })}
      </section>

      <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(0,230,168,0.45)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">💰 Capital XM / Solde commun (Risk Guardian)</span>
          <span className="dia-price-tag">{xmBalance != null ? `${xmBalance.toFixed(2)} USD` : "Non enregistré"}</span>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="number"
            placeholder="Capital (ex: 1000)"
            value={capitalInput}
            onChange={(e) => setCapitalInput(e.target.value)}
            style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 180 }}
          />
          <button type="button" className="dia-btn-primary" disabled={savingCapital} onClick={enregistrerCapital}>
            {savingCapital ? "⏳..." : "💾 Enregistrer le capital"}
          </button>
          {capitalMessage && <span style={{ fontSize: 12, color: "#9fc3e0" }}>{capitalMessage}</span>}
        </div>
        <div style={{ fontSize: 11, color: "#9fc3e0", marginTop: 8 }}>
          Un seul capital pour les deux robots : le veto Risk Guardian et la
          limite de perte quotidienne Or+BTC restent communs, au-dessus des
          deux robots.
        </div>
      </section>

      {/* Interrupteurs des 9 agents : ils servent uniquement l'Or */}
      <section className="dia-panel dia-agents-panel">
        <div className="dia-panel-header">
          <span className="dia-panel-title">Les 9 Agents (Or uniquement)</span>
          <span className="dia-count-badge">{AGENTS.length}</span>
        </div>
        <div className="dia-agents-grid">
          {AGENTS.map((agent, i) => {
            const enabled = agentControls[agent.id] !== false;
            const dotColor = enabled ? "#00e6a8" : "#ff4d6d";
            return (
              <div key={agent.id} className="dia-agent-capsule">
                <div className="dia-agent-capsule-head">
                  <AgentAvatar index={i} status={enabled ? "ok" : "error"} label={agent.name} />
                  <div className="dia-agent-capsule-id">
                    <div className="dia-agent-name">{agent.step} {agent.name}</div>
                    <div className="dia-agent-role">{agent.role}</div>
                    <div className="dia-agent-statut" style={{ color: dotColor }}>
                      <span className="dia-dot" style={{ background: dotColor, boxShadow: `0 0 8px ${dotColor}` }} />
                      {enabled ? "Actif" : "Arrêté"}
                    </div>
                  </div>
                </div>
                <div className="dia-agent-foot">
                  <span className="dia-agent-msg">{enabled ? "Actif" : "Arrêté"}</span>
                  <button
                    type="button"
                    className="dia-btn-agent"
                    onClick={() => toggleAgent(agent.id)}
                    style={{
                      borderColor: enabled ? "#ff4d6d" : "#00e6a8",
                      color: enabled ? "#ff4d6d" : "#00e6a8",
                    }}
                  >
                    {enabled ? "Arrêter" : "Relancer"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
