"use client";

// Les 9 agents du BTC, séparés des 9 agents de l'Or
// (décision d'Ariirai, 2026-12-27). Rapports en direct du cycle BTC,
// et mémoire en base (agent_reports, symbol BTCUSD) depuis le 2026-12-29.

import React from "react";
import { useRobots } from "./robots-context";
import AgentAvatar from "./AgentAvatar";

const AGENTS_BTC = [
  { id: "btc_risk", step: "0️⃣", name: "Risk BTC", role: "Veto capital commun" },
  { id: "btc_data", step: "0.5️⃣", name: "Data Binance", role: "Données LIVE" },
  { id: "btc_news", step: "1️⃣", name: "News BTC", role: "Annonces USD" },
  { id: "btc_regime", step: "2️⃣", name: "Régime H4", role: "Hausse / baisse / neutre" },
  { id: "btc_niveau", step: "3️⃣", name: "Niveau / Consolidation", role: "Support / résistance H1" },
  { id: "btc_volume", step: "4️⃣", name: "Volume Cassure", role: "Cassure + delta Binance réel" },
  { id: "btc_retest", step: "5️⃣", name: "Retest M15", role: "Retest + petit trade M15" },
  { id: "btc_validation", step: "6️⃣", name: "Validation Finale BTC", role: "Entrée, SL, TP, ratio" },
  { id: "btc_trailing", step: "7️⃣", name: "Trailing BTC", role: "Break-even + trailing (PC)" },
];

export default function BtcAgentsReport() {
  const { rapportsAgents } = useRobots();
  const rapports = rapportsAgents?.BTCUSD || {};
  return (
    <section className="dia-panel dia-agents-panel">
      <div className="dia-panel-header">
        <span className="dia-panel-title">🤖 Les 9 Agents BTC (séparés de l'Or)</span>
        <span className="dia-count-badge">{AGENTS_BTC.length}</span>
      </div>
      <div className="dia-agents-grid">
        {AGENTS_BTC.map((agent, i) => {
          const r = rapports[agent.id];
          const statut = r?.status || "idle";
          const couleur = statut === "ok" ? "#00e6a8" : statut === "veto" ? "#ff4d6d" : "#8a93a6";
          return (
            <article key={agent.id} className={`dia-agent-capsule dia-agent-${statut}`}>
              <div className="dia-agent-capsule-head">
                <AgentAvatar index={i} status={statut} label={agent.name} />
                <div className="dia-agent-capsule-id">
                  <div className="dia-agent-name">{agent.step} {agent.name}</div>
                  <div className="dia-agent-role">{agent.role}</div>
                  <div className="dia-agent-statut" style={{ color: couleur }}>
                    <span className="dia-dot" style={{ background: couleur, boxShadow: `0 0 8px ${couleur}` }} />
                    {statut}
                  </div>
                </div>
              </div>
              <div className="dia-agent-rapport">{r?.report || "Aucun rapport — lance le cycle BTC."}</div>
              <div className="dia-agent-heure">{r?.cree_le ? new Date(r.cree_le).toLocaleString("fr-FR", { timeZone: "Pacific/Tahiti" }) : "—"}</div>
            </article>
          );
        })}
      </div>
      <div className="dia-agent-msg" style={{ marginTop: 8 }}>
        Rapports en direct du cycle BTC, gardés en mémoire dans la base (écriture réduite : changement ou 1 fois par minute et par agent). Les 9 agents de l'Or ne servent pas le BTC.
      </div>
    </section>
  );
}
