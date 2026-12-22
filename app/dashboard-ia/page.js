"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { supabase } from "../supabase";
import { fetchMarketPrice, fetchHistoricalData } from "../../lib/data-engine";
import { calculateAllIndicators } from "../../lib/indicators-engine";
import { orchestrateTradingCycle } from "../../lib/agents-engine";
import { analyzeBtcSignal } from "./btc-strategy";
import { fetchXauPrice, fetchXauHistorical } from "./xau-data";
import { evaluateGoldLiquidityHunter } from "../../lib/gold-liquidity-strategy";
import "./dashboard-ia.css";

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

function generatePreviewCandles(count = 42, base = 3600) {
  const arr = [];
  let price = base;
  for (let i = 0; i < count; i++) {
    const drift = (Math.sin(i / 3.5) + Math.cos(i / 7)) * 2.2 + (Math.random() - 0.47) * 3.5;
    const open = price;
    const close = Math.max(10, open + drift);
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
  const [candles, setCandles] = useState(() => generatePreviewCandles(42, 3600));
  const [dataSource, setDataSource] = useState("APERÇU — lance le cycle pour charger LIVE");
  const [livePrice, setLivePrice] = useState(null);

  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastAutoRun, setLastAutoRun] = useState(null);

  const [xmBalance, setXmBalance] = useState(null);
  const [capitalInput, setCapitalInput] = useState("");
  const [savingCapital, setSavingCapital] = useState(false);
  const [capitalMessage, setCapitalMessage] = useState("");

  const [agentControls, setAgentControls] = useState({});
  const [agentsState, setAgentsState] = useState(() => {
    const init = {};
    AGENTS.forEach((a) => {
      init[a.id] = { status: "idle", message: "En attente du cycle", updatedAt: null };
    });
    return init;
  });

  const [runningGlobal, setRunningGlobal] = useState(false);
  const [runningAgentId, setRunningAgentId] = useState(null);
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

  const [pendingTrade, setPendingTrade] = useState(null);
  const [tradeConfirmed, setTradeConfirmed] = useState(false);
  const [executingTrade, setExecutingTrade] = useState(false);
  const [executionMessage, setExecutionMessage] = useState("");

  const [manualPrice, setManualPrice] = useState("");
  const [manualSL, setManualSL] = useState("");
  const [manualTP, setManualTP] = useState("");
  const [manualConfirm, setManualConfirm] = useState(false);
  const [manualMessage, setManualMessage] = useState("");
  const [manualSending, setManualSending] = useState(false);

  const [signaux, setSignaux] = useState([]);
  const [signauxError, setSignauxError] = useState("");

  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = runningGlobal || Boolean(runningAgentId);
  }, [runningGlobal, runningAgentId]);

  // ---- Supabase : capital, signaux, contrôles agents ----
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
    else {
      setSignauxError("");
      setSignaux(data || []);
    }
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

  // Reset au changement de symbole
  useEffect(() => {
    setPendingTrade(null);
    setTradeConfirmed(false);
    setExecutionMessage("");
    setLastCycle(null);
    setBtcStrategyInfo(null);
    setGoldStrategyInfo(null);

    if (symbol === "XAUUSD") {
      setCandles(generatePreviewCandles(42, 3600));
      setLastDecision({ action: "EN ATTENTE (GOLD)", risk: "<= 0.50%", confidence: "--", veto: false });
    } else if (symbol === "BTCUSD") {
      setCandles(generatePreviewCandles(42, 45000));
      setLastDecision({ action: "EN ATTENTE (BTC)", risk: "<= 0.50%", confidence: "--", veto: false });
    }
  }, [symbol]);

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

  const chartStats = useMemo(() => {
    if (!candles.length) return { min: 0, max: 1, lastPrice: 0, changePct: 0 };
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const max = Math.max(...highs);
    const min = Math.min(...lows);
    const first = candles[0].open;
    const lastPrice = livePrice ?? candles[candles.length - 1].close;
    const changePct = (((lastPrice - first) / first) * 100).toFixed(2);
    return { min, max, lastPrice, changePct };
  }, [candles, livePrice]);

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
    await supabase.from("agent_controls").upsert({ agent_id: agentId, enabled: next, updated_at: new Date().toISOString() });
    setAgentControls((p) => ({ ...p, [agentId]: next }));
  };

  const couperPositions = async (sym = null) => {
    if (!window.confirm(sym ? `Fermer les positions ${sym} ?` : "Fermer TOUTES les positions ?")) return;
    await supabase.from("trade_commands").insert([{ command: sym ? "CLOSE_SYMBOL" : "CLOSE_ALL", symbol: sym, status: "PENDING" }]);
  };

  // ---- Cycle XAUUSD : GOLD LIQUIDITY HUNTER ----
  const runGoldStrategy = useCallback(async (isAuto = false) => {
    if (busyRef.current) return;
    setRunningGlobal(true);
    setCycleError("");
    if (isAuto) setLastAutoRun(new Date());

    try {
      const priceData = await fetchXauPrice();
      const [candles1h, candlesM15, candlesM5, candlesM1] = await Promise.all([
        fetchXauHistorical("1h", 200),
        fetchXauHistorical("15m", 200),
        fetchXauHistorical("5m", 200),
        fetchXauHistorical("1m", 200),
      ]);

      if (candlesM5.length > 0) {
        setCandles(candlesM5.slice(-42).map((c) => ({
          open: c.open, close: c.close, high: c.high, low: c.low, vol: c.volume, up: c.close >= c.open,
        })));
      }
      setDataSource(`${priceData.source || "XM"} — ${priceData.status}`);

      if (agentControls.gold_strategy_agent === false) {
        setGoldStrategyInfo({ signal: "NO_TRADE", reason: "Agent stratégie GOLD arrêté" });
        return;
      }

      const indicators = calculateAllIndicators(candles1h);
      const goldInfo = evaluateGoldLiquidityHunter({
        candlesM5,
        candlesM1,
        vwap: indicators?.vwap ?? null,
        poc: indicators?.poc ?? null,
        accountBalance: xmBalance ?? 0,
        dailyTrades: 0,
        consecutiveLosses: 0,
        dailyLossPct: 0,
        openPositions: 0,
        newsBlocked: false,
      });
      setGoldStrategyInfo(goldInfo);

      const veto = agentControls.risk_guardian === false || goldInfo.signal === "NO_TRADE";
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

      if (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") {
        setPendingTrade((prev) => prev || {
          source: "GOLD LIQUIDITY HUNTER",
          symbol: "XAUUSD",
          signal: goldInfo.signal,
          price: goldInfo.entry,
          sl: goldInfo.sl,
          tp: goldInfo.tp,
          createdAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      setCycleError(err?.message || "Erreur GOLD");
    } finally {
      setRunningGlobal(false);
    }
  }, [agentControls, xmBalance]);

  // ---- Cycle BTCUSD : BTC STRATEGY ----
  const runBtcStrategy = useCallback(async (isAuto = false) => {
    if (busyRef.current) return;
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

      if (candlesM15.length > 0) {
        setCandles(candlesM15.slice(-42).map((c) => ({
          open: c.open, close: c.close, high: c.high, low: c.low, vol: c.volume, up: c.close >= c.open,
        })));
      }
      setDataSource(`${priceData.source || "Binance"} — ${priceData.status}`);

      if (agentControls.btc_strategy_agent === false) {
        setBtcStrategyInfo({ signal: "NO_TRADE", reason: "Agent stratégie BTC arrêté" });
        return;
      }

      const btcInfo = analyzeBtcSignal({
        candles1h, candlesM15, candlesM5,
        price: priceData.price ?? livePrice,
      });
      setBtcStrategyInfo(btcInfo);

      setLastDecision({
        action: `BTC ${btcInfo.signal}`,
        risk: "<= 0.50%",
        confidence: `RSI ${btcInfo.indicators?.rsi?.toFixed?.(1) ?? "--"}`,
        veto: btcInfo.signal === "NO_TRADE",
      });

      setLastCycle({
        action: btcInfo.signal,
        signal: btcInfo.signal,
        logs: [`[BTC Strategy] : ${btcInfo.signal} — ${btcInfo.reason}`],
      });

      if (btcInfo.signal === "BUY" || btcInfo.signal === "SELL") {
        setPendingTrade((prev) => prev || {
          source: "BTC STRATEGY",
          symbol: "BTCUSD",
          signal: btcInfo.signal,
          price: priceData.price ?? livePrice ?? chartStats.lastPrice,
          sl: btcInfo.sl ?? null,
          tp: btcInfo.tp ?? null,
          createdAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      setCycleError(err?.message || "Erreur BTC");
    } finally {
      setRunningGlobal(false);
    }
  }, [agentControls, livePrice, chartStats]);

  const runActive = useCallback((isAuto = false) => {
    if (symbol === "XAUUSD") return runGoldStrategy(isAuto);
    if (symbol === "BTCUSD") return runBtcStrategy(isAuto);
  }, [symbol, runGoldStrategy, runBtcStrategy]);

  useEffect(() => {
    if (!autoRefresh) return;
    const iv = setInterval(() => runActive(true), 10000);
    return () => clearInterval(iv);
  }, [autoRefresh, runActive]);

  const handleRunAll = () => runActive(false);

  const handleExecuteTrade = async () => {
    if (!pendingTrade || !tradeConfirmed || executingTrade) return;
    setExecutingTrade(true);
    setExecutionMessage("");
    try {
      const { error } = await supabase.from("signaux_marche").insert([{
        symbol: pendingTrade.symbol,
        strategy: pendingTrade.source,
        type_signal: pendingTrade.signal,
        prix_entree: pendingTrade.price,
        stop_loss: pendingTrade.sl,
        take_profit: pendingTrade.tp,
        status: "VALIDATED",
        commentaire_ia: `Confirmé manuellement (${pendingTrade.source}) — ${pendingTrade.symbol} ${pendingTrade.signal} à ${pendingTrade.price}`,
      }]);
      if (error) throw error;
      setExecutionMessage("✅ Trade confirmé et transmis à l'exécuteur MT5.");
      setPendingTrade(null);
      setTradeConfirmed(false);
      chargerSignaux();
    } catch (err) {
      setExecutionMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setExecutingTrade(false);
    }
  };

  const handleCancelTrade = () => {
    setPendingTrade(null);
    setTradeConfirmed(false);
    setExecutionMessage("❌ Trade annulé.");
  };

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
      const { error } = await supabase.from("signaux_marche").insert([{
        symbol,
        strategy: "MANUAL",
        type_signal: side,
        prix_entree: priceNum,
        stop_loss: manualSL ? Number(manualSL) : null,
        take_profit: manualTP ? Number(manualTP) : null,
        status: "VALIDATED",
        commentaire_ia: `ORDRE MANUEL ${side} — ${symbol} à ${priceNum}`,
      }]);
      if (error) throw error;
      setManualMessage(`✅ Ordre manuel ${side} enregistré pour ${symbol}.`);
      setManualConfirm(false);
      chargerSignaux();
    } catch (err) {
      setManualMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setManualSending(false);
    }
  };

  const chartW = 760;
  const chartH = 220;
  const priceSpan = Math.max(1, chartStats.max - chartStats.min);
  const yOf = (price) => chartH - ((price - chartStats.min) / priceSpan) * (chartH - 30) - 15;

  return (
    <div className="dia-root">
      <header className="dia-topbar">
        <div className="dia-brand">
          <span className="dia-live-dot" />
          <h1 className="dia-title">Tableau de bord IA</h1>
          <span className="dia-badge-live">
            {symbol === "XAUUSD" ? "XAUUSD → GOLD LIQUIDITY" : "BTCUSD → BTC STRATEGY"}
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
          <button type="button" className="dia-btn-agent" onClick={() => couperPositions(null)}
            style={{ borderColor: "#ff4d6d", color: "#ff4d6d" }}>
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
          <input type="number" placeholder="Capital (ex: 1000)" value={capitalInput}
            onChange={(e) => setCapitalInput(e.target.value)}
            style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 180 }} />
          <button type="button" className="dia-btn-primary" disabled={savingCapital} onClick={enregistrerCapital}>
            {savingCapital ? "⏳..." : "💾 Enregistrer le capital"}
          </button>
          {capitalMessage && <span style={{ fontSize: 12, color: "#9fc3e0" }}>{capitalMessage}</span>}
        </div>
      </section>

      {symbol === "XAUUSD" && goldStrategyInfo && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">📈 GOLD LIQUIDITY HUNTER (Sweep + MSS + FVG + VWAP)</span>
            <span className="dia-price-tag" style={{ color: goldStrategyInfo.signal === "BUY" ? "#00e6a8" : goldStrategyInfo.signal === "SELL" ? "#ff4d6d" : "#9fc3e0" }}>
              {goldStrategyInfo.signal}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#9fc3e0" }}>{goldStrategyInfo.reason}</div>
        </section>
      )}

      {symbol === "BTCUSD" && btcStrategyInfo && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">📈 BTC STRATEGY (EMA 20/50/200 · RSI · ADX · ATR)</span>
            <span className="dia-price-tag" style={{ color: btcStrategyInfo.signal === "BUY" ? "#00e6a8" : btcStrategyInfo.signal === "SELL" ? "#ff4d6d" : "#9fc3e0" }}>
              {btcStrategyInfo.signal}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#9fc3e0" }}>
            {btcStrategyInfo.reason}
            {btcStrategyInfo.sl != null && <> — SL : <strong>{Number(btcStrategyInfo.sl).toFixed(2)}</strong></>}
            {btcStrategyInfo.tp != null && <> — TP : <strong>{Number(btcStrategyInfo.tp).toFixed(2)}</strong></>}
          </div>
        </section>
      )}

      <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.45)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">🎯 Prise manuelle ({symbol})</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
          <input type="number" placeholder="Prix" value={manualPrice} onChange={(e) => setManualPrice(e.target.value)}
            style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
          <input type="number" placeholder="SL (optionnel)" value={manualSL} onChange={(e) => setManualSL(e.target.value)}
            style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
          <input type="number" placeholder="TP (optionnel)" value={manualTP} onChange={(e) => setManualTP(e.target.value)}
            style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }} />
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 8 }}>
          <input type="checkbox" checked={manualConfirm} onChange={(e) => setManualConfirm(e.target.checked)} />
          Je confirme vouloir envoyer cet ordre manuel sur {symbol}.
        </label>
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button" className="dia-btn-primary" disabled={!manualConfirm || manualSending} onClick={() => handleManualTrade("BUY")}
            style={{ background: "linear-gradient(90deg, #00b894, #00e6a8)" }}>
            {manualSending ? "⏳..." : `🟢 BUY ${symbol}`}
          </button>
          <button type="button" className="dia-btn-primary" disabled={!manualConfirm || manualSending} onClick={() => handleManualTrade("SELL")}
            style={{ background: "linear-gradient(90deg, #c92a52, #ff4d6d)" }}>
            {manualSending ? "⏳..." : `🔴 SELL ${symbol}`}
          </button>
        </div>
        {manualMessage && <div style={{ marginTop: 8, fontSize: 12, color: "#9fc3e0" }}>{manualMessage}</div>}
      </section>

      {pendingTrade && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "#f7b731" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">⚠️ Signal détecté ({pendingTrade.source}) — confirmation requise</span>
          </div>
          <div style={{ fontSize: 13, color: "#dceeff", marginBottom: 8 }}>
            Signal <strong>{pendingTrade.signal}</strong> sur <strong>{pendingTrade.symbol}</strong> à <strong>{pendingTrade.price}</strong>.
            {pendingTrade.sl != null && <> SL : <strong>{pendingTrade.sl}</strong>.</>}
            {pendingTrade.tp != null && <> TP : <strong>{pendingTrade.tp}</strong>.</>}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 8 }}>
            <input type="checkbox" checked={tradeConfirmed} onChange={(e) => setTradeConfirmed(e.target.checked)} />
            Je confirme vouloir exécuter ce trade manuellement.
          </label>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="dia-btn-primary" disabled={!tradeConfirmed || executingTrade} onClick={handleExecuteTrade}>
              {executingTrade ? "⏳..." : "✅ Confirmer et exécuter"}
            </button>
            <button type="button" className="dia-btn-agent" onClick={handleCancelTrade} disabled={executingTrade}>❌ Annuler</button>
          </div>
          {executionMessage && <div style={{ marginTop: 8, fontSize: 12, color: "#9fc3e0" }}>{executionMessage}</div>}
        </section>
      )}

      <section className="dia-metrics">
        <div className="dia-metric-box"><span className="dia-metric-label">Symbole</span><span className="dia-metric-val">{symbol}</span></div>
        <div className="dia-metric-box"><span className="dia-metric-label">Prix</span><span className="dia-metric-val">{chartStats.lastPrice.toFixed(2)}</span></div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Variation</span>
          <span className="dia-metric-val" style={{ color: Number(chartStats.changePct) >= 0 ? "#00e6a8" : "#ff4d6d" }}>
            {Number(chartStats.changePct) >= 0 ? "+" : ""}{chartStats.changePct}%
          </span>
        </div>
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
                <line x1="100" y1="12" x2="100" y2="188" stroke="rgba(94,231,255,0.16)" strokeWidth="1"
