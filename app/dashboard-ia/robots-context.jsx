"use client";

// Séparation Or / BTC (étapes 1 à 5 du plan, 27 décembre 2026).
//
// Ce fournisseur vit dans app/dashboard-ia/layout.js : il reste monté
// quand on navigue entre l'écran commun (/dashboard-ia), l'écran Or
// (/dashboard-ia/or) et l'écran BTC (/dashboard-ia/btc). Les deux
// robots tournent donc en parallèle, chacun avec son cycle, son état,
// son journal et son anti-doublon, quel que soit l'écran affiché.
//
// Restent communs, volontairement : le capital (account_snapshots),
// les interrupteurs d'agents (agent_controls) dont le veto Risk
// Guardian, et le kill switch général (CLOSE_ALL). C'est le même
// compte : la limite de perte quotidienne Or+BTC et le veto restent
// au-dessus des deux robots.
//
// Étape 6 branchée le 2026-12-27 à la demande d'Ariirai : robot Or
// sur la stratégie AMD (accumulation/manipulation/distribution,
// sessions Londres et New York), robot BTC sur Tendance/Cassure/
// Retest. L'order flow reste une confirmation qui peut bloquer, et
// le veto Risk Guardian reste au-dessus des deux robots.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { supabase } from "../../lib/supabase";
import { fetchMarketPrice, fetchHistoricalData } from "../../lib/data-engine";
import { calculateAllIndicators } from "../../lib/indicators-engine";
import { evaluateBtcTrend } from "../../lib/btc-trend-strategy";
import { fetchXauPrice, fetchXauHistorical } from "../../lib/xau-data";
import { evaluateAmdGold, evaluateIctGoldPetitTrade, niveauxPdhPdl } from "../../lib/amd-strategy";
import { analyserOrderFlowProfile, fluxConfirmeSignal, confirmationOrderFlowRenforcee } from "../../lib/orderflow-profile";
import { checkRiskGuardianVeto } from "../../lib/risk-engine";
import { checkNews } from "../../lib/news-intelligence-agent";
import { chargerProxyOr, texteProxyOr } from "../../lib/paxg-proxy";
import { penalitePourSignal, textePenalite } from "../../lib/auto-correction";
import { detectLiquiditySweep } from "../../lib/liquidity-hunter";

export const ROBOT_OR = "XAUUSD";
export const ROBOT_BTC = "BTCUSD";

// Interrupteur propre à chaque robot (lignes agent_controls déjà lues
// par l'ancien code, maintenant basculables à l'écran).
export const ROBOT_SWITCH = {
  XAUUSD: "gold_strategy_agent",
  BTCUSD: "btc_strategy_agent",
};

// ---------- Pause Or : suit l'ouverture réelle du marché ----------
// Fermé du vendredi 16h00 (heure de New York, soit 11h00 à Tahiti en hiver)
// au dimanche 18h05 (heure de New York), soit 13h05 à Tahiti en hiver et
// 12h05 en été (heure d'été US).
// L'heure de New York est lue avec le fuseau IANA, donc l'heure d'été est
// gérée automatiquement, sans changer le code deux fois par an.
export function isGoldMarketPaused(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const day = get("weekday"); // Fri, Sat, Sun...
  const minutes = Number(get("hour")) * 60 + Number(get("minute"));
  if (day === "Fri" && minutes >= 16 * 60) return true;
  if (day === "Sat") return true;
  if (day === "Sun" && minutes < 18 * 60 + 5) return true;
  // Pause quotidienne de l'Or (lun.–jeu.) : 16h55–18h05 heure de New York,
  // soit 11h55–13h05 à Tahiti en hiver. Elle suit aussi l'heure d'été US.
  if (["Mon", "Tue", "Wed", "Thu"].includes(day) && minutes >= 16 * 60 + 55 && minutes < 18 * 60 + 5) return true;
  return false;
}

function etatInitialRobot() {
  return {
    running: false,
    auto: true,
    lastAutoRun: null,
    livePrice: null,
    dataSource: "APERÇU — lance le cycle pour charger LIVE",
    strategyInfo: null,
    decision: { action: "EN ATTENTE", risk: "<= 0.50%", confidence: "--", veto: false },
    cycle: null,
    error: "",
    signaux: [],
    // Bougies M5 du dernier cycle : servent au classement des
    // raisons de sortie (progression du trade), affichage seulement.
    bougiesM5: [],
    signauxError: "",
    stats: { total: null, buy: null, sell: null },
  };
}

const RobotsContext = createContext(null);

export function useRobots() {
  const ctx = useContext(RobotsContext);
  if (!ctx) throw new Error("useRobots doit être utilisé dans RobotsProvider");
  return ctx;
}

