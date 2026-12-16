// =====================================================================
// TRADEGENIUS AI - BREAKOUT VALIDATION SYSTEM (BVS) v1.0 (port JavaScript du moteur Python testé)
// Mode CONFIRMATION - contexte M15, validation M5, déclenchement M1 - bougies FERMÉES uniquement.
// Ne passe JAMAIS d'ordre. Données absentes (CVD, carnet, absorption) : "indisponibles", jamais inventées.
// =====================================================================
export const BVS_VERSION = "1.0.0";
export const BVS_CONFIG = {
  swingK: 3, levelLookbackM15: 96, attemptWindowM5: 36,
  breakAtr: 0.10, sweepAtr: 0.05, retestTolAtr: 0.15, retestFailAtr: 0.25, retestExtensionAtr: 0.5,
  bodyRatio: 0.5, volSma: 20, impulseAtr: 1.2,
  wBreak: { close: 20, body: 10, volume: 15, cvd: 15, retest: 20, structure: 10, orderbook: 10 },
  wRej: { sweep: 20, reintegration: 25, absorption: 15, cvdDiv: 15, impulse: 15, micro: 10 },
  unavailableBreak: ["cvd", "orderbook"], unavailableRej: ["absorption", "cvdDiv"],
  thrConfirm: 75, thrReject: 75, thrRejectMaxForConfirm: 50, maxSpreadAtr: 0.20, maxAgeBars: 2,
};

// ---------- conversion : bougies {time, open, high, low, close, volume} -> tableaux ----------
export function toBars(candles) {
  const b = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const k of candles || []) {
    let t = typeof k.time === "number" ? (k.time > 1e12 ? k.time / 1000 : k.time) : Date.parse(k.time) / 1000;
    b.t.push(t); b.o.push(parseFloat(k.open)); b.h.push(parseFloat(k.high));
    b.l.push(parseFloat(k.low)); b.c.push(parseFloat(k.close)); b.v.push(parseFloat(k.volume));
  }
  return b;
}
const mirror = (b) => ({ t: b.t, o: b.o.map((x) => -x), h: b.l.map((x) => -x), l: b.h.map((x) => -x), c: b.c.map((x) => -x), v: b.v });
const maxOf = (a, from, to) => { let m = -Infinity; for (let i = from; i < to; i++) if (a[i] > m) m = a[i]; return m; };
const minOf = (a, from, to) => { let m = Infinity; for (let i = from; i < to; i++) if (a[i] < m) m = a[i]; return m; };
const meanOf = (a, from, to) => { let s = 0; for (let i = from; i < to; i++) s += a[i]; return s / (to - from); };

export function atr14(b, n = 14) {
  const tr = [];
  for (let i = 1; i < b.t.length; i++)
    tr.push(Math.max(b.h[i] - b.l[i], Math.abs(b.h[i] - b.c[i - 1]), Math.abs(b.l[i] - b.c[i - 1])));
  return tr.length >= n ? meanOf(tr, tr.length - n, tr.length) : NaN;
}
function emaLast(x, n) {
  const a = 2 / (n + 1); let e = x[0];
  for (let i = 1; i < x.length; i++) e = a * x[i] + (1 - a) * e;
  return e;
}
function context(m15) {
  const c = m15.c, e20 = emaLast(c, 20), e50 = emaLast(c, 50), last = c[c.length - 1];
  if (e20 > e50 && last > e50) return "BULLISH";
  if (e20 < e50 && last < e50) return "BEARISH";
  return "RANGE";
}

function checkData(b, name, tfSec, nowSec, minLen, cfg) {
  if (!b || !b.t || b.t.length < minLen) return `${name} : pas assez de bougies`;
  for (const f of ["o", "h", "l", "c"]) for (const x of b[f]) if (!Number.isFinite(x) || x <= 0) return `${name} : prix invalides`;
  for (let i = 0; i < b.t.length; i++) if (b.h[i] < b.l[i]) return `${name} : bougies incohérentes`;
  let vs = 0;
  for (const x of b.v) { if (!Number.isFinite(x)) return `${name} : volume absent`; vs += x; }
  if (vs <= 0) return `${name} : volume absent`;
  for (let i = 1; i < b.t.length; i++) if (!(b.t[i] > b.t[i - 1])) return `${name} : horodatages désordonnés`;
  const age = nowSec - (b.t[b.t.length - 1] + tfSec);
  if (age < -5) return `${name} : bougie du futur`;
  if (age > cfg.maxAgeBars * tfSec) return `${name} : données périmées (marché fermé ?)`;
  return null;
}

