"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { supabase } from "../supabase";
import { fetchMarketPrice, fetchHistoricalData } from "../../lib/data-engine";
import { calculateAllIndicators } from "../../lib/indicators-engine";
import { analyzeBtcSignal } from "./btc-strategy";
import { fetchXauPrice, fetchXauHistorical } from "./xau-data";
import { evaluateGoldLiquidityHunter } from "../../lib/gold-liquidity-strategy";
import AgentsReport from "./AgentsReport";
import RealTimeChart from "./RealTimeChart";
import GoldFlowProfile from "./GoldFlowProfile";
import "./dashboard-ia.css";

// ---------- Pause Or : vendredi 11h00 Tahiti (UTC-10) -> dimanche 14h00 locale ----------
function isGoldMarketPaused(date = new Date()) {
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60000;
  const tahiti = new Date(utcMs - 10 * 3600000);
  const day = tahiti.getDay(); // 0=Dim, 5=Ven, 6=Sam
  const hour = tahiti.getHours();
  const min = tahiti.getMinutes();
  if (day === 5 && (hour > 11 || (hour === 11 && min >= 0))) return true;
  if (day === 6) return true;
  if (day === 0 && hour < 14) return true;
  return false;
}

const SYMBOLS = ["XAUUSD", "BTCUSD"];

const AGENTS = [
  { id: "risk_guardian", step: "0️⃣", name: "Risk Guardian", role: "Veto absolu — peut bloquer tout le cycle" },
  { id: "data_engine", step: "0.5️⃣", name: "Data Engine", role: "Vérifie que les données XM sont LIVE" },
  { id: "news_intelligence", step: "1️⃣", name: "News Intelligence", role: "Bloque les trades autour des annonces" },
  { id: "liquidity_hunter", step: "2️⃣", name: "Liquidity Hunter", role: "Détecte les sweeps M5" },
  { id: "volume_sniper", step: "3️⃣", name: "Volume Sniper", role: "Volume Profile + absorption" },
  { id: "market_intel", step: "4️⃣", name: "Market Intel + Technical", role: "MSS, FVG, EMA, analyse marché" },
  { id: "order_flow", step: "5️⃣", name: "Order Flow / Stratégie", role: "Moteur de stratégie : BUY / SELL / NO_TRADE" },
  { id: "trailing_stop", step: "6️⃣", name: "Trailing Stop", role: "Break-even + trailing (PC)" },
  { id: "sniper_entry", step: "7️⃣", name: "Sniper Entry", role: "Validation finale + AI Supervisor" },
];

