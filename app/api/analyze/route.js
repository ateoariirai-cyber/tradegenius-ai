// app/api/analyze/route.js
import { NextResponse } from 'next/server';

export async function POST(req) {
  try {
    const { agentId, marketData } = await req.json();

    // On simule une analyse locale basique sans appeler Groq
    let analysis = "";
    const trend = marketData.indicators?.trend || 'RANGE';
    const rsi = marketData.indicators?.rsi14 || 50;

    if (agentId === 'market_intel') {
      analysis = `Le marché du ${marketData.symbol} est en tendance ${trend}. Le RSI est à ${rsi}. La volatilité semble modérée.`;
    } else if (agentId === 'tech_analyst') {
      analysis = `Analyse technique : Tendance ${trend}, RSI à ${rsi}. Les indicateurs suggèrent une prudence.`;
    } else {
      analysis = `Analyse locale : ${marketData.symbol} à ${marketData.price}.`;
    }

    // On renvoie la réponse sans appeler Groq
    return NextResponse.json({ analysis: analysis });

  } catch (error) {
    console.error("Erreur API:", error);
    return NextResponse.json({ analysis: `❌ Erreur Serveur : ${error.message}` });
  }
}