// ---------- détection ----------
function resistanceLevels(m15, atr5, cfg) {
  const k = cfg.swingK, n = m15.t.length, h = m15.h, levels = [];
  for (let i = Math.max(k, n - cfg.levelLookbackM15); i < n - k; i++) {
    if (h[i] > maxOf(h, i - k, i) && h[i] >= maxOf(h, i + 1, i + k + 1))
      levels.push({ price: h[i], tConf: m15.t[i + k] + 900 });
  }
  levels.sort((a, b) => b.tConf - a.tConf);                       // garde le plus récent en cas de doublon
  const kept = [];
  for (const lv of levels) if (kept.every((o) => Math.abs(lv.price - o.price) > 0.3 * atr5)) kept.push(lv);
  return kept;
}
function findCandidate(m15, m5, atr5, cfg) {
  let best = null; const thr = cfg.breakAtr * atr5;
  for (const lv of resistanceLevels(m15, atr5, cfg)) {
    let a = -1;
    for (let j = 0; j < m5.t.length; j++) if (m5.t[j] >= lv.tConf && m5.h[j] >= lv.price + thr) { a = j; break; }
    if (a < 0 || a < m5.t.length - cfg.attemptWindowM5) continue;
    if (best === null || a > best.a) best = { level: lv.price, a };
  }
  return best;
}
function scoreOf(flags, weights, unavailable) {
  let raw = 0, avail = 0;
  for (const [k, w] of Object.entries(weights)) {
    if (flags[k] === true) raw += w;
    if (!unavailable.includes(k)) avail += w;
  }
  return { raw, available: avail, score: Math.round((1000 * raw) / avail) / 10 };
}

function evaluateCandidate(m5, m1, cand, atr5, ctx, cfg) {
  const L = cand.level, a = cand.a, n5 = m5.t.length, thr = cfg.breakAtr * atr5;
  const cl = m5.c, op = m5.o, hi = m5.h, lo = m5.l, vo = m5.v;
  let b = null;
  for (let j = a; j < n5; j++) if (cl[j] >= L + thr) { b = j; break; }

  let retestOk = false, retestFailed = false;
  if (b !== null) {
    const t0 = m5.t[b] + 300;
    let s = -1;
    for (let i = 0; i < m1.t.length; i++) if (m1.t[i] >= t0) { s = i; break; }
    if (s >= 0) {
      const c1 = m1.c.slice(s), l1 = m1.l.slice(s), h1 = m1.h.slice(s);
      retestFailed = c1.some((x) => x < L - cfg.retestFailAtr * atr5);
      const ext = h1.findIndex((x) => x >= L + cfg.retestExtensionAtr * atr5);   // le prix s'éloigne d'abord du niveau
      if (ext >= 0 && !retestFailed) {
        let touch = -1;
        for (let i = ext + 1; i < c1.length; i++)
          if (l1[i] <= L + cfg.retestTolAtr * atr5 && c1[i] >= L) { touch = i; break; }   // puis revient tester le niveau
        if (touch >= 0) {
          for (let i = touch + 1; i < c1.length; i++) if (c1[i] > h1[touch]) { retestOk = true; break; }  // et repart
        }
      }
    }
  }

  const last = n5 - 1;
  const ok = {};
  ok.close = b !== null && cl[last] > L;
  ok.body = b !== null && hi[b] > lo[b] && cl[b] > op[b] && Math.abs(cl[b] - op[b]) / (hi[b] - lo[b]) > cfg.bodyRatio;
  ok.volume = b !== null && b >= cfg.volSma && vo[b] > meanOf(vo, b - cfg.volSma, b);
  ok.retest = retestOk;
  ok.structure = ctx === "BULLISH" && cl[last] > L;
  ok.cvd = null; ok.orderbook = null;                             // indisponibles

  const rej = {};
  rej.sweep = false;
  for (let j = a; j < n5; j++) if (hi[j] >= L + cfg.sweepAtr * atr5 && cl[j] < L) { rej.sweep = true; break; }
  rej.reintegration = n5 - 2 >= a && cl[last] < L && cl[last - 1] < L;
  rej.impulse = false;
  for (let j = a + 1; j < n5; j++) if (cl[j] < op[j] && hi[j] - lo[j] >= cfg.impulseAtr * atr5) { rej.impulse = true; break; }
  rej.micro = false;
  for (let i = 0; i < m1.t.length; i++) {
    if (m1.t[i] < m5.t[a]) continue;
    if (i >= 5 && m1.c[i] < minOf(m1.l, i - 5, i) && m1.c[i] < L) { rej.micro = true; break; }
  }
  rej.absorption = null; rej.cvdDiv = null;                       // indisponibles

  const br = scoreOf(ok, cfg.wBreak, cfg.unavailableBreak), rr = scoreOf(rej, cfg.wRej, cfg.unavailableRej);
  return { level: L, a, b, ok, rej, retestFailed, breakout: br, rejection: rr };
}

