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

import React, { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { analyserOrderFlowProfile, detecterAbsorptions, detecterSweeps } from "../../lib/orderflow-profile";
import { chargerOrderFlowBtc } from "../../lib/btc-orderflow";
import { chargerProxyOr } from "../../lib/paxg-proxy";
import { PARAMETRES_VOLUME_PROFILE } from "../../lib/volume-profile-parametres";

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

// Étiquettes de l'échelle de prix : Or 2 décimales, BTC sans décimale
// quand le pas de l'échelle est >= 1 (plus lisible à côté du graphique).
const fmtAxe = (v, estOr, pas) =>
  Number(v).toLocaleString("fr-FR", {
    minimumFractionDigits: estOr || pas < 1 ? 2 : 0,
    maximumFractionDigits: estOr || pas < 1 ? 2 : 0,
  });

// Pas « rond » pour l'échelle (1, 2, 2,5, 5, 10 × puissance de 10),
// visant environ 6 niveaux sur la hauteur visible.
function pasEchelle(plage) {
  const brut = Math.max(plage, 1e-9) / 6;
  const puissance = Math.pow(10, Math.floor(Math.log10(brut)));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (brut <= m * puissance) return m * puissance;
  }
  return 10 * puissance;
}

// Timeframes du graphique (demande d'Ariirai, 29 décembre 2026) :
// M1/M5/M15/H1 lus dans xm_candles (le pont envoie 200 bougies de
// chaque), D1 reconstruit depuis les bougies 1h. AFFICHAGE
// SEULEMENT : changer de timeframe ne change rien aux cycles ni
// aux décisions du robot, qui continue comme avant.
const TIMEFRAMES = ["M1", "M5", "M15", "H1", "D1"];
const TF_XM = { M1: "1m", M5: "5m", M15: "15m", H1: "1h" };

