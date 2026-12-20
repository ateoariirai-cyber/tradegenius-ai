
"use client";

import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/lib/supabase";

const agents = [
  "Market Intelligence",
  "Technical Analyst",
  "Signal Engine",
  "Liquidity Hunter",
  "Volume Intelligence",
  "News Intelligence",
  "AI Supervisor",
  "Risk Guardian",
  "Execution Engine",
];

function valeur(signal, champs) {
  for (const champ of champs) {
    if (signal?.[champ] !== undefined && signal?.[champ] !== null) {
      return String(signal[champ]);
    }
  }
  return "—";
}

function dateFormat(date) {
  if (!date) return "—";

  const parsed = new Date(date);

  if (Number.isNaN(parsed.getTime())) return "—";

  return parsed.toLocaleString("fr-FR", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

export default function Dashboard() {
  const [user, setUser] = useState(null);
  const [signaux, setSignaux] = useState([]);
  const [erreur, setErreur] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [actualisation, setActualisation] = useState(false);

  const chargerDonnees = useCallback(async () => {
    try {
      setErreur(null);

      const { data, error } = await supabase
        .from("signaux")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(10);

      if (error) throw error;

      setSignaux(data || []);
    } catch (e) {
      console.error("Erreur Supabase :", e);
      setErreur(e.message);
    }
  }, []);

  useEffect(() => {
    let actif = true;

    async function initialiser() {
      try {
        const { data, error } = await supabase.auth.getSession();

        if (!actif) return;

        if (error || !data.session) {
          setErreur("Session utilisateur indisponible.");
          setChargement(false);
          return;
        }

        setUser(data.session.user);

        const { data: signauxData, error: signauxError } =
          await supabase
            .from("signaux")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(10);

        if (!actif) return;

        if (signauxError) throw signauxError;

        setSignaux(signauxData || []);
      } catch (e) {
        if (actif) setErreur(e.message);
      } finally {
        if (actif) setChargement(false);
      }
    }

    initialiser();

    return () => {
      actif = false;
    };
  }, []);

  async function actualiser() {
    setActualisation(true);
    await chargerDonnees();
    setActualisation(false);
  }

  async function deconnexion() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      setErreur(error.message);
    }
  }

  if (chargement) {
    return (
      <div className="main-content">
        Initialisation du centre de contrôle...
      </div>
    );
  }

  const email = user?.email || "Utilisateur";

  return (
    <div className="dashboard">
      <aside className="sidebar">
        <div className="brand">
          TRADE<span>GENIUS</span>.AI
          <small>TRADING INTELLIGENCE</small>
        </div>

        <div className="nav-label">WORKSPACE</div>

        <a href="#overview" className="nav-item active">
          <span>◈</span><span>Vue générale</span>
        </a>

        <a href="#markets" className="nav-item">
          <span>⌁</span><span>Marchés</span>
        </a>

        <a href="#agents" className="nav-item">
          <span>◎</span><span>Agents IA</span>
        </a>

        <a href="#risk" className="nav-item">
          <span>⬡</span><span>Gestion du risque</span>
        </a>

        <a href="#signals" className="nav-item">
          <span>≋</span><span>Historique des signaux</span>
        </a>

        <div className="nav-label">SYSTEM</div>

        <a href="#execution" className="nav-item">
          <span>⌘</span><span>Exécution MT5</span>
        </a>

        <div className="sidebar-bottom">
          <div className="agent-state">
            TRADEGENIUS.AI · V1
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar" id="overview">
          <div>
            <div className="eyebrow">
              AUTONOMOUS TRADING INTELLIGENCE
            </div>

            <h1 className="page-title">
              Centre de contrôle
            </h1>

            <div className="subtitle">
              Surveillance et pilotage de votre architecture de trading.
            </div>
          </div>

          <div>
            <div className="user-chip">{email}</div>

            <button
              className="action-button"
              style={{ marginTop: 8, width: "100%" }}
              onClick={deconnexion}
            >
              Déconnexion
            </button>
          </div>
        </header>

        {erreur && (
          <div className="error-box">
            ERREUR SYSTÈME : {erreur}
          </div>
        )}

        <div className="metrics-grid">
          <section className="metric-card">
            <div className="metric-label">MARCHÉ XAUUSD</div>
            <div className="metric-value cyan">—</div>
            <div className="metric-note">
              Cours non connecté
            </div>
          </section>

          <section className="metric-card">
            <div className="metric-label">MARCHÉ BTC</div>
            <div className="metric-value cyan">—</div>
            <div className="metric-note">
              Cours non connecté
            </div>
          </section>

          <section className="metric-card">
            <div className="metric-label">SIGNAUX ENREGISTRÉS</div>
            <div className="metric-value green">
              {signaux.length}
            </div>
            <div className="metric-note">
              10 derniers résultats chargés au maximum
            </div>
          </section>

          <section className="metric-card">
            <div className="metric-label">ÉTAT DU SYSTÈME</div>
            <div className="metric-value gold">
              SURVEILLANCE
            </div>
            <div className="metric-note">
              Connexions à vérifier
            </div>
          </section>
        </div>

        <section id="markets">
          <h2 className="section-title">
            Intelligence de marché
          </h2>

          <div className="content-grid">
            <div className="panel">
              <div className="panel-heading">
                <span>MARKET OVERVIEW</span>
                <span className="status">
                  Données à connecter
                </span>
              </div>

              <div className="empty-state">
                <div style={{ fontSize: 28, marginBottom: 12 }}>
                  ◈
                </div>

                Les flux de marché XAUUSD et BTC seront affichés
                après raccordement au moteur de données.
              </div>
            </div>

            <div className="panel">
              <div className="panel-heading">
                <span>DÉCISION STRATÉGIQUE</span>
                <span className="status">
                  Non disponible
                </span>
              </div>

              <div className="empty-state">
                Aucun signal stratégique n'est calculé par cette
                interface seule.
              </div>
            </div>
          </div>
        </section>

        <section id="agents">
          <h2 className="section-title">
            Architecture des agents intelligents
          </h2>

          <div className="panel">
            <div className="panel-heading">
              <span>AI AGENT NETWORK</span>
              <span className="status">
                État opérationnel non vérifié
              </span>
            </div>

            <div className="agent-list">
              {agents.map((agent) => (
                <div className="agent-row" key={agent}>
                  <span>{agent}</span>
                  <span className="agent-state">
                    État à vérifier
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="risk">
          <h2 className="section-title">
            Protection du capital
          </h2>

          <div className="panel">
            <div className="panel-heading">
              <span>RISK GUARDIAN</span>
              <span className="status">
                Paramètre de référence
              </span>
            </div>

            <div className="risk-box">
              <div className="metric-label">
                LIMITE DE PERTE JOURNALIÈRE
              </div>

              <div className="risk-value">1 %</div>

              <div className="metric-note">
                Limite définie dans les spécifications du projet.
                Son application effective doit être vérifiée
                dans le moteur de risque.
              </div>
            </div>
          </div>
        </section>

        <section id="signals">
          <h2 className="section-title">
            Historique des signaux
          </h2>

          <div className="panel">
            <div className="panel-heading">
              <span>DERNIÈRES ACTIVITÉS</span>

              <button
                className="action-button"
                onClick={actualiser}
                disabled={actualisation}
              >
                {actualisation ? "Actualisation..." : "Actualiser"}
              </button>
            </div>

            {signaux.length === 0 ? (
              <div className="empty-state">
                Aucun signal enregistré dans la table signaux.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="signal-table">
                  <thead>
                    <tr>
                      <th>DATE</th>
                      <th>MARCHÉ</th>
                      <th>DIRECTION</th>
                      <th>TYPE</th>
                      <th>STATUT</th>
                    </tr>
                  </thead>

                  <tbody>
                    {signaux.map((signal, index) => (
                      <tr key={signal.id ?? index}>
                        <td>{dateFormat(signal.created_at)}</td>
                        <td>
                          {valeur(signal, [
                            "symbol",
                            "market",
                            "actif"
                          ])}
                        </td>
                        <td>
                          {valeur(signal, [
                            "direction",
                            "action",
                            "side"
                          ])}
                        </td>
                        <td>
                          {valeur(signal, [
                            "type",
                            "signal_type"
                          ])}
                        </td>
                        <td>
                          {valeur(signal, [
                            "status",
                            "statut"
                          ])}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        <section id="execution">
          <h2 className="section-title">
            Centre d'exécution
          </h2>

          <div className="panel">
            <div className="panel-heading">
              <span>METATRADER 5 · XM</span>
              <span className="status">
                Connexion non vérifiée
              </span>
            </div>

            <div className="empty-state">
              Le statut MT5, les positions et les ordres seront
              affichés après raccordement au programme Python.
            </div>
          </div>
        </section>

        <footer className="footer-note">
          TRADEGENIUS.AI · TRADING INTELLIGENCE PLATFORM
        </footer>
      </main>
    </div>
  );
}