export default function DashboardIA() {
  const [symbol, setSymbol] = useState("XAUUSD");
  const [dataSource, setDataSource] = useState("APERÇU — lance le cycle pour charger LIVE");
  const [livePrice, setLivePrice] = useState(null);
  const [goldPaused, setGoldPaused] = useState(() => isGoldMarketPaused());

  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastAutoRun, setLastAutoRun] = useState(null);

  const [xmBalance, setXmBalance] = useState(null);
  const [capitalInput, setCapitalInput] = useState("");
  const [savingCapital, setSavingCapital] = useState(false);
  const [capitalMessage, setCapitalMessage] = useState("");

  const [agentControls, setAgentControls] = useState({});
  const [runningGlobal, setRunningGlobal] = useState(false);
  const [cycleError, setCycleError] = useState("");
  const [lastCycle, setLastCycle] = useState(null);
  const [btcStrategyInfo, setBtcStrategyInfo] = useState(null);
  const [goldStrategyInfo, setGoldStrategyInfo] = useState(null);

  const [lastDecision, setLastDecision] = useState({
    action: "EN ATTENTE",
    risk: "<= 0.50%",
    confidence: "--",
    veto: false,
  });

  const [manualPrice, setManualPrice] = useState("");
  const [manualSL, setManualSL] = useState("");
  const [manualTP, setManualTP] = useState("");
  const [manualConfirm, setManualConfirm] = useState(false);
  const [manualMessage, setManualMessage] = useState("");
  const [manualSending, setManualSending] = useState(false);

  const [signaux, setSignaux] = useState([]);
  const [signauxError, setSignauxError] = useState("");

  const busyRef = useRef(false);
  useEffect(() => { busyRef.current = runningGlobal; }, [runningGlobal]);

  // Pause Or vérifiée toutes les 30s
  useEffect(() => {
    const check = () => setGoldPaused(isGoldMarketPaused());
    check();
    const iv = setInterval(check, 30000);
    return () => clearInterval(iv);
  }, []);

  // ---- Supabase ----
  const chargerCapital = useCallback(async () => {
    const { data } = await supabase
      .from("account_snapshots")
      .select("balance")
      .order("created_at", { ascending: false })
      .limit(1);
    if (data && data.length > 0) setXmBalance(Number(data[0].balance));
  }, []);

  const chargerSignaux = useCallback(async () => {
    const { data, error } = await supabase
      .from("signaux_marche")
      .select("*")
      .order("cree_le", { ascending: false })
      .limit(8);
    if (error) setSignauxError(error.message);
    else { setSignauxError(""); setSignaux(data || []); }
  }, []);

  const chargerControles = useCallback(async () => {
    const { data } = await supabase.from("agent_controls").select("agent_id,enabled");
    const map = {};
    (data || []).forEach((r) => { map[r.agent_id] = r.enabled; });
    setAgentControls(map);
  }, []);

  useEffect(() => {
    chargerCapital();
    chargerSignaux();
    chargerControles();
  }, [chargerCapital, chargerSignaux, chargerControles]);

  useEffect(() => {
    const ch = supabase
      .channel("dashboard-ia-rt")
      .on("postgres_changes", { event: "*", schema: "public", table: "signaux_marche" }, chargerSignaux)
      .on("postgres_changes", { event: "*", schema: "public", table: "account_snapshots" }, chargerCapital)
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_controls" }, chargerControles)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [chargerSignaux, chargerCapital, chargerControles]);

  // Prix LIVE toutes les 10s
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        if (symbol === "BTCUSD") {
          const res = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT");
          if (!res.ok) return;
          const j = await res.json();
          const p = parseFloat(j.price);
          if (!stopped && Number.isFinite(p)) {
            setLivePrice(p);
            setManualPrice((prev) => (prev ? prev : p.toFixed(2)));
          }
        } else if (symbol === "XAUUSD") {
          const data = await fetchXauPrice();
          if (!stopped && data.price) {
            setLivePrice(data.price);
            setManualPrice((prev) => (prev ? prev : data.price.toFixed(2)));
          }
        }
      } catch (_) {}
    };
    tick();
    const iv = setInterval(tick, 10000);
    return () => { stopped = true; clearInterval(iv); };
  }, [symbol]);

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
      setXmBalance(amount);
      setCapitalMessage(`✅ Capital de ${amount} enregistré.`);
      setCapitalInput("");
    } catch (err) {
      setCapitalMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setSavingCapital(false);
    }
  };

  const toggleAgent = async (agentId) => {
    const current = agentControls[agentId] !== false;
    const next = !current;
    await supabase.from("agent_controls").upsert({
      agent_id: agentId,
      enabled: next,
      updated_at: new Date().toISOString(),
    });
    setAgentControls((p) => ({ ...p, [agentId]: next }));
  };

  const couperPositions = async (sym = null) => {
    if (!window.confirm(sym ? `Fermer les positions ${sym} ?` : "Fermer TOUTES les positions ?")) return;
    await supabase.from("trade_commands").insert([
      { command: sym ? "CLOSE_SYMBOL" : "CLOSE_ALL", symbol: sym, status: "PENDING" },
    ]);
  };

  // Écriture d'un rapport d'agent dans Supabase (temps réel)
  const ecrireRapportAgent = useCallback(async (agentId, agentName, sym, status, report, confidence = null) => {
    try {
      await supabase.from("agent_reports").insert([{
        agent_id: agentId,
        agent_name: agentName,
        symbol: sym,
        status,
        report,
        confidence,
      }]);
    } catch (_) {}
  }, []);

  const envoyerSignalValide = useCallback(async (sig) => {
    const { error } = await supabase.from("signaux_marche").insert([{
      symbol: sig.symbol,
      strategy: sig.source,
      type_signal: sig.signal,
      prix_entree: sig.price,
      stop_loss: sig.sl,
      take_profit: sig.tp,
      status: "VALIDATED",
      commentaire_ia: `Auto-validé par ${sig.source} — ${sig.symbol} ${sig.signal} à ${sig.price}`,
    }]);
    if (error) throw error;
    chargerSignaux();
  }, [chargerSignaux]);

  // ---- Cycle GOLD ----
  const runGoldStrategy = useCallback(async (isAuto = false) => {
    if (busyRef.current) return;
    if (isGoldMarketPaused() || agentControls.gold_strategy_agent === false) {
      setGoldStrategyInfo({ signal: "NO_TRADE", reason: "Or en pause ou agent arrêté" });
      setLastDecision({ action: "MARCHÉ FERMÉ", risk: "<= 0.50%", confidence: "--", veto: true });
      return;
    }

    setRunningGlobal(true);
    setCycleError("");
    if (isAuto) setLastAutoRun(new Date());

    try {
      const priceData = await fetchXauPrice();
      if (priceData.status !== "LIVE") {
        setGoldStrategyInfo({ signal: "NO_TRADE", reason: `XM ${priceData.status}` });
        setLastDecision({ action: `XM ${priceData.status}`, risk: "<= 0.50%", confidence: "--", veto: true });
        return;
      }

      const [candles1h, candlesM15, candlesM5, candlesM1] = await Promise.all([
        fetchXauHistorical("1h", 200),
        fetchXauHistorical("15m", 200),
        fetchXauHistorical("5m", 200),
        fetchXauHistorical("1m", 200),
      ]);

      setDataSource(`${priceData.source || "XM"} — ${priceData.status}`);

      const indicators = calculateAllIndicators(candles1h);
      const goldInfo = evaluateGoldLiquidityHunter({
        candlesM5, candlesM1,
        vwap: indicators?.vwap ?? null,
        poc: indicators?.poc ?? null,
        accountBalance: xmBalance ?? 0,
        dailyTrades: 0, consecutiveLosses: 0, dailyLossPct: 0,
        openPositions: 0, newsBlocked: false,
      });
      setGoldStrategyInfo(goldInfo);

      const riskOk = agentControls.risk_guardian !== false;
      const veto = !riskOk || goldInfo.signal === "NO_TRADE";

      setLastDecision({
        action: goldInfo.signal === "NO_TRADE" ? "NO_TRADE" : `GOLD ${goldInfo.signal}`,
        risk: "<= 0.50%",
        confidence: indicators?.rsi14 ? `RSI ${indicators.rsi14}` : "--",
        veto,
      });

      setLastCycle({
        action: goldInfo.signal,
        signal: goldInfo.signal,
        logs: [`[GOLD Strategy] : ${goldInfo.signal} — ${goldInfo.reason}`],
      });

      // Écriture des rapports des agents
      await ecrireRapportAgent("risk_guardian", "Risk Guardian", "XAUUSD", veto ? "veto" : "ok", veto ? "Veto actif" : "Validé");
      await ecrireRapportAgent("liquidity_hunter", "Liquidity Hunter", "XAUUSD", "ok", goldInfo.reason);
      await ecrireRapportAgent("market_intel", "Market Intel + Technical", "XAUUSD", "ok", goldInfo.reason);
      await ecrireRapportAgent("order_flow", "Order Flow / Stratégie", "XAUUSD", goldInfo.signal === "NO_TRADE" ? "idle" : "ok", goldInfo.reason);

      if (!veto && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")) {
        await envoyerSignalValide({
          source: "GOLD LIQUIDITY HUNTER",
          symbol: "XAUUSD",
          signal: goldInfo.signal,
          price: goldInfo.entry,
          sl: goldInfo.sl,
          tp: goldInfo.tp,
        });
      }
    } catch (err) {
      setCycleError(err?.message || "Erreur GOLD");
    } finally {
      setRunningGlobal(false);
    }
  }, [agentControls, xmBalance, envoyerSignalValide, ecrireRapportAgent]);

  // ---- Cycle BTC ----
  const runBtcStrategy = useCallback(async (isAuto = false) => {
    if (busyRef.current) return;
    if (agentControls.btc_strategy_agent === false) {
      setBtcStrategyInfo({ signal: "NO_TRADE", reason: "Agent BTC arrêté" });
      return;
    }

    setRunningGlobal(true);
    setCycleError("");
    if (isAuto) setLastAutoRun(new Date());

    try {
      const priceData = await fetchMarketPrice("BTCUSD");
      const [candles1h, candlesM15, candlesM5] = await Promise.all([
        fetchHistoricalData("BTCUSD", "1h", 200),
        fetchHistoricalData("BTCUSD", "15m", 200),
        fetchHistoricalData("BTCUSD", "5m", 200),
      ]);

      setDataSource(`${priceData.source || "Binance"} — ${priceData.status}`);

      const btcInfo = analyzeBtcSignal({
        candles1h, candlesM15, candlesM5,
        price: priceData.price ?? livePrice,
      });
      setBtcStrategyInfo(btcInfo);

      const riskOk = agentControls.risk_guardian !== false;
      const veto = !riskOk || btcInfo.signal === "NO_TRADE";

      setLastDecision({
        action: `BTC ${btcInfo.signal}`,
        risk: "<= 0.50%",
        confidence: `RSI ${btcInfo.indicators?.rsi?.toFixed?.(1) ?? "--"}`,
        veto,
      });

      setLastCycle({
        action: btcInfo.signal,
        signal: btcInfo.signal,
        logs: [`[BTC Strategy] : ${btcInfo.signal} — ${btcInfo.reason}`],
      });

      // Écriture des rapports des agents
      await ecrireRapportAgent("risk_guardian", "Risk Guardian", "BTCUSD", veto ? "veto" : "ok", veto ? "Veto actif" : "Validé");
      await ecrireRapportAgent("market_intel", "Market Intel + Technical", "BTCUSD", "ok", btcInfo.reason);
      await ecrireRapportAgent("order_flow", "Order Flow / Stratégie", "BTCUSD", btcInfo.signal === "NO_TRADE" ? "idle" : "ok", btcInfo.reason);

      if (!veto && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")) {
        await envoyerSignalValide({
          source: "BTC STRATEGY",
          symbol: "BTCUSD",
          signal: btcInfo.signal,
          price: priceData.price ?? livePrice,
          sl: btcInfo.sl ?? null,
          tp: btcInfo.tp ?? null,
        });
      }
    } catch (err) {
      setCycleError(err?.message || "Erreur BTC");
    } finally {
      setRunningGlobal(false);
    }
  }, [agentControls, livePrice, envoyerSignalValide, ecrireRapportAgent]);

  const runActive = useCallback((isAuto = false) => {
    if (symbol === "XAUUSD") return runGoldStrategy(isAuto);
    if (symbol === "BTCUSD") return runBtcStrategy(isAuto);
  }, [symbol, runGoldStrategy, runBtcStrategy]);

  useEffect(() => {
    if (!autoRefresh) return;
    const iv = setInterval(() => {
      if (symbol === "XAUUSD" && isGoldMarketPaused()) return;
      runActive(true);
    }, 10000);
    return () => clearInterval(iv);
  }, [autoRefresh, runActive, symbol]);

  const handleRunAll = () => runActive(false);

  const handleManualTrade = async (side) => {
    if (!manualConfirm || manualSending) return;
    const priceNum = Number(manualPrice);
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
      setManualMessage(`✅ Ordre manuel ${side} enregistré pour ${symbol}.`);
      setManualConfirm(false);
    } catch (err) {
      setManualMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setManualSending(false);
    }
  };

  return (
    <div className="dia-root">
      <header className="dia-topbar">
        <div className="dia-brand">
          <span className="dia-live-dot" />
          <h1 className="dia-title">Tableau de bord IA</h1>
          <span className="dia-badge-live">
            {symbol === "XAUUSD"
              ? goldPaused ? "XAUUSD → MARCHÉ FERMÉ" : "XAUUSD → GOLD LIQUIDITY"
              : "BTCUSD → BTC STRATEGY 24/7"}
          </span>
        </div>
        <div className="dia-topbar-actions">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className="dia-btn-agent"
            style={{
              background: autoRefresh ? "rgba(0,230,168,0.18)" : "rgba(255,77,109,0.18)",
              borderColor: autoRefresh ? "#00e6a8" : "#ff4d6d",
              color: autoRefresh ? "#00e6a8" : "#ff4d6d",
            }}
          >
            {autoRefresh ? "🟢 Temps réel auto (10s) ON" : "🔴 Temps réel auto OFF"}
          </button>
          <select className="dia-select" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
            {SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <button className="dia-btn-primary" onClick={handleRunAll} disabled={runningGlobal}>
            {runningGlobal ? "⏳ Cycle en cours..." : "🚀 Lancer le cycle"}
          </button>
          <button
            type="button"
            className="dia-btn-agent"
            onClick={() => couperPositions(null)}
            style={{ borderColor: "#ff4d6d", color: "#ff4d6d" }}
          >
            🛑 Couper positions
          </button>
        </div>
      </header>

      <div style={{ margin: "6px 0 10px", fontSize: 11, color: "#5ee7ff" }}>
        Source données : <strong>{dataSource}</strong>
        {livePrice && <> — Prix LIVE : <strong>{livePrice.toFixed(2)}</strong></>}
        {xmBalance != null && <> — Capital XM : <strong>{xmBalance.toFixed(2)} USD</strong></>}
        {lastAutoRun && <> — Dernier auto-refresh : {lastAutoRun.toLocaleTimeString()}</>}
      </div>

      <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(0,230,168,0.45)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">💰 Capital XM / Solde (Risk Guardian)</span>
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
      </section>

      {/* Tableau des 9 agents */}
      <AgentsReport />

      {symbol === "XAUUSD" && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: goldPaused ? "#f7b731" : "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">📈 GOLD LIQUIDITY HUNTER (Sweep + MSS + FVG + VWAP)</span>
            <span className="dia-price-tag" style={{ color: goldPaused ? "#f7b731" : goldStrategyInfo?.signal === "BUY" ? "#00e6a8" : goldStrategyInfo?.signal === "SELL" ? "#ff4d6d" : "#9fc3e0" }}>
              {goldPaused ? "MARCHÉ FERMÉ" : goldStrategyInfo?.signal || "EN ATTENTE"}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#9fc3e0" }}>
            {goldPaused
              ? "Or en pause : vendredi 11h00 (Polynésie française) → dimanche 14h00. BTCUSD continue 24h/24."
              : goldStrategyInfo?.reason || "Lance le cycle pour analyser XAUUSD."}
          </div>
        </section>
      )}

      {symbol === "BTCUSD" && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">📈 BTC STRATEGY 24/7 (EMA 20/50/200 · RSI · ADX · ATR)</span>
            <span className="dia-price-tag" style={{ color: btcStrategyInfo?.signal === "BUY" ? "#00e6a8" : btcStrategyInfo?.signal === "SELL" ? "#ff4d6d" : "#9fc3e0" }}>
              {btcStrategyInfo?.signal || "EN ATTENTE"}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#9fc3e0" }}>
            {btcStrategyInfo?.reason || "Lance le cycle pour analyser BTCUSD."}
            {btcStrategyInfo?.sl != null && <> — SL : <strong>{Number(btcStrategyInfo.sl).toFixed(2)}</strong></>}
            {btcStrategyInfo?.tp != null && <> — TP : <strong>{Number(btcStrategyInfo.tp).toFixed(2)}</strong></>}
          </div>
        </section>
      )}

      <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.45)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">🎯 Prise manuelle ({symbol})</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
          <input type="number" placeholder="Prix" value={manualPrice} onChange={(e) => setManualPrice(e.target.value)} style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
          <input type="number" placeholder="SL (optionnel)" value={manualSL} onChange={(e) => setManualSL(e.target.value)} style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
          <input type="number" placeholder="TP (optionnel)" value={manualTP} onChange={(e) => setManualTP(e.target.value)} style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
        </div>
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

      <section className="dia-metrics">
        <div className="dia-metric-box"><span className="dia-metric-label">Symbole</span><span className="dia-metric-val">{symbol}</span></div>
        <div className="dia-metric-box"><span className="dia-metric-label">Prix</span><span className="dia-metric-val">{livePrice ? livePrice.toFixed(2) : "--"}</span></div>
        <div className="dia-metric-box"><span className="dia-metric-label">Capital XM</span><span className="dia-metric-val">{xmBalance != null ? xmBalance.toFixed(2) : "--"}</span></div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Décision</span>
          <span className="dia-metric-val" style={{ color: lastDecision.veto ? "#ff4d6d" : "#5ee7ff" }}>{lastDecision.action}</span>
        </div>
      </section>

      <div className="dia-grid">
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
                  {symbol === "BTCUSD" ? "BTC LIVE" : goldPaused ? "PAUSE OR" : "GOLD LIVE"}
                </text>
                <text x="100" y="114" textAnchor="middle" fill="#9fc3e0" fontSize="10">
                  {symbol === "BTCUSD" ? "BTC 24/7" : "Liquidity Hunter"}
                </text>
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Protection & Risque</div>
            <div className="dia-risk-list">
              <div className="dia-risk-item"><span>Risque par trade</span><strong style={{ color: "#00e6a8" }}>&lt; 0.50%</strong></div>
              <div className="dia-risk-item"><span>Risk Guardian</span><strong style={{ color: agentControls.risk_guardian === false ? "#ff4d6d" : "#5ee7ff" }}>{agentControls.risk_guardian === false ? "ARRÊTÉ" : "ACTIF"}</strong></div>
              <div className="dia-risk-item"><span>Data Engine</span><strong style={{ color: "#5ee7ff" }}>{symbol === "XAUUSD" ? (goldPaused ? "PAUSE" : "XM LIVE") : "BINANCE LIVE"}</strong></div>
              <div className="dia-risk-item"><span>Trailing Stop</span><strong style={{ color: "#9fc3e0" }}>PC EXECUTOR</strong></div>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">Signaux Supabase</span>
              <span className="dia-count-badge">{signaux.length}</span>
            </div>
            {signauxError ? (
              <div className="dia-agent-msg" style={{ color: "#ff4d6d" }}>Erreur : {signauxError}</div>
            ) : signaux.length === 0 ? (
              <div className="dia-agent-msg">Aucun signal enregistré.</div>
            ) : (
              <div className="dia-risk-list">
                {signaux.map((s) => (
                  <div key={s.id} className="dia-risk-item">
                    <span title={s.commentaire_ia || ""}>{s.symbol || "—"} — {s.type_signal}</span>
                    <strong style={{ color: "#5ee7ff" }}>{s.prix_entree}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        <main className="dia-center">
          <div className="dia-panel dia-chart-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">{symbol} — Graphique temps réel</span>
              <span className="dia-price-tag">{livePrice ? livePrice.toFixed(2) : "--"}</span>
            </div>
            <div className="dia-chart-box" style={{ height: 300 }}>
              <RealTimeChart symbol={symbol} timeframe="1m" height={300} />
            </div>
          </div>

          <GoldFlowProfile symbol={symbol} />

          <div className="dia-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">Journal réel</span>
              <span className="dia-price-tag">{lastCycle?.action || "—"}</span>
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
              {cycleError ? (
                <div style={{ color: "#ff4d6d" }}>Erreur : {cycleError}</div>
              ) : lastCycle?.logs?.length ? (
                lastCycle.logs.map((line, i) => (
                  <div key={i} style={{ marginBottom: 4 }}>{line}</div>
                ))
              ) : (
                <div>Aucun cycle lancé pour {symbol}.</div>
              )}
            </div>
          </div>
        </main>

        <aside className="dia-right">
          <div className="dia-panel dia-agents-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">Les 9 Agents</span>
              <span className="dia-count-badge">{AGENTS.length}</span>
            </div>

            <div className="dia-agents-list">
              {AGENTS.map((agent) => {
                const enabled = agentControls[agent.id] !== false;
                const dotColor = enabled ? "#00e6a8" : "#ff4d6d";
                return (
                  <div key={agent.id} className="dia-agent-card">
                    <div className="dia-agent-head">
                      <span className="dia-agent-step">{agent.step}</span>
                      <span className="dia-agent-name">{agent.name}</span>
                      <span className="dia-dot" style={{ background: dotColor, boxShadow: `0 0 8px ${dotColor}` }} />
                    </div>
                    <div className="dia-agent-role">{agent.role}</div>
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
          </div>
        </aside>
      </div>
    </div>
  );
}