// Journée de trading Or : clôture 17h00 New York, même définition
// que le PDH/PDL (lib/amd-strategy.js) — une bougie 1h à partir de
// 17h00 NY appartient à la journée suivante.
function jourTradingNy(date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/New_York", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const minutes = Number(get("hour")) * 60 + Number(get("minute"));
  const jour = `${get("year")}-${get("month")}-${get("day")}`;
  if (minutes < 17 * 60) return jour;
  const d = new Date(`${jour}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Bougies daily reconstruites depuis les 1h lues : OHLCV agrégés
// par journée de trading. Limite honnête : le pont n'envoie que
// 200 bougies 1h, donc environ 8 journées couvertes, la première
// et la journée en cours peuvent être incomplètes — on le dit,
// rien n'est inventé.
function reconstruireDaily(candles1h) {
  const parJour = new Map();
  for (const c of candles1h) {
    const t = Date.parse(c.time);
    if (!Number.isFinite(t)) continue;
    const jour = jourTradingNy(new Date(t));
    if (!parJour.has(jour)) parJour.set(jour, []);
    parJour.get(jour).push(c);
  }
  const jourCourant = jourTradingNy(new Date());
  const jours = [...parJour.keys()].sort();
  const candles = jours.map((jour) => {
    const b = parJour.get(jour);
    return {
      time: b[0].time,
      open: Number(b[0].open),
      high: Math.max(...b.map((c) => Number(c.high))),
      low: Math.min(...b.map((c) => Number(c.low))),
      close: Number(b[b.length - 1].close),
      volume: b.reduce((a, c) => a + (Number(c.volume) || 0), 0),
      jour,
      nb1h: b.length,
      enCours: jour === jourCourant,
    };
  });
  const incompletes = candles.filter((c) => !c.enCours && c.nb1h < 18).length;
  const note =
    `Daily reconstruit depuis les bougies 1h XM lues (journée = clôture 17h New York, ` +
    `comme le PDH/PDL) : ${candles.length} journée(s) couverte(s)` +
    `${incompletes ? `, dont ${incompletes} incomplète(s) en début d'historique` : ""}` +
    `, journée en cours non terminée. Historique limité aux ~200 bougies 1h envoyées par le pont.`;
  return { candles, note };
}

async function chargerOrderFlowOr(symbol, timeframe = "M5") {
  const limiteFuture = new Date(Date.now() + 60000).toISOString();
  const estDaily = timeframe === "D1";
  const { data, error } = await supabase
    .from("xm_candles")
    .select("time,open,high,low,close,volume")
    .eq("symbol", symbol)
    .eq("timeframe", estDaily ? "1h" : TF_XM[timeframe] || "5m")
    .lte("time", limiteFuture)
    .order("time", { ascending: false })
    // M5 : 288 bougies = 24 h d'historique pour les flèches ◀ ▶.
    // Autres timeframes : 200, ce que le pont envoie.
    .limit(timeframe === "M5" ? 288 : 200);
  if (error) throw new Error(`Supabase xm_candles : ${error.message}`);
  const lues = (data || []).slice().reverse();
  const { candles, note: noteDaily } = estDaily
    ? reconstruireDaily(lues)
    : { candles: lues, note: null };
  // Mêmes définitions de calcul sur chaque timeframe (delta estimé
  // — XM, POC/Value Area) ; en daily, minimum abaissé car seules
  // quelques journées sont couvertes.
  const options = estDaily ? { minBougies: 2 } : {};
  const flux = analyserOrderFlowProfile(candles, options);
  if (!flux.ok) throw new Error(flux.raison || "Order flow Or indisponible");
  // Profil/POC/biais : calculés sur les 100 dernières bougies du
  // timeframe affiché (toutes en daily).
  const fluxRecent = analyserOrderFlowProfile(candles.slice(-100), options);
  // Confirmation proxy or réel (PAXG Binance, vrais trades) : ne lève
  // jamais, { ok:false } si Binance est muet. Confirmation seulement,
  // jamais un déclencheur ni un veto.
  const proxy = await chargerProxyOr();
  return {
    ok: true,
    estime: true,
    source: "XM via Supabase — estimé (tick volume, pas de vrai delta)",
    candles: flux.serie,
    profile: fluxRecent.profile,
    poc: fluxRecent.poc,
    vaHigh: fluxRecent.vaHigh,
    vaLow: fluxRecent.vaLow,
    parametresVolumeProfile: fluxRecent.parametresVolumeProfile,
    texteVolumeProfile: fluxRecent.texteVolumeProfile,
    deltaRecent: fluxRecent.deltaRecent,
    footprint: flux.footprintEstime,
    bigTrades: null, // XM ne donne pas les trades : rien d'inventé
    proxy, // vrais trades PAXG Binance, étiquetés proxy/confirmation
    heatmap: null, // XM ne donne pas le carnet d'ordres
    biais: fluxRecent.biais,
    noteDaily,
    fetchedAt: Date.now(),
  };
}

export default function OrderFlowChart({ symbol, info, livePrice, overlay = null }) {
  const estOr = symbol === "XAUUSD";
  const [data, setData] = useState(null);
  const [erreur, setErreur] = useState(null);
  // Timeframe affiché (affichage seulement) ; M5 par défaut.
  const [tf, setTf] = useState("M5");
  // Vue du graphique façon TradingView : nombre de bougies visibles,
  // décalage en bougies depuis la fin (0 = direct) et échelle de prix
  // manuelle (haut/bas figés quand Ariirai déplace le graphique vers
  // le haut/bas ; null = échelle automatique). Le rafraîchissement
  // 10 s ne touche pas à cette vue : ni recentrage, ni rééchelle.
  const [vue, setVue] = useState({ nb: 60, decalage: 0, prixHaut: null, prixBas: null });
  const totalRef = useRef(60);
  const svgRef = useRef(null);
  const glisserRef = useRef(null);
  const pointeursRef = useRef(new Map());
  const pincementRef = useRef(null);
  // Échelle de prix affichée au dernier rendu, pour amorcer un
  // déplacement vertical depuis exactement ce qu'Ariirai voit.
  const echelleRef = useRef(null);

  const zoomer = useCallback((facteur) => {
    setVue((v) => ({
      ...v,
      nb: Math.min(Math.max(Math.round(v.nb * facteur), 15), Math.max(totalRef.current, 15)),
    }));
  }, []);
  const decaler = useCallback((pas) => {
    setVue((v) => {
      const total = totalRef.current;
      // Si la fenêtre montre déjà tout l'historique (zoom arrière max),
      // l'ancien code bornait le décalage à 0 : les flèches semblaient
      // mortes. On resserre alors la fenêtre pour pouvoir décaler.
      if (pas > 0 && v.nb >= total && total > 30) {
        const nb = Math.max(total - pas, 30);
        return { nb, decalage: Math.min(pas, total - nb) };
      }
      return {
        ...v,
        decalage: Math.min(Math.max(v.decalage + pas, 0), Math.max(total - v.nb, 0)),
      };
    });
  }, []);
  const resetVue = useCallback(() => setVue({ nb: 60, decalage: 0, prixHaut: null, prixBas: null }), []);

  // Molette : zoomer/dézoomer sans faire défiler la page.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      zoomer(e.deltaY < 0 ? 0.8 : 1.25);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomer, data]);

  const charger = useCallback(async () => {
    try {
      const d = estOr ? await chargerOrderFlowOr(symbol, tf) : await chargerOrderFlowBtc(tf);
      setData(d);
      setErreur(null);
    } catch (err) {
      // Honnête : on garde la dernière donnée valide si elle existe,
      // sinon on affiche indisponible. Jamais de chiffres inventés.
      setErreur(err.message || "Source Order Flow indisponible");
    }
  }, [estOr, symbol, tf]);

  const changerTf = useCallback((nouveau) => {
    setTf(nouveau);
    setVue({ nb: 60, decalage: 0, prixHaut: null, prixBas: null }); // vue directe sur le nouveau timeframe
  }, []);

  useEffect(() => {
    charger();
    const iv = setInterval(charger, 3000) // bougie en cours temps réel (30/12/2026 soir);
    return () => clearInterval(iv);
  }, [charger]);

  const signal = info?.signal || "EN ATTENTE";
  const scoreMax = estOr && !info?.ictPetitTrade ? 125 : 100;
  const scorePct = info?.score != null ? Math.round((info.score / scoreMax) * 100) : null;
  const etiquette = estOr ? "estimé — XM" : "réel — Binance";

  const header = (
    <div className="dia-panel-header">
      <span className="dia-panel-title">
        📊 Order Flow {estOr ? "Or" : "BTC"} {tf} — {etiquette}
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

  // Bougie en cours temps réel façon TradingView (30/12/2026 soir,
  // demande d'Ariirai « le graphique reste figé ») : la dernière
  // bougie affichée suit le prix LIVE (clôture = prix actuel,
  // haut/bas étendus). AFFICHAGE seulement : la décision des agents
  // reste sur bougies fermées, rien n'est inventé, le prix vient du
  // flux LIVE déjà affiché dans l'en-tête.
  const prixLiveNum = livePrice && Number.isFinite(Number(livePrice)) ? Number(livePrice) : null;
  const toutes = prixLiveNum != null && data.candles.length
    ? data.candles.map((c, i) => i === data.candles.length - 1
      ? { ...c, close: prixLiveNum, high: Math.max(c.high, prixLiveNum), low: Math.min(c.low, prixLiveNum) }
      : c)
    : data.candles;
  totalRef.current = toutes.length;
  const nbVisible = Math.min(vue.nb, toutes.length);
  const decalage = Math.min(vue.decalage, Math.max(toutes.length - nbVisible, 0));
  const finFenetre = toutes.length - decalage;
  const debutFenetre = finFenetre - nbVisible;
  const candles = toutes.slice(debutFenetre, finFenetre);
  const enDirect = decalage === 0 && vue.prixHaut == null;
  const decalageMax = Math.max(toutes.length - nbVisible, 0);
  const pasFleche = Math.max(Math.round(nbVisible / 3), 5);
  const W = 1400, H = 700; // format large type TradingView : remplit son cadre (correction 30 décembre 2026, le format portrait 920x720 se réduisait au centre d'un cadre vide)
  const x0 = 8, x1 = 1010; // zone bougies
  const axeX = 1020; // échelle de prix à droite
  const profX = 1130, profW = 250; // volume profile latéral
  const yPrix0 = 14, yPrix1 = 472;
  const yVol0 = 486, yVol1 = 566;
  const yCvd0 = 580, yCvd1 = 678;

  const haut = Math.max(...candles.map((c) => c.high));
  const bas = Math.min(...candles.map((c) => c.low));
  const marge = (haut - bas) * 0.06 || 1;
  // Échelle affichée : automatique (extrêmes visibles + marge) tant
  // qu'Ariirai n'a pas déplacé le graphique ; manuelle et figée
  // ensuite, pour que le rafraîchissement 10 s ne fasse pas bouger
  // la vue (cause du « tout bouge » : l'échelle auto était
  // recalculée à chaque cycle depuis les extrêmes visibles).
  const hautAffiche = vue.prixHaut != null ? vue.prixHaut : haut + marge;
  const basAffiche = vue.prixBas != null ? vue.prixBas : bas - marge;
  echelleRef.current = { haut: hautAffiche, bas: basAffiche };
  const yPrix = (p) => yPrix0 + ((hautAffiche - p) / Math.max(hautAffiche - basAffiche, 1e-9)) * (yPrix1 - yPrix0);
  // Échelle de prix : mêmes formules que les bougies et le Volume Profile.
  const pasAxe = pasEchelle(hautAffiche - basAffiche);
  const niveauxAxe = [];
  for (let p = Math.ceil(basAffiche / pasAxe) * pasAxe; p <= hautAffiche; p += pasAxe) {
    niveauxAxe.push(Math.round(p / pasAxe) * pasAxe);
  }
  const prixActuel = livePrice && Number.isFinite(Number(livePrice))
    ? Number(livePrice)
    : candles[candles.length - 1]?.close;
  const yActuel = prixActuel != null
    ? Math.min(Math.max(yPrix(prixActuel), yPrix0 + 8), yPrix1 - 8)
    : null;
  // Marge franche à droite après la dernière bougie (demande
  // d'Ariirai, 2026-12-28) : les bougies occupent les 80 % de gauche
  // de la zone, les 20 % de droite restent libres comme sur
  // TradingView, pour respirer et voir la suite du prix, l'échelle
  // et les bulles. Grille, POC, liquidité et prix actuel traversent
  // toute la zone jusqu'à l'échelle.
  const largeurBougies = (x1 - x0) * 0.8;
  const pasX = largeurBougies / Math.max(candles.length, 1);
  const largeurBougie = Math.max(3, pasX * 0.72);
  const volMax = Math.max(...candles.map((c) => c.volume), 1e-9);
  const cvdMin = Math.min(...candles.map((c) => c.cvd));
  const cvdMax = Math.max(...candles.map((c) => c.cvd));
  const yCvd = (v) =>
    yCvd1 - ((v - cvdMin) / Math.max(cvdMax - cvdMin, 1e-9)) * (yCvd1 - yCvd0);
  const profMax = Math.max(...data.profile.map((l) => l.volume), 1e-9);
  // Paramètres Volume Profile d'Ariirai (30 décembre 2026) :
  // largeur limitée à 30 % de la boîte du graphique, sans dépasser
  // la colonne existante pour ne pas casser la petite barre
  // manuelle BUY/SELL en bas à droite ; placement à gauche de la
  // colonne ; aucune valeur numérique sur les barres ; pas de
  // Developing POC/VA. Row Size 1000 non copié tel quel : les
  // lignes affichées sont plafonnées et agrégées si besoin.
  const profLargeurMax = Math.min(profW, (x1 - x0) * PARAMETRES_VOLUME_PROFILE.widthPctOfBox / 100);
  const profilVisible = data.profile.filter((l) => l.prix >= basAffiche && l.prix <= hautAffiche);
  const groupeProfil = Math.max(1, Math.ceil(profilVisible.length / PARAMETRES_VOLUME_PROFILE.maxLignesAffichees));
  const profilAffiche = [];
  for (let i = 0; i < profilVisible.length; i += groupeProfil) {
    const lignes = profilVisible.slice(i, i + groupeProfil);
    profilAffiche.push({
      prix: lignes[0].prix,
      volume: lignes.reduce((a, l) => a + (Number(l.volume) || 0), 0),
      buy: lignes.reduce((a, l) => a + (Number(l.buy) || 0), 0),
      sell: lignes.reduce((a, l) => a + (Number(l.sell) || 0), 0),
      poc: lignes.some((l) => l.prix === data.poc),
    });
  }
  const profMaxAffiche = Math.max(...profilAffiche.map((l) => l.volume), 1e-9);
  const hauteurLigneProfil = Math.max(2, Math.min(6, (yPrix1 - yPrix0) / Math.max(profilAffiche.length, 1)));
  const derniere = candles[candles.length - 1];
  const footprint = data.footprint?.[data.footprint.length - 1];
  const decimalesFlux = estOr ? 0 : 3;
  const heatMax = data.heatmap
    ? Math.max(...data.heatmap.asks.map((l) => l.qte), ...data.heatmap.bids.map((l) => l.qte), 1e-9)
    : 1;

  // Absorption et sweep : définitions partagées avec la décision
  // (lib/orderflow-profile.js, mêmes seuils). Bulles sur la fenêtre
  // visible ; pour l'Or, la même détection sert aussi de
  // confirmation renforcée des signaux AMD/ICT (jamais déclencheur
  // seul, flux estimé — XM). BTC : affichage seulement.
  const absorptions = detecterAbsorptions(candles);
  const sweeps = detecterSweeps(toutes, debutFenetre).filter((s) => s.i < candles.length);
  // Liquidité : plus haut / plus bas récents de la fenêtre affichée
  // (zones où les stops s'accumulent), en plus du POC/Value Area.
  const liqHaut = Math.max(...candles.map((c) => c.high));
  const liqBas = Math.min(...candles.map((c) => c.low));

  // Repères du robot dessinés sur le graphique Or (29 décembre
  // 2026, demande d'Ariirai) : lignes PDH/PDL/50 % de la bougie
  // daily de la veille et 3 zones H1 FVG/order block les plus
  // proches, mêmes niveaux que les rapports (transmis par
  // robots-context.jsx dans info.reperesGraphique). Affichage
  // seulement, Or uniquement, BTC inchangé. L'échelle de prix
  // n'est PAS élargie pour les faire entrer (ne pas aggraver le
  // « tout bouge ») : un repère hors de la fenêtre visible
  // n'est simplement pas dessiné, rien d'inventé.
  const reperes = info?.reperesGraphique || null;
  const dansFenetre = (p) => p != null && Number.isFinite(Number(p))
    && Number(p) >= basAffiche && Number(p) <= hautAffiche;
  const lignesDaily = reperes?.pdhPdl
    ? [
        { label: "PDH", prix: reperes.pdhPdl.pdh, couleur: "#ff4d6d" },
        { label: "50 % daily", prix: reperes.pdhPdl.milieu, couleur: "#ffd166" },
        { label: "PDL", prix: reperes.pdhPdl.pdl, couleur: "#22ff88" },
      ].filter((l) => dansFenetre(l.prix))
    : [];
  const zonesH1 = (reperes?.zonesH1 || []).slice(0, 3)
    .filter((z) => z && dansFenetre((Number(z.bas) + Number(z.haut)) / 2));
  // Position MT5 du robot (Or et BTC) : transmise par
  // robots-context.jsx seulement si le battement frais de
  // l'exécuteur confirme une position MT5 pour ce symbole.
  // Lignes entrée / stop-loss / take-profit étiquetées avec
  // prix, seulement si dans la fenêtre visible. Battement
  // absent/périmé ou MT5 vide = rien dessiné, rien d'inventé.
  // Manuel en parallèle protégé (30 décembre 2026) : robot et
  // manuel peuvent avoir chacun leur position sur le même symbole,
  // lignes étiquetées séparément, vérité battement frais seulement.
  const positions = reperes?.positions?.length
    ? reperes.positions
    : reperes?.position ? [reperes.position] : [];
  const position = positions[0] || null;
  const lignesPosition = positions.flatMap((pos) => [
    { label: `Entrée ${pos.etiquette || "robot"} ${pos.sens || ""}${pos.strategie ? ` ${pos.strategie}` : ""}`, prix: pos.entree, couleur: pos.origine === "manuel" ? "#ffd166" : "#ffffff", tirets: null },
    { label: `Stop-loss ${pos.etiquette || "robot"}`, prix: pos.sl, couleur: "#ff4d6d", tirets: "8 4" },
    { label: `Take-profit ${pos.etiquette || "robot"}`, prix: pos.tp, couleur: "#22ff88", tirets: "8 4" },
  ]).filter((l) => dansFenetre(l.prix));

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
          <small>Delta dernière bougie {tf} : {derniere.delta >= 0 ? "+" : ""}{derniere.delta.toFixed(decimalesFlux)}</small>
        </div>
        <div className="dia-of-card">
          <span>Volume Profile ({etiquette})</span>
          <strong>{fmtPrix(data.poc)}</strong>
          <small>POC jaune · Value Area 70 % VAL rouge {fmtPrix(data.vaLow)} → VAH bleue {fmtPrix(data.vaHigh)} · delta {estOr ? "estimé — XM" : "Binance réel"}</small>
        </div>
        <div className="dia-of-card">
          <span>Source</span>
          <strong style={{ fontSize: 12 }}>{data.source}</strong>
          <small>Mis à jour {fmtHeure(data.fetchedAt)} (Polynésie){erreur ? ` · ⚠️ ${erreur}` : ""}</small>
        </div>
      </div>

      <div className="dia-of-controls">
        {TIMEFRAMES.map((t) => (
          <button key={t} type="button" onClick={() => changerTf(t)}
            className={tf === t ? "dia-of-reset-actif" : ""}
            title={`Afficher le graphique en ${t} (affichage seulement, décision du robot inchangée)`}>
            {t}
          </button>
        ))}
        <span className="dia-of-vue-info">timeframe affichage seulement — le robot décide comme avant</span>
      </div>
      <div className="dia-of-controls">
        <button type="button" onClick={() => zoomer(0.75)} title="Agrandir (zoom +)">＋ Zoom</button>
        <button type="button" onClick={() => zoomer(1.33)} title="Réduire (zoom −)">－ Zoom</button>
        <button type="button" onClick={() => decaler(pasFleche)} disabled={decalage >= decalageMax && nbVisible <= 30}
          title="Décaler vers le passé">◀ Passé</button>
        <button type="button" onClick={() => decaler(-pasFleche)} disabled={enDirect}
          title="Décaler vers le présent">Présent ▶</button>
        <button type="button" onClick={resetVue} className={enDirect ? "" : "dia-of-reset-actif"} title="Revenir à la vue normale en direct">
          ⟲ Direct
        </button>
        <span className="dia-of-vue-info">
          {enDirect
            ? `${nbVisible} bougies · en direct · glisser = déplacer librement (gauche/droite et haut/bas, comme TradingView), molette ou pincement = zoom`
            : `⚠️ Vue déplacée manuellement : ${fmtHeure(candles[0]?.time)} → ${fmtHeure(derniere?.time)} (Polynésie)${decalage >= decalageMax && decalage > 0 ? " · début de l'historique chargé" : ""} — la vue reste où vous l'avez mise, cliquez ⟲ Direct pour revenir au prix actuel et à l'échelle automatique`}
        </span>
      </div>
      <div className="dia-of-vue-info" style={{ marginBottom: 8 }}>
        🫧 Bulles rouges/vertes = absorption ({estOr ? "estimée — XM" : "réelle — Binance"}) : au-dessus de la mèche =
        absorption du haut (achats absorbés), en dessous = absorption du bas (ventes absorbées), taille = intensité.
        🟡 Bulles jaunes SH/SB = sweep de liquidité : la mèche a dépassé le plus haut/bas des 20 bougies précédentes
        puis le prix est revenu dans le range (SH au-dessus, SB en dessous).
        Lignes pointillées cyan = liquidité (plus haut / plus bas récents). Volume Profile delta : POC jaune, VAH bleue, VAL rouge, seulement dans la colonne du profil, niveaux non étendus à droite sur les bougies, pas de Developing POC/VA, aucune valeur sur les barres ; barres bleues hors Value Area, grises dans la Value Area 70 %, largeur limitée à 30 % de la boîte sans casser la prise manuelle.
        {estOr
          ? "Pour l'Or, ces mêmes bulles servent de confirmation renforcée des signaux AMD/ICT (estimé — XM), jamais de déclencheur seul. Lignes PDH (rose), 50 % daily (jaune) et PDL (verte) = bougie daily de la veille ; bandes translucides = zones H1 FVG/order block les plus proches du robot (ligne pointillée = 50 % du FVG), affichées seulement si elles sont dans la fenêtre visible, sur tous les timeframes."
          : "Affichage seulement, pas un signal de trade."}
        {` Order flow, bulles et POC recalculés sur le timeframe affiché (${tf}), mêmes définitions ; changer de timeframe ne change rien à la décision du robot.`}
        {positions.length
          ? ` Position(s) MT5 confirmée(s) par battement frais : ${positions.map((pos) => `${pos.etiquette || "robot"} ${pos.sens || ""} signal ${pos.id}`).join(" ; ")} : entrée robot blanche, entrée manuel jaune, rouge = stop-loss, verte = take-profit, prix étiquetés robot/manuel, visibles sur tous les timeframes si dans la fenêtre.`
          : " Aucune position MT5 confirmée par battement frais : aucune ligne de position dessinée."}
        {estOr && tf === "D1" && data.noteDaily ? ` ${data.noteDaily}` : ""}
        {!estOr && tf === "D1" ? " Daily BTC : bougies journalières Binance (journée UTC)." : ""}
      </div>

      <div className="dia-of-chart-wrap">
      {overlay}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="dia-of-svg"
        role="img"
        aria-label={`Graphique Order Flow ${symbol}`}
        style={{ cursor: "grab", touchAction: "none" }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          pointeursRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointeursRef.current.size === 2) {
            const [a, b] = [...pointeursRef.current.values()];
            pincementRef.current = Math.hypot(a.x - b.x, a.y - b.y);
            glisserRef.current = null;
            return;
          }
          const ech = echelleRef.current;
          glisserRef.current = {
            x: e.clientX, y: e.clientY, reste: 0,
            prixHaut: ech?.haut ?? null, prixBas: ech?.bas ?? null,
          };
        }}
        onPointerMove={(e) => {
          if (pointeursRef.current.has(e.pointerId)) {
            pointeursRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          }
          // Pincement tactile : zoom comme la molette.
          if (pointeursRef.current.size === 2 && pincementRef.current) {
            const [a, b] = [...pointeursRef.current.values()];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            if (dist > 0 && Math.abs(dist - pincementRef.current) > 24) {
              zoomer(dist > pincementRef.current ? 0.8 : 1.25);
              pincementRef.current = dist;
            }
            return;
          }
          const g = glisserRef.current;
          if (!g) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const dxViewBox = ((e.clientX - g.x) / Math.max(rect.width, 1)) * W;
          const dyViewBox = ((e.clientY - g.y) / Math.max(rect.height, 1)) * H;
          const pas = ((x1 - x0) * 0.8) / Math.max(nbVisible, 1);
          const bougies = Math.trunc((dxViewBox + g.reste) / pas);
          // Déplacement vertical façon TradingView : glisser vers le
          // bas fait descendre les bougies (l'échelle monte), et
          // inversement. L'échelle devient manuelle et figée : le
          // rafraîchissement 10 s ne la recalcule plus.
          let prixHaut = g.prixHaut;
          let prixBas = g.prixBas;
          if (prixHaut != null && prixBas != null && dyViewBox !== 0) {
            const decalagePrix = (dyViewBox / (yPrix1 - yPrix0)) * (prixHaut - prixBas);
            prixHaut += decalagePrix;
            prixBas += decalagePrix;
          }
          if (bougies !== 0 || dyViewBox !== 0) {
            setVue((v) => {
              const total = totalRef.current;
              let nb = v.nb;
              let dec = v.decalage;
              if (bougies > 0 && nb >= total && total > 30) {
                nb = Math.max(total - bougies, 30);
                dec = Math.min(bougies, total - nb);
              } else if (bougies !== 0) {
                dec = Math.min(Math.max(dec + bougies, 0), Math.max(total - nb, 0));
              }
              return { nb, decalage: dec, prixHaut, prixBas };
            });
            g.reste = dxViewBox + g.reste - bougies * pas;
            g.x = e.clientX;
            g.y = e.clientY;
            g.prixHaut = prixHaut;
            g.prixBas = prixBas;
          }
        }}
        onPointerUp={(e) => {
          pointeursRef.current.delete(e.pointerId);
          if (pointeursRef.current.size < 2) pincementRef.current = null;
          if (pointeursRef.current.size === 0) glisserRef.current = null;
        }}
        onPointerCancel={(e) => {
          pointeursRef.current.delete(e.pointerId);
          pincementRef.current = null;
          glisserRef.current = null;
        }}
      >
        <defs>
          <linearGradient id="dia-of-fond" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#04182e" />
            <stop offset="55%" stopColor="#020d1f" />
            <stop offset="100%" stopColor="#01040d" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width={W} height={H} fill="url(#dia-of-fond)" />
        {/* Échelle de prix à côté du graphique + grille horizontale */}
        {niveauxAxe.map((p) => (
          <g key={`axe-${p}`}>
            <line x1={x0} x2={x1} y1={yPrix(p)} y2={yPrix(p)}
              stroke="rgba(103,232,249,0.10)" strokeWidth="1" />
            <text x={axeX} y={yPrix(p) + 4} fill="#cfe8ff" fontSize="15" fontWeight="600">
              {fmtAxe(p, estOr, pasAxe)}
            </text>
          </g>
        ))}
        <line x1={x1 + 2} x2={x1 + 2} y1={yPrix0} y2={yPrix1} stroke="rgba(159,195,224,0.35)" strokeWidth="1" />
        {/* Value Area 70 % seulement dans la colonne du profil :
            niveaux POC/VAH/VAL non étendus à droite sur les bougies,
            pas de Developing POC/VA (paramètres d'Ariirai). */}
        {data.vaHigh != null && data.vaLow != null && (
          <rect x={profX} y={yPrix(data.vaHigh)} width={profW}
            height={Math.max(yPrix(data.vaLow) - yPrix(data.vaHigh), 1)}
            fill="rgba(107,114,128,0.16)" />
        )}
        {[
          { label: "VAH", prix: data.vaHigh, couleur: PARAMETRES_VOLUME_PROFILE.couleurs.vah },
          { label: "POC", prix: data.poc, couleur: PARAMETRES_VOLUME_PROFILE.couleurs.poc },
          { label: "VAL", prix: data.vaLow, couleur: PARAMETRES_VOLUME_PROFILE.couleurs.val },
        ].filter((l) => l.prix != null && l.prix >= basAffiche && l.prix <= hautAffiche).map((l) => (
          <g key={`vp-${l.label}`}>
            <line x1={profX} x2={profX + profW} y1={yPrix(l.prix)} y2={yPrix(l.prix)}
              stroke={l.couleur} strokeWidth="1.6" />
            <text x={profX + profW - 2} y={yPrix(l.prix) - 4} textAnchor="end"
              fill={l.couleur} fontSize="13" fontWeight="800"
              stroke="#020d1f" strokeWidth="3" paintOrder="stroke">
              {l.label}
            </text>
          </g>
        ))}
        {/* Liquidité : plus haut / plus bas récents de la fenêtre */}
        <line x1={x0} x2={x1} y1={yPrix(liqHaut)} y2={yPrix(liqHaut)}
          stroke="rgba(94,231,255,0.65)" strokeWidth="1.2" strokeDasharray="2 5" />
        <line x1={x0} x2={x1} y1={yPrix(liqBas)} y2={yPrix(liqBas)}
          stroke="rgba(94,231,255,0.65)" strokeWidth="1.2" strokeDasharray="2 5" />
        <text x={x0 + 4} y={yPrix(liqHaut) - 4} fill="#5ee7ff" fontSize="13" fontWeight="700">
          Liquidité haut {fmtAxe(liqHaut, estOr, pasAxe)}
        </text>
        <text x={x0 + 4} y={yPrix(liqBas) + 13} fill="#5ee7ff" fontSize="13" fontWeight="700">
          Liquidité bas {fmtAxe(liqBas, estOr, pasAxe)}
        </text>
        {/* Zones H1 FVG/order block du robot (Or, affichage
            seulement) : bandes translucides derrière les bougies,
            étiquette sens/type à droite, 50 % du FVG en pointillés */}
        {zonesH1.map((z, i) => {
          const couleur = z.sens === "BUY" ? "#2dd4bf" : "#f7b731";
          const yHautZone = Math.max(yPrix(Number(z.haut)), yPrix0);
          const yBasZone = Math.min(yPrix(Number(z.bas)), yPrix1);
          const milieuZone = (Number(z.bas) + Number(z.haut)) / 2;
          return (
            <g key={`zone-h1-${i}`}>
              <rect x={x0} y={yHautZone} width={x1 - x0}
                height={Math.max(yBasZone - yHautZone, 1)}
                fill={couleur} fillOpacity={z.mitigee ? 0.05 : 0.13} />
              <line x1={x0} x2={x1} y1={yHautZone} y2={yHautZone}
                stroke={couleur} strokeWidth="1" opacity="0.55" />
              <line x1={x0} x2={x1} y1={yBasZone} y2={yBasZone}
                stroke={couleur} strokeWidth="1" opacity="0.55" />
              {z.type === "FVG" && (
                <line x1={x0} x2={x1} y1={yPrix(milieuZone)} y2={yPrix(milieuZone)}
                  stroke={couleur} strokeWidth="1.2" strokeDasharray="5 4" opacity="0.9" />
              )}
              <text x={x1 - 4} y={Math.min(Math.max(yPrix(milieuZone) - 3, yPrix0 + 10), yPrix1 - 3)}
                textAnchor="end" fill={couleur} fontSize="13" fontWeight="800">
                {z.type === "OB" ? "Order block" : "FVG"} H1 {z.sens}
                {z.type === "FVG" ? ` · 50 % ${fmtAxe(milieuZone, estOr, pasAxe)}` : ""}
                {z.suivi ? " · FVG suivi" : ""}{z.suiviOb ? " · order block suivi" : ""}
                {z.mitigee ? " · mitigée" : ""}
              </text>
            </g>
          );
        })}
        {/* Lignes PDH / 50 % / PDL de la bougie daily de la veille */}
        {lignesDaily.map((l) => (
          <g key={`daily-${l.label}`}>
            <line x1={x0} x2={x1} y1={yPrix(l.prix)} y2={yPrix(l.prix)}
              stroke={l.couleur} strokeWidth="1.6" strokeDasharray="10 5" opacity="0.9" />
            <text x={x0 + 150} y={yPrix(l.prix) - 4} fill={l.couleur}
              fontSize="14" fontWeight="800">
              {l.label} {fmtAxe(l.prix, estOr, pasAxe)}
            </text>
          </g>
        ))}
        {candles.map((c, i) => {
          const cx = x0 + i * pasX + pasX / 2;
          const hausse = c.close >= c.open;
          const couleur = hausse ? "#22d3ee" : "#fb7185";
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
        {/* Position ouverte du robot : entrée / SL / TP de la mémoire */}
        {lignesPosition.map((l) => (
          <g key={`position-${l.label}`}>
            <line x1={x0} x2={x1} y1={yPrix(l.prix)} y2={yPrix(l.prix)}
              stroke={l.couleur} strokeWidth="2" strokeDasharray={l.tirets || undefined} opacity="0.95" />
            <text x={x0 + 330} y={yPrix(l.prix) - 4} fill={l.couleur}
              fontSize="14" fontWeight="800">
              {l.label} {fmtAxe(l.prix, estOr, pasAxe)}
            </text>
          </g>
        ))}
        {/* Prix actuel en évidence sur l'échelle */}
        {prixActuel != null && yActuel != null && (
          <g>
            <line x1={x0} x2={x1} y1={yPrix(prixActuel)} y2={yPrix(prixActuel)}
              stroke="#22d3ee" strokeWidth="1" strokeDasharray="3 4" opacity="0.7" />
            <rect x={axeX - 3} y={yActuel - 10} width={profX - axeX - 2} height="20" rx="4" fill="#0e7490" />
            <text x={axeX + 1} y={yActuel + 4} fill="#ffffff" fontSize="15" fontWeight="800">
              {fmtAxe(prixActuel, estOr, pasAxe)}
            </text>
          </g>
        )}
        {/* Bulles d'absorption au-dessus / en dessous des mèches */}
        {absorptions.map((a) => {
          const cx = x0 + a.i * pasX + pasX / 2;
          const r = 10 + a.intensite * 4;
          const cy = a.type === "haut"
            ? Math.max(yPrix(a.prix) - r - 4, yPrix0 + r)
            : Math.min(yPrix(a.prix) + r + 4, yPrix1 - r);
          const couleur = a.type === "haut" ? "#ff4d6d" : "#22ff88";
          return (
            <g key={`abs-${a.type}-${a.i}`}>
              <circle cx={cx} cy={cy} r={r} fill={couleur} fillOpacity="0.45"
                stroke={couleur} strokeWidth="2.2" />
              <text x={cx} y={cy + 4} textAnchor="middle" fill="#ffffff"
                fontSize="14" fontWeight="800">
                {a.type === "haut" ? "AH" : "AB"}
              </text>
              <text x={cx} y={a.type === "haut" ? cy - r - 3 : cy + r + 12}
                textAnchor="middle" fill={couleur} fontSize="13" fontWeight="700">
                {a.type === "haut" ? "Absorption haut" : "Absorption bas"}
              </text>
            </g>
          );
        })}
        {/* Bulles de sweep de liquidité, au-dessus / en dessous des mèches */}
        {sweeps.map((s) => {
          const cx = x0 + s.i * pasX + pasX / 2;
          const r = 11 + Math.min(s.depassement, 1) * 6;
          // Décalées plus loin que les bulles d'absorption pour ne pas
          // se recouvrir quand les deux tombent sur la même bougie.
          const cy = s.type === "haut"
            ? Math.max(yPrix(s.prix) - r - 26, yPrix0 + r)
            : Math.min(yPrix(s.prix) + r + 26, yPrix1 - r);
          return (
            <g key={`sweep-${s.type}-${s.i}`}>
              <circle cx={cx} cy={cy} r={r} fill="#ffd166" fillOpacity="0.5"
                stroke="#ffd166" strokeWidth="2.4" />
              <text x={cx} y={cy + 4} textAnchor="middle" fill="#1a1200"
                fontSize="14" fontWeight="800">
                {s.type === "haut" ? "SH" : "SB"}
              </text>
              <text x={cx} y={s.type === "haut" ? cy - r - 4 : cy + r + 13}
                textAnchor="middle" fill="#ffd166" fontSize="14" fontWeight="800">
                {s.type === "haut" ? "Sweep haut" : "Sweep bas"}
              </text>
            </g>
          );
        })}
        {/* Volume Profile delta latéral, placement à gauche de sa
            colonne, aligné sur l'échelle de prix. Chaque barre est
            partagée buy/sell : bleue hors Value Area, grise dans la
            Value Area 70 %, jaune au POC. Aucune valeur numérique. */}
        {profilAffiche.map((l) => {
          const largeurTotale = (l.volume / profMaxAffiche) * profLargeurMax;
          const partBuy = l.volume > 0 ? Math.max(0, Math.min(1, l.buy / l.volume)) : 0.5;
          const largeurBuy = largeurTotale * partBuy;
          const dansVa = data.vaLow != null && data.vaHigh != null && l.prix >= data.vaLow && l.prix <= data.vaHigh;
          const couleurBuy = l.poc ? PARAMETRES_VOLUME_PROFILE.couleurs.poc
            : dansVa ? PARAMETRES_VOLUME_PROFILE.couleurs.valueAreaUp
              : PARAMETRES_VOLUME_PROFILE.couleurs.upVolume;
          const couleurSell = l.poc ? "#b45309"
            : dansVa ? PARAMETRES_VOLUME_PROFILE.couleurs.valueAreaDown
              : PARAMETRES_VOLUME_PROFILE.couleurs.downVolume;
          const y = yPrix(l.prix) - hauteurLigneProfil / 2;
          return (
            <g key={l.prix}>
              <rect x={profX} y={y} width={largeurBuy} height={hauteurLigneProfil} fill={couleurBuy} opacity="0.9" />
              <rect x={profX + largeurBuy} y={y} width={Math.max(largeurTotale - largeurBuy, 0)} height={hauteurLigneProfil} fill={couleurSell} opacity="0.9" />
            </g>
          );
        })}
        <text x={profX} y={yPrix0 + 4} fill="#9fc3e0" fontSize="14">Volume Profile delta · VA 70 %</text>
        <text x={x0} y={yVol0 - 4} fill="#9fc3e0" fontSize="14">Volume {tf}</text>
        <text x={x0} y={yCvd0 - 6} fill="#9fc3e0" fontSize="14">
          CVD {estOr ? "estimé — XM" : "réel — Binance"}
        </text>
        <polyline
          points={candles.map((c, i) => `${x0 + i * pasX + pasX / 2},${yCvd(c.cvd)}`).join(" ")}
          fill="none" stroke="#22ff88" strokeWidth="2"
        />
        {candles.map((c, i) => ({ c, i })).filter(({ i }) => i % Math.max(Math.ceil(nbVisible / 5), 1) === 0).map(({ c, i }) => (
          <text key={c.time || i} x={x0 + i * pasX} y={H - 18} fill="#6f9cc4" fontSize="14">
            {fmtHeure(c.time)}
          </text>
        ))}
        <text x={x0} y={H - 4} fill="#6f9cc4" fontSize="13">Heures de Polynésie (Pacific/Tahiti) · bougies {tf}</text>
      </svg>
      </div>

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
            <>
              <div className="dia-of-empty">
                XM ne transmet pas les trades individuels : aucun big trade XM affiché plutôt que des chiffres inventés.
              </div>
              <div className="dia-of-subtitle" style={{ marginTop: 10 }}>
                Proxy or réel — PAXG Binance (confirmation)
              </div>
              {data.proxy?.ok ? (
                <>
                  <div className="dia-of-empty">
                    Sentiment {data.proxy.sentiment} sur 1 h (biais delta{" "}
                    {data.proxy.biaisPct >= 0 ? "+" : ""}{data.proxy.biaisPct.toFixed(0)} %) ·
                    CVD 6 h {data.proxy.cvd >= 0 ? "+" : ""}{data.proxy.cvd.toFixed(3)} PAXG ·
                    delta dernière bougie M5 {data.proxy.deltaDerniere >= 0 ? "+" : ""}
                    {data.proxy.deltaDerniere.toFixed(3)} PAXG · prix proxy {fmtPrix(data.proxy.prix)} USDT.
                    Vrais trades du jeton adossé à l'or, confirmation seulement :
                    le prix de référence du robot reste XM.
                  </div>
                  {data.proxy.grosTrades.length ? (
                    <table className="dia-of-table">
                      <thead><tr><th>Heure</th><th>Sens</th><th>Prix</th><th>Quantité</th><th>USDT</th></tr></thead>
                      <tbody>
                        {data.proxy.grosTrades.map((t, i) => (
                          <tr key={`${t.time}-${i}`}>
                            <td>{fmtHeure(t.time)}</td>
                            <td style={{ color: t.sens === "BUY" ? "#22ff88" : "#c084fc" }}>{t.sens}</td>
                            <td>{fmtPrix(t.prix)}</td>
                            <td>{t.qte.toFixed(4)} PAXG</td>
                            <td>{Math.round(t.notionnel).toLocaleString("fr-FR")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="dia-of-empty">
                      Aucun gros trade proxy ≥ {data.proxy.seuilGrosTrade.toLocaleString("fr-FR")} USDT dans la fenêtre récente.
                    </div>
                  )}
                  <small className="dia-of-note">
                    Seuil gros trade proxy : notionnel ≥ {data.proxy.seuilGrosTrade.toLocaleString("fr-FR")} USDT
                    (liquidité PAXG plus petite que BTC, lib/paxg-proxy.js).
                    {data.proxy.tradesFenetre
                      ? ` Basé sur les ${data.proxy.tradesFenetre.count} derniers trades agrégés Binance (${fmtHeure(data.proxy.tradesFenetre.from)} → ${fmtHeure(data.proxy.tradesFenetre.to)}, Polynésie).`
                      : ""}
                  </small>
                </>
              ) : (
                <div className="dia-of-empty">
                  ⚠️ {data.proxy?.raison || "Proxy PAXG Binance indisponible"} : confirmation absente,
                  le robot continue sur les données XM estimées.
                </div>
              )}
            </>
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
