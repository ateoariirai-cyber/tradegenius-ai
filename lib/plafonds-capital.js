// Plafonds capital renforcés (1er janvier 2027, Ariirai : « Faut
// corriger » après la recherche complète).
//
// Cause prouvée des deux pertes Or à -3,12 USD : risque prévu collé
// au plafond de 3 USD, puis sortie réelle au-delà du stop par
// glissement et spread. Correction : le risque PRÉVU robot est
// plafonné à 2,50 USD, pour garder 0,50 USD de marge sous le
// plafond RÉEL de 3 USD par trade. La prise manuelle d'Ariirai
// reste à 3 USD maximum, inchangée.
//
// Cause prouvée de la perte journalière de 7,34 USD : le plafond de
// 6 USD/24 h était vérifié avant d'ouvrir sans réserver la perte
// possible des positions déjà ouvertes, Or et BTC ensemble.
// Correction : avant tout nouveau trade robot, on additionne
// pertes robot fermées des dernières 24 h + risque des positions
// robot déjà ouvertes Or + BTC + risque du nouveau trade. Si le
// total dépasse 6 USD, refus nommé et journalisé. L'exécuteur PC
// applique la même règle sur la vérité MT5 (positions et ordres en
// attente robot), le site l'applique sur sa mémoire + le battement
// frais. Démo seulement, aucune promesse de gain.

export const RISQUE_PREVU_ROBOT_MAX_USD = 2.5;
export const RISQUE_REEL_MAX_USD = 3;
export const RISQUE_MANUEL_MAX_USD = 3;
export const PERTE_MAX_24H_USD = 6;

// Risque prévu en dollars au lot minimum : Or 1 point de prix =
// environ 1 USD, BTC 100 points = environ 1 USD (facteur 0,01),
// comme dans le reste du site.
export function risquePrevuUsd(symbol, entree, stop) {
  const facteur = symbol === "BTCUSD" ? 0.01 : 1;
  const distance = Math.abs(Number(entree) - Number(stop));
  return Number.isFinite(distance) ? distance * facteur : NaN;
}

function estManuel(signal) {
  return String(signal?.strategy || "").toUpperCase() === "MANUAL";
}

// Nombre de positions MT5 par symbole lu dans le battement frais
// de l'exécuteur (format "XAUUSD:1,BTCUSD:0"). Battement absent ou
// de plus de 60 s : positions non vérifiables, dit honnêtement.
export function positionsBattement(battement, maintenant = Date.now()) {
  const ageSec = battement?.cree_le
    ? Math.max(0, Math.round((maintenant - new Date(battement.cree_le).getTime()) / 1000))
    : null;
  if (ageSec == null || ageSec > 60) return { verifiable: false, ageSec, nombres: {} };
  const nombres = {};
  for (const morceau of String(battement.positions || "").split(",")) {
    const m = morceau.trim().match(/^(XAUUSD|GOLD|BTCUSD):(\d+)$/);
    if (m) nombres[m[1] === "GOLD" ? "XAUUSD" : m[1]] = Number(m[2]);
  }
  return { verifiable: true, ageSec, nombres };
}

