"use client";

// Écran d'un seul robot (Or ou BTC). Le même composant sert aux deux
// pages séparées, mais chaque page ne reçoit que les données de son
// symbole : état, journal, signaux, rapports et statistiques filtrés.
// Les cycles eux-mêmes vivent dans robots-context.jsx (layout), donc
// quitter cet écran n'arrête pas l'autre robot.

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRobots, ROBOT_OR, ROBOT_SWITCH } from "./robots-context";
import AgentsReport from "./AgentsReport";
import BtcAgentsReport from "./BtcAgentsReport";
import OrderFlowChart from "./OrderFlowChart";
import FullscreenButton from "./FullscreenButton";
import EclairButton from "./EclairButton";
import { calculerPenalites, textePenalite } from "../../lib/auto-correction";
import { classerRaisonSortie } from "../../lib/raisons-sortie";

const LIBELLES = {
  XAUUSD: {
    titre: "Robot Or — XAUUSD",
    badge: "XAUUSD → AMD + ICT GOLD",
    strategie: "📈 AMD + ICT GOLD (Accumulation · Manipulation · Distribution · Order Block · Premium/Discount — Londres 22h Tahiti & New York 4h30 Tahiti)",
    attente: "Lance le cycle pour analyser XAUUSD.",
  },
  BTCUSD: {
    titre: "Robot BTC — BTCUSD",
    badge: "BTCUSD → BTC TENDANCE",
    strategie: "📈 BTC TENDANCE (Régime H4 · Cassure H1 · Retest M15)",
    attente: "Lance le cycle pour analyser BTCUSD.",
  },
};


// Mémoire du robot (2026-12-29) : heure de Polynésie, score lu dans
// le commentaire du signal, résultat seulement s'il est en base.
function heureTahiti(valeur) {
  if (!valeur) return "heure non enregistrée";
  const d = new Date(valeur);
  if (Number.isNaN(d.getTime())) return "heure non enregistrée";
  return d.toLocaleString("fr-FR", {
    timeZone: "Pacific/Tahiti",
    day: "2-digit", month: "2-digit",
    hour: "2-digit", minute: "2-digit",
  }) + " (Tahiti)";
}
function scoreSignal(s) {
  const m = /SCORE_PCT=([0-9]+(?:\.[0-9]+)?)/.exec(s.commentaire_ia || "");
  return m ? `${m[1]} %` : null;
}
function resultatSignal(s) {
  const v = s.pnl ?? s.resultat ?? s.profit ?? null;
  return v == null || v === "" ? null : `${Number(v) >= 0 ? "+" : ""}${v} USD`;
}

