"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { supabase } from "../supabase";
import { fetchMarketPrice, fetchHistoricalData } from "../../lib/data-engine";
import { calculateAllIndicators } from "../../lib/indicators-engine";
import { orchestrateTradingCycle } from "../../lib/agents-engine";
import { analyzeBtcSignal } from "./btc-strategy";
import { fetchXauPrice, fetchXauHistorical } from "./xau-data";
import "./dashboard-ia.css";

const SYMBOLS = ["XAUUSD", "BTCUSD", "EURUSD", "GBPUSD", "US30", "NAS100"];

const AGENTS = [
  { id: "risk_guardian", step: "0️⃣", name: "Risk Guardian", role: "Veto absolu — peut bloquer tout le cycle", patterns: ["[Risk Guardian]"] },
  { id: "data_engine", step: "0.5️⃣", name: "Data Engine", role: "Vérifie que les données marché sont LIVE (jamais simulées)", patterns: ["[Data Engine]"] },
  { id: "news_intelligence", step: "1️⃣", name: "News Intelligence", role: "Bloque les trades autour des annonces économiques", patterns: ["[News Intelligence]"] },
  { id: "liquidity_hunter", step: "2️⃣", name: "Liquidity Hunter", role: "Détecte les sweeps M5 (preuve, pas un ordre)", patterns: ["[Liquidity Hunter]"] },
  { id: "volume_sniper", step: "3️⃣", name: "Volume Sniper", role: "Profil de volume + absorption M15 / M5", patterns: ["[Volume Sniper]"] },
  { id: "market_intel", step: "4️⃣", name: "Market Intel + Technical", role: "Textes IA informatifs (Market Intelligence + Technical Analyst)", patterns: ["[Market Intelligence]", "[Technical Analyst]"] },
  { id: "order_flow", step: "5️⃣", name: "Order Flow / Stratégie", role: "Moteur de stratégie : propose BUY / SELL / NO_TRADE", patterns: ["[Moteur de Stratégie]"] },
  { id: "trailing_stop", step: "6️⃣", name: "Trailing Stop / Risk & Exécution", role: "SL, lot et TP décidés par l'exécuteur (PC)", patterns: ["[Risk Engine]", "[Execution Trader]"] },
  { id: "sniper_entry", step: "7️⃣", name: "Sniper Entry / Validation finale", role: "BVS + Validation + AI Supervisor : confirme ou annule", patterns: ["[BVS]", "[Validation]", "[AI Supervisor]"] },
];

