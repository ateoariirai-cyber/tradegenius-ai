"use client";

import React, { useState, useEffect, useCallback } from "react";
import { supabase } from "../../lib/supabase";

export default function GoldFlowProfile({ symbol = "XAUUSD" }) {
  const [candles, setCandles] = useState([]);

  const charger = useCallback(async () => {
    const { data } = await supabase
      .from("xm_candles")
      .select("time,open,high,low,close,volume")
      .eq("symbol", symbol)
      .eq("timeframe", "5m")
      .order("time", { ascending: false })
      .limit(100);
    if (data) setCandles(data.reverse());
  }, [symbol]);

  useEffect(() => {
    charger();
    const ch = supabase
      .channel(`gold_flow_${symbol}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "xm_candles", filter: `symbol=eq.${symbol}` },
        () => charger()
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [charger, symbol]);

  // Calcul CVD (delta cumulé) à partir des bougies
  let cvd = 0;
  const cvdSeries = [];
  for (const c of candles) {
    const delta = Number(c.close) >= Number(c.open) ? Number(c.volume) : -Number(c.volume);
    cvd += delta;
    cvdSeries.push({ time: c.time, cvd });
  }

  // Calcul Volume Profile (POC + Value Area)
  const profile = {};
  for (const c of candles) {
    const mid = (Number(c.high) + Number(c.low)) / 2;
    const bin = Math.round(mid);
    profile[bin] = (profile[bin] || 0) + Number(c.volume);
  }
  const sortedBins = Object.entries(profile).sort((a, b) => b[1] - a[1]);
  const poc = sortedBins[0] ? Number(sortedBins[0][0]) : null;
  const totalVol = Object.values(profile).reduce((a, b) => a + b, 0);
  let vaVol = 0;
  const vaBins = [];
  for (const [bin, vol] of sortedBins) {
    vaVol += vol;
    vaBins.push(Number(bin));
    if (vaVol >= totalVol * 0.7) break;
  }
  const vaHigh = vaBins.length ? Math.max(...vaBins) : null;
  const vaLow = vaBins.length ? Math.min(...vaBins) : null;

  const lastCvd = cvdSeries[cvdSeries.length - 1]?.cvd ?? 0;
  const prevCvd = cvdSeries[cvdSeries.length - 2]?.cvd ?? 0;
  const deltaNow = lastCvd - prevCvd;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="dia-panel">
        <div className="dia-panel-title">Gold Flow — CVD / Delta (M5)</div>
        <div className="dia-subchart" style={{ padding: 10, fontSize: 12, color: "#9fc3e0" }}>
          <div>CVD cumulé : <strong style={{ color: lastCvd >= 0 ? "#00e6a8" : "#ff4d6d" }}>{lastCvd.toFixed(0)}</strong></div>
          <div>Delta dernière bougie : <strong style={{ color: deltaNow >= 0 ? "#00e6a8" : "#ff4d6d" }}>{deltaNow.toFixed(0)}</strong></div>
          <div>Bougies analysées : <strong>{candles.length}</strong></div>
        </div>
      </div>

      <div className="dia-panel">
        <div className="dia-panel-title">Volume Profile — POC / Value Area</div>
        <div className="dia-subchart" style={{ padding: 10, fontSize: 12, color: "#9fc3e0" }}>
          <div>POC : <strong style={{ color: "#5ee7ff" }}>{poc ?? "—"}</strong></div>
          <div>Value Area : <strong style={{ color: "#5ee7ff" }}>{vaLow ?? "—"} → {vaHigh ?? "—"}</strong></div>
          <div>Volume total : <strong>{totalVol.toFixed(0)}</strong></div>
        </div>
      </div>
    </div>
  );
}