// Bilan discipline (2026-12-29) : lit les trades fermés avec pnl
// enregistré en base ; les signaux sans pnl sont exclus des
// statistiques et comptés à part. Depuis l'auto-correction
// encadrée (2026-12-29), le bilan affiche aussi les pénalités de
// seuil actives : après une perte, le même motif doit passer un
// seuil relevé pendant 24 h (voir lib/auto-correction.js).
function pnlSignal(s) {
  const v = s.pnl ?? s.resultat ?? s.profit ?? null;
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function statsTrades(trades) {
  const n = trades.length;
  if (!n) return null;
  const gains = trades.filter((t) => t.pnl > 0);
  const pertes = trades.filter((t) => t.pnl < 0);
  const total = trades.reduce((a, t) => a + t.pnl, 0);
  return {
    n,
    reussite: Math.round((gains.length / n) * 100),
    gainMoyen: gains.length ? gains.reduce((a, t) => a + t.pnl, 0) / gains.length : null,
    perteMoyenne: pertes.length ? pertes.reduce((a, t) => a + t.pnl, 0) / pertes.length : null,
    total,
    meilleur: Math.max(...trades.map((t) => t.pnl)),
    pire: Math.min(...trades.map((t) => t.pnl)),
  };
}
function fmtUsd(v) {
  return v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)} $`;
}
function ligneStats(label, st) {
  if (!st) return `${label} : aucun trade fermé avec résultat enregistré.`;
  return `${label} : ${st.n} trade(s) fermé(s), réussite ${st.reussite} %, total ${fmtUsd(st.total)}, gain moyen ${fmtUsd(st.gainMoyen)}, perte moyenne ${fmtUsd(st.perteMoyenne)}, meilleur ${fmtUsd(st.meilleur)}, pire ${fmtUsd(st.pire)}.`;
}
function sessionTahiti(s) {
  const brut = s.cree_le || s.created_at;
  if (!brut) return null;
  const d = new Date(brut);
  if (Number.isNaN(d.getTime())) return null;
  const h = Number(d.toLocaleString("fr-FR", { timeZone: "Pacific/Tahiti", hour: "2-digit", hour12: false }));
  if (h >= 22 || h < 4) return "Londres (22h–4h30 Tahiti)";
  if (h >= 4 && h < 11) return "New York (4h30–11h Tahiti)";
  return "Hors sessions (11h–22h Tahiti)";
}
function trancheScore(s) {
  const m = /SCORE_PCT=([0-9]+(?:\.[0-9]+)?)/.exec(s.commentaire_ia || "");
  if (!m) return "Sans score enregistré";
  const v = Number(m[1]);
  if (v < 70) return "Score < 70 %";
  if (v < 80) return "Score 70–79 %";
  if (v < 90) return "Score 80–89 %";
  return "Score 90 % et +";
}
function regrouper(trades, cle) {
  const map = new Map();
  trades.forEach((t) => {
    const k = cle(t.s) || "Non classé";
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(t);
  });
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
}

// Surveillance de santé (2026-12-29) : le robot dit en clair quand
// il est malade au lieu de faire semblant. Affichage honnête
// seulement, aucun nouveau blocage de trade.
function ageMinutes(valeur, maintenant) {
  if (!valeur) return null;
  const t = new Date(valeur).getTime();
  if (!Number.isFinite(t)) return null;
  return (maintenant - t) / 60000;
}
function texteAge(min) {
  if (min == null) return "âge inconnu";
  if (min < -1) return `dans le futur de ${Math.round(-min)} min`;
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${Math.round(min)} min`;
  return `il y a ${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")}`;
}

