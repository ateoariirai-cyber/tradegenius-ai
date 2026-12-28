// =====================================================================
// TRADEGENIUS AI - CALENDRIER ÉCONOMIQUE (route serveur)
//
// Source gratuite, sans clé : le flux JSON hebdomadaire public de
// Forex Factory (faireconomy.media). Il n'envoie pas d'en-tête CORS,
// donc le navigateur ne peut pas le lire directement : cette route
// serveur le récupère, ne garde que les annonces USD à fort impact
// (High) et le sert au dashboard.
//
// Cache : Next.js met la réponse du flux en cache 30 minutes, donc
// le site n'appelle la source qu'environ deux fois par heure, même
// si les cycles des robots tournent toutes les 10 secondes.
//
// Panne : si le flux est injoignable ou illisible, la route répond
// honnêtement { ok: false } au lieu d'inventer des annonces. C'est
// l'agent News qui décide alors de l'affichage (avertissement
// visible, pas de blocage aveugle du robot).
// =====================================================================

import { NextResponse } from "next/server";

const SOURCE_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";

export async function GET() {
  try {
    const res = await fetch(SOURCE_URL, {
      // Cache serveur 30 minutes (le calendrier bouge rarement).
      next: { revalidate: 1800 },
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Source calendrier : HTTP ${res.status}`);
    const brut = await res.json();
    if (!Array.isArray(brut)) throw new Error("Source calendrier : format inattendu");

    // Annonces USD à fort impact seulement, dates valides, triées.
    const evenements = brut
      .filter((e) => e && e.country === "USD" && e.impact === "High" && e.title && e.date)
      .map((e) => ({ title: String(e.title), date: String(e.date) }))
      .filter((e) => Number.isFinite(Date.parse(e.date)))
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

    return NextResponse.json(
      {
        ok: true,
        source: "Forex Factory (flux public hebdomadaire)",
        evenements,
      },
      { headers: { "Cache-Control": "public, max-age=900, s-maxage=1800" } }
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Calendrier économique indisponible" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
