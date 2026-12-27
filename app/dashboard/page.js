"use client";

// Signaux séparés par robot (séparation Or / BTC, 27 décembre 2026) :
// une section Or (XAUUSD) et une section BTC (BTCUSD), chacune filtrée
// par symbole, avec ses compteurs. Plus de liste mélangée.

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabase";

const ROBOTS = [
  { symbol: "XAUUSD", titre: "🥇 Signaux Or — XAUUSD", href: "/dashboard-ia/or", couleur: "#f7b731" },
  { symbol: "BTCUSD", titre: "₿ Signaux BTC — BTCUSD", href: "/dashboard-ia/btc", couleur: "#f7931a" },
];

function CarteSignal({ signal }) {
  const nomAgent =
    signal.agents_ia?.nom_agent ||
    signal.nom_agent ||
    signal.strategy ||
    (signal.agent_id ? `Agent ${signal.agent_id}` : "Agent IA");

  const typeSignal =
    signal.type_signal || signal.signal || signal.action || "SIGNAL";

  const couleurType =
    String(typeSignal).toUpperCase().includes("BUY")
      ? "#00e6a8"
      : String(typeSignal).toUpperCase().includes("SELL")
      ? "#ff4d6d"
      : "#5ee7ff";

  return (
    <div
      style={{
        background: "rgba(4, 15, 34, 0.9)",
        border: "1px solid rgba(94,231,255,0.18)",
        borderRadius: "10px",
        padding: "12px 14px",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px",
          marginBottom: "6px",
        }}
      >
        <strong style={{ fontSize: "13px", color: "#dceeff" }}>{nomAgent}</strong>
        <span
          style={{
            fontSize: "11px",
            fontWeight: 800,
            padding: "3px 8px",
            borderRadius: "999px",
            border: `1px solid ${couleurType}`,
            color: couleurType,
          }}
        >
          {signal.symbol ? `${signal.symbol} — ` : ""}{typeSignal}
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
          gap: "8px",
          fontSize: "11px",
          color: "#9fc3e0",
          marginTop: "6px",
        }}
      >
        <div>
          <span style={{ color: "#6f9cc4" }}>Entrée : </span>
          <strong style={{ color: "#5ee7ff" }}>{signal.prix_entree ?? "—"}</strong>
        </div>
        <div>
          <span style={{ color: "#6f9cc4" }}>Stop Loss : </span>
          <strong style={{ color: "#ff8095" }}>{signal.stop_loss ?? "—"}</strong>
        </div>
        <div>
          <span style={{ color: "#6f9cc4" }}>Take Profit : </span>
          <strong style={{ color: "#00e6a8" }}>{signal.take_profit ?? "—"}</strong>
        </div>
      </div>

      {signal.commentaire_ia && (
        <div
          style={{
            marginTop: "8px",
            fontSize: "11px",
            color: "#9fc3e0",
            background: "rgba(0, 12, 30, 0.55)",
            borderRadius: "6px",
            padding: "6px 8px",
          }}
        >
          {signal.commentaire_ia}
        </div>
      )}

      {signal.cree_le && (
        <div style={{ marginTop: "6px", fontSize: "10px", color: "#6f9cc4" }}>
          {new Date(signal.cree_le).toLocaleString("fr-FR")}
        </div>
      )}
    </div>
  );
}

