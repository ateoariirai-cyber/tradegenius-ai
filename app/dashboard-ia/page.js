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
  { id: "data_engine", step: "0.5️⃣", name: "Data Engine", role: "Vérifie que les données marché sont LIVE (XM uniquement pour XAUUSD)", patterns: ["[Data Engine]"] },
  { id: "news_intelligence", step: "1️⃣", name: "News Intelligence", role: "Bloque les trades autour des annonces économiques", patterns: ["[News Intelligence]"] },
  { id: "liquidity_hunter", step: "2️⃣", name: "Liquidity Hunter", role: "Détecte les sweeps (M5)", patterns: ["[Liquidity Hunter]"] },
  { id: "volume_sniper", step: "3️⃣", name: "Volume Sniper", role: "Volume Profile + VWAP + absorption (M15 / M5)", patterns: ["[Volume Sniper]", "[Volume Intelligence]"] },
  { id: "market_intel", step: "4️⃣", name: "Market Intel + Technical", role: "MSS, FVG, EMA, textes IA", patterns: ["[Market Intelligence]", "[Technical Analyst]", "[Technical]"] },
  { id: "order_flow", step: "5️⃣", name: "Order Flow / Stratégie", role: "CVD, Delta, divergence + validation BUY/SELL/NO_TRADE", patterns: ["[Order Flow]", "[Moteur de Stratégie]", "[Gold Strategy]"] },
  { id: "trailing_stop", step: "6️⃣", name: "Trailing Stop / Risk & Exécution", role: "SL, lot, break-even et trailing (PC/MT5)", patterns: ["[Risk Engine]", "[Execution Trader]", "[Trailing]"] },
  { id: "sniper_entry", step: "7️⃣", name: "Sniper Entry / AI Supervisor", role: "BVS + Validation + AI Supervisor : confirme ou annule", patterns: ["[BVS]", "[Validation]", "[AI Supervisor]"] },
];

// =========================================================================
// STRATÉGIE GOLD LIQUIDITY HUNTER
// =========================================================================
const GOLD_LIMITS = {
  riskPct: 0.005,
  dailyLossPct: 0.01,
  maxTradesPerDay: 2,
  maxConsecutiveLosses: 2,
  maxOpenPositions: 1,
  rrMin: 2,
};

function calcATR(candles, period = 14) {
  if (!candles || candles.length <= period) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const s = trs.slice(-period);
  return s.reduce((a, b) => a + b, 0) / s.length;
}

function calcVWAP(candles) {
  if (!candles || !candles.length) return null;
  let pv = 0;
  let vol = 0;
  for (const c of candles) {
    const typical = (c.high + c.low + c.close) / 3;
    const v = Number(c.volume ?? 0) || 1;
    pv += typical * v;
    vol += v;
  }
  return vol > 0 ? pv / vol : null;
}

function calcPOC(candles) {
  if (!candles || !candles.length) return null;
  const buckets = new Map();
  for (const c of candles) {
    const mid = (c.high + c.low + c.close) / 3;
    const key = Math.round(mid * 10) / 10;
    buckets.set(key, (buckets.get(key) || 0) + (Number(c.volume ?? 0) || 1));
  }
  let bestPrice = null;
  let bestVol = -1;
  for (const [price, v] of buckets.entries()) {
    if (v > bestVol) {
      bestVol = v;
      bestPrice = price;
    }
  }
  return bestPrice;
}

function evaluateGoldLiquidityHunter({
  candlesM5 = [],
  candlesM1 = [],
  vwap = null,
  poc = null,
  accountBalance = 0,
  dailyTrades = 0,
  consecutiveLosses = 0,
  dailyLossPct = 0,
  openPositions = 0,
  newsBlocked = false,
  controls = {},
}) {
  const no = (reason, meta = {}) => ({ signal: "NO_TRADE", reason, entry: null, sl: null, tp: null, meta });

  if (controls.news_intelligence === false) {
  } else if (newsBlocked) {
    return no("Annonce économique — trading bloqué");
  }

  if (openPositions >= GOLD_LIMITS.maxOpenPositions) return no("Position déjà ouverte sur XAUUSD (max 1)");
  if (dailyTrades >= GOLD_LIMITS.maxTradesPerDay) return no("Maximum 2 trades/jour atteint");
  if (consecutiveLosses >= GOLD_LIMITS.maxConsecutiveLosses) return no("2 pertes consécutives — arrêt");
  if (dailyLossPct >= GOLD_LIMITS.dailyLossPct) return no("Perte journalière max 1 % atteinte");
  if (!accountBalance || accountBalance <= 0) return no("Solde XM indisponible");

  if (!candlesM5 || candlesM5.length < 35) return no("Pas assez de bougies M5 XM");
  if (!candlesM1 || candlesM1.length < 10) return no("Pas assez de bougies M1 XM");

  const atr14 = calcATR(candlesM5, 14);
  if (!atr14) return no("ATR indisponible");

  const last = candlesM5[candlesM5.length - 1];
  const prev = candlesM5[candlesM5.length - 2];
  const swingWindow = candlesM5.slice(-25, -2);
  const swingHigh = Math.max(...swingWindow.map((c) => c.high));
  const swingLow = Math.min(...swingWindow.map((c) => c.low));

  const m1Last = candlesM1[candlesM1.length - 1];

  const sweepBuy = last.low < swingLow && last.close > swingLow;
  const sweepSell = last.high > swingHigh && last.close < swingHigh;

  const refCandle = candlesM5[candlesM5.length - 4] || prev;
  const mssBuy = last.close > refCandle.high;
  const mssSell = last.close < refCandle.low;

  let fvgBuy = null;
  let fvgSell = null;
  for (let i = Math.max(2, candlesM5.length - 6); i < candlesM5.length; i++) {
    const a = candlesM5[i - 2];
    const c = candlesM5[i];
    if (c.low > a.high) {
      fvgBuy = { low: a.high, high: c.low, mid: (a.high + c.low) / 2 };
    }
    if (c.high < a.low) {
      fvgSell = { low: c.high, high: a.low, mid: (c.high + a.low) / 2 };
    }
  }

  const vwapOkBuy = vwap == null || last.close >= vwap - atr14 * 0.5;
  const vwapOkSell = vwap == null || last.close <= vwap + atr14 * 0.5;
  const volumeOk = poc == null || Math.abs(last.close - poc) <= atr14 * 1.5;

  if (sweepBuy && mssBuy && fvgBuy && vwapOkBuy && volumeOk) {
    const entry = fvgBuy.mid;
    const sl = swingLow - atr14 * 0.5;
    const risk = entry - sl;
    const tp = entry + risk * GOLD_LIMITS.rrMin;
    if (risk <= 0) return no("Risque invalide");
    if (m1Last.close < fvgBuy.low) return no("Attente de retracement M1 dans le FVG haussier");

    return {
      signal: "BUY",
      reason: `Sweep bas + MSS haussier + FVG ${fvgBuy.low.toFixed(2)}-${fvgBuy.high.toFixed(2)} + VWAP/Volume OK`,
      entry,
      sl,
      tp,
      rr: (tp - entry) / risk,
      meta: { swingLow, swingHigh, atr14, vwap, poc, fvgBuy },
    };
  }

  if (sweepSell && mssSell && fvgSell && vwapOkSell && volumeOk) {
    const entry = fvgSell.mid;
    const sl = swingHigh + atr14 * 0.5;
    const risk = sl - entry;
    const tp = entry - risk * GOLD_LIMITS.rrMin;
    if (risk <= 0) return no("Risque invalide");
    if (m1Last.close > fvgSell.high) return no("Attente de retracement M1 dans le FVG baissier");

    return {
      signal: "SELL",
      reason: `Sweep haut + MSS baissier + FVG ${fvgSell.low.toFixed(2)}-${fvgSell.high.toFixed(2)} + VWAP/Volume OK`,
      entry,
      sl,
      tp,
      rr: (entry - tp) / risk,
      meta: { swingLow, swingHigh, atr14, vwap, poc, fvgSell },
    };
  }

  return no("Aucune confluence complète (Sweep + MSS + FVG + VWAP/Volume)");
}

