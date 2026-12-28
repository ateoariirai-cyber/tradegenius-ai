"use client";

// Graphique Order Flow (style capture « 5 ORDERFLOW TOOLS ») :
// fond noir, grandes bougies vertes/violettes, Volume Profile latéral,
// barres de volume, panneau CVD, footprint, big trades et heatmap.
// BTC : données RÉELLES Binance public (lib/btc-orderflow.js).
// Or : données ESTIMÉES depuis les bougies XM (lib/orderflow-profile.js),
// étiquetées « estimé — XM » partout ; pas de carnet XM, donc pas de
// heatmap ni de big trades inventés pour l'Or.
// Affichage/confirmation uniquement : ce composant ne déclenche aucun
// trade et ne touche pas aux cycles des robots.

import React, { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { analyserOrderFlowProfile } from "../../lib/orderflow-profile";
import { chargerOrderFlowBtc } from "../../lib/btc-orderflow";

const fmtHeure = (ms) =>
  ms
    ? new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Pacific/Tahiti",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ms))
    : "—";

const fmtPrix = (v) =>
  v == null || !Number.isFinite(Number(v))
    ? "—"
    : Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function chargerOrderFlowOr(symbol) {
  const limiteFuture = new Date(Date.now() + 60000).toISOString();
  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", symbol)
    .eq("timeframe", "5m")
    .lte("time", limiteFuture)
    .order("time", { ascending: false })
    .limit(100);
  if (error) throw new Error(`Supabase xm_candles : ${error.message}`);
  const candles = (data || []).slice().reverse();
  const flux = analyserOrderFlowProfile(candles);
  if (!flux.ok) throw new Error(flux.raison || "Order flow Or indisponible");
  return {
    ok: true,
    estime: true,
    source: "XM via Supabase — estimé (tick volume, pas de vrai delta)",
    candles: flux.serie,
    profile: flux.profile,
    poc: flux.poc,
    vaHigh: flux.vaHigh,
    vaLow: flux.vaLow,
    footprint: flux.footprintEstime,
    bigTrades: null, // XM ne donne pas les trades : rien d'inventé
    heatmap: null, // XM ne donne pas le carnet d'ordres
    biais: flux.biais,
    fetchedAt: Date.now(),
  };
}

export default function OrderFlowChart({ symbol, info, livePrice }) {
  const estOr = symbol === "XAUUSD";
  const [data, setData] = useState(null);
  const [erreur, setErreur] = useState(null);

  const charger = useCallback(async () => {
    try {
      const d = estOr ? await chargerOrderFlowOr(symbol) : await chargerOrderFlowBtc();
      setData(d);
      setErreur(null);
    } catch (err) {
      // Honnête : on garde la dernière donnée valide si elle existe,
      // sinon on affiche indisponible. Jamais de chiffres inventés.
      setErreur(err.message || "Source Order Flow indisponible");
    }
  }, [estOr, symbol]);

  useEffect(() => {
    charger();
    const iv = setInterval(charger, 10000);
    return () => clearInterval(iv);
  }, [charger]);

  const signal = info?.signal || "EN ATTENTE";
  const scoreMax = estOr && !info?.ictPetitTrade ? 125 : 100;
  const scorePct = info?.score != null ? Math.round((info.score / scoreMax) * 100) : null;
  const etiquette = estOr ? "estimé — XM" : "réel — Binance";

  const header = (
    <div className="dia-panel-header">
      <span className="dia-panel-title">
        📊 Order Flow {estOr ? "Or" : "BTC"} — {etiquette}
      </span>
      <span className="dia-price-tag">{livePrice ? fmtPrix(livePrice) : "--"}</span>
    </div>
  );

  if (!data) {
    return (
      <div className="dia-panel dia-of-panel">
        {header}
        <div className="dia-of-empty">
          {erreur
            ? `Order Flow indisponible : ${erreur}`
            : "Chargement de l'Order Flow…"}
        </div>
      </div>
    );
  }

  const candles = data.candles.slice(-60);
  const W = 920, H = 560;
  const x0 = 8, x1 = 752; // zone bougies
  const profX = 764, profW = 148; // volume profile latéral
  const yPrix0 = 14, yPrix1 = 322;
  const yVol0 = 336, yVol1 = 388;
  const yCvd0 = 412, yCvd1 = 498;

  const haut = Math.max(...candles.map((c) => c.high));
  const bas = Math.min(...candles.map((c) => c.low));
  const marge = (haut - bas) * 0.06 || 1;
  const yPrix = (p) => yPrix0 + ((haut + marge - p) / (haut - bas + 2 * marge)) * (yPrix1 - yPrix0);
  const pasX = (x1 - x0) / Math.max(candles.length, 1);
  const largeurBougie = Math.max(3, pasX * 0.72);
  const volMax = Math.max(...candles.map((c) => c.volume), 1e-9);
  const cvdMin = Math.min(...candles.map((c) => c.cvd));
  const cvdMax = Math.max(...candles.map((c) => c.cvd));
  const yCvd = (v) =>
    yCvd1 - ((v - cvdMin) / Math.max(cvdMax - cvdMin, 1e-9)) * (yCvd1 - yCvd0);
  const profMax = Math.max(...data.profile.map((l) => l.volume), 1e-9);
  const derniere = candles[candles.length - 1];
  const footprint = data.footprint?.[data.footprint.length - 1];
  const decimalesFlux = estOr ? 0 : 3;
  const heatMax = data.heatmap
    ? Math.max(...data.heatmap.asks.map((l) => l.qte), ...data.heatmap.bids.map((l) => l.qte), 1e-9)
    : 1;

  return (
    <div className="dia-panel dia-of-panel">
      {header}

      <div className="dia-of-cards">
        <div className="dia-of-card">
          <span>Signal agents</span>
          <strong style={{ color: signal === "BUY" ? "#22ff88" : signal === "SELL" ? "#ff4d6d" : "#9fc3e0" }}>
            {signal}
          </strong>
          <small>
            {info?.score != null ? `Score ${info.score}/${scoreMax} (${scorePct} %)` : info?.phase || "en attente du cycle"}
          </small>
          {scorePct != null && (
            <div className="dia-of-scorebar"><div style={{ width: `${Math.min(scorePct, 100)}%` }} /></div>
          )}
        </div>
        <div className="dia-of-card">
          <span>CVD ({etiquette})</span>
          <strong style={{ color: derniere.cvd >= 0 ? "#22ff88" : "#c084fc" }}>
            {derniere.cvd.toFixed(decimalesFlux)}
          </strong>
          <small>Delta dernière bougie M5 : {derniere.delta >= 0 ? "+" : ""}{derniere.delta.toFixed(decimalesFlux)}</small>
        </div>
        <div className="dia-of-card">
          <span>Volume Profile ({etiquette})</span>
          <strong>{fmtPrix(data.poc)}</strong>
          <small>POC · Value Area {fmtPrix(data.vaLow)} → {fmtPrix(data.vaHigh)}</small>
        </div>
        <div className="dia-of-card">
          <span>Source</span>
          <strong style={{ fontSize: 12 }}>{data.source}</strong>
          <small>Mis à jour {fmtHeure(data.fetchedAt)} (Polynésie){erreur ? ` · ⚠️ ${erreur}` : ""}</small>
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="dia-of-svg" role="img" aria-label={`Graphique Order Flow ${symbol}`}>
        <rect x="0" y="0" width={W} height={H} fill="#000" />
        {data.vaHigh != null && data.vaLow != null && (
          <rect x={x0} y={yPrix(data.vaHigh)} width={x1 - x0}
            height={Math.max(yPrix(data.vaLow) - yPrix(data.vaHigh), 1)}
            fill="rgba(168,85,247,0.10)" />
        )}
        {data.poc != null && (
          <line x1={x0} x2={x1} y1={yPrix(data.poc)} y2={yPrix(data.poc)}
            stroke="#f59e0b" strokeWidth="1.4" strokeDasharray="6 4" />
        )}
        {candles.map((c, i) => {
          const cx = x0 + i * pasX + pasX / 2;
          const hausse = c.close >= c.open;
          const couleur = hausse ? "#22ff88" : "#a855f7";
          const yHaut = yPrix(Math.max(c.open, c.close));
          const yBas = yPrix(Math.min(c.open, c.close));
          return (
            <g key={c.time || i}>
              <line x1={cx} x2={cx} y1={yPrix(c.high)} y2={yPrix(c.low)} stroke={couleur} strokeWidth="1.4" />
              <rect x={cx - largeurBougie / 2} y={yHaut} width={largeurBougie}
                height={Math.max(yBas - yHaut, 1.6)} fill={couleur} />
              <rect x={cx - largeurBougie / 2} width={largeurBougie}
                y={yVol1 - (c.volume / volMax) * (yVol1 - yVol0)}
                height={(c.volume / volMax) * (yVol1 - yVol0)}
                fill={couleur} opacity="0.85" />
            </g>
          );
        })}
        {/* Volume Profile latéral, aligné sur l'échelle de prix */}
        {data.profile
          .filter((l) => l.prix >= bas - marge && l.prix <= haut + marge)
          .map((l) => (
            <rect key={l.prix} x={profX} y={yPrix(l.prix) - 3}
              width={(l.volume / profMax) * profW} height="6"
              fill={l.prix === data.poc ? "#f59e0b" : "rgba(94,231,255,0.55)"} />
          ))}
        <text x={profX} y={yPrix0 + 4} fill="#9fc3e0" fontSize="11">Volume Profile</text>
        <text x={x0} y={yVol0 - 4} fill="#9fc3e0" fontSize="11">Volume M5</text>
        <text x={x0} y={yCvd0 - 6} fill="#9fc3e0" fontSize="11">
          CVD {estOr ? "estimé — XM" : "réel — Binance"}
        </text>
        <polyline
          points={candles.map((c, i) => `${x0 + i * pasX + pasX / 2},${yCvd(c.cvd)}`).join(" ")}
          fill="none" stroke="#22ff88" strokeWidth="2"
        />
        {candles.filter((_, i) => i % 12 === 0).map((c, i) => (
          <text key={c.time || i} x={x0 + i * 12 * pasX} y={H - 18} fill="#6f9cc4" fontSize="11">
            {fmtHeure(c.time)}
          </text>
        ))}
        <text x={x0} y={H - 4} fill="#6f9cc4" fontSize="10">Heures de Polynésie (Pacific/Tahiti) · bougies M5</text>
      </svg>

      <div className="dia-of-grid">
        <div className="dia-of-sub">
          <div className="dia-of-subtitle">
            Footprint {estOr ? "estimé — XM" : "réel — Binance"}
            {footprint?.time ? ` · bougie ${fmtHeure(footprint.time)}` : ""}
          </div>
          {footprint?.lignes?.length ? (
            <table className="dia-of-table">
              <thead><tr><th>Prix</th><th>Bid (vente)</th><th>Ask (achat)</th><th>Delta</th></tr></thead>
              <tbody>
                {footprint.lignes.slice(0, 14).map((l) => (
                  <tr key={l.prix}>
                    <td>{fmtPrix(l.prix)}</td>
                    <td style={{ color: "#c084fc" }}>{l.bid.toFixed(decimalesFlux)}</td>
                    <td style={{ color: "#22ff88" }}>{l.ask.toFixed(decimalesFlux)}</td>
                    <td>{(l.ask - l.bid) >= 0 ? "+" : ""}{(l.ask - l.bid).toFixed(decimalesFlux)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="dia-of-empty">Footprint indisponible pour le moment.</div>
          )}
          {!estOr && data.tradesFenetre && (
            <small className="dia-of-note">
              Basé sur les {data.tradesFenetre.count} derniers trades agrégés Binance
              ({fmtHeure(data.tradesFenetre.from)} → {fmtHeure(data.tradesFenetre.to)}, Polynésie).
            </small>
          )}
        </div>

        <div className="dia-of-sub">
          <div className="dia-of-subtitle">Big Trades {estOr ? "— non disponibles sur XM" : "réels — Binance"}</div>
          {estOr ? (
            <div className="dia-of-empty">
              XM ne transmet pas les trades individuels : aucun big trade affiché plutôt que des chiffres inventés.
            </div>
          ) : data.bigTrades?.length ? (
            <table className="dia-of-table">
              <thead><tr><th>Heure</th><th>Sens</th><th>Prix</th><th>Quantité</th><th>USDT</th></tr></thead>
              <tbody>
                {data.bigTrades.map((t, i) => (
                  <tr key={`${t.time}-${i}`}>
                    <td>{fmtHeure(t.time)}</td>
                    <td style={{ color: t.sens === "BUY" ? "#22ff88" : "#c084fc" }}>{t.sens}</td>
                    <td>{fmtPrix(t.prix)}</td>
                    <td>{t.qte.toFixed(4)} BTC</td>
                    <td>{Math.round(t.notionnel).toLocaleString("fr-FR")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="dia-of-empty">
              Aucun trade ≥ {data.seuilBigTrade?.toLocaleString("fr-FR")} USDT dans la fenêtre récente.
            </div>
          )}
          {!estOr && (
            <small className="dia-of-note">Seuil big trade : notionnel ≥ {data.seuilBigTrade?.toLocaleString("fr-FR")} USDT (lib/btc-orderflow.js).</small>
          )}
        </div>

        <div className="dia-of-sub">
          <div className="dia-of-subtitle">Heatmap carnet {estOr ? "— non disponible sur XM" : "réelle — Binance (carnet actuel)"}</div>
          {estOr ? (
            <div className="dia-of-empty">
              XM ne transmet pas le carnet d'ordres : pas de heatmap Or plutôt qu'une fausse.
            </div>
          ) : data.heatmap ? (
            <div className="dia-of-heat">
              {[...data.heatmap.asks].reverse().map((l) => (
                <div key={`a-${l.prix}`} className="dia-of-heat-row">
                  <span>{fmtPrix(l.prix)}</span>
                  <div className="dia-of-heat-bar ask" style={{ width: `${Math.max((l.qte / heatMax) * 100, 2)}%` }} />
                  <span>{l.qte.toFixed(3)}</span>
                </div>
              ))}
              {data.heatmap.bids.map((l) => (
                <div key={`b-${l.prix}`} className="dia-of-heat-row">
                  <span>{fmtPrix(l.prix)}</span>
                  <div className="dia-of-heat-bar bid" style={{ width: `${Math.max((l.qte / heatMax) * 100, 2)}%` }} />
                  <span>{l.qte.toFixed(3)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="dia-of-empty">Carnet indisponible pour le moment.</div>
          )}
          {!estOr && <small className="dia-of-note">Carnet actuel seulement, rafraîchi toutes les 10 s ; pas d'historique du carnet.</small>}
        </div>
      </div>
    </div>
  );
}