function generatePreviewCandles(count = 42, base = 2350) {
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
  const [candles, setCandles] = useState(() => generatePreviewCandles(42, 2350));
  const [dataSource, setDataSource] = useState("APERÇU — lance le cycle pour charger LIVE");
  const [livePrice, setLivePrice] = useState(null);

  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastAutoRun, setLastAutoRun] = useState(null);

  // Capital XM (lu depuis account_snapshots)
  const [xmBalance, setXmBalance] = useState(null);
  const [capitalInput, setCapitalInput] = useState("");
  const [savingCapital, setSavingCapital] = useState(false);
  const [capitalMessage, setCapitalMessage] = useState("");

  const [agentsState, setAgentsState] = useState(() => {
    const init = {};
    AGENTS.forEach((a) => {
      init[a.id] = { status: "idle", message: "En attente du cycle XAUUSD", updatedAt: null };
    });
    return init;
  });

  const [runningGlobal, setRunningGlobal] = useState(false);
  const [runningAgentId, setRunningAgentId] = useState(null);
  const [cycleError, setCycleError] = useState("");
  const [lastCycle, setLastCycle] = useState(null);
  const [btcStrategyInfo, setBtcStrategyInfo] = useState(null);

  const [lastDecision, setLastDecision] = useState({
    action: "EN ATTENTE",
    risk: "<= 1.00%",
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

  const [dbAgents, setDbAgents] = useState([]);
  const [signaux, setSignaux] = useState([]);
  const [signauxError, setSignauxError] = useState("");

  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = runningGlobal || Boolean(runningAgentId);
  }, [runningGlobal, runningAgentId]);

  // Lire le dernier capital XM dans account_snapshots
  const chargerCapitalSupabase = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("account_snapshots")
        .select("balance, created_at")
        .order("created_at", { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0) {
        setXmBalance(Number(data[0].balance));
      }
    } catch (_) {}
  }, []);

  const chargerAgentsSupabase = useCallback(async () => {
    const { data } = await supabase
      .from("agents_trading")
      .select("*")
      .order("cree_le", { ascending: false });
    setDbAgents(data || []);
  }, []);

  // CORRECTION : plus de jointure agents_ia(nom_agent) inexistante
  const chargerSignauxSupabase = useCallback(async () => {
    const { data, error } = await supabase
      .from("signaux_marche")
      .select("*")
      .order("cree_le", { ascending: false })
      .limit(8);

    if (error) {
      setSignauxError(error.message);
    } else {
      setSignauxError("");
      setSignaux(data || []);
    }
  }, []);

  useEffect(() => {
    chargerCapitalSupabase();
    chargerAgentsSupabase();
    chargerSignauxSupabase();
  }, [chargerCapitalSupabase, chargerAgentsSupabase, chargerSignauxSupabase]);

  useEffect(() => {
    const channel = supabase
      .channel("dashboard-ia-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "signaux_marche" }, () => {
        chargerSignauxSupabase();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "account_snapshots" }, () => {
        chargerCapitalSupabase();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [chargerSignauxSupabase, chargerCapitalSupabase]);

  // Reset visuel quand on change de symbole
  useEffect(() => {
    setPendingTrade(null);
    setTradeConfirmed(false);
    setExecutionMessage("");
    setLastCycle(null);
    setBtcStrategyInfo(null);

    if (symbol === "XAUUSD") {
      setCandles(generatePreviewCandles(42, 2350));
      setAgentsState(() => {
        const init = {};
        AGENTS.forEach((a) => {
          init[a.id] = { status: "idle", message: "En attente du cycle XAUUSD (9 agents)", updatedAt: null };
        });
        return init;
      });
      setLastDecision({ action: "EN ATTENTE (9 AGENTS XAUUSD)", risk: "<= 1.00%", confidence: "--", veto: false });
    } else if (symbol === "BTCUSD") {
      setCandles(generatePreviewCandles(42, 65000));
      setAgentsState(() => {
        const init = {};
        AGENTS.forEach((a) => {
          init[a.id] = { status: "idle", message: "Désactivé sur BTCUSD — réservé à XAUUSD", updatedAt: null };
        });
        return init;
      });
      setLastDecision({ action: "EN ATTENTE (BTC STRATEGY)", risk: "<= 1.00%", confidence: "--", veto: false });
    } else {
      setAgentsState(() => {
        const init = {};
        AGENTS.forEach((a) => {
          init[a.id] = { status: "idle", message: "Aucune stratégie assignée à ce symbole", updatedAt: null };
        });
        return init;
      });
      setLastDecision({ action: "AUCUNE STRATÉGIE", risk: "--", confidence: "--", veto: false });
    }
  }, [symbol]);

  // Prix LIVE toutes les 10 secondes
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
        } else {
          setLivePrice(null);
        }
      } catch (_) {}
    };
    tick();
    const iv = setInterval(tick, 10000);
    return () => {
      stopped = true;
      clearInterval(iv);
    };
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

  // Enregistrer le capital dans account_snapshots
  const handleSaveCapital = async () => {
    const amount = Number(capitalInput);
    if (!Number.isFinite(amount) || amount <= 0) {
      setCapitalMessage("❌ Montant invalide.");
      return;
    }
    setSavingCapital(true);
    setCapitalMessage("");

    try {
      const { error } = await supabase.from("account_snapshots").insert([
        { balance: amount },
      ]);
      if (error) throw error;

      setXmBalance(amount);
      setCapitalMessage(`✅ Capital de ${amount} enregistré dans Supabase.`);
      setCapitalInput("");
    } catch (err) {
      setCapitalMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setSavingCapital(false);
    }
  };

  // =========================================================
  // STRATÉGIE 1 : XAUUSD -> 9 AGENTS UNIQUEMENT
  // =========================================================
  const runXauAgentsStrategy = useCallback(
    async (focusAgentId = null, isAuto = false) => {
      if (focusAgentId) setRunningAgentId(focusAgentId);
      else setRunningGlobal(true);
      setCycleError("");
      if (isAuto) setLastAutoRun(new Date());

      AGENTS.forEach((a) => {
        setAgentsState((prev) => ({
          ...prev,
          [a.id]: { ...prev[a.id], status: "running", message: "Cycle 9 agents XAUUSD en cours..." },
        }));
      });

      try {
        const priceData = await fetchXauPrice();
        const [candles1h, candlesM15, candlesM5, candlesM1] = await Promise.all([
          fetchXauHistorical("1h", 200),
          fetchXauHistorical("15m", 200),
          fetchXauHistorical("5m", 200),
          fetchXauHistorical("1m", 200),
        ]);

        const indicators = calculateAllIndicators(candles1h);

        if (candlesM15.length > 0) {
          const realCandles = candlesM15.slice(-42).map((c) => ({
            open: c.open,
            close: c.close,
            high: c.high,
            low: c.low,
            vol: c.volume,
            up: c.close >= c.open,
          }));
          setCandles(realCandles);
        }
        setDataSource(`${priceData.source || "N/A"} — ${priceData.status}`);

        const marketData = {
          symbol: "XAUUSD",
          status: priceData.status,
          price: priceData.price,
          candles: candles1h,
          candlesM15,
          candlesM5,
          candlesM1,
          indicators: indicators.error ? {} : indicators,
          accountBalance: xmBalance ?? 10000,
          spread: 0.2,
        };

        const result = await orchestrateTradingCycle(marketData);
        const logs = result?.logs || [];

        const getLines = (patterns) =>
          logs.filter((line) => patterns.some((p) => line.includes(p)));

        setAgentsState((prev) => {
          const next = { ...prev };
          AGENTS.forEach((agent) => {
            const lines = getLines(agent.patterns);
            let msg =
              lines.length > 0
                ? lines.join("  |  ")
                : "Non exécuté (cycle interrompu avant cet agent).";
            let status = lines.length > 0 ? "ok" : "idle";
            const lower = msg.toLowerCase();

            if (
              lower.includes("⛔") ||
              lower.includes("bloqué") ||
              lower.includes("veto") ||
              lower.includes("no_trade") ||
              lower.includes("annulé") ||
              lower.includes("interrompu")
            ) {
              status = agent.id === "risk_guardian" ? "veto" : "error";
            }
            if (agent.id === "trailing_stop" && result?.tp) {
              msg += `  |  TP: ${JSON.stringify(result.tp)}`;
            }
            if (agent.id === "sniper_entry") {
              msg += `  |  Action finale: ${result?.action || "?"}${
                result?.signal ? ` (${result.signal})` : ""
              }`;
            }
            next[agent.id] = { status, message: msg, updatedAt: new Date().toISOString() };
          });
          return next;
        });

        const action = result?.action || "WAIT";
        const veto = action === "NO_TRADE" || action === "BLOCKED";

        setLastDecision({
          action: action === "TRADE_READY" ? `SIGNAL ${result?.signal || ""}` : action,
          risk: "<= 1.00%",
          confidence: "9 agents XAUUSD",
          veto,
        });

        if (action === "TRADE_READY" && result?.signal) {
          setPendingTrade((prev) => {
            if (prev) return prev;
            return {
              source: "9 AGENTS (XAUUSD)",
              symbol: "XAUUSD",
              signal: result.signal,
              price: livePrice ?? chartStats.lastPrice,
              sl: null,
              tp: result.tp?.tp ?? result.tp ?? null,
              createdAt: new Date().toISOString(),
            };
          });
        }

        setLastCycle(result);
        chargerSignauxSupabase();
        chargerAgentsSupabase();
      } catch (err) {
        setCycleError(err?.message || "Erreur stratégie XAUUSD (9 agents)");
        AGENTS.forEach((a) => {
          setAgentsState((prev) => ({
            ...prev,
            [a.id]: { ...prev[a.id], status: "error", message: err?.message || "Erreur XAUUSD" },
          }));
        });
      } finally {
        setRunningGlobal(false);
        setRunningAgentId(null);
      }
    },
    [xmBalance, livePrice, chartStats, chargerSignauxSupabase, chargerAgentsSupabase]
  );

  // =========================================================
  // STRATÉGIE 2 : BTCUSD -> BTC STRATEGY UNIQUEMENT
  // =========================================================
  const runBtcOnlyStrategy = useCallback(
    async (isAuto = false) => {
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
          const realCandles = candlesM15.slice(-42).map((c) => ({
            open: c.open,
            close: c.close,
            high: c.high,
            low: c.low,
            vol: c.volume,
            up: c.close >= c.open,
          }));
          setCandles(realCandles);
        }
        setDataSource(`${priceData.source || "Binance"} — ${priceData.status}`);

        const btcInfo = analyzeBtcSignal({
          candles1h,
          candlesM15,
          candlesM5,
          price: priceData.price ?? livePrice,
        });
        setBtcStrategyInfo(btcInfo);

        setAgentsState((prev) => {
          const next = { ...prev };
          AGENTS.forEach((a) => {
            next[a.id] = {
              status: "idle",
              message: "Non utilisé sur BTCUSD (réservé à XAUUSD)",
              updatedAt: new Date().toISOString(),
            };
          });
          return next;
        });

        setLastDecision({
          action: `BTC ${btcInfo.signal}`,
          risk: "<= 1.00%",
          confidence: `RSI ${btcInfo.indicators?.rsi?.toFixed?.(1) ?? "--"} / ADX ${
            btcInfo.indicators?.adx?.toFixed?.(1) ?? "--"
          }`,
          veto: btcInfo.signal === "NO_TRADE",
        });

        setLastCycle({
          action: btcInfo.signal,
          signal: btcInfo.signal,
          logs: [`[BTC Strategy] : ${btcInfo.signal} — ${btcInfo.reason}`],
        });

        if (btcInfo.signal === "BUY" || btcInfo.signal === "SELL") {
          setPendingTrade((prev) => {
            if (prev) return prev;
            return {
              source: "BTC STRATEGY",
              symbol: "BTCUSD",
              signal: btcInfo.signal,
              price: priceData.price ?? livePrice ?? chartStats.lastPrice,
              sl: btcInfo.sl ?? null,
              tp: btcInfo.tp ?? null,
              createdAt: new Date().toISOString(),
            };
          });
        }
      } catch (err) {
        setCycleError(err?.message || "Erreur stratégie BTCUSD");
      } finally {
        setRunningGlobal(false);
      }
    },
    [livePrice, chartStats]
  );

  const runActiveStrategy = useCallback(
    async (focusAgentId = null, isAuto = false) => {
      if (busyRef.current) return;

      if (symbol === "XAUUSD") {
        await runXauAgentsStrategy(focusAgentId, isAuto);
      } else if (symbol === "BTCUSD") {
        await runBtcOnlyStrategy(isAuto);
      } else {
        setCycleError("Aucune stratégie configurée pour ce symbole (choisir XAUUSD ou BTCUSD).");
      }
    },
    [symbol, runXauAgentsStrategy, runBtcOnlyStrategy]
  );

  // Auto-refresh toutes les 10 secondes
  useEffect(() => {
    if (!autoRefresh) return;
    const iv = setInterval(() => {
      runActiveStrategy(null, true);
    }, 10000);
    return () => clearInterval(iv);
  }, [autoRefresh, runActiveStrategy]);

  const handleRunAgent = (agentId) => {
    if (symbol !== "XAUUSD") return;
    runActiveStrategy(agentId, false);
  };
  const handleRunAll = () => runActiveStrategy(null, false);

  const handleExecuteTrade = async () => {
    if (!pendingTrade || !tradeConfirmed || executingTrade) return;
    setExecutingTrade(true);
    setExecutionMessage("");

    try {
      const { error } = await supabase.from("signaux_marche").insert([
        {
          type_signal: pendingTrade.signal,
          prix_entree: pendingTrade.price,
          stop_loss: pendingTrade.sl ?? null,
          take_profit: pendingTrade.tp ?? null,
          commentaire_ia: `Confirmé manuellement (${pendingTrade.source}) — ${pendingTrade.symbol} ${pendingTrade.signal} à ${pendingTrade.price}`,
        },
      ]);

      if (error) throw error;

      setExecutionMessage("✅ Trade confirmé et transmis. Ton exécuteur PC/MT5 va le prendre en charge.");
      setPendingTrade(null);
      setTradeConfirmed(false);
      chargerSignauxSupabase();
    } catch (err) {
      setExecutionMessage(`❌ Erreur lors de la confirmation : ${err.message}`);
    } finally {
      setExecutingTrade(false);
    }
  };

  const handleCancelTrade = () => {
    setPendingTrade(null);
    setTradeConfirmed(false);
    setExecutionMessage("❌ Trade annulé par vous.");
  };

  const handleManualTrade = async (side) => {
    if (!manualConfirm || manualSending) return;
    const priceNum = Number(manualPrice);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setManualMessage("❌ Prix d'entrée invalide.");
      return;
    }

    setManualSending(true);
    setManualMessage("");

    try {
      const { error } = await supabase.from("signaux_marche").insert([
        {
          type_signal: side,
          prix_entree: priceNum,
          stop_loss: manualSL ? Number(manualSL) : null,
          take_profit: manualTP ? Number(manualTP) : null,
          commentaire_ia: `ORDRE MANUEL ${side} — ${symbol} à ${priceNum} (dernier mot utilisateur)`,
        },
      ]);

      if (error) throw error;

      setManualMessage(`✅ Ordre manuel ${side} enregistré dans Supabase pour ${symbol}.`);
      setManualConfirm(false);
      chargerSignauxSupabase();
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
            {symbol === "XAUUSD"
              ? "XAUUSD → 9 AGENTS"
              : symbol === "BTCUSD"
              ? "BTCUSD → BTC STRATEGY"
              : "AUCUNE STRATÉGIE"}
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

          <select
            className="dia-select"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            aria-label="Choisir un symbole"
          >
            {SYMBOLS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <button
            className="dia-btn-primary"
            onClick={handleRunAll}
            disabled={runningGlobal || Boolean(runningAgentId)}
          >
            {runningGlobal
              ? "⏳ Cycle en cours..."
              : symbol === "XAUUSD"
              ? "🚀 Lancer les 9 agents (XAUUSD)"
              : symbol === "BTCUSD"
              ? "🚀 Lancer stratégie BTC (BTCUSD)"
              : "Aucune stratégie"}
          </button>
        </div>
      </header>

      <div style={{ margin: "6px 0 10px", fontSize: 11, color: "#5ee7ff" }}>
        Source données : <strong>{dataSource}</strong>
        {livePrice && <> — Prix LIVE : <strong>{livePrice.toFixed(2)}</strong></>}
        {xmBalance != null && <> — Capital XM : <strong>{xmBalance.toFixed(2)} USD</strong></>}
        {lastAutoRun && <> — Dernier auto-refresh : {lastAutoRun.toLocaleTimeString()}</>}
      </div>

      {/* Bandeau info séparation des stratégies */}
      <div
        style={{
          marginBottom: 10,
          fontSize: 11,
          padding: "6px 10px",
          borderRadius: 8,
          background: "rgba(0,160,255,0.08)",
          border: "1px solid rgba(94,231,255,0.2)",
          color: "#9fc3e0",
        }}
      >
        {symbol === "XAUUSD" && (
          <>
            🟡 <strong>XAUUSD</strong> : exécute <strong>uniquement la stratégie existante (9 agents)</strong>. La stratégie BTC n'est pas appelée.
          </>
        )}
        {symbol === "BTCUSD" && (
          <>
            🟠 <strong>BTCUSD</strong> : exécute <strong>uniquement la stratégie BTC dédiée</strong> (EMA 20/50/200, RSI 14, ADX 20, ATR). Les 9 agents ne sont pas appelés.
          </>
        )}
        {symbol !== "XAUUSD" && symbol !== "BTCUSD" && (
          <>
            ⚪ <strong>{symbol}</strong> : aucune stratégie assignée. Choisissez <strong>XAUUSD</strong> ou <strong>BTCUSD</strong>.
          </>
        )}
      </div>

      {/* SECTION CAPITAL XM */}
      <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(0,230,168,0.45)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">💰 Capital XM / Solde du jour (Risk Guardian)</span>
          <span className="dia-price-tag">
            {xmBalance != null ? `${xmBalance.toFixed(2)} USD` : "Non enregistré"}
          </span>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="number"
            placeholder="Capital (ex: 1000)"
            value={capitalInput}
            onChange={(e) => setCapitalInput(e.target.value)}
            style={{
              padding: 6,
              borderRadius: 6,
              border: "1px solid rgba(94,231,255,0.3)",
              background: "rgba(0,12,30,0.7)",
              color: "#dceeff",
              width: 180,
            }}
          />
          <button
            type="button"
            className="dia-btn-primary"
            disabled={savingCapital}
            onClick={handleSaveCapital}
          >
            {savingCapital ? "⏳..." : "💾 Enregistrer le capital"}
          </button>
          {capitalMessage && (
            <span style={{ fontSize: 12, color: "#9fc3e0" }}>{capitalMessage}</span>
          )}
        </div>
      </section>

      {/* STRATÉGIE BTCUSD UNIQUEMENT */}
      {symbol === "BTCUSD" && btcStrategyInfo && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">
              📈 Stratégie BTCUSD dédiée (EMA 20/50/200 · RSI 14 · ADX 20 · ATR 1.6 / TP 4.5)
            </span>
            <span
              className="dia-price-tag"
              style={{
                color:
                  btcStrategyInfo.signal === "BUY"
                    ? "#00e6a8"
                    : btcStrategyInfo.signal === "SELL"
                    ? "#ff4d6d"
                    : "#9fc3e0",
              }}
            >
              {btcStrategyInfo.signal}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#9fc3e0" }}>
            {btcStrategyInfo.reason}
            {btcStrategyInfo.indicators?.rsi != null && (
              <> — RSI : <strong>{btcStrategyInfo.indicators.rsi.toFixed(1)}</strong></>
            )}
            {btcStrategyInfo.indicators?.adx != null && (
              <> — ADX : <strong>{btcStrategyInfo.indicators.adx.toFixed(1)}</strong></>
            )}
            {btcStrategyInfo.sl != null && (
              <> — SL : <strong>{Number(btcStrategyInfo.sl).toFixed(2)}</strong></>
            )}
            {btcStrategyInfo.tp != null && (
              <> — TP : <strong>{Number(btcStrategyInfo.tp).toFixed(2)}</strong></>
            )}
          </div>
        </section>
      )}

      {/* PRISE MANUELLE PERMANENTE */}
      <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.45)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">
            🎯 Prise manuelle — vous avez toujours le dernier mot ({symbol})
          </span>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 10, color: "#6f9cc4" }}>Prix d'entrée</label>
            <input
              type="number"
              value={manualPrice}
              onChange={(e) => setManualPrice(e.target.value)}
              style={{
                padding: 6,
                borderRadius: 6,
                border: "1px solid rgba(94,231,255,0.3)",
                background: "rgba(0,12,30,0.7)",
                color: "#dceeff",
                width: 140,
              }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 10, color: "#6f9cc4" }}>Stop Loss (optionnel)</label>
            <input
              type="number"
              value={manualSL}
              onChange={(e) => setManualSL(e.target.value)}
              style={{
                padding: 6,
                borderRadius: 6,
                border: "1px solid rgba(94,231,255,0.3)",
                background: "rgba(0,12,30,0.7)",
                color: "#dceeff",
                width: 140,
              }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 10, color: "#6f9cc4" }}>Take Profit (optionnel)</label>
            <input
              type="number"
              value={manualTP}
              onChange={(e) => setManualTP(e.target.value)}
              style={{
                padding: 6,
                borderRadius: 6,
                border: "1px solid rgba(94,231,255,0.3)",
                background: "rgba(0,12,30,0.7)",
                color: "#dceeff",
                width: 140,
              }}
            />
          </div>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 8 }}>
          <input
            type="checkbox"
            checked={manualConfirm}
            onChange={(e) => setManualConfirm(e.target.checked)}
          />
          Je confirme vouloir envoyer cet ordre manuel sur {symbol}.
        </label>

        <div style={{ display: "flex", gap: 10 }}>
          <button
            type="button"
            className="dia-btn-primary"
            disabled={!manualConfirm || manualSending}
            onClick={() => handleManualTrade("BUY")}
            style={{ background: "linear-gradient(90deg, #00b894, #00e6a8)" }}
          >
            {manualSending ? "⏳..." : `🟢 BUY manuel ${symbol}`}
          </button>
          <button
            type="button"
            className="dia-btn-primary"
            disabled={!manualConfirm || manualSending}
            onClick={() => handleManualTrade("SELL")}
            style={{ background: "linear-gradient(90deg, #c92a52, #ff4d6d)" }}
          >
            {manualSending ? "⏳..." : `🔴 SELL manuel ${symbol}`}
          </button>
        </div>

        {manualMessage && (
          <div style={{ marginTop: 8, fontSize: 12, color: "#9fc3e0" }}>{manualMessage}</div>
        )}
      </section>

      {/* CONFIRMATION IA */}
      {pendingTrade && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "#f7b731" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">
              ⚠️ Signal détecté ({pendingTrade.source}) — confirmation manuelle requise
            </span>
          </div>
          <div style={{ fontSize: 13, color: "#dceeff", marginBottom: 8 }}>
            Signal <strong>{pendingTrade.signal}</strong> sur <strong>{pendingTrade.symbol}</strong> à{" "}
            <strong>
              {typeof pendingTrade.price === "number"
                ? pendingTrade.price.toFixed(2)
                : pendingTrade.price}
            </strong>
            .
            {pendingTrade.sl != null && (
              <> SL : <strong>{Number(pendingTrade.sl).toFixed(2)}</strong>.</>
            )}
            {pendingTrade.tp != null && (
              <> TP : <strong>{Number(pendingTrade.tp).toFixed(2)}</strong>.</>
            )}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 8 }}>
            <input
              type="checkbox"
              checked={tradeConfirmed}
              onChange={(e) => setTradeConfirmed(e.target.checked)}
            />
            Je confirme vouloir exécuter ce trade manuellement.
          </label>
          <div style={{ display: "flex", gap: 10 }}>
            <button
              type="button"
              className="dia-btn-primary"
              disabled={!tradeConfirmed || executingTrade}
              onClick={handleExecuteTrade}
            >
              {executingTrade ? "⏳ Transmission..." : "✅ Confirmer et exécuter"}
            </button>
            <button
              type="button"
              className="dia-btn-agent"
              onClick={handleCancelTrade}
              disabled={executingTrade}
            >
              ❌ Annuler
            </button>
          </div>
          {executionMessage && (
            <div style={{ marginTop: 8, fontSize: 12, color: "#9fc3e0" }}>{executionMessage}</div>
          )}
        </section>
      )}

      <section className="dia-metrics">
        <div className="dia-metric-box">
          <span className="dia-metric-label">Symbole</span>
          <span className="dia-metric-val">{symbol}</span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Prix</span>
          <span className="dia-metric-val">{chartStats.lastPrice.toFixed(2)}</span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Variation</span>
          <span
            className="dia-metric-val"
            style={{ color: Number(chartStats.changePct) >= 0 ? "#00e6a8" : "#ff4d6d" }}
          >
            {Number(chartStats.changePct) >= 0 ? "+" : ""}
            {chartStats.changePct}%
          </span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Capital XM</span>
          <span className="dia-metric-val">
            {xmBalance != null ? xmBalance.toFixed(2) : "--"}
          </span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Décision</span>
          <span
            className="dia-metric-val"
            style={{ color: lastDecision.veto ? "#ff4d6d" : "#5ee7ff" }}
          >
            {lastDecision.action}
          </span>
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
                  {symbol === "BTCUSD" ? "BTC LIVE" : "IA LIVE"}
                </text>
                <text x="100" y="114" textAnchor="middle" fill="#9fc3e0" fontSize="10">
                  {symbol === "BTCUSD" ? "BTC Strategy" : "9 Agents"}
                </text>
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Volume & Impulsion</div>
            <div className="dia-bars">
              {candles.slice(-16).map((c, idx) => {
                const maxVol = Math.max(...candles.slice(-16).map((x) => x.vol), 1);
                const hPct = Math.max(12, Math.min(100, (c.vol / maxVol) * 100));
                return (
                  <div
                    key={idx}
                    className="dia-bar"
                    style={{
                      height: `${hPct}%`,
                      background: c.up
                        ? "linear-gradient(to top, #00b894, #5ee7ff)"
                        : "linear-gradient(to top, #c92a52, #ff6b81)",
                    }}
                  />
                );
              })}
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Protection & Risque</div>
            <div className="dia-risk-list">
              <div className="dia-risk-item">
                <span>Risque par trade</span>
                <strong style={{ color: "#00e6a8" }}>&lt; 1.00%</strong>
              </div>
              <div className="dia-risk-item">
                <span>Risk Guardian</span>
                <strong
                  style={{
                    color:
                      agentsState.risk_guardian?.status === "veto" ? "#ff4d6d" : "#5ee7ff",
                  }}
                >
                  {symbol === "XAUUSD"
                    ? agentsState.risk_guardian?.status === "veto"
                      ? "VETO ACTIF"
                      : "VALIDATION"
                    : "INACTIF (BTC)"}
                </strong>
              </div>
              <div className="dia-risk-item">
                <span>Data Engine</span>
                <strong style={{ color: "#5ee7ff" }}>
                  {symbol === "XAUUSD" ? "LIVE" : "BTC BINANCE"}
                </strong>
              </div>
              <div className="dia-risk-item">
                <span>Trailing Stop</span>
                <strong style={{ color: "#9fc3e0" }}>PC EXECUTOR</strong>
              </div>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">Signaux Supabase (signaux_marche)</span>
              <span className="dia-count-badge">{signaux.length}</span>
            </div>
            {signauxError ? (
              <div className="dia-agent-msg" style={{ color: "#ff4d6d" }}>
                Erreur : {signauxError}
              </div>
            ) : signaux.length === 0 ? (
              <div className="dia-agent-msg">Aucun signal enregistré.</div>
            ) : (
              <div className="dia-risk-list">
                {signaux.map((s) => (
                  <div key={s.id} className="dia-risk-item">
                    <span title={s.commentaire_ia || ""}>
                      {s.type_signal || "Signal"} — {s.commentaire_ia ? s.commentaire_ia.slice(0, 30) : "Manuel"}
                    </span>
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
              <span className="dia-panel-title">{symbol} — Graphique & Niveaux</span>
              <span className="dia-price-tag">
                {chartStats.lastPrice.toFixed(2)} ({chartStats.changePct}%)
              </span>
            </div>
            <div className="dia-chart-box">
              <svg viewBox={`0 0 ${chartW} ${chartH}`} preserveAspectRatio="none" className="dia-chart-svg">
                {[0.2, 0.4, 0.6, 0.8].map((p) => (
                  <line key={p} x1="0" y1={chartH * p} x2={chartW} y2={chartH * p} stroke="rgba(94,231,255,0.08)" strokeWidth="1" />
                ))}
                <polygon
                  points={`0,${chartH - 20} 120,${chartH - 55} 260,${chartH - 95} 410,${chartH - 130} 560,${chartH - 115} ${chartW},${chartH - 145} ${chartW},${chartH} 0,${chartH}`}
                  fill="rgba(0, 160, 255, 0.10)"
                />
                <polyline
                  fill="none"
                  stroke="#5ee7ff"
                  strokeWidth="2"
                  points={candles.map((c, i) => `${((i / (candles.length - 1)) * (chartW - 20) + 10).toFixed(1)},${yOf((c.open + c.close) / 2).toFixed(1)}`).join(" ")}
                />
                {candles.map((c, i) => {
                  const stepX = (chartW - 24) / candles.length;
                  const x = 12 + i * stepX + stepX / 2;
                  const yOpen = yOf(c.open), yClose = yOf(c.close), yHigh = yOf(c.high), yLow = yOf(c.low);
                  const bodyY = Math.min(yOpen, yClose), bodyH = Math.max(2.5, Math.abs(yClose - yOpen));
                  const color = c.up ? "#00e6a8" : "#ff5f6d";
                  return (
                    <g key={i}>
                      <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={color} strokeWidth="1.2" />
                      <rect x={x - stepX * 0.28} y={bodyY} width={Math.max(3, stepX * 0.56)} height={bodyH} fill={color} rx="1" />
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Oscillateurs — Order Flow / RSI / Liquidité</div>
            <div className="dia-subchart">
              <svg viewBox="0 0 760 110" preserveAspectRatio="none" className="dia-chart-svg">
                <line x1="0" y1="55" x2="760" y2="55" stroke="rgba(94,231,255,0.2)" strokeDasharray="4 4" />
                <polyline fill="none" stroke="#dceeff" strokeWidth="2" points="0,68 50,52 100,74 150,38 200,62 250,30 300,58 350,42 400,76 450,35 500,54 550,28 600,64 650,44 700,60 760,48" />
                <polyline fill="none" stroke="#5ee7ff" strokeWidth="2" points="0,52 50,72 100,46 150,66 200,40 250,60 300,44 350,74 400,50 450,68 500,36 550,58 600,42 650,70 700,45 760,62" />
                <polyline fill="none" stroke="#ff5f9e" strokeWidth="1.8" strokeDasharray="5 4" points="0,78 60,60 120,82 180,48 240,70 300,40 360,68 420,52 480,84 540,45 600,72 660,50 720,68 760,56" />
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Profil de Volume & Absorption</div>
            <div className="dia-subchart dia-area-chart">
              <svg viewBox="0 0 760 110" preserveAspectRatio="none" className="dia-chart-svg">
                <defs>
                  <linearGradient id="cyanArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#5ee7ff" stopOpacity="0.65" />
                    <stop offset="100%" stopColor="#5ee7ff" stopOpacity="0.04" />
                  </linearGradient>
                </defs>
                <polygon
                  points="0,95 45,70 95,82 145,48 195,68 245,30 295,58 345,38 395,74 445,45 495,64 545,28 595,60 645,42 695,72 760,50 760,110 0,110"
                  fill="url(#cyanArea)"
                  stroke="#5ee7ff"
                  strokeWidth="2"
                />
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">
                Journal réel —{" "}
                {symbol === "XAUUSD"
                  ? "9 Agents (orchestrateTradingCycle)"
                  : symbol === "BTCUSD"
                  ? "BTC Strategy (analyzeBtcSignal)"
                  : "Aucune stratégie"}
              </span>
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
              <span className="dia-panel-title">
                Les 9 Agents {symbol === "XAUUSD" ? "(Actifs sur XAUUSD)" : "(Réservés à XAUUSD)"}
              </span>
              <span className="dia-count-badge">{AGENTS.length}</span>
            </div>

            <div className="dia-agents-list">
              {AGENTS.map((agent) => {
                const st = agentsState[agent.id] || { status: "idle", message: "En attente" };
                const isBusy = runningAgentId === agent.id || st.status === "running";
                const dotColor =
                  st.status === "ok" ? "#00e6a8"
                  : st.status === "veto" ? "#ff5f9e"
                  : st.status === "error" ? "#ff4d6d"
                  : st.status === "running" ? "#f7b731"
                  : "#6f9cc4";

                return (
                  <div key={agent.id} className={`dia-agent-card dia-agent-${st.status}`} style={{ opacity: symbol === "XAUUSD" ? 1 : 0.6 }}>
                    <div className="dia-agent-head">
                      <span className="dia-agent-step">{agent.step}</span>
                      <span className="dia-agent-name">{agent.name}</span>
                      <span className="dia-dot" style={{ background: dotColor, boxShadow: `0 0 8px ${dotColor}` }} />
                    </div>

                    <div className="dia-agent-role">{agent.role}</div>

                    <div className="dia-agent-foot">
                      <span className="dia-agent-msg" title={st.message}>{st.message}</span>
                      <button
                        type="button"
                        className="dia-btn-agent"
                        disabled={symbol !== "XAUUSD" || runningGlobal || Boolean(runningAgentId)}
                        onClick={() => handleRunAgent(agent.id)}
                      >
                        {symbol !== "XAUUSD" ? "XAU only" : isBusy ? "..." : "Lancer"}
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
