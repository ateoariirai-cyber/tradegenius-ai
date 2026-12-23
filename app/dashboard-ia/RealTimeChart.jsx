"use client";

import React, { useEffect, useRef } from "react";
import { createChart } from "lightweight-charts";
import { supabase } from "../supabase";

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

    const chargerBougies = async () => {
      const { data } = await supabase
        .from("xm_candles")
        .select("time,open,high,low,close,volume")
        .eq("symbol", symbol)
        .eq("timeframe", timeframe)
        .order("time", { ascending: true })
        .limit(200);

      if (data && data.length > 0) {
        const candles = data.map((c) => ({
          time: Math.floor(new Date(c.time).getTime() / 1000),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }));
        candlestickSeries.setData(candles);
        chart.timeScale().fitContent();
      }
    };

    chargerBougies();

    const channel = supabase
      .channel(`xm_candles_chart_${symbol}_${timeframe}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "xm_candles", filter: `symbol=eq.${symbol}` },
        (payload) => {
          const c = payload.new;
          if (c.timeframe !== timeframe) return;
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
