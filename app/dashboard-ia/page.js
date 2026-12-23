"use client";
import AgentsReport from "./AgentsReport";
import RealTimeChart from "./RealTimeChart";
import GoldFlowProfile from "./GoldFlowProfile";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "../supabase";
import { analyzeBtcSignal } from "./btc-strategy";
import { fetchXauPrice, fetchXauHistorical } from "./xau-data";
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

// ---------- Maths utilitaires ----------
function ema(values, period) {
  if (!values || values.length < period) return null;
  const k = 2 / (period + 1);
  let e = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) e = (values[i] - e) * k + e;
  return e;
}

function rsi(values, period = 14) {
  if (!values || values.length <= period) return null;
  let g = 0, l = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) g += d; else l -= d;
  }
  let ag = g / period, al = l / period;
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (al === 0) return 100;
  return 100 - 100 / (1 + ag / al);
}

function atr(candles, period = 14) {
  if (!candles || candles.length <= period) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const s = trs.slice(-period);
  return s.reduce((a, b) => a + b, 0) / s.length;
}

function vwapAndPoc(candles) {
  if (!candles || !candles.length) return { vwap: null, poc: null };
  let pv = 0, volSum = 0;
  const buckets = new Map();
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    const vol = Number.isFinite(Number(c.volume)) && Number(c.volume) > 0 ? Number(c.volume) : 1;
    pv += tp * vol;
    volSum += vol;
    const bucket = Math.round(tp / 0.5) * 0.5;
    buckets.set(bucket, (buckets.get(bucket) || 0) + vol);
  }
  let poc = null, maxV = -1;
  buckets.forEach((v, k) => { if (v > maxV) { maxV = v; poc = k; } });
  return { vwap: volSum > 0 ? pv / volSum : null, poc };
}

// ---------- Stratégie GOLD LIQUIDITY HUNTER (inline) ----------
function evaluateGoldLiquidityHunter({ candlesM5 = [], candlesM1 = [] }) {
  const no = (reason) => ({ signal: "NO_TRADE", reason, entry: null, sl: null, tp: null });
  if (!candlesM5 || candlesM5.length < 35) return no("Pas assez de bougies M5 (35 requises)");
  if (!candlesM1 || candlesM1.length < 10) return no("Pas assez de bougies M1");

  const a = atr(candlesM5, 14);
  if (!a) return no("ATR indisponible");

  const last = candlesM5[candlesM5.length - 1];
  const swingWindow = candlesM5.slice(-25, -2);
  const swingHigh = Math.max(...swingWindow.map((c) => c.high));
  const swingLow = Math.min(...swingWindow.map((c) => c.low));

  const sweepBuy = last.low < swingLow && last.close > swingLow;
  const sweepSell = last.high > swingHigh && last.close < swingHigh;

  const mssBuy = last.close > candlesM5[candlesM5.length - 4].high;
  const mssSell = last.close < candlesM5[candlesM5.length - 4].low;

  let fvgBuy = null, fvgSell = null;
  for (let i = Math.max(2, candlesM5.length - 6); i < candlesM5.length; i++) {
    const c0 = candlesM5[i - 2];
    const c2 = candlesM5[i];
    if (c2.low > c0.high) fvgBuy = { low: c0.high, high: c2.low, mid: (c0.high + c2.low) / 2 };
    if (c2.high < c0.low) fvgSell = { low: c2.high, high: c0.low, mid: (c2.high + c0.low) / 2 };
  }

  const { vwap, poc } = vwapAndPoc(candlesM5.slice(-50));
  const vwapOkBuy = vwap == null || last.close >= vwap - a * 0.5;
  const vwapOkSell = vwap == null || last.close <= vwap + a * 0.5;
  const volOk = poc == null || Math.abs(last.close - poc) <= a * 1.5;

  const m1Last = candlesM1[candlesM1.length - 1];

  if (sweepBuy && mssBuy && fvgBuy && vwapOkBuy && volOk) {
    const entry = fvgBuy.mid;
    const sl = swingLow - a * 0.5;
    const risk = entry - sl;
    if (risk <= 0) return no("Risque invalide (BUY)");
    if (m1Last.close < fvgBuy.low) return no("En attente du retracement M1 dans le FVG");
    return {
      signal: "BUY",
      reason: `Sweep bas + MSS haussier + FVG ${fvgBuy.low.toFixed(2)}-${fvgBuy.high.toFixed(2)} + VWAP/volume OK`,
      entry, sl, tp: entry + risk * 2,
    };
  }

  if (sweepSell && mssSell && fvgSell && vwapOkSell && volOk) {
    const entry = fvgSell.mid;
    const sl = swingHigh + a * 0.5;
    const risk = sl - entry;
    if (risk <= 0) return no("Risque invalide (SELL)");
    if (m1Last.close > fvgSell.high) return no("En attente du retracement M1 dans le FVG");
    return {
      signal: "SELL",
      reason: `Sweep haut + MSS baissier + FVG ${fvgSell.low.toFixed(2)}-${fvgSell.high.toFixed(2)} + VWAP/volume OK`,
      entry, sl, tp: entry - risk * 2,
    };
  }

  return no("Aucune confluence complète (sweep / MSS / FVG / VWAP)");
}

