"use client";

import React, { useState, useEffect, useCallback } from "react";
import { supabase } from "../../lib/supabase";
import { useRobots } from "./robots-context";

const AGENTS_META = [
  { id: "risk_guardian", step: "0️⃣", name: "Risk Guardian", role: "Veto absolu" },
  { id: "data_engine", step: "0.5️⃣", name: "Data Engine", role: "Données LIVE" },
  { id: "news_intelligence", step: "1️⃣", name: "News Intelligence", role: "Annonces économiques" },
  { id: "liquidity_hunter", step: "2️⃣", name: "Liquidity Hunter", role: "Sweeps M5" },
  { id: "volume_sniper", step: "3️⃣", name: "Volume Sniper", role: "Volume Profile" },
  { id: "market_intel", step: "4️⃣", name: "Market Intel + Technical", role: "MSS, FVG, EMA" },
  { id: "order_flow", step: "5️⃣", name: "Order Flow / Stratégie", role: "BUY / SELL / NO_TRADE" },
  { id: "trailing_stop", step: "6️⃣", name: "Trailing Stop", role: "Break-even + trailing" },
  { id: "sniper_entry", step: "7️⃣", name: "Sniper Entry", role: "Validation finale" },
];

// Rapports filtrés par robot : chaque écran ne voit que les rapports
// de son symbole, un rapport BTC n'écrase plus celui de l'Or.
export default function AgentsReport({ symbol }) {
  const { rapportsAgents } = useRobots();
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);

  const [erreurLecture, setErreurLecture] = useState("");

  const charger = useCallback(async () => {
    setLoading(true);
    // Le schéma exact de agent_reports n'a jamais été vérifié dans
    // Supabase : si le tri par cree_le ou le filtre symbol échoue
    // (colonne absente), on réessaie sans, et on affiche l'erreur
    // au lieu de laisser le tableau vide en silence.
    let requete = supabase
      .from("agent_reports")
      .select("*")
      .order("cree_le", { ascending: false })
      .limit(100);
    if (symbol) requete = requete.eq("symbol", symbol);
    let { data, error } = await requete;
    if (error) {
      ({ data, error } = await supabase
        .from("agent_reports")
        .select("*")
        .limit(200));
      if (!error && symbol) {
        data = (data || []).filter((r) => !r.symbol || r.symbol === symbol);
      }
    }
    if (error) {
      setErreurLecture(error.message || "Lecture des rapports impossible.");
    } else {
      setErreurLecture("");
      setReports(data || []);
    }
    setLoading(false);
  }, [symbol]);

  useEffect(() => {
    charger();
    const ch = supabase
      .channel(`agent_reports_rt_${symbol || "tous"}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "agent_reports",
          ...(symbol ? { filter: `symbol=eq.${symbol}` } : {}),
        },
        charger
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [charger, symbol]);

  const lastByAgent = {};
  for (const r of reports) {
    if (!lastByAgent[r.agent_id]) lastByAgent[r.agent_id] = r;
  }
  // Rapports en direct du cycle en cours : ils priment sur la base
  // (la table agent_reports n'existe pas encore dans Supabase).
  const directs = (symbol && rapportsAgents[symbol]) || {};
  for (const [id, r] of Object.entries(directs)) lastByAgent[id] = r;
  const aDesRapportsDirects = Object.keys(directs).length > 0;

  return (
    <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.45)" }}>
      <div className="dia-panel-header">
        <span className="dia-panel-title">📋 Rapport des 9 Agents{symbol ? ` — ${symbol}` : ""}</span>
        <button type="button" className="dia-btn-agent" onClick={charger}>
          🔄 Rafraîchir
        </button>
      </div>

      <table style={{ width: "100%", fontSize: 12, color: "#dceeff", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ color: "#6f9cc4", textTransform: "uppercase", fontSize: 10 }}>
            <th style={{ textAlign: "left", padding: "6px 4px" }}>Agent</th>
            <th style={{ textAlign: "left", padding: "6px 4px" }}>Rôle</th>
            <th style={{ textAlign: "left", padding: "6px 4px" }}>Statut</th>
            <th style={{ textAlign: "left", padding: "6px 4px" }}>Dernier rapport</th>
            <th style={{ textAlign: "left", padding: "6px 4px" }}>Heure</th>
          </tr>
        </thead>
        <tbody>
          {AGENTS_META.map((a) => {
            const rep = lastByAgent[a.id];
            const dotColor =
              !rep ? "#6f9cc4"
              : rep.status === "ok" ? "#00e6a8"
              : rep.status === "veto" ? "#ff5f9e"
              : rep.status === "error" ? "#ff4d6d"
              : "#f7b731";
            return (
              <tr key={a.id} style={{ borderTop: "1px solid rgba(94,231,255,0.12)" }}>
                <td style={{ padding: "6px 4px" }}>{a.step} {a.name}</td>
                <td style={{ padding: "6px 4px", color: "#9fc3e0" }}>{a.role}</td>
                <td style={{ padding: "6px 4px" }}>
                  <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, background: dotColor, marginRight: 6 }} />
                  {rep ? rep.status : "idle"}
                </td>
                <td style={{ padding: "6px 4px", color: "#9fc3e0", maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {rep ? rep.report : "Aucun rapport"}
                </td>
                <td style={{ padding: "6px 4px", color: "#6f9cc4", fontSize: 10 }}>
                  {rep ? new Date(rep.cree_le).toLocaleString() : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {loading && <div style={{ fontSize: 11, color: "#6f9cc4", marginTop: 6 }}>Chargement...</div>}
      {erreurLecture && !aDesRapportsDirects && (
        <div style={{ fontSize: 11, color: "#ff8fab", marginTop: 6 }}>
          Rapports illisibles dans Supabase : {erreurLecture}
        </div>
      )}
      {erreurLecture && aDesRapportsDirects && (
        <div style={{ fontSize: 11, color: "#6f9cc4", marginTop: 6 }}>
          Rapports en direct du cycle (historique Supabase non disponible).
        </div>
      )}
    </section>
  );
}