export default function RobotScreen({ symbol }) {
  const {
    robots,
    goldPaused,
    xmBalance,
    xmBalanceAt,
    rapportsAgents,
    agentControls,
    toggleAgent,
    setAuto,
    couperPositions,
    envoyerSignalValide,
    runRobot,
  } = useRobots();

  const robot = robots[symbol];
  const lib = LIBELLES[symbol];
  const estOr = symbol === ROBOT_OR;
  const robotActif = agentControls[ROBOT_SWITCH[symbol]] !== false;
  const info = robot.strategyInfo;

  const [manualPrice, setManualPrice] = useState("");
  const [manualSL, setManualSL] = useState("");
  const [manualTP, setManualTP] = useState("");
  const [manualConfirm, setManualConfirm] = useState(false);
  const [manualMessage, setManualMessage] = useState("");
  const [manualSending, setManualSending] = useState(false);

  // Pré-remplit le prix manuel avec le prix LIVE de ce robot.
  useEffect(() => {
    if (robot.livePrice) {
      setManualPrice((prev) => (prev ? prev : robot.livePrice.toFixed(2)));
    }
  }, [robot.livePrice]);

  const handleManualTrade = async (side) => {
    if (!manualConfirm || manualSending) return;
    // BTC sur le graphique : prix LIVE au moment du clic (pas de
    // champ à remplir). Or : prix du panneau, comme avant.
    const priceNum = !estOr && robot.livePrice ? robot.livePrice : Number(manualPrice);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setManualMessage("❌ Prix invalide.");
      return;
    }
    setManualSending(true);
    setManualMessage("");
    try {
      await envoyerSignalValide({
        source: "MANUAL",
        symbol,
        signal: side,
        price: priceNum,
        sl: manualSL ? Number(manualSL) : null,
        tp: manualTP ? Number(manualTP) : null,
      });
      setManualMessage(`🖐️ Signal manuel ${side} envoyé à l'exécuteur pour ${symbol}, en attente de ses contrôles (compte démo, risque, position). Vérifie la fenêtre de l'exécuteur et MT5.`);
      setManualConfirm(false);
    } catch (err) {
      setManualMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setManualSending(false);
    }
  };

  // Horloge santé : réévalue les âges toutes les 30 s.
  const [maintenant, setMaintenant] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setMaintenant(Date.now()), 30000);
    return () => clearInterval(iv);
  }, []);

  const derniereM5 = robot.bougiesM5?.[robot.bougiesM5.length - 1];
  const ageM5 = ageMinutes(derniereM5?.time, maintenant);
  const donneesFutures = ageM5 != null && ageM5 < -1;
  const donneesFigees = /STALE|ERROR|UNAVAILABLE/.test(robot.dataSource || "") || (ageM5 != null && ageM5 > 15);
  const rapports = Object.values(rapportsAgents?.[symbol] || {});
  const dernierCycle = rapports.reduce((max, r) => {
    const t = new Date(r.cree_le).getTime();
    return Number.isFinite(t) && t > max ? t : max;
  }, 0);
  const ageCycle = dernierCycle ? (maintenant - dernierCycle) / 60000 : null;
  const rapportNews = (rapportsAgents?.[symbol] || {})[estOr ? "news_intelligence" : "btc_news"];
  const calendrierRepond = rapportNews && (rapportNews.status === "ok" || rapportNews.status === "veto");
  const dernierSignal = robot.signaux?.[0];
  const dernierExecute = (robot.signaux || []).find((s) => s.status === "EXECUTED" || s.status === "CLOSED");
  const ageSnapshot = ageMinutes(xmBalanceAt, maintenant);
  const alertesSante = [
    donneesFutures ? "bougies datées dans le futur (pont PC à l'heure serveur XM)" : null,
    donneesFigees && !donneesFutures ? "données figées ou pont muet" : null,
    ageCycle == null ? "aucun cycle agents encore lu sur cette page" : ageCycle > 2 ? "rapports agents vieux (page fermée ou cycle arrêté)" : null,
    !calendrierRepond ? "calendrier économique muet ou non confirmé" : null,
    robot.signauxError ? "mémoire des signaux illisible" : null,
  ].filter(Boolean);
  const santeOk = alertesSante.length === 0;

  const signalCouleur =
    info?.signal === "BUY" ? "#00e6a8"
    : info?.signal === "SELL" ? "#ff4d6d"
    : "#9fc3e0";

  return (
    <div className={`dia-root dia-robot-root${estOr ? "" : " dia-btc-root"}`}>
      <header className="dia-topbar">
        <div className="dia-brand">
          <span className="dia-live-dot" />
          <h1 className="dia-title">{lib.titre}</h1>
          <span className="dia-badge-live">
            {estOr && goldPaused ? "XAUUSD → MARCHÉ FERMÉ" : lib.badge}
          </span>
        </div>
        <div className="dia-topbar-actions">
          <EclairButton />
          <FullscreenButton />
          <Link href="/dashboard-ia" className="dia-btn-agent" style={{ textDecoration: "none" }}>
            🏠 Commun
          </Link>
          <Link
            href="/dashboard-ia/or"
            className="dia-btn-agent"
            style={{
              textDecoration: "none",
              ...(estOr ? { borderColor: "#f7b731", color: "#f7b731" } : {}),
            }}
          >
            🥇 Or
          </Link>
          <Link
            href="/dashboard-ia/btc"
            className="dia-btn-agent"
            style={{
              textDecoration: "none",
              ...(!estOr ? { borderColor: "#f7931a", color: "#f7931a" } : {}),
            }}
          >
            ₿ BTC
          </Link>
        </div>
      </header>

      <div className="dia-topbar-actions dia-controls-row">
        <button
          type="button"
          onClick={() => toggleAgent(ROBOT_SWITCH[symbol])}
          className="dia-btn-agent"
          style={{
            background: robotActif ? "rgba(0,230,168,0.18)" : "rgba(255,77,109,0.18)",
            borderColor: robotActif ? "#00e6a8" : "#ff4d6d",
            color: robotActif ? "#00e6a8" : "#ff4d6d",
          }}
        >
          {robotActif ? `🟢 Robot ${estOr ? "Or" : "BTC"} ON` : `🔴 Robot ${estOr ? "Or" : "BTC"} OFF`}
        </button>
        <button
          type="button"
          onClick={() => setAuto(symbol, !robot.auto)}
          className="dia-btn-agent"
          style={{
            background: robot.auto ? "rgba(0,230,168,0.18)" : "rgba(255,77,109,0.18)",
            borderColor: robot.auto ? "#00e6a8" : "#ff4d6d",
            color: robot.auto ? "#00e6a8" : "#ff4d6d",
          }}
        >
          {robot.auto ? "🟢 Temps réel auto (10s) ON" : "🔴 Temps réel auto OFF"}
        </button>
        <button className="dia-btn-primary" onClick={() => runRobot(symbol, false)} disabled={robot.running}>
          {robot.running ? "⏳ Cycle en cours..." : "🚀 Lancer le cycle"}
        </button>
        <button
          type="button"
          className="dia-btn-agent"
          onClick={() => couperPositions(symbol)}
          style={{ borderColor: "#ff4d6d", color: "#ff4d6d" }}
        >
          🛑 Couper positions {symbol}
        </button>
      </div>

      <div className="dia-source-line">
        Source données : <strong>{robot.dataSource}</strong>
        {robot.livePrice && <> — Prix LIVE : <strong>{robot.livePrice.toFixed(2)}</strong></>}
        {xmBalance != null && <> — Capital XM (commun) : <strong>{xmBalance.toFixed(2)} USD</strong></>}
        {robot.lastAutoRun && <> — Dernier auto-refresh : {robot.lastAutoRun.toLocaleTimeString()}</>}
      </div>

      <section className="dia-panel dia-sante-panel" style={{ marginBottom: 12, borderColor: santeOk ? "rgba(0,230,168,0.55)" : "rgba(255,77,109,0.65)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">🩺 Santé du robot — {symbol}</span>
          <span className="dia-price-tag" style={{ color: santeOk ? "#00e6a8" : "#ff4d6d" }}>
            {santeOk ? "🟢 Tout répond" : `🔴 ${alertesSante.join(" · ")}`}
          </span>
        </div>
        <details className="dia-repliable"><summary>Détails santé (données, cycle, calendrier, mémoire, exécuteur)</summary><div className="dia-risk-list">
          <div className="dia-risk-item"><span>Données {estOr ? "Or XM" : "BTC Binance"} : {robot.dataSource} ; dernière bougie M5 {derniereM5?.time ? `${heureTahiti(derniereM5.time)}, ${texteAge(ageM5)}` : "non lue sur cette page"}{donneesFutures ? " — FUTUR, pont à corriger" : donneesFigees ? " — FIGÉ, vérifier pont PC / fenêtre noire / veille" : " — LIVE"}.</span></div>
          <div className="dia-risk-item"><span>Cycle agents : {dernierCycle ? `dernier rapport ${heureTahiti(new Date(dernierCycle).toISOString())}, ${texteAge(ageCycle)}` : "aucun rapport lu sur cette page (les cycles dépendent des pages ouvertes)"}.</span></div>
          <div className="dia-risk-item"><span>Calendrier économique : {calendrierRepond ? `répond — ${rapportNews.report}` : rapportNews ? `muet ou non confirmé — ${rapportNews.report}` : "pas encore lu ce cycle"}.</span></div>
          <div className="dia-risk-item"><span>Mémoire : {robot.signauxError ? `illisible — ${robot.signauxError}` : `${robot.signaux.length} signal(aux) lu(s)${dernierSignal ? `, dernier ${heureTahiti(dernierSignal.cree_le || dernierSignal.created_at)} (${dernierSignal.type_signal} ${dernierSignal.status || ""})` : ""}`}.</span></div>
          <div className="dia-risk-item"><span>Exécuteur PC : non vérifiable en direct depuis le site ; prouvable en base : {dernierExecute ? `dernier signal ${dernierExecute.status} n°${dernierExecute.id}${dernierExecute.closed_at ? `, fermé ${heureTahiti(dernierExecute.closed_at)}` : ""}` : "aucun signal EXECUTED/CLOSED lu"} ; solde snapshot {xmBalanceAt ? `${heureTahiti(xmBalanceAt)}, ${texteAge(ageSnapshot)}` : "âge inconnu"}.</span></div>
        </div>
        <div className="dia-agent-msg" style={{ marginTop: 8 }}>
          Surveillance en affichage seulement : aucun nouveau blocage, les protections existantes restent seules à décider.
        </div></details>
      </section>

      <section
        className="dia-panel dia-decision-panel"
        style={{
          marginBottom: 12,
          borderColor: estOr && goldPaused ? "#f7b731" : "rgba(94,231,255,0.35)",
        }}
      >
        <div className="dia-panel-header">
          <span className="dia-panel-title">{lib.strategie}</span>
          <span
            className="dia-price-tag"
            style={{ color: estOr && goldPaused ? "#f7b731" : signalCouleur }}
          >
            {estOr && goldPaused ? "MARCHÉ FERMÉ" : info?.signal || "EN ATTENTE"}
          </span>
        </div>
        <div className="dia-decision-raison" style={{ fontSize: 12, color: "#9fc3e0" }}>
          {estOr && goldPaused
            ? "Or en pause : vendredi 11h00 (Polynésie française) → dimanche 14h00. Le robot BTC continue sur son écran."
            : !robotActif
              ? `Robot ${estOr ? "Or" : "BTC"} arrêté par son interrupteur. L'autre robot n'est pas touché.`
              : info?.reason || lib.attente}
          {info?.sl != null && <> — SL : <strong>{Number(info.sl).toFixed(2)}</strong></>}
          {info?.tp != null && <> — TP : <strong>{Number(info.tp).toFixed(2)}</strong></>}
        </div>
      </section>

      {/* Les 9 agents servent uniquement l'Or (décision d'Ariirai,
          2026-12-27). Le robot BTC n'a pas de tableau d'agents. */}
      {estOr ? <AgentsReport symbol={symbol} /> : <BtcAgentsReport />}

      {/* Or : panneau prise manuelle comme avant. BTC : petits
          boutons BUY/SELL en surimpression sur le graphique, comme
          TradingView (demandé par Ariirai, 30 décembre 2026), pas
          de grand panneau au-dessus, pas de doublon. */}
      {estOr && (
      <section className="dia-panel dia-manuel-panel">
        <div className="dia-panel-header">
          <span className="dia-panel-title">🎯 Prise manuelle ({symbol})</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
          <input type="number" placeholder="Prix" value={manualPrice} onChange={(e) => setManualPrice(e.target.value)} style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
          <input type="number" placeholder="SL automatique" value={manualSL} onChange={(e) => setManualSL(e.target.value)} style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
          <input type="number" placeholder="TP automatique" value={manualTP} onChange={(e) => setManualTP(e.target.value)} style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
        </div>
        <div style={{ fontSize: 12, color: "#9fc3e0", marginBottom: 8 }}>🛡️ SL/TP automatiques : dès que tu appuies sur BUY ou SELL, l'exécuteur place tout seul le stop loss et l'objectif (risque plafonné à 3 $). Tu n'as rien à remplir.</div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 8 }}>
          <input type="checkbox" checked={manualConfirm} onChange={(e) => setManualConfirm(e.target.checked)} />
          Je confirme vouloir envoyer cet ordre manuel sur {symbol}.
        </label>
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button" className="dia-btn-primary" disabled={!manualConfirm || manualSending} onClick={() => handleManualTrade("BUY")} style={{ background: "linear-gradient(90deg, #00b894, #00e6a8)" }}>
            {manualSending ? "⏳..." : `🟢 BUY ${symbol}`}
          </button>
          <button type="button" className="dia-btn-primary" disabled={!manualConfirm || manualSending} onClick={() => handleManualTrade("SELL")} style={{ background: "linear-gradient(90deg, #c92a52, #ff4d6d)" }}>
            {manualSending ? "⏳..." : `🔴 SELL ${symbol}`}
          </button>
        </div>
        {manualMessage && <div style={{ marginTop: 8, fontSize: 12, color: "#9fc3e0" }}>{manualMessage}</div>}
      </section>
      )}

      <section className="dia-metrics">
        <div className="dia-metric-box"><span className="dia-metric-label">Symbole</span><span className="dia-metric-val">{symbol}</span></div>
        <div className="dia-metric-box dia-metric-prix"><span className="dia-metric-label">Prix</span><span className="dia-metric-val">{robot.livePrice ? robot.livePrice.toFixed(2) : "--"}</span></div>
        <div className="dia-metric-box"><span className="dia-metric-label">Capital XM (commun)</span><span className="dia-metric-val">{xmBalance != null ? xmBalance.toFixed(2) : "--"}</span></div>
        <div className="dia-metric-box dia-metric-decision">
          <span className="dia-metric-label">Décision</span>
          <span className="dia-metric-val" style={{ color: robot.decision.veto ? "#ff4d6d" : "#5ee7ff" }}>{robot.decision.action}</span>
        </div>
        <div className="dia-metric-box"><span className="dia-metric-label">Signaux {symbol}</span><span className="dia-metric-val">{robot.stats.total ?? "--"}</span></div>
        <div className="dia-metric-box"><span className="dia-metric-label">BUY / SELL</span><span className="dia-metric-val">{robot.stats.buy ?? "--"} / {robot.stats.sell ?? "--"}</span></div>
      </section>

      {/* Graphique Order Flow en pleine largeur de l'écran : BTC réel
          Binance, Or estimé XM. Affichage/confirmation seulement, les
          cycles et les 9 agents de chaque robot restent inchangés. */}
      <OrderFlowChart
        symbol={symbol}
        info={info}
        livePrice={robot.livePrice}
        overlay={!estOr ? (
          <div
            className="dia-manuel-overlay"
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            title="Prise manuelle BTC : SL/TP automatiques, risque plafonné à 3 $, confirmation obligatoire avant envoi"
          >
            <span className="dia-manuel-overlay-titre">🎯 {symbol} {robot.livePrice ? robot.livePrice.toFixed(2) : "--"}</span>
            <label className="dia-manuel-overlay-confirm">
              <input type="checkbox" checked={manualConfirm} onChange={(e) => setManualConfirm(e.target.checked)} />
              Je confirme
            </label>
            <button type="button" className="dia-manuel-overlay-btn dia-manuel-overlay-buy" disabled={!manualConfirm || manualSending} onClick={() => handleManualTrade("BUY")}>
              {manualSending ? "⏳" : "BUY"}
            </button>
            <button type="button" className="dia-manuel-overlay-btn dia-manuel-overlay-sell" disabled={!manualConfirm || manualSending} onClick={() => handleManualTrade("SELL")}>
              {manualSending ? "⏳" : "SELL"}
            </button>
            <span className="dia-manuel-overlay-note">SL/TP auto · risque ≤ 3 $</span>
            {manualMessage && <span className="dia-manuel-overlay-msg">{manualMessage}</span>}
          </div>
        ) : null}
      />

      <div className="dia-grid">
        <aside className="dia-left">
          <div className="dia-panel">
            <div className="dia-panel-title">Protection & Risque</div>
            <div className="dia-risk-list">
              <div className="dia-risk-item"><span>Risque par trade</span><strong style={{ color: "#00e6a8" }}>&lt; 0.50%</strong></div>
              <div className="dia-risk-item"><span>Risk Guardian (commun)</span><strong style={{ color: agentControls.risk_guardian === false ? "#ff4d6d" : "#5ee7ff" }}>{agentControls.risk_guardian === false ? "ARRÊTÉ" : "ACTIF"}</strong></div>
              <div className="dia-risk-item"><span>Data Engine</span><strong style={{ color: "#5ee7ff" }}>{estOr ? (goldPaused ? "PAUSE" : "XM LIVE") : "BINANCE LIVE"}</strong></div>
              <div className="dia-risk-item"><span>Trailing Stop</span><strong style={{ color: "#9fc3e0" }}>PC EXECUTOR</strong></div>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">🧠 Mémoire — signaux {symbol}</span>
              <span className="dia-count-badge">{Math.min(robot.signaux.length, 20)} affichés / {robot.stats.total ?? robot.signaux.length} au total</span>
            </div>
            {robot.signauxError ? (
              <div className="dia-agent-msg" style={{ color: "#ff4d6d" }}>Erreur : {robot.signauxError}</div>
            ) : robot.signaux.length === 0 ? (
              <div className="dia-agent-msg">Aucun signal {symbol} enregistré.</div>
            ) : (
              <div className="dia-risk-list">
                {robot.signaux.slice(0, 20).map((s) => {
                  const score = scoreSignal(s);
                  const resultat = resultatSignal(s);
                  return (
                    <div key={s.id} className="dia-risk-item" style={{ alignItems: "flex-start" }}>
                      <span title={s.commentaire_ia || ""}>
                        {heureTahiti(s.cree_le || s.created_at)} — {s.symbol || symbol} {s.type_signal}
                        {s.strategy ? ` · ${s.strategy}` : ""}
                        {score ? ` · score ${score}` : ""}
                        {s.status ? ` · ${s.status}` : ""}
                        <br />
                        <small style={{ color: "#9fc3e0" }}>
                          Entrée {s.prix_entree ?? "—"}
                          {s.stop_loss != null ? ` · SL ${s.stop_loss}` : ""}
                          {s.take_profit != null ? ` · TP ${s.take_profit}` : ""}
                          {resultat ? ` · résultat ${resultat}` : " · résultat non enregistré en base"}
                          {resultat && s.prix_sortie != null ? ` · sortie ${s.prix_sortie}` : ""}
                        </small>
                        {resultat ? (
                          <>
                            <br />
                            <small style={{ color: "#5ee7ff" }}>
                              🔎 {classerRaisonSortie(s, robot.bougiesM5).texte}
                            </small>
                          </>
                        ) : null}
                      </span>
                      <strong style={{ color: s.type_signal === "BUY" ? "#00e6a8" : "#ff4d6d" }}>{s.type_signal}</strong>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="dia-agent-msg" style={{ marginTop: 8 }}>
              Historique gardé en base pour que le robot apprenne de ses erreurs. Le résultat financier n'est affiché que s'il est enregistré.
            </div>
          </div>

          {(() => {
            const fermes = robot.signaux
              .map((s) => ({ s, pnl: pnlSignal(s) }))
              .filter((t) => t.pnl != null);
            const sansResultat = robot.signaux.length - fermes.length;
            const st = statsTrades(fermes);
            const penalitesActives = [...calculerPenalites(robot.signaux).values()];
            return (
              <div className="dia-panel">
                <div className="dia-panel-header">
                  <span className="dia-panel-title">📊 Bilan discipline — {symbol}</span>
                  <span className="dia-count-badge">{fermes.length} fermé(s) avec résultat</span>
                </div>
                <div className="dia-agent-msg">
                  {fermes.length < 10
                    ? `Pas encore assez de trades pour conclure : ${fermes.length} trade(s) fermé(s) avec résultat enregistré sur les ${robot.signaux.length} signaux lus. L'auto-correction, elle, agit dès la première perte : même motif, seuil relevé pendant 24 h.`
                    : "Bilan lu dans la mémoire du robot. Auto-correction active : après une perte, le même motif doit passer un seuil relevé pendant 24 h ; un gain du motif efface la pénalité, sans bonus."}
                </div>
                <div className="dia-risk-list" style={{ marginTop: 8 }}>
                  <div className="dia-risk-item"><span>{ligneStats(symbol, st)}</span></div>
                  {regrouper(fermes, (s) => s.strategy || "Stratégie non enregistrée").map(([label, trades]) => (
                    <div key={label} className="dia-risk-item"><span>{ligneStats(label, statsTrades(trades))}</span></div>
                  ))}
                  {regrouper(fermes, trancheScore).map(([label, trades]) => (
                    <div key={label} className="dia-risk-item"><span>{ligneStats(label, statsTrades(trades))}</span></div>
                  ))}
                  {regrouper(fermes, sessionTahiti).map(([label, trades]) => (
                    <div key={label} className="dia-risk-item"><span>{ligneStats(label, statsTrades(trades))}</span></div>
                  ))}
                </div>
                <div className="dia-risk-list" style={{ marginTop: 8 }}>
                  <div className="dia-risk-item"><span>🔎 Raisons de sortie (pourquoi le trade a gagné ou perdu) :</span></div>
                  {fermes.length === 0 ? (
                    <div className="dia-risk-item"><span>Aucun trade fermé avec résultat à classer pour le moment.</span></div>
                  ) : regrouper(fermes, (s) => classerRaisonSortie(s, robot.bougiesM5).categorie).map(([label, trades]) => (
                    <div key={label} className="dia-risk-item"><span>{label} : {trades.length} trade(s), total {fmtUsd(trades.reduce((a, t) => a + t.pnl, 0))}.</span></div>
                  ))}
                </div>
                <div className="dia-risk-list" style={{ marginTop: 8 }}>
                  {penalitesActives.length === 0 ? (
                    <div className="dia-risk-item"><span>🔧 Auto-correction : aucune correction active.</span></div>
                  ) : penalitesActives.map((p) => (
                    <div key={p.cle} className="dia-risk-item"><span>🔧 {textePenalite(p)}.</span></div>
                  ))}
                </div>
                <div className="dia-agent-msg" style={{ marginTop: 8 }}>
                  {sansResultat} signal(aux) sans résultat enregistré, exclus des statistiques et sans pénalité. Sessions selon l'heure de création en heure de Polynésie. La prise manuelle n'est jamais bloquée par l'auto-correction.
                </div>
              </div>
            );
          })()}
        </aside>

        <main className="dia-center">
          <div className="dia-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">Journal {estOr ? "Or" : "BTC"}</span>
              <span className="dia-price-tag">{robot.cycle?.action || "—"}</span>
            </div>
            <div
              style={{
                maxHeight: 170,
                overflowY: "auto",
                fontSize: 11,
                color: "#9fc3e0",
                background: "rgba(0,12,30,0.55)",
                borderRadius: 8,
                padding: 10,
                whiteSpace: "pre-wrap",
              }}
            >
              {robot.error ? (
                <div style={{ color: "#ff4d6d" }}>Erreur : {robot.error}</div>
              ) : robot.cycle?.logs?.length ? (
                robot.cycle.logs.map((line, i) => (
                  <div key={i} style={{ marginBottom: 4 }}>{line}</div>
                ))
              ) : (
                <div>Aucun cycle lancé pour {symbol}.</div>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