// ---------- Binance BTC ----------
async function fetchBtcPrice() {
  try {
    const res = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT");
    if (!res.ok) throw new Error("Erreur Binance price");
    const j = await res.json();
    const p = parseFloat(j.price);
    if (!Number.isFinite(p) || p <= 0) throw new Error("Prix BTC invalide");
    return { price: p, source: "Binance BTCUSDT", status: "LIVE" };
  } catch (e) {
    return { price: null, source: "Binance BTCUSDT", status: "ERROR", error: e.message };
  }
}

async function fetchBtcCandles(interval = "15m", limit = 200) {
  try {
    const res = await fetch(`https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${interval}&limit=${limit + 1}`);
    if (!res.ok) throw new Error("Erreur Binance klines");
    const raw = await res.json();
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    const out = [];
    for (const k of raw) {
      const closeTime = Number(k[6]);
      if (!Number.isFinite(closeTime) || closeTime >= now) continue;
      const open = parseFloat(k[1]);
      const high = parseFloat(k[2]);
      const low = parseFloat(k[3]);
      const close = parseFloat(k[4]);
      const volume = parseFloat(k[5]);
      if (![open, high, low, close].every((x) => Number.isFinite(x) && x > 0)) continue;
      out.push({ time: new Date(Number(k[0])).toISOString(), open, high, low, close, volume });
    }
    return out.slice(-limit);
  } catch (e) {
    return [];
  }
}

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
  const [runningGlobal, setRunningGlobal] = useState(false);
  const [cycleError, setCycleError] = useState("");
  const [lastCycle, setLastCycle] = useState(null);
  const [goldInfo, setGoldInfo] = useState(null);
  const [btcInfo, setBtcInfo] = useState(null);

  const [lastDecision, setLastDecision] = useState({
    action: "EN ATTENTE", risk: "<= 0.50%", confidence: "--", veto: false,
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
    busyRef.current = runningGlobal;
  }, [runningGlobal]);

  const chargerCapital = async () => {
    try {
      const { data, error } = await supabase
        .from("account_snapshots")
        .select("balance")
        .order("created_at", { ascending: false })
        .limit(1);
      if (!error && data && data.length > 0) setXmBalance(Number(data[0].balance));
    } catch (_) {}
  };

  const chargerSignaux = async () => {
    try {
      const { data, error } = await supabase
        .from("signaux_marche")
        .select("*")
        .order("cree_le", { ascending: false })
        .limit(8);
      if (error) setSignauxError(error.message);
      else { setSignauxError(""); setSignaux(data || []); }
    } catch (e) {
      setSignauxError(e?.message || "Erreur signaux");
    }
  };

  const chargerControles = async () => {
    try {
      const { data } = await supabase.from("agent_controls").select("agent_id,enabled");
      const map = {};
      (data || []).forEach((r) => { map[r.agent_id] = r.enabled; });
      setAgentControls(map);
    } catch (_) {}
  };

  useEffect(() => {
    chargerCapital();
    chargerSignaux();
    chargerControles();
    const ch = supabase
      .channel("dashboard-ia-rt")
      .on("postgres_changes", { event: "*", schema: "public", table: "signaux_marche" }, chargerSignaux)
      .on("postgres_changes", { event: "*", schema: "public", table: "account_snapshots" }, chargerCapital)
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_controls" }, chargerControles)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  useEffect(() => {
    setPendingTrade(null);
    setTradeConfirmed(false);
    setExecutionMessage("");
    setLastCycle(null);
    setGoldInfo(null);
    setBtcInfo(null);
    if (symbol === "XAUUSD") {
      setCandles(generatePreviewCandles(42, 3600));
      setLastDecision({ action: "EN ATTENTE (GOLD)", risk: "<= 0.50%", confidence: "--", veto: false });
    } else {
      setCandles(generatePreviewCandles(42, 45000));
      setLastDecision({ action: "EN ATTENTE (BTC)", risk: "<= 0.50%", confidence: "--", veto: false });
    }
  }, [symbol]);

  // Prix live toutes les 10s
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        if (symbol === "BTCUSD") {
          const r = await fetchBtcPrice();
          if (!stopped && r.price) {
            setLivePrice(r.price);
            setManualPrice((p) => (p ? p : r.price.toFixed(2)));
          }
        } else {
          const d = await fetchXauPrice();
          if (!stopped && d.price) {
            setLivePrice(d.price);
            setManualPrice((p) => (p ? p : d.price.toFixed(2)));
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
    const next = !(agentControls[agentId] !== false);
    try {
      const { error } = await supabase.from("agent_controls").upsert({
        agent_id: agentId, enabled: next, updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      setAgentControls((p) => ({ ...p, [agentId]: next }));
    } catch (e) {
      alert("Erreur contrôle agent : " + e.message);
    }
  };

  const couperPositions = async (sym = null) => {
    if (!window.confirm(sym ? `Fermer les positions ${sym} ?` : "Fermer TOUTES les positions ?")) return;
    try {
      const { error } = await supabase.from("trade_commands").insert([
        { command: sym ? "CLOSE_SYMBOL" : "CLOSE_ALL", symbol: sym, status: "PENDING" },
      ]);
      if (error) throw error;
      alert("🛑 Commande envoyée à l'exécuteur.");
    } catch (e) {
      alert("Erreur commande : " + e.message);
    }
  };

  // ---- Cycle XAUUSD : GOLD LIQUIDITY HUNTER ----
  const runGoldCycle = async (isAuto = false) => {
    if (busyRef.current) return;
    setRunningGlobal(true);
    setCycleError("");
    if (isAuto) setLastAutoRun(new Date());
    try {
      if (agentControls.gold_strategy_agent === false) {
        setGoldInfo({ signal: "NO_TRADE", reason: "Agent stratégie GOLD arrêté (dashboard)." });
        setLastDecision({ action: "AGENT GOLD ARRÊTÉ", risk: "--", confidence: "--", veto: true });
        return;
      }
      const priceData = await fetchXauPrice();
      const [c1h, c15, c5, c1] = await Promise.all([
        fetchXauHistorical("1h", 200),
        fetchXauHistorical("15m", 200),
        fetchXauHistorical("5m", 200),
        fetchXauHistorical("1m", 200),
      ]);
      if (c5.length > 0) {
        setCandles(c5.slice(-42).map((c) => ({ open: c.open, close: c.close, high: c.high, low: c.low, vol: c.volume, up: c.close >= c.open })));
      }
      setDataSource(`${priceData.source || "XM"} — ${priceData.status}`);
      if (!priceData.price) {
        setGoldInfo({ signal: "NO_TRADE", reason: `XM indisponible (${priceData.status}) ${priceData.error || ""}` });
        setLastDecision({ action: "XM INDISPONIBLE", risk: "--", confidence: "--", veto: true });
        return;
      }

      const info = evaluateGoldLiquidityHunter({ candlesM5: c5, candlesM1: c1 });
      setGoldInfo(info);
      setLastDecision({
        action: info.signal === "NO_TRADE" ? "NO_TRADE" : `GOLD ${info.signal}`,
        risk: "<= 0.50%",
        confidence: info.entry ? `Entrée ${info.entry.toFixed(2)}` : "--",
        veto: info.signal === "NO_TRADE",
      });
      setLastCycle({ action: info.signal, logs: [`[GOLD Strategy] : ${info.signal} — ${info.reason}`] });

      if (info.signal === "BUY" || info.signal === "SELL") {
        setPendingTrade((prev) => prev || {
          source: "GOLD LIQUIDITY HUNTER",
          symbol: "XAUUSD",
          signal: info.signal,
          price: info.entry,
          sl: info.sl,
          tp: info.tp,
        });
      }
    } catch (err) {
      setCycleError(err?.message || "Erreur GOLD");
    } finally {
      setRunningGlobal(false);
    }
  };

  // ---- Cycle BTCUSD : BTC STRATEGY ----
  const runBtcCycle = async (isAuto = false) => {
    if (busyRef.current) return;
    setRunningGlobal(true);
    setCycleError("");
    if (isAuto) setLastAutoRun(new Date());
    try {
      if (agentControls.btc_strategy_agent === false) {
        setBtcInfo({ signal: "NO_TRADE", reason: "Agent stratégie BTC arrêté (dashboard)." });
        setLastDecision({ action: "AGENT BTC ARRÊTÉ", risk: "--", confidence: "--", veto: true });
        return;
      }
      const priceData = await fetchBtcPrice();
      const [c1h, c15, c5] = await Promise.all([
        fetchBtcCandles("1h", 200),
        fetchBtcCandles("15m", 200),
        fetchBtcCandles("5m", 200),
      ]);
      if (c15.length > 0) {
        setCandles(c15.slice(-42).map((c) => ({ open: c.open, close: c.close, high: c.high, low: c.low, vol: c.volume, up: c.close >= c.open })));
      }
      setDataSource(`${priceData.source || "Binance"} — ${priceData.status}`);

      const info = analyzeBtcSignal({ candles1h: c1h, candlesM15: c15, candlesM5: c5, price: priceData.price ?? livePrice });
      setBtcInfo(info);
      setLastDecision({
        action: `BTC ${info.signal}`,
        risk: "<= 0.50%",
        confidence: info.indicators?.rsi != null ? `RSI ${Number(info.indicators.rsi).toFixed(1)}` : "--",
        veto: info.signal === "NO_TRADE",
      });
      setLastCycle({ action: info.signal, logs: [`[BTC Strategy] : ${info.signal} — ${info.reason}`] });

      if (info.signal === "BUY" || info.signal === "SELL") {
        setPendingTrade((prev) => prev || {
          source: "BTC STRATEGY",
          symbol: "BTCUSD",
          signal: info.signal,
          price: priceData.price ?? livePrice ?? chartStats.lastPrice,
          sl: info.sl ?? null,
          tp: info.tp ?? null,
        });
      }
    } catch (err) {
      setCycleError(err?.message || "Erreur BTC");
    } finally {
      setRunningGlobal(false);
    }
  };

  const runActiveRef = useRef(() => {});
  runActiveRef.current = (isAuto) => {
    if (symbol === "XAUUSD") runGoldCycle(isAuto);
    else runBtcCycle(isAuto);
  };

  useEffect(() => {
    if (!autoRefresh) return;
    const iv = setInterval(() => runActiveRef.current(true), 10000);
    return () => clearInterval(iv);
  }, [autoRefresh]);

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
          <button
            type="button"
            className="dia-btn-primary"
            onClick={() => runActiveRef.current(false)}
            disabled={runningGlobal}
          >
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
            style={{ padding: 6, borderRadius: 6, border: "1px solid rgba(94,231,255,0.3)", background: "rgba(0,12,30,0.7)", color: "#dceeff", width: 180 }}
          />
          <button type="button" className="dia-btn-primary" disabled={savingCapital} onClick={enregistrerCapital}>
            {savingCapital ? "⏳..." : "💾 Enregistrer le capital"}
          </button>
          {capitalMessage && <span style={{ fontSize: 12, color: "#9fc3e0" }}>{capitalMessage}</span>}
        </div>
      </section>

      {symbol === "XAUUSD" && goldInfo && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">📈 GOLD LIQUIDITY HUNTER (Sweep + MSS + FVG + VWAP)</span>
            <span className="dia-price-tag" style={{ color: goldInfo.signal === "BUY" ? "#00e6a8" : goldInfo.signal === "SELL" ? "#ff4d6d" : "#9fc3e0" }}>
              {goldInfo.signal}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#9fc3e0" }}>
            {goldInfo.reason}
            {goldInfo.entry != null && <> — Entrée : <strong>{Number(goldInfo.entry).toFixed(2)}</strong></>}
            {goldInfo.sl != null && <> — SL : <strong>{Number(goldInfo.sl).toFixed(2)}</strong></>}
            {goldInfo.tp != null && <> — TP : <strong>{Number(goldInfo.tp).toFixed(2)}</strong></>}
          </div>
        </section>
      )}

      {symbol === "BTCUSD" && btcInfo && (
        <section className="dia-panel" style={{ marginBottom: 12, borderColor: "rgba(94,231,255,0.35)" }}>
          <div className="dia-panel-header">
            <span className="dia-panel-title">📈 BTC STRATEGY (EMA 20/50/200 · RSI · ADX · ATR)</span>
            <span className="dia-price-tag" style={{ color: btcInfo.signal === "BUY" ? "#00e6a8" : btcInfo.signal === "SELL" ? "#ff4d6d" : "#9fc3e0" }}>
              {btcInfo.signal}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#9fc3e0" }}>
            {btcInfo.reason}
            {btcInfo.sl != null && <> — SL : <strong>{Number(btcInfo.sl).toFixed(2)}</strong></>}
            {btcInfo.tp != null && <> — TP : <strong>{Number(btcInfo.tp).toFixed(2)}</strong></>}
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
            <button type="button" className="dia-btn-agent" onClick={() => { setPendingTrade(null); setTradeConfirmed(false); }} disabled={executingTrade}>
              ❌ Annuler
            </button>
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
                <line x1="100" y1="12" x2="100" y2="188" stroke="rgba(94,231,255,0.16)" strokeWidth="1" />
                <line x1="12" y1="100" x2="188" y2="100" stroke="rgba(94,231,255,0.16)" strokeWidth="1" />
                <circle cx="132" cy="76" r="4" fill="#5ee7ff" />
                <circle cx="74" cy="128" r="3.5" fill="#ff5f9e" />
                <circle cx="120" cy="134" r="3" fill="#00e6a8" />
                <text x="100" y="96" textAnchor="middle" fill="#5ee7ff" fontSize="13" fontWeight="800">
                  {symbol === "BTCUSD" ? "BTC LIVE" : "GOLD LIVE"}
                </text>
                <text x="100" y="114" textAnchor="middle" fill="#9fc3e0" fontSize="10">
                  {symbol === "BTCUSD" ? "BTC Strategy" : "Liquidity Hunter"}
                </text>
              </svg>
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Volume & Impulsion</div>
            <div className="dia-bars">
              {candles.slice(-16).map((c, idx) => {
                const maxVol = Math.max(...candles.slice(-16).map((x) => x.vol || 0), 1);
                const hPct = Math.max(12, Math.min(100, ((c.vol || 1) / maxVol) * 100));
                return (
                  <div key={idx} className="dia-bar"
                    style={{ height: `${hPct}%`, background: c.up ? "linear-gradient(to top, #00b894, #5ee7ff)" : "linear-gradient(to top, #c92a52, #ff6b81)" }} />
                );
              })}
            </div>
          </div>

          <div className="dia-panel">
            <div className="dia-panel-title">Protection & Risque</div>
            <div className="dia-risk-list">
              <div className="dia-risk-item"><span>Risque par trade</span><strong style={{ color: "#00e6a8" }}>&lt; 0.50%</strong></div>
              <div className="dia-risk-item">
                <span>Risk Guardian</span>
                <strong style={{ color: agentControls.risk_guardian === false ? "#ff4d6d" : "#5ee7ff" }}>
                  {agentControls.risk_guardian === false ? "ARRÊTÉ" : "ACTIF"}
                </strong>
              </div>
              <div className="dia-risk-item"><span>Data Engine</span><strong style={{ color: "#5ee7ff" }}>{symbol === "XAUUSD" ? "XM" : "BINANCE"}</strong></div>
              <div className="dia-risk-item"><span>Trailing Stop</span><strong style={{ color: "#9fc3e0" }}>PC EXECUTOR</strong></div>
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
                    <span title={s.commentaire_ia || ""}>{s.symbol || "—"} — {s.type_signal} ({s.status || "?"})</span>
                    <strong style={{ color: "#5ee7ff" }}>{s.prix_entree ?? "—"}</strong>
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
                  const yOpen = yOf(c.open);
                  const yClose = yOf(c.close);
                  const yHigh = yOf(c.high);
                  const yLow = yOf(c.low);
                  const bodyY = Math.min(yOpen, yClose);
                  const bodyH = Math.max(2.5, Math.abs(yClose - yOpen));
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