// Évaluation du plafond journalier avant un nouveau trade robot.
// signauxParSymbole : mémoire signaux_marche Or et BTC (200 derniers
// par symbole, chargés par le site). nouveauRisqueUsd : risque
// prévu du candidat. Retourne { ok, texte, pertesFermees24h,
// risqueOuvertRobot, totalAvecNouveau }.
export function evaluerPlafondJournalier({ signauxParSymbole, battement, nouveauRisqueUsd, maintenant = Date.now() }) {
  const ilY24h = maintenant - 24 * 3600 * 1000;
  let pertesFermees24h = 0;
  const detailsPertes = [];
  for (const symbol of ["XAUUSD", "BTCUSD"]) {
    for (const s of signauxParSymbole?.[symbol] || []) {
      if (estManuel(s)) continue;
      const fermeLe = s.closed_at ? new Date(s.closed_at).getTime() : NaN;
      const pnl = Number(s.pnl);
      if (Number.isFinite(fermeLe) && fermeLe >= ilY24h && Number.isFinite(pnl) && pnl < 0) {
        pertesFermees24h += -pnl;
        detailsPertes.push(`${symbol} ${s.type_signal || ""} ${pnl.toFixed(2)} USD`);
      }
    }
  }

  // Risque des positions robot déjà ouvertes, Or + BTC ensemble :
  // le battement frais dit combien de positions MT5 existent par
  // symbole ; la mémoire dit lesquelles sont robot et leur risque
  // prévu entrée-stop. Une position MT5 sans signal robot lisible
  // réserve le risque prévu maximum, par prudence, et c'est dit.
  const etat = positionsBattement(battement, maintenant);
  let risqueOuvertRobot = 0;
  const detailsOuvert = [];
  if (etat.verifiable) {
    for (const symbol of ["XAUUSD", "BTCUSD"]) {
      const nombre = etat.nombres[symbol] || 0;
      if (!nombre) continue;
      const robotsMemoire = (signauxParSymbole?.[symbol] || [])
        .filter((s) => s.status === "EXECUTED" && !s.closed_at && !estManuel(s));
      const retenus = robotsMemoire.slice(0, nombre);
      for (const s of retenus) {
        const risque = risquePrevuUsd(symbol, s.prix_entree, s.stop_loss);
        const reserve = Number.isFinite(risque) && risque > 0
          ? Math.min(risque, RISQUE_REEL_MAX_USD)
          : RISQUE_PREVU_ROBOT_MAX_USD;
        risqueOuvertRobot += reserve;
        detailsOuvert.push(`${symbol} robot ouvert réserve ${reserve.toFixed(2)} USD`);
      }
      const sansSignal = nombre - retenus.length;
      if (sansSignal > 0) {
        // Position(s) MT5 sans signal robot en mémoire : peut être
        // manuelle. On ne réserve que si aucun signal manuel ouvert
        // ne l'explique, sinon le manuel reste libre comme avant.
        const manuelsMemoire = (signauxParSymbole?.[symbol] || [])
          .filter((s) => s.status === "EXECUTED" && !s.closed_at && estManuel(s)).length;
        const inexpliquees = Math.max(0, sansSignal - manuelsMemoire);
        if (inexpliquees > 0) {
          risqueOuvertRobot += inexpliquees * RISQUE_PREVU_ROBOT_MAX_USD;
          detailsOuvert.push(`${symbol} ${inexpliquees} position(s) MT5 sans signal lisible, réserve prudente ${(inexpliquees * RISQUE_PREVU_ROBOT_MAX_USD).toFixed(2)} USD`);
        }
      }
    }
  }

  const nouveau = Number(nouveauRisqueUsd);
  const totalAvecNouveau = pertesFermees24h + risqueOuvertRobot + (Number.isFinite(nouveau) ? nouveau : 0);
  const base = `plafond 6 USD/24 h : pertes robot fermées 24 h ${pertesFermees24h.toFixed(2)} USD${detailsPertes.length ? ` (${detailsPertes.join(" ; ")})` : ""} + risque robot déjà ouvert Or+BTC ${risqueOuvertRobot.toFixed(2)} USD${detailsOuvert.length ? ` (${detailsOuvert.join(" ; ")})` : ""}${etat.verifiable ? "" : ` (positions MT5 non vérifiables, battement ${etat.ageSec == null ? "absent" : `vieux de ${etat.ageSec} s`} : risque ouvert gardé par l'exécuteur PC sur MT5)`} + nouveau trade ${Number.isFinite(nouveau) ? nouveau.toFixed(2) : "illisible"} USD = ${totalAvecNouveau.toFixed(2)} USD`;
  if (!(nouveau > 0) || nouveau > RISQUE_PREVU_ROBOT_MAX_USD) {
    return { ok: false, pertesFermees24h, risqueOuvertRobot, totalAvecNouveau,
      texte: `refus plafond capital : risque prévu robot ${Number.isFinite(nouveau) ? nouveau.toFixed(2) : "illisible"} USD au-delà de ${RISQUE_PREVU_ROBOT_MAX_USD.toFixed(2)} USD (marge glissement/spread sous le plafond réel ${RISQUE_REEL_MAX_USD} USD) ; ${base}` };
  }
  if (totalAvecNouveau > PERTE_MAX_24H_USD) {
    return { ok: false, pertesFermees24h, risqueOuvertRobot, totalAvecNouveau,
      texte: `refus plafond journalier : ${base} > ${PERTE_MAX_24H_USD} USD, nouveau trade robot non ouvert, capital protégé` };
  }
  return { ok: true, pertesFermees24h, risqueOuvertRobot, totalAvecNouveau,
    texte: `${base} <= ${PERTE_MAX_24H_USD} USD, plafond journalier respecté avec positions ouvertes comptées` };
}

// Ligne de journal complète d'une fermeture, depuis la mémoire du
// signal. Rien d'inventé : un champ absent est dit absent.
export function ligneJournalFermeture(signal) {
  const champ = (v, decimales = null) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return "absent";
    return decimales == null ? String(n) : n.toFixed(decimales);
  };
  const commentaire = String(signal?.commentaire_ia || "");
  const agent = commentaire.match(/AGENT_DECLENCHEUR=([^|]+)/)?.[1]?.trim()
    || (estManuel(signal) ? "manuel Ariirai" : "agent non nommé dans le signal");
  const score = commentaire.match(/SCORE_PCT=(\d+)/)?.[1];
  const heureFermeture = signal?.closed_at
    ? new Date(signal.closed_at).toLocaleString("fr-FR", { timeZone: "Pacific/Tahiti" })
    : "absente";
  const heureOuverture = signal?.cree_le
    ? new Date(signal.cree_le).toLocaleString("fr-FR", { timeZone: "Pacific/Tahiti" })
    : "absente";
  const pnl = Number(signal?.pnl);
  const raison = Number.isFinite(pnl)
    ? (pnl > 0 ? "fermeture en gain (objectif ou sortie favorable, détail MT5 dans le journal exécuteur)"
      : pnl < 0 ? "fermeture en perte (stop ou sortie défavorable, détail MT5 dans le journal exécuteur)"
      : "fermeture à zéro")
    : "raison absente de la mémoire";
  return `JOURNAL FERMETURE ${signal?.symbol || "symbole absent"} ${signal?.type_signal || "sens absent"} signal ${signal?.id ?? "absent"} | stratégie ${signal?.strategy || "absente"} | agent ${agent} | score ${score ? `${score} %` : "absent"} | entrée ${champ(signal?.prix_entree)} | stop-loss ${champ(signal?.stop_loss)} | objectif ${champ(signal?.take_profit)} | sortie ${champ(signal?.prix_sortie)} | pnl ${Number.isFinite(pnl) ? `${pnl.toFixed(2)} USD` : "absent"} | ouvert ${heureOuverture} Tahiti | fermé ${heureFermeture} Tahiti | raison : ${raison}`;
}
