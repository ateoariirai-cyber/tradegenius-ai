// Auto-correction encadrée du robot (demandée par Ariirai le
// 2026-12-29) : le robot se rend compte de son erreur et corrige,
// pour ne pas repasser le même motif trop facilement.
//
// Règles, signaux robot uniquement (le manuel n'est jamais bloqué
// ni compté) :
// - Motif = symbole + stratégie + sens + session (heure de création
//   en heure de Polynésie : Londres 22h–4h30, New York 4h30–11h,
//   hors sessions 11h–22h, comme le bilan discipline).
// - Après un trade perdant fermé (pnl enregistré en base), le seuil
//   de score requis du même motif est relevé de +5 points pendant
//   24 h à partir de la fermeture. Deux pertes du même motif dans
//   les 24 h : +10. Plafond +15.
// - Jamais d'abaissement sous le seuil de base : un gain du motif
//   efface seulement la pénalité en cours, sans bonus.
// - Si le pnl ou l'heure de fermeture n'est pas enregistré, aucune
//   pénalité : aucun chiffre inventé.
// - L'arrêt après 2 pertes consécutives et la reprise score >= 80 %
//   (Risk Guardian) restent inchangés et prioritaires : cette
//   correction s'ajoute, elle ne remplace rien.

const DUREE_PENALITE_MS = 24 * 60 * 60 * 1000;
const POINTS_PAR_PERTE = 5;
const PLAFOND_POINTS = 15;

export function sessionTahitiDe(date) {
  const parts = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Pacific/Tahiti",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const minutes = get("hour") * 60 + get("minute");
  if (minutes >= 22 * 60 || minutes < 4 * 60 + 30) return "Londres (22h–4h30 Tahiti)";
  if (minutes >= 4 * 60 + 30 && minutes < 11 * 60) return "New York (4h30–11h Tahiti)";
  return "Hors sessions (11h–22h Tahiti)";
}

function pnlDe(s) {
  const v = s?.pnl ?? s?.resultat ?? s?.profit ?? null;
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function dateValide(valeur) {
  if (!valeur) return null;
  const d = new Date(valeur);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function cleMotif(symbol, strategy, sens, session) {
  return [symbol, strategy, sens, session].join("|");
}

// Calcule les pénalités actives à partir des signaux lus en base
// (200 derniers par symbole, comme la mémoire et le bilan).
// Retourne une Map clé motif -> pénalité.
export function calculerPenalites(signaux, maintenant = new Date()) {
  const parMotif = new Map();
  const fermes = (signaux || [])
    .map((s) => ({ s, pnl: pnlDe(s), fermeLe: dateValide(s?.closed_at) }))
    .filter((t) =>
      t.pnl != null &&
      t.fermeLe &&
      t.s.strategy &&
      t.s.strategy !== "MANUAL" &&
      (t.s.type_signal === "BUY" || t.s.type_signal === "SELL")
    )
    .sort((a, b) => a.fermeLe - b.fermeLe);

  for (const t of fermes) {
    const creeLe = dateValide(t.s.cree_le || t.s.created_at);
    if (!creeLe) continue;
    const session = sessionTahitiDe(creeLe);
    const cle = cleMotif(t.s.symbol, t.s.strategy, t.s.type_signal, session);
    if (t.pnl > 0) {
      // Un gain du motif efface la pénalité en cours, sans bonus :
      // on repart de zéro, jamais sous le seuil de base.
      parMotif.delete(cle);
      continue;
    }
    if (t.pnl === 0) continue;
    const actuel = parMotif.get(cle) || {
      cle,
      symbol: t.s.symbol,
      strategy: t.s.strategy,
      sens: t.s.type_signal,
      session,
      pertes: [],
    };
    actuel.pertes.push({ pnl: t.pnl, fermeLe: t.fermeLe });
    parMotif.set(cle, actuel);
  }

  const actives = new Map();
  for (const [cle, motif] of parMotif) {
    const recentes = motif.pertes.filter(
      (p) => maintenant - p.fermeLe < DUREE_PENALITE_MS && p.fermeLe <= maintenant
    );
    if (!recentes.length) continue;
    const derniere = recentes[recentes.length - 1];
    actives.set(cle, {
      ...motif,
      pertes: recentes,
      points: Math.min(PLAFOND_POINTS, POINTS_PAR_PERTE * recentes.length),
      origine: derniere,
      fin: new Date(derniere.fermeLe.getTime() + DUREE_PENALITE_MS),
    });
  }
  return actives;
}

// Pénalité applicable à un signal robot en cours de décision.
// La session du motif est celle de l'heure actuelle (création du
// signal), en heure de Polynésie.
export function penalitePourSignal(signaux, { symbol, strategy, sens }, maintenant = new Date()) {
  const session = sessionTahitiDe(maintenant);
  const cle = cleMotif(symbol, strategy, sens, session);
  return calculerPenalites(signaux, maintenant).get(cle) || null;
}

export function heureTahitiTexte(date) {
  return date.toLocaleString("fr-FR", {
    timeZone: "Pacific/Tahiti",
    day: "2-digit", month: "2-digit",
    hour: "2-digit", minute: "2-digit",
  }) + " (Tahiti)";
}

export function textePenalite(penalite) {
  return `auto-correction : motif ${penalite.symbol} ${penalite.sens} ${penalite.strategy}, session ${penalite.session}, seuil relevé de +${penalite.points} points après ${penalite.pertes.length} perte(s) du même motif (dernière : ${penalite.origine.pnl.toFixed(2)} $ fermée le ${heureTahitiTexte(penalite.origine.fermeLe)}), pénalité jusqu'au ${heureTahitiTexte(penalite.fin)}`;
}
