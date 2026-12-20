"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { supabase } from "../supabase";

export default function DashboardPage() {
  const [signaux, setSignaux] = useState([]);
  const [erreur, setErreur] = useState("");
  const [chargement, setChargement] = useState(true);
  const [utilisateur, setUtilisateur] = useState("ateoariirai");

  const chargerSignaux = useCallback(async () => {
    setChargement(true);
    setErreur("");

    try {
      // CORRECTION : la table s'appelle "signaux_marche" et non "signaux"
      const { data, error } = await supabase
        .from("signaux_marche")
        .select("*")
        .order("cree_le", { ascending: false })
        .limit(20);

      if (error) {
        console.error("Erreur Supabase signaux_marche :", error.message);
        setErreur(error.message);
        setSignaux([]);
      } else {
        setSignaux(data || []);
      }
    } catch (e) {
      console.error("Erreur réseau Supabase :", e);
      setErreur(e?.message || "Erreur de connexion à Supabase");
      setSignaux([]);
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
      // On garde la valeur par défaut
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
        {/* En-tête */}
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
              Supervision des signaux générés par vos agents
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
              🚀 Ouvrir Dashboard IA
            </Link>
          </div>
        </div>

        {/* Message d'erreur */}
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

        {/* Section Derniers signaux générés */}
        <section
          style={{
            background: "rgba(3, 12, 28, 0.78)",
            border: "1px solid rgba(94, 231, 255, 0.22)",
            borderRadius: "14px",
            padding: "18px",
            marginBottom: "18px",
            boxShadow: "0 0 24px rgba(94,231,255,0.08) inset",
          }}
        >
          <h2
            style={{
              margin: "0 0 14px",
              fontSize: "15px",
              fontWeight: 800,
              color: "#00e6a8",
            }}
          >
            📡 Derniers signaux générés
          </h2>

          {chargement ? (
            <div
              style={{
                textAlign: "center",
                padding: "34px 10px",
                color: "#9fc3e0",
                fontSize: "13px",
              }}
            >
              Chargement des signaux depuis Supabase...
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
                Aucun signal pour l'instant
              </div>
              <div style={{ fontSize: "12px", color: "#6f9cc4", marginTop: "4px" }}>
                Les signaux apparaîtront ici une fois générés par les agents
              </div>
            </div>
          ) : (
            <div style={{ display: "grid", gap: "10px" }}>
              {signaux.map((signal) => {
                const nomAgent =
                  signal.agents_ia?.nom_agent ||
                  signal.nom_agent ||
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
                    key={signal.id || `${nomAgent}-${signal.cree_le}`}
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
                      <strong style={{ fontSize: "13px", color: "#dceeff" }}>
                        {nomAgent}
                      </strong>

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
                        {typeSignal}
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
                        <strong style={{ color: "#5ee7ff" }}>
                          {signal.prix_entree ?? "—"}
                        </strong>
                      </div>
                      <div>
                        <span style={{ color: "#6f9cc4" }}>Stop Loss : </span>
                        <strong style={{ color: "#ff8095" }}>
                          {signal.stop_loss ?? "—"}
                        </strong>
                      </div>
                      <div>
                        <span style={{ color: "#6f9cc4" }}>Take Profit : </span>
                        <strong style={{ color: "#00e6a8" }}>
                          {signal.take_profit ?? "—"}
                        </strong>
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
                      <div
                        style={{
                          marginTop: "6px",
                          fontSize: "10px",
                          color: "#6f9cc4",
                        }}
                      >
                        {new Date(signal.cree_le).toLocaleString("fr-FR")}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 3 cartes du bas */}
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
            <div style={{ fontSize: "11px", color: "#6f9cc4" }}>Signaux visibles</div>
            <div
              style={{
                marginTop: "6px",
                fontSize: "14px",
                fontWeight: 800,
                color: "#5ee7ff",
              }}
            >
              {signaux.length}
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
            <div style={{ fontSize: "11px", color: "#6f9cc4" }}>
              Connecté en tant que
            </div>
            <div
              style={{
                marginTop: "6px",
                fontSize: "14px",
                fontWeight: 800,
                color: "#dceeff",
              }}
            >
              {utilisateur}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}"use client";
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
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #050a12 0%, #0f1729 100%)',
      color: '#00ffff',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'system-ui, sans-serif'
    }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: '24px', marginBottom: '12px' }}>⚡</div>
        <div>Initialisation de TRADEGENIUS.AI...</div>
      </div>
    </div>
  );

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #050a12 0%, #0a1628 50%, #0f1729 100%)',
      color: '#e6f0f8',
      fontFamily: 'system-ui, sans-serif',
      padding: '24px'
    }}>
      {/* En-tête */}
      <header style={{
        borderBottom: '1px solid rgba(0, 255, 255, 0.15)',
        paddingBottom: '20px',
        marginBottom: '24px'
      }}>
        <h1 style={{
          color: '#00ffff',
          fontSize: '28px',
          fontWeight: 600,
          margin: 0,
          letterSpacing: '1px'
        }}>
          TRADEGENIUS.AI — Tableau de bord IA
        </h1>
        <p style={{
          color: '#6b8a9c',
          marginTop: '6px',
          fontSize: '14px'
        }}>
          Surveillance intelligente • Marchés XAUUSD / BTCUSD
        </p>
      </header>

      {/* Message d'erreur s'il y en a un */}
      {erreur && (
        <div style={{
          background: 'rgba(255, 68, 68, 0.08)',
          border: '1px solid rgba(255, 68, 68, 0.3)',
          padding: '14px 18px',
          borderRadius: '8px',
          marginBottom: '24px',
          color: '#ff7777'
        }}>
          <strong>⚠️ Erreur de connexion :</strong> {erreur}
        </div>
      )}

      {/* Contenu principal */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '24px' }}>
        {/* Section Signaux */}
        <div style={{
          background: 'rgba(0, 40, 70, 0.15)',
          border: '1px solid rgba(0, 255, 255, 0.1)',
          borderRadius: '12px',
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0, 100, 150, 0.05)'
        }}>
          <h2 style={{
            fontSize: '18px',
            marginBottom: '18px',
            color: '#22ff66',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <span>📡</span> Derniers signaux générés
          </h2>
          
          {signaux.length === 0 ? (
            <div style={{
              textAlign: 'center',
              padding: '40px 20px',
              color: '#5a7a8c'
            }}>
              <div style={{ fontSize: '32px', marginBottom: '12px' }}>📭</div>
              <p>Aucun signal pour l'instant</p>
              <p style={{ fontSize: '13px', marginTop: '4px' }}>
                Les signaux apparaîtront ici une fois générés par les agents
              </p>
            </div>
          ) : (
            <pre style={{
              background: 'rgba(0, 0, 0, 0.25)',
              padding: '18px',
              borderRadius: '8px',
              fontSize: '13px',
              overflowX: 'auto',
              color: '#b8e8f0',
              maxHeight: '400px',
              overflowY: 'auto'
            }}>
              {JSON.stringify(signaux, null, 2)}
            </pre>
          )}
        </div>

        {/* Infos système */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '16px'
        }}>
          <div style={{
            background: 'rgba(0, 80, 120, 0.1)',
            border: '1px solid rgba(0, 200, 255, 0.15)',
            borderRadius: '10px',
            padding: '16px'
          }}>
            <div style={{ fontSize: '13px', color: '#6b9aac', marginBottom: '6px' }}>Statut système</div>
            <div style={{ fontSize: '18px', color: '#22ff66', fontWeight: 500 }}>✅ En ligne</div>
          </div>
          <div style={{
            background: 'rgba(0, 80, 120, 0.1)',
            border: '1px solid rgba(0, 200, 255, 0.15)',
            borderRadius: '10px',
            padding: '16px'
          }}>
            <div style={{ fontSize: '13px', color: '#6b9aac', marginBottom: '6px' }}>Signaux visibles</div>
            <div style={{ fontSize: '18px', color: '#00ffff', fontWeight: 500 }}>{signaux.length}</div>
          </div>
          <div style={{
            background: 'rgba(0, 80, 120, 0.1)',
            border: '1px solid rgba(0, 200, 255, 0.15)',
            borderRadius: '10px',
            padding: '16px'
          }}>
            <div style={{ fontSize: '13px', color: '#6b9aac', marginBottom: '6px' }}>Connecté en tant que</div>
            <div style={{ fontSize: '15px', color: '#ffffff', fontWeight: 500 }}>
              {user?.email?.split('@')[0] || 'Utilisateur'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