function generatePreviewCandles(count = 42, base = 3620) {
  const arr = [];
  let price = base;
  for (let i = 0; i < count; i++) {
    const drift = (Math.sin(i / 3.5) + Math.cos(i / 7)) * 1.4 + (Math.random() - 0.47) * 2.2;
    const open = price;
    const close = Math.max(10, open + drift);
    const high = Math.max(open, close) + Math.random() * 1.4;
    const low = Math.min(open, close) - Math.random() * 1.4;
    const vol = 25 + Math.abs(close - open) * 14 + Math.random() * 30;
    arr.push({ open, close, high, low, vol, up: close >= open });
    price = close;
  }
  return arr;
}

export default function DashboardIA() {
  const [symbol, setSymbol] = useState("XAUUSD");
  const [candles, setCandles] = useState(() => generatePreviewCandles(42, 3620));
  const [dataSource, setDataSource] = useState("EN ATTENTE — XM via Supabase pour XAUUSD");
  const [livePrice, setLivePrice] = useState(null);

  const [autoRefresh, setAutoRefresh] = useState(true);
  const [autoExecute, setAutoExecute] = useState(true);
  const [lastAutoRun, setLastAutoRun] = useState(null);

  const [xmBalance, setXmBalance] = useState(null);
  const [capitalInput, setCapitalInput] = useState("");
  const [savingCapital, setSavingCapital] = useState(false);
  const [capitalMessage, setCapitalMessage] = useState("");

  const [agentControls, setAgentControls] = useState({});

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
  const [pythonSignals, setPythonSignals] = useState([]);
  const [signauxError, setSignauxError] = useState("");
  const [closeMessage, setCloseMessage] = useState("");

  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = runningGlobal || Boolean(runningAgentId);
  }, [runningGlobal, runningAgentId]);

  // ===== Contrôles des agents =====
  const loadAgentControls = useCallback(async () => {
    const { data, error } = await supabase.from("agent_controls").select("agent_id,enabled");
    if (error) {
      console.error(error.message);
      return;
    }
    const map = {};
    (data || []).forEach((r) => {
      map[r.agent_id] = r.enabled;
    });
    setAgentControls(map);
  }, []);

  useEffect(() => {
    loadAgentControls();
    const ch = supabase
      .channel("agent-controls-rt")
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_controls" }, loadAgentControls)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [loadAgentControls]);

  const setAgentEnabled = async (agentId, enabled) => {
    const { error } = await supabase.from("agent_controls").upsert({
      agent_id: agentId,
      enabled,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      alert(error.message);
      return;
    }
    setAgentControls((p) => ({ ...p, [agentId]: enabled }));
  };

  const requestClosePositions = async (symbol = null) => {
    if (!window.confirm(symbol ? `Fermer les positions ${symbol} ?` : "Fermer TOUTES les positions ouvertes ?")) return;
    const { error } = await supabase.from("trade_commands").insert([
      {
        command: symbol ? "CLOSE_SYMBOL" : "CLOSE_ALL",
        symbol,
        status: "PENDING",
      },
    ]);
    if (error) {
      alert(error.message);
      return;
    }
    setCloseMessage(symbol ? `🛑 Commande envoyée : fermer ${symbol}` : "🛑 Commande envoyée : fermer toutes les positions");
  };

  // ===== Supabase =====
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

  const chargerSignauxSupabase = useCallback(async () => {
    const { data: sm, error: smErr } = await supabase
      .from("signaux_marche")
      .select("*")
      .order("cree_le", { ascending: false })
      .limit(10);

    if (smErr) {
      setSignauxError(smErr.message);
    } else {
      setSignauxError("");
      setSignaux(sm || []);
    }

    const { data: sig } = await supabase
      .from("signals")
      .select("id,symbol,direction,entry_price,tp,text,closed_at")
      .order("id", { ascending: false })
      .limit(10);
    if (sig) setPythonSignals(sig);
  }, []);

  useEffect(() => {
    chargerCapitalSupabase();
    chargerSignauxSupabase();
  }, [chargerCapitalSupabase, chargerSignauxSupabase]);

  useEffect(() => {
    const channel = supabase
      .channel("dashboard-ia-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "signaux_marche" }, () => {
        chargerSignauxSupabase();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "account_snapshots" }, () => {
        chargerCapitalSupabase();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "trade_commands" }, () => {})
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [chargerSignauxSupabase, chargerCapitalSupabase]);

  useEffect(() => {
    setPendingTrade(null);
    setTradeConfirmed(false);
    setExecutionMessage("");
    setLastCycle(null);
    setBtcStrategyInfo(null);
    setGoldStrategyInfo(null);

    if (symbol === "XAUUSD") {
      setCandles(generatePreviewCandles(42, 3620));
      setAgentsState(() => {
        const init = {};
        AGENTS.forEach((a) => {
          init[a.id] = { status: "idle", message: "En attente du cycle XAUUSD (XM)", updatedAt: null };
        });
        return init;
      });
      setLastDecision({ action: "EN ATTENTE (GOLD LIQUIDITY HUNTER)", risk: "<= 0.50%", confidence: "--", veto: false });
    } else if (symbol === "BTCUSD") {
      setCandles(generatePreviewCandles(42, 65000));
      setAgentsState(() => {
        const init = {};
        AGENTS.forEach((a) => {
          init[a.id] = { status: "idle", message: "Désactivé sur BTCUSD — réservé à XAUUSD", updatedAt: null };
        });
        return init;
      });
      setLastDecision({ action: "EN ATTENTE (BTC STRATEGY)", risk: "<= 0.50%", confidence: "--", veto: false });
    } else {
      setLastDecision({ action: "AUCUNE STRATÉGIE", risk: "--", confidence: "--", veto: false });
    }
  }, [symbol]);

  // Prix LIVE toutes les 10 s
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

  const handleSaveCapital = async () => {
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
      setCapitalMessage(`✅ Capital de ${amount} enregistré dans Supabase.`);
      setCapitalInput("");
    } catch (err) {
      setCapitalMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setSavingCapital(false);
    }
  };

  const pushValidatedSignal = async ({ symbol: sigSymbol, strategy, side, entry, sl, tp, comment }) => {
    const { error } = await supabase.from("signaux_marche").insert([
      {
        symbol: sigSymbol,
        strategy,
        type_signal: side,
        prix_entree: Number(entry),
        stop_loss: Number(sl),
        take_profit: Number(tp),
        status: "VALIDATED",
        commentaire_ia: comment || `${strategy} ${side} ${sigSymbol} @ ${entry}`,
      },
    ]);
    if (error) throw error;
  };

  // ===== STRATÉGIE XAUUSD =====
  const runXauAgentsStrategy = useCallback(
    async (focusAgentId = null, isAuto = false) => {
      if (focusAgentId) setRunningAgentId(focusAgentId);
      else setRunningGlobal(true);
      setCycleError("");
      if (isAuto) setLastAutoRun(new Date());

      const goldStrategyEnabled = agentControls.gold_strategy_agent !== false;
      const executionEnabled = agentControls.execution_agent !== false;
      const activeAgents = AGENTS.filter((a) => agentControls[a.id] !== false);

      activeAgents.forEach((a) => {
        setAgentsState((prev) => ({
          ...prev,
          [a.id]: { ...prev[a.id], status: "running", message: "Cycle XAUUSD (XM) en cours..." },
        }));
      });

      AGENTS.forEach((a) => {
        if (agentControls[a.id] === false) {
          setAgentsState((prev) => ({
            ...prev,
            [a.id]: { ...prev[a.id], status: "idle", message: "⏸️ Agent arrêté manuellement (ne bloque pas les autres)" },
          }));
        }
      });

      try {
        const priceData = await fetchXauPrice();

        if (!priceData || priceData.status !== "LIVE" || !priceData.price) {
          throw new Error(
            `XM indisponible (${priceData?.status || "UNAVAILABLE"}) : ${priceData?.error || "pas de donnée XM valide"}`
          );
        }

        const [candles1h, candlesM15, candlesM5, candlesM1] = await Promise.all([
          fetchXauHistorical("1h", 200),
          fetchXauHistorical("15m", 200),
          fetchXauHistorical("5m", 200),
          fetchXauHistorical("1m", 200),
        ]);

        if (!candlesM5.length || !candlesM1.length) {
          throw new Error("Historique XM insuffisant dans xm_candles (M5/M1)");
        }

        const realCandles = candlesM5.slice(-42).map((c) => ({
          open: c.open,
          close: c.close,
          high: c.high,
          low: c.low,
          vol: c.volume,
          up: c.close >= c.open,
        }));
        setCandles(realCandles);
        setDataSource(`${priceData.source} — ${priceData.status}`);

        const indicators = calculateAllIndicators(candles1h);
        const vwap = calcVWAP(candlesM5);
        const poc = calcPOC(candlesM5);

        const openPosCount = pythonSignals.filter(
          (s) => String(s.symbol).toUpperCase() === "XAUUSD" && !s.closed_at
        ).length;

        const dailyTrades = signaux.filter(
          (s) => String(s.symbol).toUpperCase() === "XAUUSD" && s.strategy === "GOLD_LIQUIDITY_HUNTER"
        ).length;

        const goldEval = goldStrategyEnabled
          ? evaluateGoldLiquidityHunter({
              candlesM5,
              candlesM1,
              vwap,
              poc,
              accountBalance: xmBalance ?? priceData.price,
              dailyTrades,
              consecutiveLosses: 0,
              dailyLossPct: 0,
              openPositions: openPosCount,
              newsBlocked: false,
              controls: agentControls,
            })
          : { signal: "NO_TRADE", reason: "Agent de stratégie GOLD arrêté manuellement" };

        setGoldStrategyInfo(goldEval);

        const marketData = {
          symbol: "XAUUSD",
          status: priceData.status,
          source: priceData.source,
          price: priceData.price,
          candles: candles1h,
          candlesM15,
          candlesM5,
          candlesM1,
          indicators: indicators.error ? {} : indicators,
          accountBalance: xmBalance ?? 100,
          spread: 0.2,
        };

        let result;
        if (agentControls.risk_guardian === false) {
          result = {
            action: goldEval.signal === "NO_TRADE" ? "NO_TRADE" : "TRADE_READY",
            signal: goldEval.signal !== "NO_TRADE" ? goldEval.signal : null,
            tp: goldEval.tp ? { tp: goldEval.tp, sl: goldEval.sl } : null,
            logs: [
              "[Risk Guardian] : ⏸️ Arrêté manuellement — veto désactivé",
              `[Gold Strategy] : ${goldEval.signal} — ${goldEval.reason}`,
            ],
            details: {
              risk_guardian: { approved: true, reason: "Arrêté manuellement", accountBalance: xmBalance },
              order_flow: { strategySignal: goldEval.signal, strategyReason: goldEval.reason },
            },
          };
        } else {
          result = await orchestrateTradingCycle(marketData);
          result.logs = result.logs || [];
          result.logs.push(`[Gold Strategy] : ${goldEval.signal} — ${goldEval.reason}`);
        }

        const logs = result.logs || [];
        const getLines = (patterns) => logs.filter((line) => patterns.some((p) => line.includes(p)));

        setAgentsState((prev) => {
          const next = { ...prev };
          AGENTS.forEach((agent) => {
            if (agentControls[agent.id] === false) {
              next[agent.id] = {
                status: "idle",
                message: "⏸️ Arrêté manuellement — les autres agents continuent",
                updatedAt: new Date().toISOString(),
              };
              return;
            }
            const lines = getLines(agent.patterns);
            let msg = lines.length > 0 ? lines.join("  |  ") : "Non exécuté (interrompu ou condition non remplie).";
            let status = lines.length > 0 ? "ok" : "idle";
            const lower = msg.toLowerCase();
            if (
              lower.includes("⛔") ||
              lower.includes("bloqué") ||
              lower.includes("veto") ||
              lower.includes("no_trade") ||
              lower.includes("annulé")
            ) {
              status = agent.id === "risk_guardian" ? "veto" : "error";
            }
            if (agent.id === "order_flow" && goldEval.signal !== "NO_TRADE") {
              status = "ok";
              msg = `[Gold Strategy] : ${goldEval.signal} — ${goldEval.reason}`;
            }
            next[agent.id] = { status, message: msg, updatedAt: new Date().toISOString() };
          });
          return next;
        });

        const action = result?.action || "WAIT";
        const veto = action === "NO_TRADE" || action === "BLOCKED";

        setLastDecision({
          action:
            action === "TRADE_READY" && result?.signal
              ? `SIGNAL ${result.signal}`
              : goldEval.signal !== "NO_TRADE"
              ? `GOLD ${goldEval.signal}`
              : action,
          risk: "<= 0.50%",
          confidence: goldEval.rr ? `RR ${Number(goldEval.rr).toFixed(2)}` : "cycle réel XM",
          veto,
        });

        if (
          goldStrategyEnabled &&
          goldEval.signal !== "NO_TRADE" &&
          agentControls.risk_guardian !== false &&
          (action === "TRADE_READY" || !veto)
        ) {
          const tradePayload = {
            source: "GOLD LIQUIDITY HUNTER (XM)",
            strategy: "GOLD_LIQUIDITY_HUNTER",
            symbol: "XAUUSD",
            signal: goldEval.signal,
            price: livePrice ?? goldEval.entry ?? chartStats.lastPrice,
            sl: goldEval.sl,
            tp: goldEval.tp,
            createdAt: new Date().toISOString(),
          };

          if (autoExecute && executionEnabled) {
            await pushValidatedSignal({
              symbol: "XAUUSD",
              strategy: "GOLD_LIQUIDITY_HUNTER",
              side: goldEval.signal,
              entry: tradePayload.price,
              sl: tradePayload.sl,
              tp: tradePayload.tp,
              comment: goldEval.reason,
            });
            setExecutionMessage(`✅ Signal XAUUSD ${goldEval.signal} validé et transmis à strategy_executor.py`);
            chargerSignauxSupabase();
          } else {
            setPendingTrade(tradePayload);
          }
        }

        setLastCycle({ ...result, goldEval });
        chargerSignauxSupabase();
        chargerCapitalSupabase();
      } catch (err) {
        setCycleError(err?.message || "Erreur stratégie XAUUSD (XM)");
        AGENTS.forEach((a) => {
          if (agentControls[a.id] !== false) {
            setAgentsState((prev) => ({
              ...prev,
              [a.id]: { ...prev[a.id], status: "error", message: err?.message || "Erreur XM" },
            }));
          }
        });
      } finally {
        setRunningGlobal(false);
        setRunningAgentId(null);
      }
    },
    [agentControls, autoExecute, xmBalance, livePrice, chartStats, signaux, pythonSignals, chargerSignauxSupabase, chargerCapitalSupabase]
  );

  // ===== STRATÉGIE BTCUSD =====
  const runBtcOnlyStrategy = useCallback(
    async (isAuto = false) => {
      setRunningGlobal(true);
      setCycleError("");
      if (isAuto) setLastAutoRun(new Date());

      const btcEnabled = agentControls.btc_strategy_agent !== false;
      const executionEnabled = agentControls.execution_agent !== false;

      if (!btcEnabled) {
        setCycleError("⏸️ Agent de stratégie BTC arrêté manuellement.");
        setRunningGlobal(false);
        return;
      }

      try {
        const priceData = await fetchMarketPrice("BTCUSD");
        if (!priceData || priceData.status !== "LIVE" || !priceData.price) {
          throw new Error(`BTCUSD indisponible (${priceData?.status || "ERROR"})`);
        }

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
          risk: "<= 0.50%",
          confidence: `RSI ${btcInfo.indicators?.rsi?.toFixed?.(1) ?? "--"} / ADX ${btcInfo.indicators?.adx?.toFixed?.(1) ?? "--"}`,
          veto: btcInfo.signal === "NO_TRADE",
        });

        setLastCycle({
          action: btcInfo.signal,
          signal: btcInfo.signal,
          logs: [`[BTC Strategy] : ${btcInfo.signal} — ${btcInfo.reason}`],
          details: {
            btc_strategy: {
              signal: btcInfo.signal,
              reason: btcInfo.reason,
              sl: btcInfo.sl,
              tp: btcInfo.tp,
              rr: btcInfo.rr,
              indicators: btcInfo.indicators,
            },
          },
        });

        if (btcInfo.signal === "BUY" || btcInfo.signal === "SELL") {
          const tradePayload = {
            source: "BTC STRATEGY (Binance)",
            strategy: "BTC_STRATEGY",
            symbol: "BTCUSD",
            signal: btcInfo.signal,
            price: priceData.price ?? livePrice ?? chartStats.lastPrice,
            sl: btcInfo.sl ?? null,
            tp: btcInfo.tp ?? null,
            createdAt: new Date().toISOString(),
          };

          if (autoExecute && executionEnabled) {
            await pushValidatedSignal({
              symbol: "BTCUSD",
              strategy: "BTC_STRATEGY",
              side: btcInfo.signal,
              entry: tradePayload.price,
              sl: tradePayload.sl,
              tp: tradePayload.tp,
              comment: btcInfo.reason,
            });
            setExecutionMessage(`✅ Signal BTCUSD ${btcInfo.signal} validé et transmis à strategy_executor.py`);
            chargerSignauxSupabase();
          } else {
            setPendingTrade(tradePayload);
          }
        }
      } catch (err) {
        setCycleError(err?.message || "Erreur stratégie BTCUSD");
      } finally {
        setRunningGlobal(false);
      }
    },
    [agentControls, autoExecute, livePrice, chartStats, chargerSignauxSupabase]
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
      await pushValidatedSignal({
        symbol: pendingTrade.symbol,
        strategy: pendingTrade.strategy || pendingTrade.source,
        side: pendingTrade.signal,
        entry: pendingTrade.price,
        sl: pendingTrade.sl,
        tp: pendingTrade.tp,
        comment: `Confirmé manuellement — ${pendingTrade.source}`,
      });
      setExecutionMessage("✅ Trade confirmé et transmis à strategy_executor.py.");
      setPendingTrade(null);
      setTradeConfirmed(false);
      chargerSignauxSupabase();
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
      setManualMessage("❌ Prix d'entrée invalide.");
      return;
    }
    setManualSending(true);
    setManualMessage("");
    try {
      await pushValidatedSignal({
        symbol,
        strategy: "MANUAL",
        side,
        entry: priceNum,
        sl: manualSL ? Number(manualSL) : priceNum * (side === "BUY" ? 0.995 : 1.005),
        tp: manualTP ? Number(manualTP) : priceNum * (side === "BUY" ? 1.01 : 0.99),
        comment: `ORDRE MANUEL ${side} — ${symbol} à ${priceNum}`,
      });
      setManualMessage(`✅ Ordre manuel ${side} transmis à strategy_executor.py.`);
      setManualConfirm(false);
      chargerSignauxSupabase();
    } catch (err) {
      setManualMessage(`❌ Erreur : ${err.message}`);
    } finally {
      setManualSending(false);
    }
  };

  const openPosition = useMemo(() => {
    if (!signaux || signaux.length === 0) return null;
    return (
      signaux.find(
        (s) =>
          String(s.symbol || "").toUpperCase() === symbol &&
          s.prix_entree != null &&
          (s.status === "VALIDATED" || s.status === "EXECUTED")
      ) || null
    );
  }, [signaux, symbol]);

  const chartW = 760;
  const chartH = 220;
  const priceSpan = Math.max(1, chartStats.max - chartStats.min);
  const yOf = (price) => chartH - ((price - chartStats.min) / priceSpan) * (chartH - 30) - 15;

  const pill = (v) => (v === true ? "✅" : v === false ? "❌" : "—");

  return (
    <div className="dia-root">
      <header className="dia-topbar">
        <div className="dia-brand">
          <span className="dia-live-dot" />
          <h1 className="dia-title">Tableau de bord IA</h1>
          <span className="dia-badge-live">
            {symbol === "XAUUSD"
              ? "XAUUSD → XM + GOLD LIQUIDITY HUNTER"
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
            {autoRefresh ? "🟢 Auto 10s ON" : "🔴 Auto 10s OFF"}
          </button>

          <button
            type="button"
            onClick={() => setAutoExecute((v) => !v)}
            className="dia-btn-agent"
            style={{
              background: autoExecute ? "rgba(94,231,255,0.18)" : "rgba(247,183,49,0.18)",
              borderColor: autoExecute ? "#5ee7ff" : "#f7b731",
              color: autoExecute ? "#5ee7ff" : "#f7b731",
            }}
          >
            {autoExecute ? "⚡ Exécution Auto ON" : "✋ Confirmation manuelle"}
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
            type="button"
            className="dia-btn-primary"
            onClick={handleRunAll}
            disabled={runningGlobal || Boolean(runningAgentId)}
          >
            {runningGlobal
              ? "⏳ Cycle en cours..."
              : symbol === "XAUUSD"
              ? "🚀 Lancer GOLD (XM)"
              : symbol === "BTCUSD"
              ? "🚀 Lancer BTC (Binance)"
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

      {/* BOUTONS COUPER LES POSITIONS */}
      <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(255,77,109,0.55)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">🛑 Contrôle d'urgence — Couper les positions ouvertes</span>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="dia-btn-primary" style={{ background: "linear-gradient(90deg,#c92a52,#ff4d6d)" }} onClick={() => requestClosePositions(null)}>
            🛑 Couper TOUTES les positions
          </button>
          <button type="button" className="dia-btn-agent" style={{ borderColor: "#ff4d6d", color: "#ff4d6d" }} onClick={() => requestClosePositions("XAUUSD")}>
            🛑 Couper XAUUSD (GOLD)
          </button>
          <button type="button" className="dia-btn-agent" style={{ borderColor: "#ff4d6d", color: "#ff4d6d" }} onClick={() => requestClosePositions("BTCUSD")}>
            🛑 Couper BTCUSD
          </button>
        </div>
        {closeMessage && <div style={{ marginTop: 8, fontSize: 12, color: "#ffb3c1" }}>{closeMessage}</div>}
      </section>

      {/* CAPITAL XM */}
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
            placeholder="Capital (ex: 100)"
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
          <button type="button" className="dia-btn-primary" disabled={savingCapital} onClick={handleSaveCapital}>
            {savingCapital ? "⏳..." : "💾 Enregistrer le capital"}
          </button>
          {capitalMessage && <span style={{ fontSize: 12, color: "#9fc3e0" }}>{capitalMessage}</span>}
        </div>
      </section>

      {/* GOLD STRATEGY */}
      {symbol === "XAUUSD" && goldStrategyInfo && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">
              📈 GOLD LIQUIDITY HUNTER (Sweep · MSS · FVG · VWAP/Volume Profile)
            </span>
            <span
              className="dia-price-tag"
              style={{
                color:
                  goldStrategyInfo.signal === "BUY"
                    ? "#00e6a8"
                    : goldStrategyInfo.signal === "SELL"
                    ? "#ff4d6d"
                    : "#9fc3e0",
              }}
            >
              {goldStrategyInfo.signal}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#9fc3e0" }}>
            {goldStrategyInfo.reason}
            {goldStrategyInfo.entry != null && <> — Entrée : <strong>{Number(goldStrategyInfo.entry).toFixed(2)}</strong></>}
            {goldStrategyInfo.sl != null && <> — SL : <strong>{Number(goldStrategyInfo.sl).toFixed(2)}</strong></>}
            {goldStrategyInfo.tp != null && <> — TP : <strong>{Number(goldStrategyInfo.tp).toFixed(2)}</strong></>}
            {goldStrategyInfo.rr != null && <> — RR : <strong>{Number(goldStrategyInfo.rr).toFixed(2)}</strong></>}
          </div>
        </section>
      )}

      {/* BTC STRATEGY */}
      {symbol === "BTCUSD" && btcStrategyInfo && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">📈 Stratégie BTCUSD dédiée (EMA 20/50/200 · RSI 14 · ADX 20 · ATR)</span>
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
            {btcStrategyInfo.sl != null && <> — SL : <strong>{Number(btcStrategyInfo.sl).toFixed(2)}</strong></>}
            {btcStrategyInfo.tp != null && <> — TP : <strong>{Number(btcStrategyInfo.tp).toFixed(2)}</strong></>}
          </div>
        </section>
      )}

      {/* ========== ANALYSE DÉTAILLÉE ========== */}
      {lastCycle?.details && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.4)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">🔬 Analyse détaillée des agents ({symbol})</span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10, fontSize: 12 }}>

            {/* Liquidity Hunter */}
            {lastCycle.details.liquidity_hunter && (
              <div className="dia-metric-box">
                <div className="dia-metric-label">Liquidity Hunter</div>
                <div style={{ color: "#dceeff", marginTop: 4 }}>
                  <div>Signal : <strong style={{ color: lastCycle.details.liquidity_hunter.signal === "BUY" ? "#00e6a8" : lastCycle.details.liquidity_hunter.signal === "SELL" ? "#ff4d6d" : "#9fc3e0" }}>{lastCycle.details.liquidity_hunter.signal || "aucun"}</strong></div>
                  {lastCycle.details.liquidity_hunter.level != null && <div>Niveau : <strong>{Number(lastCycle.details.liquidity_hunter.level).toFixed(2)}</strong></div>}
                  {lastCycle.details.liquidity_hunter.age != null && <div>Âge : {lastCycle.details.liquidity_hunter.age} bougie(s)</div>}
                  {lastCycle.details.liquidity_hunter.penetration ? <div>Pénétration : {Number(lastCycle.details.liquidity_hunter.penetration).toFixed(2)}</div> : null}
                  <div style={{ fontSize: 10, color: "#6f9cc4", marginTop: 4 }}>{lastCycle.details.liquidity_hunter.reason}</div>
                </div>
              </div>
            )}

            {/* Volume Sniper */}
            {lastCycle.details.volume_sniper && (
              <div className="dia-metric-box">
                <div className="dia-metric-label">Volume Profile / Sniper</div>
                <div style={{ color: "#dceeff", marginTop: 4 }}>
                  {lastCycle.details.volume_sniper.poc != null && <div>POC : <strong>{Number(lastCycle.details.volume_sniper.poc).toFixed(2)}</strong></div>}
                  {lastCycle.details.volume_sniper.vah != null && <div>VAH : <strong>{Number(lastCycle.details.volume_sniper.vah).toFixed(2)}</strong></div>}
                  {lastCycle.details.volume_sniper.val != null && <div>VAL : <strong>{Number(lastCycle.details.volume_sniper.val).toFixed(2)}</strong></div>}
                  {lastCycle.details.volume_sniper.absorption && <div>Absorption : <strong>{lastCycle.details.volume_sniper.absorption}</strong></div>}
                  {lastCycle.details.volume_sniper.sniperSignal && <div>Signal sniper : <strong>{lastCycle.details.volume_sniper.sniperSignal}</strong></div>}
                  <div style={{ fontSize: 10, color: "#6f9cc4", marginTop: 4 }}>{lastCycle.details.volume_sniper.reason}</div>
                </div>
              </div>
            )}

            {/* Order Flow */}
            {lastCycle.details.order_flow && (
              <div className="dia-metric-box">
                <div className="dia-metric-label">Order Flow (CVD / Delta)</div>
                <div style={{ color: "#dceeff", marginTop: 4 }}>
                  <div>CVD : <strong>{Number(lastCycle.details.order_flow.cvd).toFixed(2)}</strong></div>
                  <div>Delta : <strong style={{ color: lastCycle.details.order_flow.delta >= 0 ? "#00e6a8" : "#ff4d6d" }}>{Number(lastCycle.details.order_flow.delta).toFixed(2)}</strong></div>
                  <div>Tendance CVD : <strong>{lastCycle.details.order_flow.cvdTrend}</strong></div>
                  <div>
                    Divergence : <strong style={{ color: lastCycle.details.order_flow.divergence ? (lastCycle.details.order_flow.divergenceType === "bullish" ? "#00e6a8" : "#ff4d6d") : "#9fc3e0" }}>
                      {lastCycle.details.order_flow.divergence ? lastCycle.details.order_flow.divergenceType : "aucune"}
                    </strong>
                  </div>
                  {lastCycle.details.order_flow.strategySignal && (
                    <div>Stratégie : <strong>{lastCycle.details.order_flow.strategySignal}</strong> ({lastCycle.details.order_flow.strategyReason})</div>
                  )}
                  <div style={{ fontSize: 10, color: "#6f9cc4", marginTop: 4 }}>{lastCycle.details.order_flow.divergenceReason}</div>
                </div>
              </div>
            )}

            {/* BVS — détail complet */}
            {lastCycle.details.bvs && (() => {
              const bvs = lastCycle.details.bvs;
              const dc = bvs.decision === "BREAKOUT_CONFIRMED" ? "#00e6a8"
                       : bvs.decision === "FALSE_BREAKOUT" ? "#ff4d6d"
                       : bvs.decision === "CONFLICT" ? "#ff5f9e"
                       : bvs.decision === "DATA_INVALID" ? "#ff4d6d"
                       : "#f7b731";
              return (
                <div className="dia-metric-box" style={{ gridColumn: "span 2" }}>
                  <div className="dia-metric-label">BVS — Breakout Validation System (M15 → M5 → M1)</div>
                  <div style={{ color: "#dceeff", marginTop: 6, fontSize: 12 }}>
                    <div style={{ marginBottom: 6 }}>
                      Décision : <strong style={{ color: dc }}>{bvs.decision}</strong>
                      {bvs.direction && <> · Sens : <strong>{bvs.direction}</strong></>}
                      {bvs.candidateLevel != null && <> · Niveau : <strong>{Number(bvs.candidateLevel).toFixed(2)}</strong></>}
                      {bvs.marketContext && <> · Contexte M15 : <strong>{bvs.marketContext}</strong></>}
                    </div>

                    {bvs.breakout && bvs.rejection && (
                      <div style={{ display: "flex", gap: 14, marginBottom: 6 }}>
                        <div>
                          Cassure : <strong style={{ color: bvs.breakout.score >= 75 ? "#00e6a8" : "#9fc3e0" }}>
                            {bvs.breakout.score}/100
                          </strong>
                          <span style={{ color: "#6f9cc4", fontSize: 10 }}> ({bvs.breakout.raw}/{bvs.breakout.availableWeight})</span>
                        </div>
                        <div>
                          Rejet : <strong style={{ color: bvs.rejection.score >= 75 ? "#ff4d6d" : "#9fc3e0" }}>
                            {bvs.rejection.score}/100
                          </strong>
                          <span style={{ color: "#6f9cc4", fontSize: 10 }}> ({bvs.rejection.raw}/{bvs.rejection.availableWeight})</span>
                        </div>
                      </div>
                    )}

                    {bvs.criteria && (
                      <div style={{ fontSize: 11, color: "#9fc3e0", marginBottom: 4 }}>
                        <strong style={{ color: "#dceeff" }}>Critères cassure :</strong>{" "}
                        close {pill(bvs.criteria.close)} · body {pill(bvs.criteria.body)} · volume {pill(bvs.criteria.volume)} · retest {pill(bvs.criteria.retest)} · structure {pill(bvs.criteria.structure)} · CVD {pill(bvs.criteria.cvd)} · orderbook {pill(bvs.criteria.orderbook)}
                      </div>
                    )}

                    {bvs.confirmation && (
                      <div style={{ fontSize: 11, color: "#9fc3e0", marginBottom: 4 }}>
                        <strong style={{ color: "#dceeff" }}>Confirmation :</strong>{" "}
                        M15 {pill(bvs.confirmation.m15)} · M5 {pill(bvs.confirmation.m5)} · M1 {pill(bvs.confirmation.m1)} · retest {pill(bvs.confirmation.retest)}
                      </div>
                    )}

                    {bvs.rejection && (
                      <div style={{ fontSize: 11, color: "#9fc3e0", marginBottom: 4 }}>
                        <strong style={{ color: "#dceeff" }}>Rejet :</strong>{" "}
                        sweep {pill(bvs.rejection.liquiditySweep)} · réintégration {pill(bvs.rejection.reintegration)} · impulsion opposée {pill(bvs.rejection.oppositeImpulse)} · micro-cassure {pill(bvs.rejection.microBreak)} · absorption {pill(bvs.rejection.absorption)} · divergence CVD {pill(bvs.rejection.cvdDivergence)}
                      </div>
                    )}

                    {bvs.dataQuality && (
                      <div style={{ fontSize: 10, color: "#6f9cc4", marginBottom: 4 }}>
                        Data : OHLCV {bvs.dataQuality.ohlcv} · volume {bvs.dataQuality.volume} · CVD {bvs.dataQuality.cvd} · carnet {bvs.dataQuality.orderbook} · spread {bvs.dataQuality.spread}
                        {bvs.confidence && <> · <strong>{bvs.confidence}</strong></>}
                      </div>
                    )}

                    <div style={{ fontSize: 10, color: "#6f9cc4", marginTop: 4 }}>{bvs.reason}</div>
                  </div>
                </div>
              );
            })()}

            {/* Market Intel + Technical */}
            {lastCycle.details.market_intel && (
              <div className="dia-metric-box" style={{ gridColumn: "span 2" }}>
                <div className="dia-metric-label">Market Intelligence + Technical Analyst</div>
                <div style={{ color: "#dceeff", marginTop: 4, fontSize: 11, lineHeight: 1.5 }}>
                  <div>{lastCycle.details.market_intel.analysis}</div>
                  {lastCycle.details.market_intel.technicalAnalysis && (
                    <div style={{ marginTop: 4, color: "#9fc3e0" }}>{lastCycle.details.market_intel.technicalAnalysis}</div>
                  )}
                </div>
              </div>
            )}

            {/* Risk Guardian */}
            {lastCycle.details.risk_guardian && (
              <div className="dia-metric-box">
                <div className="dia-metric-label">Risk Guardian</div>
                <div style={{ color: "#dceeff", marginTop: 4 }}>
                  <div>Statut : <strong style={{ color: lastCycle.details.risk_guardian.approved ? "#00e6a8" : "#ff4d6d" }}>{lastCycle.details.risk_guardian.approved ? "APPROUVÉ" : "VETO"}</strong></div>
                  <div>Solde : <strong>{lastCycle.details.risk_guardian.accountBalance}</strong></div>
                  <div style={{ fontSize: 10, color: "#6f9cc4", marginTop: 4 }}>{lastCycle.details.risk_guardian.reason}</div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* PRISE MANUELLE */}
      <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.45)" }}>
        <div className="dia-panel-header">
          <span className="dia-panel-title">🎯 Prise manuelle — vous avez toujours le dernier mot ({symbol})</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 10, color: "#6f9cc4" }}>Prix d'entrée</label>
            <input
              type="number"
              value={manualPrice}
              onChange={(e) => setManualPrice(e.target.value)}
              style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }}
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 10, color: "#6f9cc4" }}>Stop Loss (optionnel)</label>
            <input
              type="number"
              value={manualSL}
              onChange={(e) => setManualSL(e.target.value)}
              style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }}
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 10, color: "#6f9cc4" }}>Take Profit (optionnel)</label>
            <input
              type="number"
              value={manualTP}
              onChange={(e) => setManualTP(e.target.value)}
              style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 140 }}
            />
          </div>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 8 }}>
          <input type="checkbox" checked={manualConfirm} onChange={(e) => setManualConfirm(e.target.checked)} />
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
        {manualMessage && <div style={{ marginTop: 8, fontSize: 12, color: "#9fc3e0" }}>{manualMessage}</div>}
      </section>

      {/* CONFIRMATION si autoExecute OFF */}
      {pendingTrade && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "#f7b731" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">⚠️ Signal détecté ({pendingTrade.source}) — confirmation requise</span>
          </div>
          <div style={{ fontSize: 13, color: "#dceeff", marginBottom: 8 }}>
            Signal <strong>{pendingTrade.signal}</strong> sur <strong>{pendingTrade.symbol}</strong> à{" "}
            <strong>{typeof pendingTrade.price === "number" ? pendingTrade.price.toFixed(2) : pendingTrade.price}</strong>.
            {pendingTrade.sl != null && <> SL : <strong>{Number(pendingTrade.sl).toFixed(2)}</strong>.</>}
            {pendingTrade.tp != null && <> TP : <strong>{Number(pendingTrade.tp).toFixed(2)}</strong>.</>}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 8 }}>
            <input type="checkbox" checked={tradeConfirmed} onChange={(e) => setTradeConfirmed(e.target.checked)} />
            Je confirme vouloir exécuter ce trade manuellement.
          </label>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="dia-btn-primary" disabled={!tradeConfirmed || executingTrade} onClick={handleExecuteTrade}>
              {executingTrade ? "⏳ Transmission..." : "✅ Confirmer et exécuter"}
            </button>
            <button type="button" className="dia-btn-agent" onClick={handleCancelTrade} disabled={executingTrade}>
              ❌ Annuler
            </button>
          </div>
          {executionMessage && <div style={{ marginTop: 8, fontSize: 12, color: "#9fc3e0" }}>{executionMessage}</div>}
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
          <span className="dia-metric-val" style={{ color: Number(chartStats.changePct) >= 0 ? "#00e6a8" : "#ff4d6d" }}>
            {Number(chartStats.changePct) >= 0 ? "+" : ""}{chartStats.changePct}%
          </span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Capital XM</span>
          <span className="dia-metric-val">{xmBalance != null ? xmBalance.toFixed(2) : "--"}</span>
        </div>
        <div className="dia-metric-box">
          <span className="dia-metric-label">Décision</span>
          <span className="dia-metric-val" style={{ color: lastDecision.veto ? "#ff4d6d" : "#5ee7ff" }}>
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
                  {symbol === "BTCUSD" ? "BTC LIVE" : "XM LIVE"}
                </text>
                <text x="100" y="114" textAnchor="middle" fill="#9fc3e0" fontSize="10">
                  {symbol === "BTCUSD" ? "BTC Strategy" : "GOLD Hunter"}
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
                <strong style={{ color: "#00e6a8" }}>&lt; 0.50%</strong>
              </div>
              <div className="dia-risk-item">
                <span>Risk Guardian</span>
                <strong style={{ color: agentControls.risk_guardian === false ? "#f7b731" : agentsState.risk_guardian?.status === "veto" ? "#ff4d6d" : "#5ee7ff" }}>
                  {agentControls.risk_guardian === false
                    ? "ARRÊTÉ"
                    : agentsState.risk_guardian?.status === "veto"
                    ? "VETO ACTIF"
                    : "VALIDATION"}
                </strong>
              </div>
              <div className="dia-risk-item">
                <span>Data Engine</span>
                <strong style={{ color: "#5ee7ff" }}>{symbol === "XAUUSD" ? "XM SUPABASE" : "BINANCE BTC"}</strong>
              </div>
              <div className="dia-risk-item">
                <span>Trailing Stop</span>
                <strong style={{ color: "#9fc3e0" }}>PC EXECUTOR (123456)</strong>
              </div>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-header">
              <span className="dia-panel-title">Signaux Supabase (signaux_marche)</span>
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
                    <span title={s.commentaire_ia || ""}>
                      {s.symbol || symbol} — {s.type_signal} ({s.status || "PENDING"})
                    </span>
                    <strong style={{ color: "#5ee7ff" }}>{s.prix_entree ?? "--"}</strong>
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
              <span className="dia-price-tag">{chartStats.lastPrice.toFixed(2)} ({chartStats.changePct}%)</span>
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

                {openPosition && (
                  <g>
                    {openPosition.prix_entree != null && (
                      <>
                        <line
                          x1="0"
                          x2={chartW}
                          y1={yOf(Number(openPosition.prix_entree))}
                          y2={yOf(Number(openPosition.prix_entree))}
                          stroke={openPosition.type_signal === "BUY" ? "#00e6a8" : "#ff4d6d"}
                          strokeWidth="1.5"
                          strokeDasharray="6 4"
                        />
                        <text
                          x={chartW - 8}
                          y={yOf(Number(openPosition.prix_entree)) - 4}
                          textAnchor="end"
                          fill={openPosition.type_signal === "BUY" ? "#00e6a8" : "#ff4d6d"}
                          fontSize="10"
                        >
                          Entrée {openPosition.type_signal} {Number(openPosition.prix_entree).toFixed(2)}
                        </text>
                      </>
                    )}
                    {openPosition.stop_loss != null && (
                      <>
                        <line
                          x1="0"
                          x2={chartW}
                          y1={yOf(Number(openPosition.stop_loss))}
                          y2={yOf(Number(openPosition.stop_loss))}
                          stroke="#ff4d6d"
                          strokeWidth="1"
                          strokeDasharray="3 3"
                        />
                        <text
                          x={chartW - 8}
                          y={yOf(Number(openPosition.stop_loss)) - 4}
                          textAnchor="end"
                          fill="#ff4d6d"
                          fontSize="10"
                        >
                          SL {Number(openPosition.stop_loss).toFixed(2)}
                        </text>
                      </>
                    )}
                    {openPosition.take_profit != null && (
                      <>
                        <line
                          x1="0"
                          x2={chartW}
                          y1={yOf(Number(openPosition.take_profit))}
                          y2={yOf(Number(openPosition.take_profit))}
                          stroke="#00e6a8"
                          strokeWidth="1"
                          strokeDasharray="3 3"
                        />
                        <text
                          x={chartW - 8}
                          y={yOf(Number(openPosition.take_profit)) - 4}
                          textAnchor="end"
                          fill="#00e6a8"
                          fontSize="10"
                        >
                          TP {Number(openPosition.take_profit).toFixed(2)}
                        </text>
                      </>
                    )}
                  </g>
                )}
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
                Journal réel — {symbol === "XAUUSD" ? "XM + GOLD LIQUIDITY HUNTER + 9 Agents" : symbol === "BTCUSD" ? "BTC Strategy" : "Aucune"}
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
                const isStopped = agentControls[agent.id] === false;
                const dotColor =
                  isStopped
                    ? "#f7b731"
                    : st.status === "ok"
                    ? "#00e6a8"
                    : st.status === "veto"
                    ? "#ff5f9e"
                    : st.status === "error"
                    ? "#ff4d6d"
                    : st.status === "running"
                    ? "#f7b731"
                    : "#6f9cc4";

                return (
                  <div
                    key={agent.id}
                    className={`dia-agent-card dia-agent-${isStopped ? "idle" : st.status}`}
                    style={{ opacity: symbol === "XAUUSD" ? (isStopped ? 0.75 : 1) : 0.6 }}
                  >
                    <div className="dia-agent-head">
                      <span className="dia-agent-step">{agent.step}</span>
                      <span className="dia-agent-name">{agent.name}</span>
                      <span className="dia-dot" style={{ background: dotColor, boxShadow: `0 0 8px ${dotColor}` }} />
                    </div>

                    <div className="dia-agent-role">{agent.role}</div>

                    <div className="dia-agent-foot" style={{ flexWrap: "wrap", gap: 6 }}>
                      <span className="dia-agent-msg" title={st.message}>{st.message}</span>

                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className="dia-btn-agent"
                          disabled={symbol !== "XAUUSD" || runningGlobal || Boolean(runningAgentId)}
                          onClick={() => handleRunAgent(agent.id)}
                        >
                          {symbol !== "XAUUSD" ? "XAU only" : isBusy ? "..." : "Lancer"}
                        </button>

                        <button
                          type="button"
                          className="dia-btn-agent"
                          onClick={() => setAgentEnabled(agent.id, isStopped)}
                          style={{
                            borderColor: isStopped ? "#00e6a8" : "#ff4d6d",
                            color: isStopped ? "#00e6a8" : "#ff4d6d",
                            background: isStopped ? "rgba(0,230,168,0.12)" : "rgba(255,77,109,0.12)",
                          }}
                        >
                          {isStopped ? "Relancer" : "Arrêter"}
                        </button>
                      </div>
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