// ---------- évaluation complète ----------
// bars = { m15, m5, m1 } en tableaux (voir toBars). spread = null si inconnu (vérifié ensuite sur le PC).
export function evaluateBVS(symbol, bars, spread, nowSec, cfg = BVS_CONFIG) {
  const out = {
    engine: "BVS", version: BVS_VERSION, symbol, mode: "confirmation",
    timeframes: { context: "M15", validation: "M5", trigger: "M1" },
    timestamp: new Date(nowSec * 1000).toISOString(),
    dataQuality: { ohlcv: "valid", volume: "exchange_volume", cvd: "unavailable", orderbook: "unavailable",
                   spread: spread == null ? "unavailable (vérifié sur le PC)" : "valid" },
  };
  const end = (decision, reason, extra = {}) => Object.assign(out, { decision, reason }, extra);
  const { m15, m5, m1 } = bars || {};
  for (const [name, b, tf] of [["M15", m15, 900], ["M5", m5, 300], ["M1", m1, 60]]) {
    const err = checkData(b, name, tf, nowSec, 60, cfg);
    if (err) { out.dataQuality.ohlcv = "invalid"; return end("DATA_INVALID", err); }
  }
  const atr5 = atr14(m5);
  if (!Number.isFinite(atr5) || atr5 <= 0 || (spread != null && (!Number.isFinite(spread) || spread < 0))) {
    out.dataQuality.ohlcv = "invalid"; return end("DATA_INVALID", "ATR ou spread invalide");
  }
  if (spread != null && spread / atr5 > cfg.maxSpreadAtr)
    return end("WAIT", `Spread trop élevé : ${Math.round((100 * spread) / atr5)}% de l'ATR M5 (max ${Math.round(100 * cfg.maxSpreadAtr)}%)`);

  const ctx = context(m15);
  const cands = [];
  const cb = findCandidate(m15, m5, atr5, cfg); if (cb) cands.push({ direction: "BUY", cand: cb, b: { m15, m5, m1 } });
  const s15 = mirror(m15), s5 = mirror(m5), s1 = mirror(m1);
  const cs = findCandidate(s15, s5, atr5, cfg); if (cs) cands.push({ direction: "SELL", cand: cs, b: { m15: s15, m5: s5, m1: s1 } });
  if (!cands.length) return end("WAIT", "Aucune cassure ou tentative de cassure récente sur un niveau M15", { marketContext: ctx });

  cands.sort((x, y) => y.cand.a - x.cand.a);
  if (cands.length === 2 && cands[0].cand.a === cands[1].cand.a)
    return end("CONFLICT", "Tentatives haussière et baissière simultanées", { marketContext: ctx });
  const { direction, cand, b } = cands[0];
  const ctxDir = context(b.m15);                                   // contexte vu dans le sens de la cassure
  const ev = evaluateCandidate(b.m5, b.m1, cand, atr5, ctxDir, cfg);
  const level = (direction === "BUY" ? 1 : -1) * ev.level;
  const bs = ev.breakout.score, rs = ev.rejection.score;
  const confirmation = { m15: ctxDir === "BULLISH", m5: !!ev.ok.close, m1: !!(ev.ok.retest && !ev.retestFailed), retest: !!ev.ok.retest };
  const common = {
    marketContext: ctx, candidateLevel: Number(level.toFixed(5)), direction,
    breakout: { direction, score: bs, raw: ev.breakout.raw, availableWeight: ev.breakout.available },
    rejection: { score: rs, raw: ev.rejection.raw, availableWeight: ev.rejection.available,
      liquiditySweep: ev.rej.sweep, reintegration: ev.rej.reintegration, absorption: null, cvdDivergence: null,
      oppositeImpulse: ev.rej.impulse, microBreak: ev.rej.micro },
    confirmation, criteria: ev.ok, confidence: "REDUCED (CVD et carnet indisponibles)",
  };
  if (bs >= cfg.thrConfirm && rs >= cfg.thrReject) return end("CONFLICT", "Scores de cassure et de rejet tous deux élevés", common);
  if (rs >= cfg.thrReject) return end("FALSE_BREAKOUT", "Faux breakout probable : balayage puis réintégration du niveau", common);
  if (bs >= cfg.thrConfirm && rs < cfg.thrRejectMaxForConfirm && confirmation.m15 && confirmation.m5 && confirmation.m1)
    return end("BREAKOUT_CONFIRMED", `Cassure ${direction} confirmée (M15, M5 et retest M1)`, common);
  const missing = ["m15", "m5", "m1"].filter((k) => !confirmation[k]);
  return end("WAIT", "Confirmation incomplète : " + (missing.length ? missing.join(", ") : "scores insuffisants"), common);
}

// Interface utilisée par le moteur d'agents : bougies {time, open, high, low, close, volume}
export function validateBreakout({ symbol, candlesM15, candlesM5, candlesM1, spread = null, nowMs = Date.now() }) {
  return evaluateBVS(symbol, { m15: toBars(candlesM15), m5: toBars(candlesM5), m1: toBars(candlesM1) }, spread, nowMs / 1000);
}
