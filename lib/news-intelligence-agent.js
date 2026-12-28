// =====================================================================
// TRADEGENIUS AI - AGENT NEWS INTELLIGENCE (Or) / NEWS BTC
// Rôle : bloquer les trades autour des annonces majeures.
//
// Calendrier branché le 28 décembre 2026 (décision d'Ariirai) :
// source gratuite Forex Factory via la route serveur du site
// (/api/calendrier-economique), qui ne garde que les annonces USD
// à fort impact (High). Le flux public n'a pas de CORS, d'où la
// route serveur avec cache de 30 minutes.
//
// Règle convenue : fenêtre NO_TRADE de 30 minutes avant à
// 30 minutes après chaque annonce USD High, pour l'Or ET le BTC.
// Le rapport affiche la prochaine annonce importante avec son
// heure en Polynésie (Pacific/Tahiti).
//
// Panne de la source : l'agent le dit honnêtement (« calendrier
// indisponible ») et ne bloque pas le robot en permanence : pas de
// blocage aveugle, mais un avertissement visible dans le rapport,
// et nouvel essai automatique après quelques minutes.
// =====================================================================

const FENETRE_MS = 30 * 60 * 1000; // 30 min avant / après l'annonce
const CACHE_OK_MS = 30 * 60 * 1000; // calendrier relu toutes les 30 min
const CACHE_ECHEC_MS = 5 * 60 * 1000; // en cas de panne, réessai après 5 min

// Cache partagé par les deux robots (même module dans le navigateur) :
// un seul appel réseau, même avec des cycles toutes les 10 secondes.
let cache = { evenements: null, expireA: 0, erreur: null };
let appelEnCours = null;

async function chargerCalendrier() {
  const maintenant = Date.now();
  if (maintenant < cache.expireA) return cache;
  if (appelEnCours) return appelEnCours;
  appelEnCours = (async () => {
    try {
      const res = await fetch("/api/calendrier-economique");
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !Array.isArray(data.evenements)) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      cache = {
        evenements: data.evenements
          .map((e) => ({ title: e.title, heureMs: Date.parse(e.date) }))
          .filter((e) => Number.isFinite(e.heureMs))
          .sort((a, b) => a.heureMs - b.heureMs),
        expireA: Date.now() + CACHE_OK_MS,
        erreur: null,
      };
    } catch (err) {
      // Panne : on garde l'ancien calendrier s'il existe encore
      // (mieux vaut une annonce connue qu'un trou), sinon on
      // déclarera le calendrier indisponible. Réessai dans 5 min.
      cache = {
        evenements: cache.evenements,
        expireA: Date.now() + CACHE_ECHEC_MS,
        erreur: err?.message || "source injoignable",
      };
    } finally {
      appelEnCours = null;
    }
    return cache;
  })();
  return appelEnCours;
}

// Heure lisible en Polynésie, comme Ariirai l'a demandé pour tous
// les horaires du robot.
function heureTahiti(ms) {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Pacific/Tahiti",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

export async function checkNews() {
  const { evenements, erreur } = await chargerCalendrier();
  const maintenant = Date.now();

  if (!evenements) {
    return {
      blocked: false,
      calendarConnected: false,
      reason: `⚠️ Calendrier économique indisponible (${erreur || "source injoignable"}) : annonces non vérifiées, prudence. Nouvel essai automatique dans quelques minutes.`,
    };
  }

  // Fenêtre bloquée : une annonce USD High dans les 30 min avant/après.
  const enCours = evenements.find(
    (e) => maintenant >= e.heureMs - FENETRE_MS && maintenant <= e.heureMs + FENETRE_MS
  );
  if (enCours) {
    const reprise = heureTahiti(enCours.heureMs + FENETRE_MS);
    return {
      blocked: true,
      calendarConnected: true,
      reason: `⛔ Fenêtre d'annonce USD à fort impact : « ${enCours.title} » à ${heureTahiti(enCours.heureMs)} (heure de Polynésie). NO_TRADE 30 min avant/après, reprise après ${reprise}.`,
      nextEvent: enCours,
    };
  }

  const prochaine = evenements.find((e) => e.heureMs - FENETRE_MS > maintenant);
  if (prochaine) {
    return {
      blocked: false,
      calendarConnected: true,
      reason: `Calendrier Forex Factory branché : aucune annonce USD à fort impact dans la fenêtre. Prochaine : « ${prochaine.title} » ${heureTahiti(prochaine.heureMs)} (heure de Polynésie), blocage 30 min avant/après.${erreur ? ` ⚠️ Dernière relecture en échec (${erreur}), calendrier précédent conservé.` : ""}`,
      nextEvent: prochaine,
    };
  }

  return {
    blocked: false,
    calendarConnected: true,
    reason: `Calendrier Forex Factory branché : aucune autre annonce USD à fort impact cette semaine.${erreur ? ` ⚠️ Dernière relecture en échec (${erreur}), calendrier précédent conservé.` : ""}`,
    nextEvent: null,
  };
}
