"use client";

import React, { useEffect, useRef } from "react";
import { createChart } from "lightweight-charts";
import { supabase } from "../../lib/supabase";

export default function RealTimeChart({ symbol = "XAUUSD", timeframe = "1m", height = 300 }) {
  const chartRef = useRef(null);

  useEffect(() => {
    if (!chartRef.current) return;

    const chart = createChart(chartRef.current, {
      width: chartRef.current.clientWidth,
      height,
      layout: {
        background: { color: "rgba(3, 12, 28, 1)" },
        textColor: "#9fc3e0",
      },
      grid: {
        vertLines: { color: "rgba(94, 231, 255, 0.08)" },
        horzLines: { color: "rgba(94, 231, 255, 0.08)" },
      },
      timeScale: { borderColor: "rgba(94, 231, 255, 0.2)" },
    });

    const candlestickSeries = chart.addCandlestickSeries({
      upColor: "#00e6a8",
      downColor: "#ff5f6d",
      borderUpColor: "#00e6a8",
      borderDownColor: "#ff5f6d",
      wickUpColor: "#00e6a8",
      wickDownColor: "#ff5f6d",
    });

    let premierChargement = true;
    const chargerBougies = async () => {
      // Séparation Or / BTC : le graphique BTC lit Binance, la même
      // source que le moteur BTC (avant, il cherchait des bougies BTC
      // dans xm_candles et pouvait rester vide). L'Or reste sur XM.
      if (symbol === "BTCUSD") {
        try {
          const res = await fetch(
            `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${timeframe}&limit=200`
          );
          if (!res.ok) return;
          const klines = await res.json();
          const parTemps = new Map();
          for (const k of klines) {
            const time = Math.floor(Number(k[0]) / 1000);
            if (!Number.isFinite(time) || parTemps.has(time)) continue;
            parTemps.set(time, {
              time,
              open: Number(k[1]),
              high: Number(k[2]),
              low: Number(k[3]),
              close: Number(k[4]),
            });
          }
          const candles = [...parTemps.values()].sort((a, b) => a.time - b.time);
          if (candles.length > 0) {
            candlestickSeries.setData(candles);
            if (premierChargement) {
              chart.timeScale().fitContent();
              premierChargement = false;
            }
          }
        } catch (_) {}
        return;
      }

      // Les 200 bougies les plus récentes : ordre décroissant + limit,
      // puis on remet en ordre croissant pour le graphique.
      // Ignorer les bougies datées dans le futur (ancien pont à
      // l'heure serveur XM), sinon le graphique se termine 2 h
      // dans le futur avec des bougies périmées.
      const limiteFuture = new Date(Date.now() + 60000).toISOString();
      const { data } = await supabase
        .from("xm_candles")
        .select("time,open,high,low,close,volume")
        .eq("symbol", symbol)
        .eq("timeframe", timeframe)
        .lte("time", limiteFuture)
        .order("time", { ascending: false })
        .limit(200);

      if (data && data.length > 0) {
        // lightweight-charts exige des temps strictement croissants :
        // on dédoublonne par timestamp, puis on trie en croissant.
        const parTemps = new Map();
        for (const c of data) {
          const time = Math.floor(new Date(c.time).getTime() / 1000);
          if (!Number.isFinite(time) || parTemps.has(time)) continue;
          parTemps.set(time, {
            time,
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close),
          });
        }
        const candles = [...parTemps.values()].sort((a, b) => a.time - b.time);
        candlestickSeries.setData(candles);
        chart.timeScale().fitContent();
      }
    };

    chargerBougies();

    // BTC : pas de canal Supabase, on rafraîchit les bougies Binance
    // toutes les 10 secondes. Or : temps réel via xm_candles.
    if (symbol === "BTCUSD") {
      const iv = setInterval(chargerBougies, 10000);
      return () => {
        clearInterval(iv);
        chart.remove();
      };
    }

    const channel = supabase
      .channel(`xm_candles_chart_${symbol}_${timeframe}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "xm_candles", filter: `symbol=eq.${symbol}` },
        (payload) => {
          const c = payload.new;
          if (c.timeframe !== timeframe) return;
          // Bougie du futur (ancien pont) : ne pas la dessiner.
          if (new Date(c.time).getTime() > Date.now() + 60000) return;
          candlestickSeries.update({
            time: Math.floor(new Date(c.time).getTime() / 1000),
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close),
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      chart.remove();
    };
  }, [symbol, timeframe, height]);

  return <div ref={chartRef} style={{ width: "100%", height }} />;
}