export function RobotsProvider({ children }) {
  // Un état par robot : le cycle de l'un n'écrase plus l'autre.
  const [robots, setRobots] = useState(() => ({
    XAUUSD: etatInitialRobot(),
    BTCUSD: etatInitialRobot(),
  }));
  const [goldPaused, setGoldPaused] = useState(() => isGoldMarketPaused());

  // Commun aux deux robots.
  const [xmBalance, setXmBalance] = useState(null);
  const [agentControls, setAgentControls] = useState({});
  // Rapports des 9 agents en direct, par robot, et mémoire en base :
  // agent_reports existe depuis le 2026-12-28. L'écran lit le direct
  // à chaque cycle, la base garde l'historique Or et BTC.
  const [rapportsAgents, setRapportsAgents] = useState({ XAUUSD: {}, BTCUSD: {} });

  // Miroirs en ref pour les minuteurs (évite de relancer les intervalles).
  const controlsRef = useRef(agentControls);
  const balanceRef = useRef(xmBalance);
  const autoRef = useRef({ XAUUSD: true, BTCUSD: true });
  const livePriceRef = useRef({ XAUUSD: null, BTCUSD: null });
  // Anti-doublon par robot : clé du dernier signal validé inséré.
  const busyRef = useRef({ XAUUSD: false, BTCUSD: false });
  const lastSignalKeyRef = useRef({ XAUUSD: null, BTCUSD: null });
  // Mémoire des rapports : dernier rapport écrit en base par
  // symbole + agent, pour n'écrire que si ça change (ou 1 fois/min).
  const dernierRapportEcritRef = useRef({});
  // Signaux lus en base, par symbole : servent à l'auto-correction
  // (pénalité de seuil après une perte du même motif, 2026-12-29).
  const signauxRef = useRef({ XAUUSD: [], BTCUSD: [] });
  // AMD : un seul trade par session (Londres puis New York).
  const amdSessionRef = useRef(null);
  const ictJourRef = useRef({ date: null, count: 0 });

  useEffect(() => { controlsRef.current = agentControls; }, [agentControls]);
  useEffect(() => { balanceRef.current = xmBalance; }, [xmBalance]);

  const patchRobot = useCallback((symbol, patch) => {
    setRobots((prev) => ({ ...prev, [symbol]: { ...prev[symbol], ...patch } }));
  }, []);

  // Pause Or vérifiée toutes les 30s (le BTC n'est pas concerné).
  useEffect(() => {
    const check = () => setGoldPaused(isGoldMarketPaused());
    check();
    const iv = setInterval(check, 30000);
    return () => clearInterval(iv);
  }, []);

  // ---- Chargements Supabase ----
  const chargerCapital = useCallback(async () => {
    const { data } = await supabase
      .from("account_snapshots")
      .select("balance")
      .order("created_at", { ascending: false })
      .limit(1);
    if (data && data.length > 0) setXmBalance(Number(data[0].balance));
  }, []);

  // Signaux et statistiques filtrés par symbole : chaque robot ne voit
  // que les siens.
  const chargerSignaux = useCallback(async (symbol) => {
    const { data, error } = await supabase
      .from("signaux_marche")
      .select("*")
      .eq("symbol", symbol)
      .order("cree_le", { ascending: false })
      // 200 signaux : les 20 derniers s'affichent dans la mémoire,
      // l'ensemble sert au bilan discipline (affichage seulement).
      .limit(200);
    if (error) {
      patchRobot(symbol, { signauxError: error.message });
    } else {
      signauxRef.current[symbol] = data || [];
      patchRobot(symbol, { signauxError: "", signaux: data || [] });
    }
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
    patchRobot(symbol, { stats: { total, buy, sell } });
  }, [patchRobot]);

  const chargerControles = useCallback(async () => {
    const { data } = await supabase.from("agent_controls").select("agent_id,enabled");
    const map = {};
    (data || []).forEach((r) => { map[r.agent_id] = r.enabled; });
    setAgentControls(map);
  }, []);

  useEffect(() => {
    chargerCapital();
    chargerSignaux(ROBOT_OR);
    chargerSignaux(ROBOT_BTC);
    chargerControles();
  }, [chargerCapital, chargerSignaux, chargerControles]);

  useEffect(() => {
    const ch = supabase
      .channel("dashboard-ia-rt")
      .on("postgres_changes", { event: "*", schema: "public", table: "signaux_marche" }, (payload) => {
        const sym = payload.new?.symbol || payload.old?.symbol;
        if (sym === ROBOT_OR || sym === ROBOT_BTC) chargerSignaux(sym);
        else { chargerSignaux(ROBOT_OR); chargerSignaux(ROBOT_BTC); }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "account_snapshots" }, chargerCapital)
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_controls" }, chargerControles)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [chargerSignaux, chargerCapital, chargerControles]);

  // Prix LIVE des deux robots toutes les 10s, indépendamment de l'écran.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT");
        if (res.ok) {
          const j = await res.json();
          const p = parseFloat(j.price);
          if (!stopped && Number.isFinite(p)) {
            livePriceRef.current.BTCUSD = p;
            patchRobot(ROBOT_BTC, { livePrice: p });
          }
        }
      } catch (_) {}
      try {
        const data = await fetchXauPrice();
        if (!stopped && data.price) {
          livePriceRef.current.XAUUSD = data.price;
          // Honnête à l'écran : si ce n'est pas du LIVE, la source
          // affichée dit pourquoi (bougies futures du pont ou
          // dernière bougie trop vieille), au lieu de laisser
          // croire à un prix en direct figé sans explication.
          patchRobot(ROBOT_OR, {
            livePrice: data.price,
            dataSource: data.status === "LIVE"
              ? `${data.source} — LIVE`
              : `XM ${data.status}${data.diagnostic ? ` — ${data.diagnostic}` : ""}`,
          });
        }
      } catch (_) {}
    };
    tick();
    const iv = setInterval(tick, 10000);
    return () => { stopped = true; clearInterval(iv); };
  }, [patchRobot]);

  // ---- Commandes communes et par robot ----
  const toggleAgent = useCallback(async (agentId) => {
    const current = controlsRef.current[agentId] !== false;
    const next = !current;
    await supabase.from("agent_controls").upsert({
      agent_id: agentId,
      enabled: next,
      updated_at: new Date().toISOString(),
    });
    setAgentControls((p) => ({ ...p, [agentId]: next }));
  }, []);

  const setAuto = useCallback((symbol, value) => {
    autoRef.current[symbol] = value;
    patchRobot(symbol, { auto: value });
  }, [patchRobot]);

  // sym = null : kill switch général (tout couper). Sinon, un seul robot.
  const couperPositions = useCallback(async (sym = null) => {
    if (!window.confirm(sym ? `Fermer les positions ${sym} ?` : "Fermer TOUTES les positions ?")) return;
    await supabase.from("trade_commands").insert([
      { command: sym ? "CLOSE_SYMBOL" : "CLOSE_ALL", symbol: sym, status: "PENDING" },
    ]);
  }, []);

  const ecrireRapportAgent = useCallback(async (agentId, agentName, sym, status, report, confidence = null) => {
    // Écriture réduite (mémoire du robot, 2026-12-29) : on n'écrit
    // en base que si le statut ou le texte a changé depuis la
    // dernière écriture de cet agent, avec au plus une écriture
    // par minute et par agent comme trace de vie. L'affichage en
    // direct, lui, reste mis à jour à chaque cycle.
    const cle = `${sym}|${agentId}`;
    const precedent = dernierRapportEcritRef.current[cle];
    const maintenant = Date.now();
    if (
      precedent &&
      precedent.status === status &&
      precedent.report === report &&
      maintenant - precedent.heure < 60000
    ) return;
    dernierRapportEcritRef.current[cle] = { status, report, heure: maintenant };
    // Si l'insert complet échoue
    // (colonne absente, ex. confidence ou symbol), réessayer avec
    // les colonnes de base plutôt que perdre le rapport en silence.
    const { error } = await supabase.from("agent_reports").insert([{
      agent_id: agentId,
      agent_name: agentName,
      symbol: sym,
      status,
      report,
      confidence,
    }]);
    if (error) {
      await supabase.from("agent_reports").insert([{
        agent_id: agentId,
        agent_name: agentName,
        status,
        report,
      }]);
    }
  }, []);

  const envoyerSignalValide = useCallback(async (sig) => {
    const signalKey = [sig.symbol, sig.source, sig.signal, sig.price, sig.sl, sig.tp].join("|");
    // Anti-doublon propre à chaque robot.
    if (lastSignalKeyRef.current[sig.symbol] === signalKey) return;
    const { error } = await supabase.from("signaux_marche").insert([{
      symbol: sig.symbol,
      strategy: sig.source,
      type_signal: sig.signal,
      prix_entree: sig.price,
      stop_loss: sig.sl,
      take_profit: sig.tp,
      status: "VALIDATED",
      commentaire_ia: `Auto-validé par ${sig.source} — ${sig.symbol} ${sig.signal} à ${sig.price} SCORE_PCT=${sig.scorePct != null ? Math.round(sig.scorePct) : ""}`,
    }]);
    if (error) throw error;
    lastSignalKeyRef.current[sig.symbol] = signalKey;
    chargerSignaux(sig.symbol);
  }, [chargerSignaux]);

  const agentArrete = useCallback((id) => controlsRef.current[id] === false, []);

  // Sniper Entry : validation finale côté site avant l'envoi du
  // signal (la validation d'exécution BVS + exécuteur reste sur le
  // PC). Entrée, stop et objectif cohérents, ratio >= 1:1,5, prix
  // d'entrée proche du prix réel. Sinon le signal est bloqué.
  const validationSniper = useCallback((info, prixReel) => {
    if (info.signal !== "BUY" && info.signal !== "SELL") {
      return { ok: true, report: `En attente : pas de signal à valider (${info.phase || "observation"}).` };
    }
    const { entry, sl, tp } = info;
    if (![entry, sl, tp].every((x) => Number.isFinite(x) && x > 0)) {
      return { ok: false, report: "Signal bloqué : entrée, stop ou objectif manquant." };
    }
    const sensOk = info.signal === "BUY" ? sl < entry && tp > entry : sl > entry && tp < entry;
    if (!sensOk) return { ok: false, report: `Signal ${info.signal} bloqué : stop/objectif du mauvais côté de l'entrée.` };
    const rr = Math.abs(tp - entry) / Math.abs(entry - sl);
    if (rr < 1.5) return { ok: false, report: `Signal ${info.signal} bloqué : ratio 1:${rr.toFixed(2)} < 1:1,5.` };
    const ecart = Math.abs(entry - prixReel) / prixReel;
    if (ecart > 0.005) return { ok: false, report: `Signal ${info.signal} bloqué : entrée ${entry} trop loin du prix réel ${prixReel}.` };
    return { ok: true, report: `Validation finale OK : ${info.signal} entrée ${entry}, SL ${sl}, TP ${tp}, ratio 1:${rr.toFixed(1)}. BVS + exécuteur sur le PC gardent le dernier mot.` };
  }, []);

  // Rapports des 9 agents : chaque agent dit ce qu'il a réellement
  // fait dans ce cycle.
  const ecrireRapportsAgents = useCallback(async (sym, infos) => {
    const lignes = [
      ["risk_guardian", "Risk Guardian", infos.risk],
      ["data_engine", "Data Engine", infos.data],
      ["news_intelligence", "News Intelligence", infos.news],
      ["liquidity_hunter", "Liquidity Hunter", infos.liquidity],
      ["volume_sniper", "Volume Sniper", infos.volume],
      ["market_intel", "Market Intel + Technical", infos.market || { status: "idle", report: "Pas de lecture technique ce cycle." }],
      ["order_flow", "Order Flow / Stratégie", infos.strategie],
      ["trailing_stop", "Trailing Stop", infos.trailing || { status: "idle", report: "Gestion des positions par position_manager.py sur le PC/MT5 (break-even 1R, trailing dès 1,3R)." }],
      ["sniper_entry", "Sniper Entry", infos.sniper || { status: "idle", report: "En attente d'un signal à valider." }],
    ];
    const heure = new Date().toISOString();
    setRapportsAgents((prev) => {
      const maj = { ...prev[sym] };
      for (const [id, nom, info] of lignes) {
        if (info) maj[id] = { agent_id: id, agent_name: nom, symbol: sym, status: info.status, report: info.report, cree_le: heure };
      }
      return { ...prev, [sym]: maj };
    });
    for (const [id, nom, info] of lignes) {
      if (info) await ecrireRapportAgent(id, nom, sym, info.status, info.report);
    }
  }, [ecrireRapportAgent]);

  // Les 9 agents BTC, séparés des 9 agents de l'Or : rapports en
  // direct et mémoire en base avec symbol BTCUSD (2026-12-29),
  // même écriture réduite que l'Or.
  const ecrireRapportsBtc = useCallback(async (infos) => {
    const lignes = [
      ["btc_risk", "Risk BTC", infos.risk],
      ["btc_data", "Data Binance", infos.data],
      ["btc_news", "News BTC", infos.news],
      ["btc_regime", "Régime H4", infos.regime],
      ["btc_niveau", "Niveau / Consolidation", infos.niveau],
      ["btc_volume", "Volume Cassure", infos.volume],
      ["btc_retest", "Retest M15", infos.retest],
      ["btc_validation", "Validation Finale BTC", infos.validation],
      ["btc_trailing", "Trailing BTC", infos.trailing],
    ];
    const heure = new Date().toISOString();
    setRapportsAgents((prev) => {
      const maj = { ...prev.BTCUSD };
      for (const [id, nom, info] of lignes) {
        if (info) maj[id] = { agent_id: id, agent_name: nom, symbol: "BTCUSD", status: info.status, report: info.report, cree_le: heure };
      }
      return { ...prev, BTCUSD: maj };
    });
    for (const [id, nom, info] of lignes) {
      if (info) await ecrireRapportAgent(id, nom, "BTCUSD", info.status, info.report);
    }
  }, [ecrireRapportAgent]);

  // Veto Risk Guardian réel (solde, perte du jour, pertes
  // consécutives), sauf si son interrupteur est coupé à l'écran.
  const vetoRisque = useCallback(async (scorePct = null) => {
    if (controlsRef.current.risk_guardian === false) {
      return { approved: true, reason: "Risk Guardian coupé par son interrupteur." };
    }
    return checkRiskGuardianVeto(balanceRef.current, undefined, { scorePct });
  }, []);

  // ---- Cycle du robot Or (stratégie actuelle, inchangée) ----
  const runGoldStrategy = useCallback(async (isAuto = false) => {
    if (busyRef.current.XAUUSD) return;
    if (isGoldMarketPaused() || controlsRef.current.gold_strategy_agent === false) {
      patchRobot(ROBOT_OR, {
        strategyInfo: { signal: "NO_TRADE", reason: "Or en pause ou robot Or arrêté" },
        decision: { action: "MARCHÉ FERMÉ", risk: "<= 0.50%", confidence: "--", veto: true },
      });
      return;
    }

    busyRef.current.XAUUSD = true;
    patchRobot(ROBOT_OR, {
      running: true,
      error: "",
      ...(isAuto ? { lastAutoRun: new Date() } : {}),
    });

    try {
      const priceData = await fetchXauPrice();
      if (priceData.status !== "LIVE") {
        patchRobot(ROBOT_OR, {
          strategyInfo: { signal: "NO_TRADE", reason: `XM ${priceData.status}${priceData.diagnostic ? ` — ${priceData.diagnostic}` : ""}` },
          decision: { action: `XM ${priceData.status}`, risk: "<= 0.50%", confidence: "--", veto: true },
        });
        return;
      }

      const [candles1h, candlesM15, candlesM5, candlesM1] = await Promise.all([
        fetchXauHistorical("1h", 200),
        fetchXauHistorical("15m", 200),
        fetchXauHistorical("5m", 200),
        fetchXauHistorical("1m", 200),
      ]);

      // Calendrier économique branché (28 décembre 2026) : annonces
      // USD à fort impact, fenêtre NO_TRADE 30 min avant/après.
      // Le cycle continue pour écrire les rapports des agents ;
      // le blocage transforme le signal en NO_TRADE plus bas.
      const news = agentArrete("news_intelligence")
        ? { blocked: false, calendarConnected: false, reason: "News Intelligence coupé par son interrupteur." }
        : await checkNews();
      const agentsRequisOr = ["data_engine", "liquidity_hunter", "volume_sniper", "order_flow"];
      const agentOff = agentsRequisOr.find((id) => agentArrete(id));
      if (agentOff) {
        const raison = `Agent ${agentOff} coupé par son interrupteur`;
        patchRobot(ROBOT_OR, {
          strategyInfo: { signal: "NO_TRADE", reason: raison },
          decision: { action: "NO_TRADE", risk: "<= 0.50%", confidence: "--", veto: true },
        });
        return;
      }

      const indicators = calculateAllIndicators(candles1h);
      if (indicators?.error || indicators?.vwap == null || indicators?.poc == null) {
        patchRobot(ROBOT_OR, {
          strategyInfo: { signal: "NO_TRADE", reason: "Indicateurs Or incomplets (bougies 1h ou volumes XM insuffisants pour VWAP/POC)" },
          decision: { action: "NO_TRADE", risk: "<= 0.50%", confidence: "--", veto: true },
        });
        return;
      }
      // Stratégie principale Or : AMD (accumulation, manipulation,
      // distribution), sessions de Londres et New York.
      let goldInfo = evaluateAmdGold({
        candles1h, candlesM15, candlesM5, candlesM1,
        price: priceData.price,
        vwap: indicators?.vwap ?? null,
        poc: indicators?.poc ?? null,
      });
      // ICT petits trades à côté : seulement si l'AMD principal ne
      // donne pas de signal ce cycle. Décision d'Ariirai le
      // 2026-12-27 : trades NON limités. Quand une position se
      // termine, le robot peut reprendre une nouvelle position si
      // un nouveau setup ICT/AMD valide se présente. Les sécurités
      // qui restent : une seule position par symbole côté
      // exécuteur, anti-doublon du même signal, order flow,
      // Sniper Entry, Risk Guardian et limites de perte exécuteur.
      // PDH/PDL/50 % de la bougie daily de la veille (29 décembre
      // 2026) : confirmation ICT Or uniquement, jamais déclencheur,
      // jamais sur le BTC. Niveaux affichés dans les rapports.
      const veilleOr = niveauxPdhPdl(candles1h);

      // Liquidity Hunter branché pour de vrai (29 décembre 2026,
      // validé par Ariirai) : son détecteur dédié tourne sur les
      // bougies M5 fermées du cycle et son rapport dit le sweep
      // réel (sens, niveau, âge, heure de Polynésie, pénétration)
      // ou « aucun sweep ». RAPPORT SEULEMENT : aucun effet sur la
      // décision, les scores ou les seuils. On observe d'abord ;
      // confirmer ou bloquer se décidera plus tard avec Ariirai.
      const sweepHunter = detectLiquiditySweep(candlesM5);
      let texteHunter;
      if (sweepHunter.signal) {
        const bougieSweep = candlesM5[candlesM5.length - 1 - sweepHunter.age];
        const heureSweep = bougieSweep?.time
          ? new Date(bougieSweep.time).toLocaleTimeString("fr-FR", { timeZone: "Pacific/Tahiti", hour: "2-digit", minute: "2-digit" })
          : null;
        texteHunter = `Sweep de liquidité M5 : ${sweepHunter.signal === "BUY" ? "plus bas balayé, rebond haussier possible" : "plus haut balayé, repli baissier possible"} (candidat ${sweepHunter.signal} NON validé), niveau ${sweepHunter.level.toFixed(2)}, pénétration ${sweepHunter.penetration.toFixed(2)}, il y a ${sweepHunter.age} bougie(s)${heureSweep ? ` (${heureSweep} Polynésie)` : ""}, retour dans le range ${sweepHunter.reclaimConfirmed ? "confirmé" : "non confirmé"}. Observation seulement : décision inchangée.`;
      } else {
        texteHunter = `${sweepHunter.reason} (référence : extrême des 20 bougies M5 précédentes, dépassement ≥ 0,05 ATR, retour dedans, âge max 3 bougies). Observation seulement : décision inchangée.`;
      }
      if (goldInfo.signal === "NO_TRADE") {
        const ict = evaluateIctGoldPetitTrade({ candlesM5, candlesM15, candles1h, price: priceData.price });
        if (ict.signal === "BUY" || ict.signal === "SELL") {
          goldInfo = ict;
        } else {
          goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | ${ict.reason}` };
        }
      }

      // Order Flow + Volume Profile : analyse propre, prise en compte
      // par le robot. Un flux franchement contraire bloque le signal.
      // Confirmation renforcée approuvée par Ariirai le 2026-12-29 :
      // absorption/sweep récents (mêmes définitions que les bulles
      // du graphique) et position prix/POC cohérents renforcent le
      // score du signal AMD/ICT existant (+5 chacun, plafonné au
      // score max de la stratégie). Jamais un déclencheur seul :
      // sans signal AMD/ICT, rien ne part. Flux Or estimé — XM.
      const flux = analyserOrderFlowProfile(candlesM5);
      if (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") {
        const confirmation = fluxConfirmeSignal(flux, goldInfo.signal);
        if (!confirmation.confirme) {
          goldInfo = {
            signal: "NO_TRADE",
            reason: `Signal ${goldInfo.signal} bloqué par l'order flow : ${confirmation.raison}`,
            entry: null, sl: null, tp: null,
          };
        } else {
          const renfort = confirmationOrderFlowRenforcee(flux, candlesM5, goldInfo.signal, priceData.price);
          const scoreMax = goldInfo.ictPetitTrade ? 100 : 125;
          goldInfo = {
            ...goldInfo,
            score: goldInfo.score == null ? goldInfo.score : Math.min(goldInfo.score + renfort.points, scoreMax),
            reason: `${goldInfo.reason} + order flow confirmé (${flux.raison}) + ${renfort.texte}`,
          };
        }
      }

      // Confirmation proxy or réel (PAXG Binance, vrais trades) :
      // mentionnée dans le rapport Order Flow seulement. Ni
      // déclencheur ni veto, la décision ci-dessus est inchangée.
      // Ne lève jamais et cache 30 s : ne casse pas le cycle Or.
      const proxyOr = await chargerProxyOr();

      // Fenêtre d'annonce USD à fort impact : aucun trade, même si
      // la stratégie AMD/ICT donne un signal.
      if (news.blocked && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")) {
        goldInfo = {
          signal: "NO_TRADE",
          reason: `Signal ${goldInfo.signal} bloqué par le calendrier économique : ${news.reason}`,
          entry: null, sl: null, tp: null,
        };
      } else if (news.blocked) {
        goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | ${news.reason}` };
      }

      // Sniper Entry : validation finale avant envoi du signal.
      const sniperOr = agentArrete("sniper_entry")
        ? { ok: false, report: "Sniper Entry coupé par son interrupteur : signal bloqué." }
        : validationSniper(goldInfo, priceData.price);
      if (!sniperOr.ok && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")) {
        goldInfo = { ...goldInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null, reason: sniperOr.report };
      }

      // Veto commun réel : Risk Guardian vérifie solde et pertes.
      // Prioritaire et inchangé : arrêt après 2 pertes, reprise >= 80 %.
      const scorePctOr = goldInfo.score == null ? null : goldInfo.ictPetitTrade ? goldInfo.score : (goldInfo.score / 125) * 100;
      const risque = await vetoRisque(scorePctOr);

      // Auto-correction encadrée (2026-12-29, demande d'Ariirai) :
      // après une perte fermée, le même motif (symbole + stratégie +
      // sens + session Tahiti) doit passer un seuil relevé de +5
      // points pendant 24 h (+10 après 2 pertes, plafond +15 ; un
      // gain du motif efface la pénalité, jamais de bonus). Signaux
      // robot uniquement : la prise manuelle n'est jamais bloquée.
      let texteCorrectionOr = "";
      if (goldInfo.signal === "BUY" || goldInfo.signal === "SELL") {
        const strategieOr = goldInfo.ictPetitTrade ? "ICT GOLD PETIT TRADE" : "AMD + ICT GOLD";
        const seuilBaseOr = goldInfo.ictPetitTrade ? 70 : 68; // ICT 70/100, AMD 85/125
        const penaliteOr = penalitePourSignal(signauxRef.current.XAUUSD, {
          symbol: "XAUUSD", strategy: strategieOr, sens: goldInfo.signal,
        });
        if (penaliteOr) {
          texteCorrectionOr = textePenalite(penaliteOr);
          if (scorePctOr == null || scorePctOr < seuilBaseOr + penaliteOr.points) {
            goldInfo = {
              ...goldInfo,
              signal: "NO_TRADE",
              entry: null, sl: null, tp: null,
              reason: `Signal bloqué par l'${texteCorrectionOr} : score ${scorePctOr == null ? "inconnu" : `${Math.round(scorePctOr)} %`} sous le seuil relevé ${seuilBaseOr + penaliteOr.points} % (base ${seuilBaseOr} %). Le robot corrige son erreur : même motif, exigence plus haute.`,
            };
          } else {
            goldInfo = { ...goldInfo, reason: `${goldInfo.reason} | ${texteCorrectionOr} : seuil relevé ${seuilBaseOr + penaliteOr.points} % franchi par le score ${Math.round(scorePctOr)} %.` };
          }
        }
      }
      const veto = !risque.approved || goldInfo.signal === "NO_TRADE";

      patchRobot(ROBOT_OR, {
        dataSource: `${priceData.source || "XM"} — ${priceData.status}`,
        bougiesM5: candlesM5,
        strategyInfo: goldInfo,
        decision: {
          action: goldInfo.signal === "NO_TRADE" ? "NO_TRADE" : goldInfo.ictPetitTrade ? `ICT ${goldInfo.signal}` : `AMD+ICT ${goldInfo.signal}`,
          risk: "<= 0.50%",
          confidence: goldInfo.score != null ? goldInfo.ictPetitTrade ? `Score ICT ${goldInfo.score}/100` : `Score AMD+ICT ${goldInfo.score}/125` : `Phase ${goldInfo.phase || "--"}`,
          veto,
        },
        cycle: {
          action: goldInfo.signal,
          signal: goldInfo.signal,
          logs: [`[AMD Gold] : ${goldInfo.signal} — ${goldInfo.reason}`],
        },
      });

      await ecrireRapportsAgents("XAUUSD", {
        risk: { status: risque.approved ? "ok" : "veto", report: texteCorrectionOr ? `${risque.reason} | ${texteCorrectionOr}` : risque.reason },
        data: { status: "ok", report: `XM via Supabase ${priceData.status}, bougies 1h=${candles1h.length} M15=${candlesM15.length} M5=${candlesM5.length} M1=${candlesM1.length}` },
        news: { status: news.blocked ? "veto" : news.calendarConnected ? "ok" : "idle", report: news.reason },
        liquidity: { status: sweepHunter.signal ? "ok" : "idle", report: `${texteHunter} | ${veilleOr.texte}` },
        volume: flux.ok
          ? { status: "ok", report: `Volume Profile M5 (estimé — XM) : POC ${flux.poc}, Value Area ${flux.vaLow}→${flux.vaHigh}, prix ${flux.positionVA} ; VWAP 24h=${indicators.vwap} POC 24h=${indicators.poc}` }
          : { status: "idle", report: flux.raison },
        strategie: flux.ok
          ? { status: goldInfo.signal === "NO_TRADE" ? "idle" : "ok", report: `Order Flow (estimé — XM) : ${flux.raison} | ${texteProxyOr(proxyOr)} | Stratégie : ${goldInfo.reason}` }
          : { status: "idle", report: `${flux.raison} | ${texteProxyOr(proxyOr)} | Stratégie : ${goldInfo.reason}` },
        market: { status: "ok", report: `Lecture technique Or : phase AMD ${goldInfo.phase || "--"}${goldInfo.biais ? `, biais ${goldInfo.biais.toLowerCase()}` : ""}, RSI H1 ${indicators?.rsi14 ?? "--"}, VWAP 24h ${indicators.vwap}, POC 24h ${indicators.poc}.` },
        trailing: { status: "idle", report: "Gestion des positions par position_manager.py sur le PC/MT5 : break-even à 1R, trailing dès 1,3R à 0,8R. Le site ne déplace pas les stops." },
        sniper: { status: sniperOr.ok && goldInfo.signal !== "NO_TRADE" ? "ok" : "idle", report: sniperOr.report },
      });

      if (!veto && (goldInfo.signal === "BUY" || goldInfo.signal === "SELL")) {
        await envoyerSignalValide({
          source: goldInfo.ictPetitTrade ? "ICT GOLD PETIT TRADE" : "AMD + ICT GOLD",
          symbol: "XAUUSD",
          signal: goldInfo.signal,
          price: goldInfo.entry,
          sl: goldInfo.sl,
          tp: goldInfo.tp,
          scorePct: scorePctOr,
        });
      }
    } catch (err) {
      patchRobot(ROBOT_OR, { error: err?.message || "Erreur GOLD" });
    } finally {
      busyRef.current.XAUUSD = false;
      patchRobot(ROBOT_OR, { running: false });
    }
  }, [patchRobot, envoyerSignalValide, ecrireRapportsAgents, agentArrete, vetoRisque, validationSniper]);

  // ---- Cycle du robot BTC (stratégie actuelle, inchangée) ----
  const runBtcStrategy = useCallback(async (isAuto = false) => {
    if (busyRef.current.BTCUSD) return;
    if (controlsRef.current.btc_strategy_agent === false) {
      patchRobot(ROBOT_BTC, {
        strategyInfo: { signal: "NO_TRADE", reason: "Robot BTC arrêté" },
      });
      return;
    }

    busyRef.current.BTCUSD = true;
    patchRobot(ROBOT_BTC, {
      running: true,
      error: "",
      ...(isAuto ? { lastAutoRun: new Date() } : {}),
    });

    try {
      const priceData = await fetchMarketPrice("BTCUSD");
      if (priceData.status !== "LIVE" || !(priceData.price > 0)) {
        patchRobot(ROBOT_BTC, {
          strategyInfo: { signal: "NO_TRADE", reason: `Binance ${priceData.status} : pas de prix BTC réel, aucun repli sur un ancien prix` },
          decision: { action: "NO_TRADE", risk: "<= 0.50%", confidence: "--", veto: true },
        });
        return;
      }
      // Les 9 agents servent uniquement l'Or (décision d'Ariirai,
      // 2026-12-27) : aucun agent dans le cycle BTC.
      const [candles4h, candles1h, candlesM15, candlesM5] = await Promise.all([
        fetchHistoricalData("BTCUSD", "4h", 260),
        fetchHistoricalData("BTCUSD", "1h", 300),
        fetchHistoricalData("BTCUSD", "15m", 200),
        fetchHistoricalData("BTCUSD", "5m", 200),
      ]);

      // Stratégie BTC propre : Tendance H4, Cassure H1, Retest M15.
      // L'AMD reste réservée à l'Or.
      let btcInfo = evaluateBtcTrend({
        candles4h, candles1h, candlesM15, candlesM5,
        price: priceData.price,
      });

      // Validation finale BTC (agent BTC séparé, pas le Sniper Or).
      const validationBtc = validationSniper(btcInfo, priceData.price);
      if (!validationBtc.ok && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")) {
        btcInfo = { ...btcInfo, signal: "NO_TRADE", entry: null, sl: null, tp: null, reason: validationBtc.report };
      }
      // Même calendrier économique que l'Or : fenêtre NO_TRADE
      // 30 min avant/après les annonces USD à fort impact.
      const newsBtc = await checkNews();
      if (newsBtc.blocked && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")) {
        btcInfo = {
          ...btcInfo,
          signal: "NO_TRADE",
          entry: null, sl: null, tp: null,
          reason: `Signal ${btcInfo.signal} bloqué par le calendrier économique : ${newsBtc.reason}`,
        };
      } else if (newsBtc.blocked) {
        btcInfo = { ...btcInfo, reason: `${btcInfo.reason} | ${newsBtc.reason}` };
      }
      const risque = await vetoRisque(btcInfo.score ?? null);
      // Auto-correction encadrée (2026-12-29) : même règle que l'Or,
      // motif BTC + stratégie + sens + session Tahiti, seuil de base
      // 70/100 relevé de +5 points par perte du motif sur 24 h
      // (plafond +15, gain = pénalité effacée sans bonus). Risk
      // Guardian reste prioritaire ; le manuel n'est jamais bloqué.
      let texteCorrectionBtc = "";
      if (btcInfo.signal === "BUY" || btcInfo.signal === "SELL") {
        const penaliteBtc = penalitePourSignal(signauxRef.current.BTCUSD, {
          symbol: "BTCUSD", strategy: "BTC TENDANCE CASSURE RETEST", sens: btcInfo.signal,
        });
        if (penaliteBtc) {
          texteCorrectionBtc = textePenalite(penaliteBtc);
          if (btcInfo.score == null || btcInfo.score < 70 + penaliteBtc.points) {
            btcInfo = {
              ...btcInfo,
              signal: "NO_TRADE",
              entry: null, sl: null, tp: null,
              reason: `Signal bloqué par l'${texteCorrectionBtc} : score ${btcInfo.score == null ? "inconnu" : `${btcInfo.score}/100`} sous le seuil relevé ${70 + penaliteBtc.points}/100 (base 70/100). Le robot corrige son erreur : même motif, exigence plus haute.`,
            };
          } else {
            btcInfo = { ...btcInfo, reason: `${btcInfo.reason} | ${texteCorrectionBtc} : seuil relevé ${70 + penaliteBtc.points}/100 franchi par le score ${btcInfo.score}/100.` };
          }
        }
      }
      const veto = !risque.approved || newsBtc.blocked || btcInfo.signal === "NO_TRADE";
      const phase = btcInfo.phase || "--";
      ecrireRapportsBtc({
        risk: { status: risque.approved ? "ok" : "veto", report: texteCorrectionBtc ? `${risque.reason} | ${texteCorrectionBtc}` : risque.reason },
        data: { status: "ok", report: `Binance ${priceData.status}, bougies H4=${candles4h.length} 1h=${candles1h.length} M15=${candlesM15.length} M5=${candlesM5.length}` },
        news: { status: newsBtc.blocked ? "veto" : newsBtc.calendarConnected ? "ok" : "idle", report: newsBtc.reason },
        regime: { status: btcInfo.regime && btcInfo.regime !== "NEUTRE" ? "ok" : "idle", report: `Régime H4 ${btcInfo.regime ? btcInfo.regime.toLowerCase() : "--"} : ${btcInfo.regime === "HAUSSIER" ? "achats seulement" : btcInfo.regime === "BAISSIER" ? "ventes seulement" : "pas de tendance, pas de trade"}.` },
        niveau: { status: btcInfo.niveau ? "ok" : "idle", report: btcInfo.niveau ? `Niveau H1 ${Number(btcInfo.niveau).toFixed(0)} touché ${btcInfo.touches || "--"} fois.` : "En attente d'une consolidation contre un niveau net." },
        volume: { status: ["Cassure", "Retest"].includes(phase) ? "ok" : "idle", report: phase === "Retest" || btcInfo.signal !== "NO_TRADE" ? "Cassure H1 confirmée, on surveille le retest." : "En attente d'une clôture H1 au-delà du niveau avec volume." },
        retest: { status: btcInfo.signal === "NO_TRADE" ? "idle" : "ok", report: btcInfo.reason },
        validation: { status: validationBtc.ok && btcInfo.signal !== "NO_TRADE" ? "ok" : "idle", report: validationBtc.report },
        trailing: { status: "idle", report: "Gestion des positions par position_manager.py sur le PC/MT5 : break-even à 1R, trailing dès 1,3R à 0,8R." },
      });

      patchRobot(ROBOT_BTC, {
        dataSource: `${priceData.source || "Binance"} — ${priceData.status}`,
        bougiesM5: candlesM5,
        strategyInfo: btcInfo,
        decision: {
          action: btcInfo.signal === "NO_TRADE" ? "NO_TRADE" : `BTC ${btcInfo.signal}`,
          risk: "<= 0.50%",
          confidence: btcInfo.score != null ? `Score ${btcInfo.score}/100` : `Phase ${btcInfo.phase || "--"}`,
          veto,
        },
        cycle: {
          action: btcInfo.signal,
          signal: btcInfo.signal,
          logs: [`[BTC Tendance] : ${btcInfo.signal} — ${btcInfo.reason}`],
        },
      });


      if (!veto && (btcInfo.signal === "BUY" || btcInfo.signal === "SELL")) {
        await envoyerSignalValide({
          source: "BTC TENDANCE CASSURE RETEST",
          symbol: "BTCUSD",
          signal: btcInfo.signal,
          price: btcInfo.entry ?? priceData.price,
          sl: btcInfo.sl ?? null,
          tp: btcInfo.tp ?? null,
          scorePct: btcInfo.score ?? null,
        });
      }
    } catch (err) {
      patchRobot(ROBOT_BTC, { error: err?.message || "Erreur BTC" });
    } finally {
      busyRef.current.BTCUSD = false;
      patchRobot(ROBOT_BTC, { running: false });
    }
  }, [patchRobot, envoyerSignalValide, vetoRisque, validationSniper, ecrireRapportsBtc]);

  const runRobot = useCallback((symbol, isAuto = false) => {
    if (symbol === ROBOT_OR) return runGoldStrategy(isAuto);
    if (symbol === ROBOT_BTC) return runBtcStrategy(isAuto);
  }, [runGoldStrategy, runBtcStrategy]);

  // Deux minuteurs indépendants de 10 secondes, décalés de 5 secondes
  // pour ne pas écrire dans Supabase au même instant. Aucun des deux
  // ne dépend de l'écran affiché.
  useEffect(() => {
    const ivOr = setInterval(() => {
      if (!autoRef.current.XAUUSD || isGoldMarketPaused()) return;
      runGoldStrategy(true);
    }, 10000);
    let ivBtc = null;
    const decalage = setTimeout(() => {
      ivBtc = setInterval(() => {
        if (!autoRef.current.BTCUSD) return;
        runBtcStrategy(true);
      }, 10000);
    }, 5000);
    return () => {
      clearInterval(ivOr);
      clearTimeout(decalage);
      if (ivBtc) clearInterval(ivBtc);
    };
  }, [runGoldStrategy, runBtcStrategy]);

  const value = {
    robots,
    goldPaused,
    xmBalance,
    agentControls,
    rapportsAgents,
    chargerCapital,
    toggleAgent,
    setAuto,
    couperPositions,
    envoyerSignalValide,
    runRobot,
  };

  return <RobotsContext.Provider value={value}>{children}</RobotsContext.Provider>;
}