export default function DashboardPage() {
  const [signauxParRobot, setSignauxParRobot] = useState({ XAUUSD: [], BTCUSD: [] });
  const [statsParRobot, setStatsParRobot] = useState({
    XAUUSD: { total: null, buy: null, sell: null },
    BTCUSD: { total: null, buy: null, sell: null },
  });
  const [erreur, setErreur] = useState("");
  const [chargement, setChargement] = useState(true);
  const [utilisateur, setUtilisateur] = useState("ateoariirai");

  const chargerSignaux = useCallback(async () => {
    setChargement(true);
    setErreur("");

    try {
      const resultats = {};
      const stats = {};
      for (const { symbol } of ROBOTS) {
        const { data, error } = await supabase
          .from("signaux_marche")
          .select("*")
          .eq("symbol", symbol)
          .order("cree_le", { ascending: false })
          .limit(20);
        if (error) throw error;
        resultats[symbol] = data || [];

        const compter = async (typeSignal) => {
          let q = supabase
            .from("signaux_marche")
            .select("id", { count: "exact", head: true })
            .eq("symbol", symbol);
          if (typeSignal) q = q.eq("type_signal", typeSignal);
          const { count, error: err } = await q;
          return err ? null : count;
        };
        const [total, buy, sell] = await Promise.all([
          compter(null),
          compter("BUY"),
          compter("SELL"),
        ]);
        stats[symbol] = { total, buy, sell };
      }
      setSignauxParRobot(resultats);
      setStatsParRobot(stats);
    } catch (e) {
      console.error("Erreur Supabase signaux_marche :", e?.message);
      setErreur(e?.message || "Erreur de connexion à Supabase");
      setSignauxParRobot({ XAUUSD: [], BTCUSD: [] });
    } finally {
      setChargement(false);
    }
  }, []);

  const chargerUtilisateur = useCallback(async () => {
    try {
      const { data } = await supabase.auth.getUser();
      if (data?.user?.email) {
        setUtilisateur(data.user.email.split("@")[0]);
      } else if (data?.user?.id) {
        setUtilisateur(data.user.id.slice(0, 8));
      }
    } catch {
      // Valeur par défaut conservée
    }
  }, []);

  useEffect(() => {
    chargerSignaux();
    chargerUtilisateur();
  }, [chargerSignaux, chargerUtilisateur]);

  return (
    <main
      style={{
        minHeight: "100vh",
        padding: "28px",
        background:
          "radial-gradient(circle at 20% 10%, #0b2149 0%, #050b18 55%, #02050d 100%)",
        color: "#dceeff",
        fontFamily:
          "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        boxSizing: "border-box",
      }}
    >
      <div style={{ maxWidth: "1100px", margin: "0 auto" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "20px",
          }}
        >
          <div>
            <h1
              style={{
                margin: 0,
                fontSize: "22px",
                fontWeight: 800,
                color: "#5ee7ff",
                textShadow: "0 0 12px rgba(94,231,255,0.45)",
              }}
            >
              Tableau de bord TradeGenius AI
            </h1>
            <p style={{ margin: "4px 0 0", fontSize: "12px", color: "#6f9cc4" }}>
              Signaux séparés : robot Or d'un côté, robot BTC de l'autre
            </p>
          </div>

          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={chargerSignaux}
              disabled={chargement}
              style={{
                background: "rgba(94,231,255,0.14)",
                border: "1px solid rgba(94,231,255,0.45)",
                color: "#5ee7ff",
                borderRadius: "8px",
                padding: "8px 14px",
                fontSize: "12px",
                fontWeight: 700,
                cursor: chargement ? "not-allowed" : "pointer",
              }}
            >
              {chargement ? "Chargement..." : "🔄 Rafraîchir"}
            </button>

            <Link
              href="/dashboard-ia/or"
              style={{
                background: "linear-gradient(90deg, #b8860b, #f7b731)",
                color: "#ffffff",
                borderRadius: "8px",
                padding: "8px 14px",
                fontSize: "12px",
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              🥇 Écran Or
            </Link>
            <Link
              href="/dashboard-ia/btc"
              style={{
                background: "linear-gradient(90deg, #c46a00, #f7931a)",
                color: "#ffffff",
                borderRadius: "8px",
                padding: "8px 14px",
                fontSize: "12px",
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              ₿ Écran BTC
            </Link>
            <Link
              href="/dashboard-ia"
              style={{
                background: "linear-gradient(90deg, #00d4ff, #7b2ff7)",
                color: "#ffffff",
                borderRadius: "8px",
                padding: "8px 14px",
                fontSize: "12px",
                fontWeight: 700,
                textDecoration: "none",
                boxShadow: "0 0 16px rgba(94,231,255,0.45)",
              }}
            >
              🚀 Dashboard IA commun
            </Link>
          </div>
        </div>

        {erreur && (
          <div
            style={{
              background: "rgba(255, 77, 109, 0.12)",
              border: "1px solid rgba(255, 77, 109, 0.55)",
              color: "#ff8095",
              borderRadius: "10px",
              padding: "12px 14px",
              marginBottom: "18px",
              fontSize: "13px",
              fontWeight: 600,
            }}
          >
            ⚠️ Erreur de connexion : {erreur}
          </div>
        )}

        {ROBOTS.map((robot) => {
          const signaux = signauxParRobot[robot.symbol] || [];
          const stats = statsParRobot[robot.symbol];
          return (
            <section
              key={robot.symbol}
              style={{
                background: "rgba(3, 12, 28, 0.78)",
                border: `1px solid ${robot.couleur}`,
                borderRadius: "14px",
                padding: "18px",
                marginBottom: "18px",
                boxShadow: "0 0 24px rgba(94,231,255,0.08) inset",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "8px",
                  marginBottom: "14px",
                }}
              >
                <h2 style={{ margin: 0, fontSize: "15px", fontWeight: 800, color: robot.couleur }}>
                  {robot.titre}
                </h2>
                <span style={{ fontSize: "11px", color: "#9fc3e0" }}>
                  Total : <strong style={{ color: "#5ee7ff" }}>{stats.total ?? "--"}</strong>
                  {" — "}BUY : <strong style={{ color: "#00e6a8" }}>{stats.buy ?? "--"}</strong>
                  {" — "}SELL : <strong style={{ color: "#ff4d6d" }}>{stats.sell ?? "--"}</strong>
                </span>
              </div>

              {chargement ? (
                <div style={{ textAlign: "center", padding: "34px 10px", color: "#9fc3e0", fontSize: "13px" }}>
                  Chargement des signaux {robot.symbol} depuis Supabase...
                </div>
              ) : signaux.length === 0 ? (
                <div
                  style={{
                    textAlign: "center",
                    padding: "34px 10px",
                    border: "1px dashed rgba(94,231,255,0.2)",
                    borderRadius: "10px",
                  }}
                >
                  <div style={{ fontSize: "26px", marginBottom: "8px" }}>📬</div>
                  <div style={{ fontSize: "14px", fontWeight: 700, color: "#dceeff" }}>
                    Aucun signal {robot.symbol} pour l'instant
                  </div>
                  <div style={{ fontSize: "12px", color: "#6f9cc4", marginTop: "4px" }}>
                    Les signaux de ce robot apparaîtront ici, séparés de l'autre robot.
                  </div>
                </div>
              ) : (
                <div style={{ display: "grid", gap: "10px" }}>
                  {signaux.map((signal) => (
                    <CarteSignal key={signal.id || `${robot.symbol}-${signal.cree_le}`} signal={signal} />
                  ))}
                </div>
              )}
            </section>
          );
        })}

        <section
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: "12px",
          }}
        >
          <div
            style={{
              background: "rgba(3, 12, 28, 0.78)",
              border: "1px solid rgba(94, 231, 255, 0.2)",
              borderRadius: "12px",
              padding: "14px 16px",
            }}
          >
            <div style={{ fontSize: "11px", color: "#6f9cc4" }}>Statut système</div>
            <div
              style={{
                marginTop: "6px",
                fontSize: "14px",
                fontWeight: 800,
                color: erreur ? "#ff4d6d" : "#00e6a8",
              }}
            >
              {erreur ? "🔴 Déconnecté" : "🟢 En ligne"}
            </div>
          </div>

          <div
            style={{
              background: "rgba(3, 12, 28, 0.78)",
              border: "1px solid rgba(94, 231, 255, 0.2)",
              borderRadius: "12px",
              padding: "14px 16px",
            }}
          >
            <div style={{ fontSize: "11px", color: "#6f9cc4" }}>Signaux Or visibles</div>
            <div style={{ marginTop: "6px", fontSize: "14px", fontWeight: 800, color: "#f7b731" }}>
              {signauxParRobot.XAUUSD.length}
            </div>
          </div>

          <div
            style={{
              background: "rgba(3, 12, 28, 0.78)",
              border: "1px solid rgba(94, 231, 255, 0.2)",
              borderRadius: "12px",
              padding: "14px 16px",
            }}
          >
            <div style={{ fontSize: "11px", color: "#6f9cc4" }}>Signaux BTC visibles</div>
            <div style={{ marginTop: "6px", fontSize: "14px", fontWeight: 800, color: "#f7931a" }}>
              {signauxParRobot.BTCUSD.length}
            </div>
          </div>

          <div
            style={{
              background: "rgba(3, 12, 28, 0.78)",
              border: "1px solid rgba(94, 231, 255, 0.2)",
              borderRadius: "12px",
              padding: "14px 16px",
            }}
          >
            <div style={{ fontSize: "11px", color: "#6f9cc4" }}>Connecté en tant que</div>
            <div style={{ marginTop: "6px", fontSize: "14px", fontWeight: 800, color: "#dceeff" }}>
              {utilisateur}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
