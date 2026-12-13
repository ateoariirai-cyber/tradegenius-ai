// app/api/analyze/route.js
import { NextResponse } from 'next/server';

export async function POST(req) {
  try {
    const { agentId, marketData } = await req.json();
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
      return NextResponse.json({ analysis: "❌ Erreur : Clé API Groq manquante sur Vercel." });
    }

    // Résumé ultra-léger (juste les chiffres clés)
    const marketSummary = {
      symbol: marketData.symbol,
      price: marketData.price,
      trend: marketData.indicators?.trend,
      rsi: marketData.indicators?.rsi14,
      atr: marketData.indicators?.atr14,
    };

    let prompt = "";
    if (agentId === 'market_intel') {
      prompt = `Tu es le Market Intelligence Agent. Analyse ce résumé : ${JSON.stringify(marketSummary)}. Rédige un rapport de 2 phrases max sur la tendance et la volatilité. Sois professionnel.`;
    } else if (agentId === 'tech_analyst') {
      prompt = `Tu es le Technical Analyst. Voici les indicateurs : ${JSON.stringify(marketSummary)}. Fais une analyse technique de 2 phrases max (RSI, tendance). Sois précis.`;
    } else {
      prompt = `Analyse ce résumé de marché : ${JSON.stringify(marketSummary)}.`;
    }

    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: "qwen/qwen3.8-27b",
        max_tokens: 100, // Réduit à 100 tokens max
        messages: [{ role: "user", content: prompt }]
      })
    });

    const data = await response.json();
    
    if (data.error) {
      return NextResponse.json({ analysis: `❌ Erreur Groq : ${data.error.message}` });
    }

    const aiText = data.choices?.[0]?.message?.content || "❌ Analyse vide (Réponse vide de l'IA).";

    return NextResponse.json({ analysis: aiText });

  } catch (error) {
    console.error("Erreur API:", error);
    return NextResponse.json({ analysis: `❌ Erreur Serveur : ${error.message}` });
  }
}
