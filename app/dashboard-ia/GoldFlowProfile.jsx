"use client";

import React, { useState, useEffect, useCallback } from "react";
import { supabase } from "../../lib/supabase";
import { analyserOrderFlowProfile } from "../../lib/orderflow-profile";

export default function GoldFlowProfile({ symbol = "XAUUSD" }) {
  const [candles, setCandles] = useState([]);

  const charger = useCallback(async () => {
    // Ignorer les bougies datées dans le futur (ancien pont à
    // l'heure serveur XM) : sinon le panneau analyse le passé
    // décalé au lieu des bougies réelles du pont corrigé.
    const limiteFuture = new Date(Date.now() + 60000).toISOString();
    const { data } = await supabase
      .from("xm_candles")
      .select("time,open,high,low,close,volume")
      .eq("symbol", symbol)
      .eq("timeframe", "5m")
      .lte("time", limiteFuture)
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

  // Même analyse que celle prise en compte par le robot Or.
  const flux = analyserOrderFlowProfile(candles);
  const lastCvd = flux.ok ? flux.cvd : 0;
  const deltaNow = flux.ok ? flux.deltaRecent : 0;
  const poc = flux.ok ? flux.poc : null;
  const vaHigh = flux.ok ? flux.vaHigh : null;
  const vaLow = flux.ok ? flux.vaLow : null;


  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="dia-panel">
        <div className="dia-panel-title">Gold Flow — CVD / Delta estimé — XM (M5)</div>
        <div className="dia-subchart" style={{ padding: 10, fontSize: 12, color: "#9fc3e0" }}>
          <div>CVD cumulé estimé : <strong style={{ color: lastCvd >= 0 ? "#00e6a8" : "#ff4d6d" }}>{lastCvd.toFixed(0)}</strong></div>
          <div>Delta récent (12 bougies) : <strong style={{ color: deltaNow >= 0 ? "#00e6a8" : "#ff4d6d" }}>{deltaNow.toFixed(0)}</strong></div>
          <div>Bougies analysées : <strong>{candles.length}</strong></div>
        </div>
      </div>

      <div className="dia-panel">
        <div className="dia-panel-title">Volume Profile estimé — XM — POC / Value Area</div>
        <div className="dia-subchart" style={{ padding: 10, fontSize: 12, color: "#9fc3e0" }}>
          <div>POC : <strong style={{ color: "#5ee7ff" }}>{poc ?? "—"}</strong></div>
          <div>Value Area : <strong style={{ color: "#5ee7ff" }}>{vaLow ?? "—"} → {vaHigh ?? "—"}</strong></div>
          <div>Biais de flux : <strong>{flux.ok ? `${flux.biais}/100 (${flux.sens})` : "—"}</strong></div>
          <div>Divergence : <strong>{flux.ok ? flux.divergence : "—"}</strong></div>
          <div>Position du prix : <strong>{flux.ok ? flux.positionVA : "—"}</strong></div>
        </div>
      </div>
    </div>
  );
}
