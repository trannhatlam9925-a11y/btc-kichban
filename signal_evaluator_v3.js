/**
 * BTCUSDT Signal Evaluator & Brain Inference Engine V3.0
 *
 * 100% Parity Architecture:
 *  - Bot Core Indicators: exact port of `btc_sell_bot/indicators/core_indicators.py`,
 *    `positioning.py`, `footprint_vp.py`, and `btc_buy_bot/indicators/buy_indicators.py`.
 *  - ALL 14 SELL strategies (`SELL01..12`, `SGK`, `Q-Core`) + `timing_quality` + 7 Risk Flags.
 *  - ALL 23 BUY strategies (13 active `btc_buy_bot` sets: `M1`, `BUY01..09`, `INV_BUY07`,
 *    `INV_BUY09`, `INV_BUY11_12` + 10 inverted research sets: `INV_BUY01..06`, `INV_BUY08`,
 *    `INV_BUY10`, `INV_SGK_BUY`, `INV_QCORE_BUY`) + Anti-Late Guard + 5 Risk Flags.
 *  - ML Brain V3.0 Inference: exact port of `A4_Plus_Nonlinear_Interactions` (M15),
 *    `A5_GBDT_Depth2_AllFeatures` (H1 & H4), 5-Path Multinomial, and Binary Fast Dip/Rip/Both-Sweep.
 *  - Independent Conflict Analyzer: never forces Web forecast to match Bot alerts.
 */
(function (global) {
  'use strict';

  const TF_MS = { '1m': 60000, '15m': 900000, '1h': 3600000, '4h': 14400000 };

  const SELL_CFG = {
    thresholds: {
      bb_period: 20, bb_std: 2.0, atr_period: 14,
      rsi_overbought: 70.0, rsi_turn: 5.0, rsi_div: 5.0,
      bb_near_high: 0.85, bb_detach: 0.10,
      volume_high: 1.5, volume_low: 0.8,
      cvd_flat: 0.05, oi_drop: 0.01,
      sideways_atr: 1.5, peak_atr: 0.5,
      atr_pct_min: 0.012,
      sell05_prem_z50_min: 1.0,
      sell09_global_ls_z50_min: 1.5,
      sell10_rsi6_drop_min: 15.0,
      sell12_dist_poc_atr_min: 1.5,
    },
    timing_quality: {
      peak_lookback: 20, rsi_floor: 40.0, bb_floor: 0.50,
      dist_bb_lower_atr_min: 0.70, max_dist_peak_atr: 1.50, max_bars_from_peak: 5,
      confirmed_max_dist_peak_atr: 2.00, structure_lookback: 5, sell10_first_cross_only: true,
    },
    strategy_roles: {
      'Q-Core': 'TRIGGER', SELL05: 'TRIGGER', SELL06: 'TRIGGER', SELL08: 'TRIGGER', SELL02: 'TRIGGER',
      SELL01: 'EARLY_WATCH', SELL03: 'EARLY_WATCH', SELL04: 'EARLY_WATCH', SGK: 'EARLY_WATCH',
      SELL09: 'FILTER', SELL10: 'FILTER', SELL07: 'RESEARCH', SELL11: 'RESEARCH', SELL12: 'RESEARCH',
    },
    auto_alert_policy: {
      '4h': { allow_trigger_sell: true, trigger_whitelist: ['Q-Core', 'SELL05', 'SELL06', 'SELL07', 'SELL08', 'SELL02'], allow_early_watch: true, trigger_downgrade_to_watch: false },
      '1h': { allow_trigger_sell: true, trigger_whitelist: ['SELL05', 'SELL06', 'SELL07'], allow_early_watch: true, trigger_downgrade_to_watch: true },
      '15m': { allow_trigger_sell: false, trigger_whitelist: [], allow_early_watch: true, trigger_downgrade_to_watch: true },
    },
    funding_deep_neg: -0.03,
  };

  const BUY_CFG = {
    thresholds: {
      rsi_oversold: 30.0, rsi_overbought: 70.0, atr_pct_min: 0.012,
      early_max_dist_low20_atr: 2.5, early_max_bb: 0.75, early_max_rsi6: 75.0,
      confirm_max_dist_ma20_atr: 1.8, confirm_max_rsi6: 78.0,
      too_late_dist_low20_atr: 3.0, too_late_ma20_atr: 2.0, too_late_funding_z50: 1.5,
      // Inverted research thresholds (DEFAULT_TH)
      rsi_turn: 5.0, rsi_div: 5.0, bb_near_low: 0.15, bb_detach: 0.10,
      cvd_flat: 0.05, oi_drop: 0.01, sideways_atr: 1.5, peak_atr: 0.5,
    },
    m1: {
      sweep_lookback_bars: 8, sweep_close_pos_min: 0.30, sweep_bb_atr_tol: 0.25,
      bb_min: 0.05, bb_max: 0.48, rsi6_oversold: 30.0, rsi6_min_rise: 4.5,
      rsi6_max_cap: 45.0, rsi6_trap_overbought: 75.0, rsi6_trap_bars: 3,
      vol_dry_ratio_sweep: 0.85, spot_cvd_drop_vol_mult: 0.50,
    },
    risk_flags: {
      spot_delta3_deep_neg: -0.03, global_ls_z50_crowded_long: 1.2,
      funding_high_pct_8h: 0.03, vol_dry_ratio: 0.80,
    },
  };

  const isFin = (v) => typeof v === 'number' && Number.isFinite(v);
  const clip = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

  // =========================================================================
  // 1. EXACT BOT CORE INDICATORS (100% parity with core_indicators.py & buy_indicators.py)
  // =========================================================================
  function wilderExact(arr, n) {
    const out = new Array(arr.length).fill(NaN);
    const valid = [];
    for (let i = 0; i < arr.length; i++) {
      if (isFin(arr[i])) valid.push(i);
    }
    if (valid.length >= n) {
      const idx = valid[n - 1];
      let s = 0;
      for (let k = 0; k < n; k++) s += arr[valid[k]];
      out[idx] = s / n;
      for (let j = idx + 1; j < arr.length; j++) {
        out[j] = (out[j - 1] * (n - 1) + arr[j]) / n;
      }
    }
    return out;
  }

  function computeRsiExact(closes, period) {
    const n = closes.length;
    const pos = new Array(n).fill(NaN);
    const neg = new Array(n).fill(NaN);
    for (let i = 1; i < n; i++) {
      const d = closes[i] - closes[i - 1];
      if (isFin(d)) {
        pos[i] = d > 0 ? d : 0;
        neg[i] = d < 0 ? -d : 0;
      }
    }
    const up = wilderExact(pos, period);
    const dn = wilderExact(neg, period);
    const out = new Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (!isFin(up[i]) || !isFin(dn[i])) continue;
      if (up[i] === 0 && dn[i] === 0) out[i] = 50.0;
      else if (dn[i] === 0) out[i] = 100.0;
      else out[i] = 100.0 - 100.0 / (1.0 + up[i] / dn[i]);
    }
    return out;
  }

  function rollingMeanStrict(arr, w, minP) {
    const mp = minP == null ? w : minP;
    const out = new Array(arr.length).fill(NaN);
    for (let i = 0; i < arr.length; i++) {
      let s = 0, cnt = 0;
      const start = Math.max(0, i - w + 1);
      for (let j = start; j <= i; j++) {
        if (isFin(arr[j])) { s += arr[j]; cnt++; }
      }
      if (cnt >= mp) out[i] = s / cnt;
    }
    return out;
  }

  function rollingSumStrict(arr, w, minP) {
    const mp = minP == null ? w : minP;
    const out = new Array(arr.length).fill(NaN);
    for (let i = 0; i < arr.length; i++) {
      let s = 0, cnt = 0;
      const start = Math.max(0, i - w + 1);
      for (let j = start; j <= i; j++) {
        if (isFin(arr[j])) { s += arr[j]; cnt++; }
      }
      if (cnt >= mp) out[i] = s;
    }
    return out;
  }

  function rollingStdPop(arr, w, minP) {
    const mp = minP == null ? w : minP;
    const out = new Array(arr.length).fill(NaN);
    for (let i = 0; i < arr.length; i++) {
      let s = 0, cnt = 0;
      const start = Math.max(0, i - w + 1);
      for (let j = start; j <= i; j++) {
        if (isFin(arr[j])) { s += arr[j]; cnt++; }
      }
      if (cnt < mp) continue;
      const m = s / cnt;
      let v = 0;
      for (let j = start; j <= i; j++) {
        if (isFin(arr[j])) { const d = arr[j] - m; v += d * d; }
      }
      out[i] = Math.sqrt(v / cnt);
    }
    return out;
  }

  function rollingZscoreDdof0(arr, w = 50, minP = 20) {
    const mean = rollingMeanStrict(arr, w, minP);
    const sd = rollingStdPop(arr, w, minP);
    return arr.map((v, i) => {
      if (!isFin(v) || !isFin(mean[i]) || !isFin(sd[i])) return NaN;
      if (sd[i] > 0) return (v - mean[i]) / sd[i];
      return v === mean[i] ? 0.0 : NaN;
    });
  }

  function ewmSpan(arr, span) {
    const alpha = 2.0 / (span + 1.0);
    const out = new Array(arr.length).fill(NaN);
    let prev = NaN;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!isFin(v)) { out[i] = prev; continue; }
      prev = isFin(prev) ? (alpha * v + (1.0 - alpha) * prev) : v;
      out[i] = prev;
    }
    return out;
  }

  function mergeAsofBackward(targetTsArr, rightSorted, tsKey, valKey, toleranceMs) {
    const out = new Array(targetTsArr.length).fill(NaN);
    if (!rightSorted || !rightSorted.length) return out;
    let r = 0;
    const R = rightSorted.length;
    for (let i = 0; i < targetTsArr.length; i++) {
      const t = targetTsArr[i];
      while (r + 1 < R && rightSorted[r + 1][tsKey] <= t) r++;
      if (rightSorted[r][tsKey] <= t) {
        const diff = t - rightSorted[r][tsKey];
        if (toleranceMs == null || diff <= toleranceMs) {
          out[i] = rightSorted[r][valKey];
        }
      }
    }
    return out;
  }

  function computeVolumeProfileFrom1m(bars1m, endTsMs, rollingHours = 12, binUsd = 10.0, valueAreaPct = 0.70) {
    const empty = { vp_available: false, vp_poc: NaN, vp_vah: NaN, vp_val: NaN, vp_total_vol: 0, vp_bars: 0 };
    if (!bars1m || !bars1m.length || !isFin(endTsMs)) return empty;
    const startMs = endTsMs - rollingHours * 3600000;
    const bins = new Map();
    let totalVol = 0, used = 0;
    for (let i = 0; i < bars1m.length; i++) {
      const b = bars1m[i];
      if (b.t < startMs || b.t >= endTsMs) continue;
      if (!isFin(b.l) || !isFin(b.h) || !isFin(b.v) || b.v <= 0) continue;
      const bLo = Math.floor(b.l / binUsd);
      const bHi = Math.floor(b.h / binUsd);
      const nSteps = Math.max(1, bHi - bLo + 1);
      const share = b.v / nSteps;
      for (let k = bLo; k <= bHi; k++) {
        bins.set(k, (bins.get(k) || 0) + share);
      }
      totalVol += b.v;
      used++;
    }
    if (used < 30 || bins.size < 3 || totalVol <= 0) return empty;
    const binKeys = Array.from(bins.keys()).sort((a, b) => a - b);
    const vols = binKeys.map((k) => bins.get(k));
    let pocIdx = 0;
    for (let i = 1; i < vols.length; i++) {
      if (vols[i] > vols[pocIdx]) pocIdx = i;
    }
    let li = pocIdx, ri = pocIdx, acc = vols[pocIdx];
    const target = totalVol * valueAreaPct;
    while (acc < target && (li > 0 || ri < vols.length - 1)) {
      const lv = li > 0 ? vols[li - 1] : -1;
      const rv = ri < vols.length - 1 ? vols[ri + 1] : -1;
      if (rv > lv) { ri++; acc += vols[ri]; }
      else { li--; acc += vols[li]; }
    }
    return {
      vp_available: true,
      vp_poc: (binKeys[pocIdx] + 0.5) * binUsd,
      vp_val: binKeys[li] * binUsd,
      vp_vah: (binKeys[ri] + 1.0) * binUsd,
      vp_total_vol: totalVol,
      vp_bars: used,
    };
  }

  function computeRollingVpProxyFrom15mAtT(barsTf, bars15m, tf, tIdx, lookbackBars = 100, valueAreaPct = 0.70) {
    if (tf === '15m' || !bars15m || !bars15m.length) {
      return { vp_val: NaN, vp_poc: NaN, vp_vah: NaN, vp_status: tf === '15m' ? 'UNKNOWN_15M' : 'NO_DATA' };
    }
    const tfMs = TF_MS[tf];
    const subPerBar = Math.floor(tfMs / 900000);
    const winSub = lookbackBars * subPerBar;
    const closeTs = barsTf[tIdx].t + tfMs;
    const sorted15 = bars15m.slice().sort((a, b) => a.t - b.t);
    let hiI = 0;
    while (hiI < sorted15.length && sorted15[hiI].t < closeTs) hiI++;
    const loI = Math.max(0, hiI - winSub);
    if (hiI - loI < subPerBar * 20) {
      return { vp_val: NaN, vp_poc: NaN, vp_vah: NaN, vp_status: 'INSUFFICIENT_15M' };
    }
    let pMin = Infinity, pMax = -Infinity;
    for (let i = loI; i < hiI; i++) {
      const b = sorted15[i];
      if (isFin(b.l) && isFin(b.h) && isFin(b.v) && b.v >= 0) {
        if (b.l < pMin) pMin = b.l;
        if (b.h > pMax) pMax = b.h;
      }
    }
    if (!isFin(pMin) || !isFin(pMax) || pMax <= pMin) {
      return { vp_val: NaN, vp_poc: NaN, vp_vah: NaN, vp_status: 'INVALID_RANGE' };
    }
    const nBins = 40;
    const step = (pMax - pMin) / nBins;
    const hist = new Array(nBins).fill(0);
    let tot = 0;
    for (let i = loI; i < hiI; i++) {
      const b = sorted15[i];
      if (!isFin(b.l) || !isFin(b.h) || !isFin(b.v) || b.v < 0) continue;
      const bLo = clip(Math.floor((b.l - pMin) / step), 0, nBins - 1);
      const bHi = clip(Math.floor((b.h - pMin) / step), 0, nBins - 1);
      const perBin = b.v / (bHi - bLo + 1);
      for (let k = bLo; k <= bHi; k++) hist[k] += perBin;
      tot += b.v;
    }
    if (tot <= 0) return { vp_val: NaN, vp_poc: NaN, vp_vah: NaN, vp_status: 'ZERO_VOL' };
    let pocIdx = 0;
    for (let i = 1; i < nBins; i++) if (hist[i] > hist[pocIdx]) pocIdx = i;
    let li = pocIdx, ri = pocIdx, acc = hist[pocIdx];
    const target = valueAreaPct * tot;
    while (acc < target && (li > 0 || ri < nBins - 1)) {
      const lv = li > 0 ? hist[li - 1] : -1;
      const rv = ri < nBins - 1 ? hist[ri + 1] : -1;
      if (rv > lv) { ri++; acc += rv; }
      else { li--; acc += lv; }
    }
    return {
      vp_poc: pMin + (pocIdx + 0.5) * step,
      vp_val: pMin + li * step,
      vp_vah: pMin + (ri + 1.0) * step,
      vp_status: 'PROXY_15M_OK',
    };
  }

  /**
   * Build exact bot table (all arrays length N) matching BOTH `btc_sell_bot` and `btc_buy_bot`!
   * Input bars: array of {t, ct, o, h, l, c, v, tb} (closed candles ONLY!).
   */
  function buildBotIndicatorTable(tf, futBars, spotBars, feeds) {
    const ms = TF_MS[tf];
    const n = futBars.length;
    const ts = futBars.map((b) => b.t);
    const closeTs = futBars.map((b) => b.t + ms);
    const o = futBars.map((b) => b.o);
    const h = futBars.map((b) => b.h);
    const l = futBars.map((b) => b.l);
    const c = futBars.map((b) => b.c);
    const v = futBars.map((b) => b.v);
    const tb = futBars.map((b) => b.tb);

    const delta = futBars.map((b) => (isFin(b.tb) && isFin(b.v)) ? (2 * b.tb - b.v) : NaN);
    const cvd = new Array(n).fill(0);
    let cumD = 0;
    for (let i = 0; i < n; i++) {
      cumD += isFin(delta[i]) ? delta[i] : 0;
      cvd[i] = cumD;
    }

    const rsi6 = computeRsiExact(c, 6);
    const rsi14 = computeRsiExact(c, 14);
    const mid = rollingMeanStrict(c, 20, 20);
    const sd = rollingStdPop(c, 20, 20);
    const upper = mid.map((m, i) => isFin(m) && isFin(sd[i]) ? m + 2.0 * sd[i] : NaN);
    const lower = mid.map((m, i) => isFin(m) && isFin(sd[i]) ? m - 2.0 * sd[i] : NaN);
    const bb = c.map((ci, i) => (isFin(upper[i]) && isFin(lower[i]) && upper[i] !== lower[i]) ? (ci - lower[i]) / (upper[i] - lower[i]) : NaN);

    const tr = new Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      const hl = h[i] - l[i];
      if (i === 0) tr[i] = hl;
      else tr[i] = Math.max(hl, Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    }
    const atr = wilderExact(tr, 14);
    const atrPct = atr.map((a, i) => (isFin(a) && c[i] > 0) ? a / c[i] : NaN);

    const vMa20 = rollingMeanStrict(v, 20, 20);
    const vr = v.map((vi, i) => (isFin(vMa20[i]) && vMa20[i] > 0) ? vi / vMa20[i] : NaN);
    const delta10Sum = rollingSumStrict(delta, 10, 10);
    const v10Sum = rollingSumStrict(v, 10, 10);
    const deltaRatio10 = delta10Sum.map((d10, i) => (isFin(d10) && isFin(v10Sum[i]) && v10Sum[i] > 0) ? d10 / v10Sum[i] : NaN);
    const d3Sum = rollingSumStrict(delta, 3, 3);
    const v3Sum = rollingSumStrict(v, 3, 3);
    const deltaRatio = delta.map((di, i) => (isFin(di) && v[i] > 0) ? di / v[i] : NaN);
    const deltaRatio3 = d3Sum.map((d3, i) => (isFin(d3) && isFin(v3Sum[i]) && v3Sum[i] > 0) ? d3 / v3Sum[i] : NaN);

    // OI alignment (exact oi_open at ts, oi_close at ts + ms)
    const oiSorted = (feeds && feeds.oiRows ? feeds.oiRows : [])
      .filter((r) => isFin(r.t) && isFin(r.oi) && r.oi > 0)
      .sort((a, b) => a.t - b.t);
    const oiTol = Math.max(Math.floor(ms / 2), 15 * 60000);
    const oi = mergeAsofBackward(closeTs, oiSorted, 't', 'oi', oiTol);
    const oiOpen = mergeAsofBackward(ts, oiSorted, 't', 'oi', oiTol);
    const oiChg1 = oi.map((vC, i) => (isFin(vC) && isFin(oiOpen[i]) && oiOpen[i] > 0) ? (vC - oiOpen[i]) / oiOpen[i] : NaN);
    const oiChg3 = oi.map((vC, i) => (i >= 3 && isFin(vC) && isFin(oi[i - 3]) && oi[i - 3] > 0) ? (vC / oi[i - 3] - 1.0) : NaN);

    // Spot alignment on open_time
    const spotMap = new Map();
    if (spotBars && spotBars.length) {
      let spCum = 0;
      const spSorted = spotBars.slice().sort((a, b) => a.t - b.t);
      for (const sb of spSorted) {
        const spD = (isFin(sb.tb) && isFin(sb.v)) ? (2 * sb.tb - sb.v) : NaN;
        spCum += isFin(spD) ? spD : 0;
        spotMap.set(sb.t, { close: sb.c, vol: sb.v, delta: spD, cvd: spCum });
      }
    }
    const spotClose = ts.map((t) => spotMap.has(t) ? spotMap.get(t).close : NaN);
    const spotVol = ts.map((t) => spotMap.has(t) ? spotMap.get(t).vol : NaN);
    const spotDelta = ts.map((t) => spotMap.has(t) ? spotMap.get(t).delta : NaN);
    const spotCvd = ts.map((t) => spotMap.has(t) ? spotMap.get(t).cvd : NaN);
    const spD3 = rollingSumStrict(spotDelta, 3, 3);
    const spV3 = rollingSumStrict(spotVol, 3, 3);
    const spotDeltaRatio = spotDelta.map((sd1, i) => (isFin(sd1) && isFin(spotVol[i]) && spotVol[i] > 0) ? sd1 / spotVol[i] : NaN);
    const spotDeltaRatio3 = spD3.map((d3, i) => (isFin(d3) && isFin(spV3[i]) && spV3[i] > 0) ? d3 / spV3[i] : NaN);
    const spotCvdChg10 = spotCvd.map((vC, i) => (i >= 10 && isFin(vC) && isFin(spotCvd[i - 10])) ? (vC - spotCvd[i - 10]) : NaN);

    // Positioning: Premium Z50, Global L/S Z50, Top Pos L/S, Funding Z50
    const premMap = new Map();
    if (feeds && feeds.premRows) {
      for (const r of feeds.premRows) if (isFin(r.t) && isFin(r.c)) premMap.set(r.t, r.c * 10000.0);
    }
    const premBps = ts.map((t) => premMap.has(t) ? premMap.get(t) : NaN);
    const premZ50 = rollingZscoreDdof0(premBps, 50, 20);

    const glsSorted = (feeds && feeds.glsRows ? feeds.glsRows : [])
      .filter((r) => isFin(r.t) && isFin(r.v))
      .sort((a, b) => a.t - b.t);
    const glsTolSell = Math.max(ms, 4 * 3600000);
    const glsTolBuy = Math.max(Math.floor(ms / 2), 15 * 60000);
    const globalLs = mergeAsofBackward(closeTs, glsSorted, 't', 'v', glsTolSell);
    const globalLsZ50 = rollingZscoreDdof0(globalLs, 50, 20);
    const globalLsBuy = mergeAsofBackward(closeTs, glsSorted, 't', 'v', glsTolBuy);
    const globalLsZ50Buy = rollingZscoreDdof0(globalLsBuy, 50, 20);

    const topSorted = (feeds && feeds.topPosRows ? feeds.topPosRows : [])
      .filter((r) => isFin(r.t) && isFin(r.v))
      .sort((a, b) => a.t - b.t);
    const topPosLs = mergeAsofBackward(closeTs, topSorted, 't', 'v', glsTolBuy);
    const topVsGlobalLs = topPosLs.map((tp, i) => (isFin(tp) && isFin(globalLsBuy[i]) && globalLsBuy[i] > 0) ? (tp / globalLsBuy[i]) : NaN);

    const fundSorted = (feeds && feeds.fundingRows ? feeds.fundingRows : [])
      .filter((r) => isFin(r.t) && isFin(r.r))
      .sort((a, b) => a.t - b.t);
    const fundingRate = mergeAsofBackward(closeTs, fundSorted, 't', 'r', 16 * 3600000);
    const fundingPct8h = fundingRate.map((r) => isFin(r) ? r * 100.0 : NaN);
    const fundingBps = fundingRate.map((r) => isFin(r) ? r * 10000.0 : NaN);
    const fundingZ50 = rollingZscoreDdof0(fundingBps, 50, 20);
    const basisBps = c.map((ci, i) => (isFin(spotClose[i]) && spotClose[i] > 0) ? ((ci - spotClose[i]) / spotClose[i] * 10000.0) : NaN);

    // EMA & MACD (exact buy_indicators.py)
    const ema12 = ewmSpan(c, 12);
    const ema26 = ewmSpan(c, 26);
    const ema20 = ewmSpan(c, 20);
    const ema50 = ewmSpan(c, 50);
    const ema200 = ewmSpan(c, 200);
    const macdDif = ema12.map((v12, i) => v12 - ema26[i]);
    const macdDea = ewmSpan(macdDif, 9);
    const macdHist = macdDif.map((d, i) => d - macdDea[i]);

    // BUY enriched per-bar arrays
    const closePosInBar = new Array(n).fill(NaN);
    const lowerWickRatio = new Array(n).fill(NaN);
    const bullReject = new Array(n).fill(false);
    const smallBody = new Array(n).fill(false);
    const isGreen = new Array(n).fill(false);
    const greenCloseGtPrev = new Array(n).fill(false);
    const bullAbsorption = new Array(n).fill(false);
    const volDry = new Array(n).fill(false);
    const sweepLow20 = new Array(n).fill(false);
    const failedBreakBbLow = new Array(n).fill(false);
    const touchBbLow20 = new Array(n).fill(false);
    const bbDetachLow = new Array(n).fill(false);
    const distMa20Atr = new Array(n).fill(NaN);
    const ma20Slope3Atr = new Array(n).fill(NaN);
    const distLow20Atr = new Array(n).fill(NaN);
    const holdMa20_2 = new Array(n).fill(false);
    const holdMa20_3 = new Array(n).fill(false);
    const priorInUptrend = new Array(n).fill(false);
    const rsi6RiseFromMin20 = new Array(n).fill(NaN);
    const rsi6Chg1 = new Array(n).fill(NaN);
    const rsi6TurnUp = new Array(n).fill(false);
    const rsi6BullDiv = new Array(n).fill(false);
    const rsi14BullDiv = new Array(n).fill(false);
    const futCvdBullDiv20 = new Array(n).fill(false);
    const spotCvdBullDiv20 = new Array(n).fill(false);
    const oiFlushProxy = new Array(n).fill(false);
    const macdHistRising = new Array(n).fill(false);
    const macdDifRising = new Array(n).fill(false);
    const macdGoldenCross = new Array(n).fill(false);

    const vMa3 = rollingMeanStrict(v, 3, 3);
    const vPrev5Mean = new Array(n).fill(NaN);
    for (let i = 7; i < n; i++) {
      let s = 0;
      for (let k = i - 7; k <= i - 3; k++) s += v[k];
      vPrev5Mean[i] = s / 5.0;
    }

    for (let i = 0; i < n; i++) {
      const sp = h[i] - l[i];
      const wickDn = Math.min(o[i], c[i]) - l[i];
      const body = Math.abs(c[i] - o[i]);
      if (sp > 0) {
        closePosInBar[i] = (c[i] - l[i]) / sp;
        lowerWickRatio[i] = wickDn / sp;
        bullReject[i] = wickDn >= 1.5 * body && wickDn >= 0.40 * sp;
      }
      smallBody[i] = isFin(atr[i]) && body <= 0.30 * atr[i];
      isGreen[i] = c[i] > o[i];
      greenCloseGtPrev[i] = i >= 1 && c[i] > o[i] && c[i] > c[i - 1];
      bullAbsorption[i] = isFin(vr[i]) && vr[i] >= 1.5 && bullReject[i];
      volDry[i] = (isFin(vr[i]) && vr[i] <= 0.8) || (isFin(vMa3[i]) && isFin(vPrev5Mean[i]) && vMa3[i] <= 0.8 * vPrev5Mean[i]);

      if (i >= 20) {
        let prevLMin20 = Infinity;
        for (let k = i - 20; k < i; k++) if (l[k] < prevLMin20) prevLMin20 = l[k];
        sweepLow20[i] = l[i] < prevLMin20 && c[i] > prevLMin20;

        let r6PrevMin = Infinity, r14PrevMin = Infinity, cvdPrevMin = Infinity, spCvdPrevMin = Infinity;
        let hasR6 = true, hasR14 = true, hasSp = true;
        for (let k = i - 20; k < i; k++) {
          if (isFin(rsi6[k])) { if (rsi6[k] < r6PrevMin) r6PrevMin = rsi6[k]; } else hasR6 = false;
          if (isFin(rsi14[k])) { if (rsi14[k] < r14PrevMin) r14PrevMin = rsi14[k]; } else hasR14 = false;
          if (cvd[k] < cvdPrevMin) cvdPrevMin = cvd[k];
          if (isFin(spotCvd[k])) { if (spotCvd[k] < spCvdPrevMin) spCvdPrevMin = spotCvd[k]; } else hasSp = false;
        }
        if (hasR6 && isFin(rsi6[i]) && l[i] < prevLMin20 && rsi6[i] > r6PrevMin) rsi6BullDiv[i] = true;
        if (hasR14 && isFin(rsi14[i]) && l[i] < prevLMin20 && rsi14[i] > r14PrevMin) rsi14BullDiv[i] = true;
        if (isFin(delta[i]) && l[i] < prevLMin20 && cvd[i] > cvdPrevMin) futCvdBullDiv20[i] = true;
        if (hasSp && isFin(spotDelta[i]) && isFin(spotCvd[i]) && l[i] < prevLMin20 && spotCvd[i] > spCvdPrevMin) spotCvdBullDiv20[i] = true;
      }

      if (isFin(lower[i])) failedBreakBbLow[i] = l[i] <= lower[i] && c[i] > lower[i];

      if (i >= 19) {
        let anyTouch = false, bbMin20 = Infinity, lMin20 = Infinity, r6Min20 = Infinity;
        let allBb = true, allR6 = true;
        for (let k = i - 19; k <= i; k++) {
          if (isFin(lower[k]) && l[k] <= lower[k]) anyTouch = true;
          if (isFin(bb[k])) { if (bb[k] < bbMin20) bbMin20 = bb[k]; } else allBb = false;
          if (l[k] < lMin20) lMin20 = l[k];
          if (isFin(rsi6[k])) { if (rsi6[k] < r6Min20) r6Min20 = rsi6[k]; } else allR6 = false;
        }
        touchBbLow20[i] = anyTouch;
        if (anyTouch && allBb && isFin(bb[i]) && (bb[i] - bbMin20) >= 0.10) bbDetachLow[i] = true;
        if (isFin(atr[i]) && atr[i] > 0) distLow20Atr[i] = (c[i] - lMin20) / atr[i];
        if (allR6 && isFin(rsi6[i])) {
          rsi6RiseFromMin20[i] = rsi6[i] - r6Min20;
          if (i >= 1 && isFin(rsi6[i - 1]) && r6Min20 < 30.0 && (rsi6[i] - r6Min20) >= 5.0 && rsi6[i] > rsi6[i - 1]) {
            rsi6TurnUp[i] = true;
          }
        }
      }

      if (isFin(atr[i]) && atr[i] > 0) {
        if (isFin(mid[i])) distMa20Atr[i] = (c[i] - mid[i]) / atr[i];
        if (i >= 3 && isFin(mid[i]) && isFin(mid[i - 3])) ma20Slope3Atr[i] = (mid[i] - mid[i - 3]) / atr[i];
      }
      if (i >= 1) {
        holdMa20_2[i] = isFin(mid[i]) && isFin(mid[i - 1]) && c[i] > mid[i] && c[i - 1] > mid[i - 1];
        priorInUptrend[i] = isFin(ema50[i]) && isFin(ema20[i]) && c[i - 1] > ema50[i] && ema20[i] > ema50[i];
        if (isFin(rsi6[i]) && isFin(rsi6[i - 1])) rsi6Chg1[i] = rsi6[i] - rsi6[i - 1];
        macdHistRising[i] = isFin(macdHist[i]) && isFin(macdHist[i - 1]) && macdHist[i] > macdHist[i - 1];
        macdDifRising[i] = isFin(macdDif[i]) && isFin(macdDif[i - 1]) && macdDif[i] > macdDif[i - 1];
        macdGoldenCross[i] = isFin(macdDif[i]) && isFin(macdDea[i]) && isFin(macdDif[i - 1]) && isFin(macdDea[i - 1])
          && macdDif[i] > macdDea[i] && macdDif[i - 1] <= macdDea[i - 1];
      }
      if (i >= 2) {
        holdMa20_3[i] = holdMa20_2[i] && isFin(mid[i - 2]) && c[i - 2] > mid[i - 2];
      }
      oiFlushProxy[i] = isFin(oiChg1[i]) && oiChg1[i] <= -0.005 && isFin(vr[i]) && vr[i] >= 1.5;
    }

    const t = n - 1;
    const vp1m = computeVolumeProfileFrom1m(feeds && feeds.bars1m, closeTs[t], 12, 10.0, 0.70);
    const vpBuy = computeRollingVpProxyFrom15mAtT(futBars, feeds && feeds.bars15mForVp, tf, t, 100, 0.70);
    const reclaimValAtT = isFin(vpBuy.vp_val) ? (l[t] <= vpBuy.vp_val && c[t] > vpBuy.vp_val) : null;

    return {
      tf, n, t, ms, ts, closeTs, o, h, l, c, v, tb,
      delta, cvd, delta10Sum, deltaRatio, deltaRatio3, deltaRatio10, d3Sum, v3Sum,
      rsi6, rsi14, mid, upper, lower, bb, atr, atrPct, vMa20, vr,
      oi, oiOpen, oiChg1, oiChg3,
      spotClose, spotVol, spotDelta, spotCvd, spotDeltaRatio, spotDeltaRatio3, spotCvdChg10,
      premBps, premZ50, globalLs, globalLsZ50, globalLsBuy, globalLsZ50Buy,
      topPosLs, topVsGlobalLs, fundingRate, fundingPct8h, fundingBps, fundingZ50, basisBps,
      ema12, ema26, ema20, ema50, ema200, macdDif, macdDea, macdHist,
      closePosInBar, lowerWickRatio, bullReject, smallBody, isGreen, greenCloseGtPrev,
      bullAbsorption, volDry, sweepLow20, failedBreakBbLow, touchBbLow20, bbDetachLow,
      distMa20Atr, ma20Slope3Atr, distLow20Atr, holdMa20_2, holdMa20_3, priorInUptrend,
      rsi6RiseFromMin20, rsi6Chg1, rsi6TurnUp, rsi6BullDiv, rsi14BullDiv,
      futCvdBullDiv20, spotCvdBullDiv20, oiFlushProxy,
      macdHistRising, macdDifRising, macdGoldenCross,
      vp1m, vpBuy, reclaimValAtT,
    };
  }

  // =========================================================================
  // 2. ALL 14 SELL STRATEGIES (EXACT PORT OF btc_sell_bot)
  // =========================================================================
  function evaluateTriSell(name, title, tier, coreChecks, supChecks, allowMissingSup) {
    const passed = [], missing = [], unknown = [];
    let coreT = 0, coreU = 0, supT = 0, supU = 0;
    for (const [label, st] of coreChecks) {
      if (st === true) { coreT++; passed.push(label); }
      else if (st === null) { coreU++; unknown.push(label); }
      else missing.push(label);
    }
    for (const [label, st] of supChecks) {
      if (st === true) { supT++; passed.push(label); }
      else if (st === null) { supU++; unknown.push(label); }
      else missing.push(label);
    }
    const coreTot = coreChecks.length;
    const supTot = supChecks.length;
    const coreFalse = coreTot - coreT - coreU;
    const supFalse = supTot - supT - supU;
    const minSup = Math.max(0, supTot - allowMissingSup);
    const total = coreTot + supTot;
    const hit = coreT + supT;

    const isSell = (coreT === coreTot) && (supT >= minSup);
    const isFalse = (coreFalse > 0) || (supFalse > allowMissingSup);

    let status = 'UNKNOWN';
    if (isSell) status = 'SELL';
    else if (isFalse) {
      const isNearCore = (coreT === coreTot - 1) && (supT >= minSup);
      const isNearSup = (coreT === coreTot) && (minSup > 0) && (supT === minSup - 1);
      if ((coreTot + minSup) >= 2 && (isNearCore || isNearSup) && unknown.length === 0) status = 'WATCH';
      else status = 'FALSE';
    }
    let reason = '';
    if (status === 'SELL') reason = `Đạt ${hit}/${total} điều kiện`;
    else if (status === 'UNKNOWN') reason = `Thiếu dữ liệu: ${unknown.join(', ')}`;
    else if (status === 'WATCH') reason = `Tiệm cận (${hit}/${total}), còn thiếu: ${missing.slice(0, 2).join(', ')}`;
    else reason = `Chưa đạt (${hit}/${total})`;

    return {
      side: 'SELL', name, title, tier, status,
      role: SELL_CFG.strategy_roles[name] || 'RESEARCH',
      timing_state: status, timing_note: '',
      score_passed: hit, score_total: total, score_str: `${hit}/${total}`,
      passed_items: passed, missing_items: missing, unknown_items: unknown,
      reason_summary: reason,
    };
  }

  function evaluateAllSellStrategies(tb) {
    const th = SELL_CFG.thresholds;
    const t = tb.t;
    const { o, h, l, c, v, delta, oi, oiOpen, rsi6, upper, mid, lower, bb, atr, atrPct, vr, delta10Sum, premZ50, globalLsZ50, vp1m } = tb;

    // Helper checks at bar t (exact port of legacy_rules.py)
    const span = h[t] - l[t];
    const body = Math.abs(c[t] - o[t]);
    const wickUp = h[t] - Math.max(o[t], c[t]);
    const reject = span > 0 && wickUp >= 1.5 * body && wickUp >= 0.4 * span;
    const small = isFin(atr[t]) && body <= 0.3 * atr[t];
    const red = c[t] < o[t];
    const redClose = t >= 1 && red && c[t] < c[t - 1];
    const absorption = isFin(vr[t]) && vr[t] >= th.volume_high && reject;
    let v3Mean = 0, v5Prev = 0;
    for (let k = t - 2; k <= t; k++) v3Mean += v[k]; v3Mean /= 3;
    for (let k = t - 7; k <= t - 3; k++) v5Prev += v[k]; v5Prev /= 5;
    const dry = (isFin(vr[t]) && vr[t] <= th.volume_low) || (t >= 7 && v3Mean <= th.volume_low * v5Prev);

    let r6Max20 = -Infinity, r6Ok = true;
    for (let k = t - 19; k <= t; k++) {
      if (isFin(rsi6[k])) { if (rsi6[k] > r6Max20) r6Max20 = rsi6[k]; } else r6Ok = false;
    }
    const turn = r6Ok && r6Max20 > th.rsi_overbought && (r6Max20 - rsi6[t]) >= th.rsi_turn && rsi6[t] < rsi6[t - 1];

    let touch = false, bbMax20 = -Infinity, bbOk = true;
    for (let k = t - 19; k <= t; k++) {
      if (isFin(upper[k]) && h[k] >= upper[k]) touch = true;
      if (isFin(bb[k])) { if (bb[k] > bbMax20) bbMax20 = bb[k]; } else bbOk = false;
    }
    const detach = touch && bbOk && (bbMax20 - bb[t]) >= th.bb_detach;

    // Two peaks (SELL02)
    const q = h[t] >= h[t - 1] ? t : t - 1;
    let p = -1;
    if (isFin(atr[t])) {
      const minI = Math.max(1, q - 30);
      for (let i = q - 2; i >= minI; i--) {
        if (h[i] >= h[i - 1] && h[i] > h[i + 1] && h[q] >= h[i] - th.peak_atr * atr[t]) {
          const minPQ = Math.min(h[i], h[q]);
          let midMaxH = -Infinity, midMinL = Infinity;
          for (let k = i + 1; k < q; k++) {
            if (h[k] > midMaxH) midMaxH = h[k];
            if (l[k] < midMinL) midMinL = l[k];
          }
          if (midMaxH <= minPQ && (minPQ - midMinL) >= 0.5 * atr[t]) { p = i; break; }
        }
      }
    }
    const two = p >= 0;
    const div = two && isFin(rsi6[p]) && isFin(rsi6[q]) && rsi6[p] > th.rsi_overbought && (rsi6[p] - rsi6[q]) >= th.rsi_div;
    let cvdiv = false;
    if (two) {
      let anyNan = false, segSum = 0;
      for (let k = p + 1; k <= q; k++) {
        if (!isFin(delta[k])) { anyNan = true; break; }
        segSum += delta[k];
      }
      if (!anyNan && segSum < 0) cvdiv = true;
      else if (anyNan) cvdiv = null;
    }
    const bb2 = two && isFin(bb[p]) && isFin(bb[q]) && bb[p] >= th.bb_near_high && bb[q] >= th.bb_near_high;
    const vol2 = two && v[q] < v[p];

    // Futures CVD flat/neg
    const negDelta = isFin(delta[t]) ? (delta[t] < 0) : null;
    let d3HasNan = false, d3s = 0, v3s = 0, p5HasNan = false, p5s = 0;
    for (let k = t - 2; k <= t; k++) { if (!isFin(delta[k])) d3HasNan = true; else d3s += delta[k]; v3s += v[k]; }
    for (let k = t - 7; k <= t - 3; k++) { if (!isFin(delta[k])) p5HasNan = true; else p5s += delta[k]; }
    const flow = (!d3HasNan && v3s > 0) ? (d3s / v3s) : NaN;
    const flatAfterBuy = (d3HasNan || p5HasNan || !isFin(flow)) ? null : (p5s > 0 && Math.abs(flow) <= th.cvd_flat);

    // OI conditions (exact tri-state)
    const oiDown = (isFin(oi[t]) && isFin(oiOpen[t])) ? (oi[t] < oiOpen[t]) : null;
    const oiDrop3 = (t >= 3 && isFin(oi[t]) && isFin(oi[t - 3]) && oi[t - 3] > 0) ? ((1.0 - oi[t] / oi[t - 3]) >= th.oi_drop) : null;
    const oiConsec = (t >= 2 && isFin(oi[t]) && isFin(oi[t - 1]) && isFin(oi[t - 2])) ? (oi[t] < oi[t - 1] && oi[t - 1] < oi[t - 2]) : null;
    const oiDrop = (oiDrop3 === true || oiConsec === true) ? true : (oiDrop3 === false && oiConsec === false ? false : null);
    const oiFlatDown = (t >= 3 && isFin(oi[t]) && isFin(oi[t - 3])) ? (oi[t] <= oi[t - 3] * 1.001) : null;
    let priorOiUp = null;
    if (t >= 9 && isFin(oi[t - 9])) {
      let mx = -Infinity, hasF = false;
      for (let k = t - 4; k < t; k++) if (isFin(oi[k])) { hasF = true; if (oi[k] > mx) mx = oi[k]; }
      if (hasF) priorOiUp = mx > oi[t - 9];
    }
    const oiTurn = (oiDown === false || priorOiUp === false) ? false : ((oiDown === true && priorOiUp === true) ? true : null);
    const stalled = isFin(atr[t]) && Math.abs(c[t] - c[t - 3]) <= 0.5 * atr[t];
    const oiUp3 = (t >= 3 && isFin(oi[t]) && isFin(oi[t - 3])) ? (oi[t] > oi[t - 3]) : null;
    const oiAbnormal = (oiDrop === true) ? true : ((stalled && oiUp3 === true) ? true : ((oiDrop === false && (!stalled || oiUp3 === false)) ? false : null));

    // Sideways (SELL03)
    let side = false;
    if (isFin(atr[t]) && t >= 25) {
      let hAMax = -Infinity;
      for (let k = t - 19; k <= t; k++) if (h[k] > hAMax) hAMax = h[k];
      for (let nn = 4; nn <= 12; nn++) {
        let zhMax = -Infinity, zlMin = Infinity, zcMin = Infinity, bcMin = Infinity;
        for (let k = t - nn + 1; k <= t; k++) {
          if (h[k] > zhMax) zhMax = h[k];
          if (l[k] < zlMin) zlMin = l[k];
          if (c[k] < zcMin) zcMin = c[k];
        }
        for (let k = t - nn - 7; k <= t - nn; k++) if (c[k] < bcMin) bcMin = c[k];
        if ((zhMax - zlMin) <= th.sideways_atr * atr[t] && zhMax >= hAMax - atr[t] && zcMin > bcMin + atr[t]) {
          side = true; break;
        }
      }
    }

    // Prior resistance & VAH (exact legacy_rules.py lines 183-197)
    let priorRes = false;
    if (isFin(atr[t]) && t >= 60) {
      const tol = th.peak_atr * atr[t];
      for (let i = t - 59; i < t - 2; i++) {
        if (Math.abs(h[t] - h[i]) <= tol && h[i] > h[i - 1] && h[i] > h[i + 1]) { priorRes = true; break; }
      }
    }
    const nearVah = (vp1m && vp1m.vp_available && isFin(vp1m.vp_vah) && isFin(atr[t]))
      ? (Math.abs(h[t] - vp1m.vp_vah) <= th.peak_atr * atr[t])
      : null;
    const resOrVah = triOr([priorRes, nearVah]);

    // Rise sequence (SGK)
    let h20Max = -Infinity, l20Min = Infinity, argMaxH = 0, argMinL = 0;
    for (let k = t - 19; k <= t; k++) {
      if (h[k] > h20Max) { h20Max = h[k]; argMaxH = k; }
      if (l[k] < l20Min) { l20Min = l[k]; argMinL = k; }
    }
    const rise = isFin(atr[t]) && (h20Max - l20Min) >= 2.0 * atr[t] && argMaxH > argMinL;
    const sgkCvd = (cvdiv === null && !isFin(flow)) ? null
      : ((cvdiv === true || (isFin(flow) && flow > th.cvd_flat && stalled)) ? true : false);

    // Core Candidates (SELL05-08, Q-Core)
    let prevHi20 = -Infinity;
    for (let k = t - 20; k < t; k++) if (h[k] > prevHi20) prevHi20 = h[k];
    const sweep20 = h[t] > prevHi20 && c[t] < prevHi20;
    const failedBb = isFin(upper[t]) && h[t] >= upper[t] && c[t] < upper[t];
    const atrOk = isFin(atrPct[t]) && atrPct[t] >= th.atr_pct_min;
    const premHigh = isFin(premZ50[t]) ? (premZ50[t] >= th.sell05_prem_z50_min) : null;
    const d10Neg = isFin(delta10Sum[t]) ? (delta10Sum[t] < 0) : null;

    // Research (SELL09-12 — exact research_rules.py)
    const bbHigh9 = isFin(bb[t]) ? (bb[t] >= 0.75) : null;
    const glsHigh = isFin(globalLsZ50[t]) ? (globalLsZ50[t] >= th.sell09_global_ls_z50_min) : null;
    const r6DropOk = (r6Ok && isFin(rsi6[t]) && isFin(rsi6[t - 1])) ? ((r6Max20 - rsi6[t]) >= th.sell10_rsi6_drop_min) : null;
    const r6Down1 = (r6Ok && isFin(rsi6[t]) && isFin(rsi6[t - 1])) ? (rsi6[t] < rsi6[t - 1]) : null;
    const atTop11 = (isFin(bb[t]) && bb[t] >= 0.75) || (isFin(atr[t]) && h[t] >= h20Max - 0.5 * atr[t]);
    const vpOk = vp1m && vp1m.vp_available && isFin(vp1m.vp_poc) && isFin(atr[t]) && atr[t] > 0;
    const distPocOk = vpOk ? (((c[t] - vp1m.vp_poc) / atr[t]) >= th.sell12_dist_poc_atr_min) : null;
    const wickRatio12 = span > 0 ? (wickUp / span) : 0.0;
    const rejCue12 = (c[t] < o[t]) || (wickRatio12 >= 0.35);

    // Evaluate all 14 SELL strategies (exact legacy_rules.py / core_candidates.py / research_rules.py)
    const sell01 = evaluateTriSell('SELL01', 'Suy yếu tại đỉnh', 'LEGACY', [
      ['RSI6 quay đầu từ >70', turn], ['BB tách dải trên', detach],
      ['Volume cạn', dry], ['Nến nhỏ hoặc từ chối', small || reject],
    ], [['CVD chững', flatAfterBuy], ['OI quay đầu', oiTurn]], 1);

    const sell02 = evaluateTriSell('SELL02', 'Hai đỉnh phân kỳ', 'LEGACY', [
      ['Cấu trúc hai đỉnh', two], ['RSI6 phân kỳ giảm', div], ['CVD phân kỳ giảm', cvdiv], ['Nến từ chối hoặc đỏ đóng thấp hơn', reject || redClose],
    ], [['Hai đỉnh sát BB trên', bb2], ['Vol đỉnh 2 yếu hoặc hấp thụ', vol2 || absorption], ['OI đi ngang/giảm', oiFlatDown]], 1);

    const sell03 = evaluateTriSell('SELL03', 'Sideway đỉnh & OI giảm', 'LEGACY', [
      ['Sideway vùng đỉnh (4–12 nến)', side], ['OI giảm rõ rệt', oiDrop], ['RSI6 quay đầu từ >70', turn], ['BB tách dải trên', detach],
    ], [['CVD chững', flatAfterBuy], ['Volume cạn', dry], ['Nến nhỏ/từ chối/đỏ nhỏ', small || reject || (red && isFin(atr[t]) && body <= 0.5 * atr[t])]], 1);

    const sell04 = evaluateTriSell('SELL04', 'Kháng cự hội tụ & lực bán', 'LEGACY', [
      ['Chạm BB trên & kháng cự/VAH', triAnd([touch, resOrVah])],
      ['RSI6 quay đầu từ >70', turn],
      ['Nến từ chối râu trên', reject],
      ['Delta âm (lực bán chủ động)', negDelta],
      ['OI giảm trong nến', oiDown],
    ], [['Volume cạn hoặc hấp thụ đỉnh', dry || absorption]], 0);

    const sgk = evaluateTriSell('SGK', 'Tăng giá rồi suy yếu (SGK 2.0)', 'LEGACY', [
      ['Sau nhịp tăng & chạm BB/kháng cự', triAnd([rise, triOr([touch, resOrVah])])],
      ['RSI6 quay đầu hoặc phân kỳ', turn || div],
      ['Nến từ chối hoặc đỏ đóng thấp hơn', reject || redClose],
    ], [['Volume cạn hoặc hấp thụ', dry || absorption], ['CVD phân kỳ hoặc tăng nhưng chững', sgkCvd], ['BB tách dải trên', detach], ['OI diễn biến bất thường', oiAbnormal]], 1);

    const sell05 = evaluateTriSell('SELL05', 'Sweep High20 + Premium cao', 'CORE', [
      ['Quét thanh khoản đỉnh 20 nến', sweep20], ['Premium Z50 ≥ 1.0', premHigh],
    ], [], 0);

    const sell06 = evaluateTriSell('SELL06', 'Sweep High20 + Delta âm + ATR%', 'CORE', [
      ['Quét thanh khoản đỉnh 20 nến', sweep20], ['Futures Delta âm', negDelta], ['ATR% ≥ 1.2%', atrOk],
    ], [], 0);

    const sell07 = evaluateTriSell('SELL07', 'Failed BB Upper + Delta10 âm', 'CORE', [
      ['Failed breakout BB trên', failedBb], ['Delta nến < 0', negDelta], ['Delta 10 nến < 0', d10Neg], ['ATR% ≥ 1.2%', atrOk],
    ], [], 0);

    const sell08 = evaluateTriSell('SELL08', 'SELL02 + Lọc biến động ATR%', 'CORE', [
      ['SELL02 đạt', sell02.status === 'SELL' ? true : (sell02.status === 'UNKNOWN' ? null : false)],
      ['ATR% ≥ 1.2%', atrOk],
    ], [], 0);

    const qBranchA = (sweep20 && negDelta === true) ? true : (sweep20 && negDelta === null ? null : false);
    const qBranchB = (failedBb && negDelta === true && d10Neg === true) ? true : ((failedBb && (negDelta === null || d10Neg === null) && negDelta !== false && d10Neg !== false) ? null : false);
    const qBranchC = sell02.status === 'SELL' ? true : (sell02.status === 'UNKNOWN' ? null : false);
    const qAny = (qBranchA === true || qBranchB === true || qBranchC === true) ? true : ((qBranchA === null || qBranchB === null || qBranchC === null) ? null : false);
    const qcore = evaluateTriSell('Q-Core', 'Hợp lưu Q-Core (ưu tiên H4)', 'CORE', [
      ['ATR% ≥ 1.2%', atrOk],
      ['Đạt nhánh A (Sweep+Delta) / B (FailedBB+D10) / C (SELL02)', qAny],
    ], [], 0);
    if (tb.tf !== '4h') qcore.h4_only_note = 'Chính thức chỉ kích hoạt trên H4';

    const sell09 = evaluateTriSell('SELL09', 'Crowded Long (Global L/S Z50)', 'TEST', [
      ['BB %b ≥ 0.75', bbHigh9], ['Global L/S Z50 ≥ 1.5', glsHigh],
    ], [], 0);

    const sell10 = evaluateTriSell('SELL10', 'RSI Rollover (Không cần RSI > 70)', 'TEST', [
      ['max20(RSI6) − RSI6 ≥ 15', r6DropOk], ['RSI6[t] < RSI6[t−1]', r6Down1],
    ], [], 0);

    const sell11 = evaluateTriSell('SELL11', 'Footprint Absorption tại vùng đỉnh', 'TEST', [
      ['Footprint hấp thụ mua vùng trên (web nhẹ UNKNOWN)', null],
      ['Giá ở vùng đỉnh (BB %b ≥ 0.75 hoặc sát đỉnh 20n)', atTop11],
    ], [], 0);

    const sell12 = evaluateTriSell('SELL12', 'Volume Profile / POC (Kéo xa POC 12h)', 'TEST', [
      ['Kéo xa trên POC 12h (≥ 1.5 ATR)', distPocOk], ['Có nến đỏ hoặc râu trên ≥ 35%', rejCue12],
    ], [], 0);

    // Timing Quality (exact port of timing_quality.py lines 46-167)
    const tq = SELL_CFG.timing_quality;
    let peakPrice = -Infinity, barsFromPeak = 0;
    const pStart = Math.max(0, t - tq.peak_lookback + 1);
    for (let k = t; k >= pStart; k--) {
      if (h[k] > peakPrice) { peakPrice = h[k]; barsFromPeak = t - k; }
    }
    const distPeakAtr = (isFin(atr[t]) && atr[t] > 0) ? (peakPrice - c[t]) / atr[t] : NaN;
    const distBbLowerAtr = (isFin(atr[t]) && atr[t] > 0 && isFin(lower[t])) ? (c[t] - lower[t]) / atr[t] : NaN;
    let priorMinLow = Infinity;
    for (let k = Math.max(0, t - tq.structure_lookback); k < t; k++) if (l[k] < priorMinLow) priorMinLow = l[k];
    const structureBroken = t >= tq.structure_lookback && isFin(priorMinLow) && c[t] < priorMinLow;

    // SELL10 first-cross check (exact timing_quality.py lines 94-104)
    let prevR6Max20 = -Infinity, prevR6Any = false;
    for (let k = Math.max(0, t - 20); k < t; k++) {
      if (isFin(rsi6[k])) { prevR6Any = true; if (rsi6[k] > prevR6Max20) prevR6Max20 = rsi6[k]; }
    }
    const dropT = (r6Ok && isFin(rsi6[t])) ? (r6Max20 - rsi6[t]) : NaN;
    const dropPrev = (t >= 1 && prevR6Any && isFin(rsi6[t - 1])) ? (prevR6Max20 - rsi6[t - 1]) : NaN;
    const sell10FirstCross = isFin(dropT) && dropT >= th.sell10_rsi6_drop_min && isFin(dropPrev) && dropPrev < th.sell10_rsi6_drop_min;

    const failReasons = [];
    const okRsi = isFin(rsi6[t]) && rsi6[t] > tq.rsi_floor;
    if (!okRsi) failReasons.push(`RSI6≤${tq.rsi_floor}`);
    const okBb = isFin(bb[t]) && bb[t] >= tq.bb_floor;
    if (!okBb) failReasons.push(`BB%b<${tq.bb_floor}`);
    const okRoom = isFin(distBbLowerAtr) && distBbLowerAtr >= tq.dist_bb_lower_atr_min;
    if (!okRoom) failReasons.push(`Cách BB dưới<${tq.dist_bb_lower_atr_min} ATR`);
    const okDist = isFin(distPeakAtr) && distPeakAtr <= tq.max_dist_peak_atr;
    if (!okDist) failReasons.push(`Xa đỉnh>${tq.max_dist_peak_atr} ATR`);
    const okAge = barsFromPeak <= tq.max_bars_from_peak;
    if (!okAge) failReasons.push(`Quá ${tq.max_bars_from_peak} nến từ đỉnh`);

    const isEarlyZone = okRsi && okBb && okRoom && okDist && okAge;
    const isConfirmedZone = structureBroken && okRsi && okRoom && isFin(bb[t]) && bb[t] > 0.30 && isFin(distPeakAtr) && distPeakAtr <= tq.confirmed_max_dist_peak_atr;
    const hasRoom = isEarlyZone || isConfirmedZone;

    const strategies = [qcore, sell05, sell06, sell07, sell08, sell01, sell02, sell03, sell04, sgk, sell09, sell10, sell11, sell12];
    for (const s of strategies) {
      if (s.status === 'SELL') {
        if (s.name === 'SELL10' && tq.sell10_first_cross_only && !sell10FirstCross) {
          s.timing_state = 'LATE';
          s.timing_note = 'HẾT DƯ ĐỊA / LẶP (không phải nến cắt đầu tiên)';
        } else if (isEarlyZone) {
          s.timing_state = structureBroken ? 'CONFIRMED' : 'EARLY';
          s.timing_note = structureBroken ? 'Đỉnh sớm + đã phá đáy ngắn hạn (CÒN DƯ ĐỊA)' : 'Vùng đảo chiều sớm tại đỉnh (CÒN DƯ ĐỊA)';
        } else if (isConfirmedZone) {
          s.timing_state = 'CONFIRMED';
          s.timing_note = 'Đã phá cấu trúc giảm và còn dư địa';
        } else {
          s.timing_state = 'LATE';
          s.timing_note = failReasons.length ? `HẾT DƯ ĐỊA / TRỄ (${failReasons.join(', ')})` : 'HẾT DƯ ĐỊA / TRỄ';
        }
      } else if (s.status === 'WATCH') {
        s.timing_state = 'WATCH';
        s.timing_note = hasRoom ? 'Đang hình thành' : 'Tiệm cận nhưng đã xa đỉnh';
      } else {
        s.timing_state = s.status;
        s.timing_note = '';
      }
    }

    // Mode-1 Auto Alert Policy (exact port of select_auto_alert_signals)
    const activeForAlert = strategies.filter((s) => !(s.name === 'Q-Core' && tb.tf !== '4h'));
    const pol = SELL_CFG.auto_alert_policy[tb.tf] || SELL_CFG.auto_alert_policy['15m'];
    const freshTrig = activeForAlert.filter((s) => s.role === 'TRIGGER' && (s.timing_state === 'EARLY' || s.timing_state === 'CONFIRMED'));
    const freshEW = activeForAlert.filter((s) => s.role === 'EARLY_WATCH' && (s.timing_state === 'EARLY' || s.timing_state === 'CONFIRMED'));
    const freshFilt = activeForAlert.filter((s) => (s.role === 'FILTER' || s.role === 'RESEARCH') && (s.timing_state === 'EARLY' || s.timing_state === 'CONFIRMED'));

    let alertLevel = null, primarySignals = [], confirmingSignals = [];
    const wl = new Set(pol.trigger_whitelist || []);
    const eligTrig = freshTrig.filter((s) => pol.allow_trigger_sell && (!wl.size || wl.has(s.name)));
    if (eligTrig.length) {
      alertLevel = eligTrig.some((s) => s.timing_state === 'CONFIRMED') ? 'CONFIRMED' : 'SELL';
      primarySignals = eligTrig;
      confirmingSignals = [...freshTrig.filter((s) => !eligTrig.includes(s)), ...freshEW, ...freshFilt];
    } else if (pol.allow_early_watch) {
      const wp = [...freshEW];
      if (pol.trigger_downgrade_to_watch) {
        for (const s of freshTrig) if (!wp.includes(s)) wp.push(s);
      }
      if (wp.length) {
        alertLevel = 'WATCH';
        primarySignals = wp;
        confirmingSignals = [...freshFilt];
      }
    }

    // 7 SELL Risk Flags (exact port of btc_sell_bot/strategies/risk_flags.py)
    const riskFlags = [];
    if (isFin(mid[t]) && c[t] > mid[t]) riskFlags.push('Giá vẫn trên BB giữa (chưa mất nâng đỡ trung bình)');
    if (isFin(rsi6[t]) && isFin(rsi6[t - 1]) && rsi6[t] > rsi6[t - 1]) riskFlags.push('RSI6 đang hồi phục tăng');
    if (!d3HasNan && delta[t] > 0 && d3s > 0) riskFlags.push('CVD Futures 3 nến gần nhất vẫn tăng dương');
    if (isFin(oi[t]) && isFin(oiOpen[t]) && c[t] > c[t - 1] && oi[t] < oiOpen[t]) riskFlags.push('Giá tăng dù OI giảm (dấu hiệu Short Covering)');
    if (h[t] > prevHi20 && c[t] >= prevHi20) riskFlags.push('Giá phá đỉnh 20 nến và đóng giữ trên đỉnh');
    if (isFin(tb.spotDeltaRatio3[t]) && isFin(tb.spotCvdChg10[t]) && tb.spotDeltaRatio3[t] > 0.05 && tb.spotCvdChg10[t] > 0) {
      riskFlags.push('Lực mua Spot đang tăng mạnh (Spot CVD dương)');
    }
    if (isFin(tb.fundingPct8h[t]) && tb.fundingPct8h[t] <= SELL_CFG.funding_deep_neg) {
      riskFlags.push(`Funding âm sâu (${tb.fundingPct8h[t].toFixed(4)}%/8h) — cảnh báo Short Squeeze`);
    }

    return {
      strategies,
      alert_level: alertLevel,
      primary_signals: primarySignals,
      confirming_signals: confirmingSignals,
      triggered: strategies.filter((s) => s.status === 'SELL'),
      watching: strategies.filter((s) => s.status === 'WATCH'),
      unknowns: strategies.filter((s) => s.status === 'UNKNOWN'),
      risk_flags: riskFlags,
      timing: {
        peak_price_20: peakPrice, bars_from_peak: barsFromPeak, dist_peak_atr: distPeakAtr,
        dist_bb_lower_atr: distBbLowerAtr, structure_broken: structureBroken,
        is_early_zone: isEarlyZone, is_confirmed_zone: isConfirmedZone, has_room: hasRoom,
        room_label: hasRoom ? 'CÒN' : 'HẾT', fail_reasons: failReasons,
      },
    };
  }

  // =========================================================================
  // 3. ALL 23 BUY STRATEGIES (13 active btc_buy_bot + 10 inverted research)
  // =========================================================================
  function triOr(vals) {
    if (vals.includes(true)) return true;
    if (vals.includes(null)) return null;
    return false;
  }

  function triAnd(vals) {
    if (vals.includes(false)) return false;
    if (vals.includes(null)) return null;
    return true;
  }

  function finalizeBuyStrategy(name, code, title, role, stage, coreChecks, supChecks, minSup, antiLateOk, positiveStatus = 'BUY', allowWatch = true) {
    const passed = [], missing = [], unknown = [];
    let cPass = 0, cUnk = 0, sPass = 0, sUnk = 0;
    for (const [lbl, st] of coreChecks) {
      if (st === true) { cPass++; passed.push(lbl); }
      else if (st === null) { cUnk++; unknown.push(lbl); }
      else missing.push(lbl);
    }
    for (const [lbl, st] of supChecks) {
      if (st === true) { sPass++; passed.push(lbl); }
      else if (st === null) { sUnk++; unknown.push(lbl); }
      else missing.push(lbl);
    }
    const cTot = coreChecks.length;
    const sTot = supChecks.length;
    const tot = cTot + sTot;
    const hit = cPass + sPass;
    const supMet = sPass >= minSup;
    const supPossible = (sPass + sUnk) >= minSup;
    const coreFail = cTot - cPass - cUnk;

    let status = 'FALSE';
    if (cPass === cTot && supMet) {
      if (antiLateOk === false) status = 'LATE';
      else if (antiLateOk === null) status = 'UNKNOWN';
      else status = positiveStatus;
    } else if (coreFail === 0 && cUnk > 0 && supPossible) {
      status = 'UNKNOWN';
    } else if (cPass === cTot && !supMet && supPossible) {
      status = 'UNKNOWN';
    } else if (allowWatch && antiLateOk === true && (
      (cPass === cTot && !supMet)
      || (cTot >= 2 && cPass >= cTot - 1 && (cPass / Math.max(1, cTot)) >= 0.5)
    )) {
      status = 'WATCH';
    }

    let reason = '';
    if (status === positiveStatus) reason = `Đạt ${hit}/${tot} điều kiện`;
    else if (status === 'LATE') reason = `Đạt mẫu (${hit}/${tot}) nhưng quá điểm vào (Anti-Late)`;
    else if (status === 'WATCH') reason = `Tiệm cận (${hit}/${tot}), thiếu: ${missing.slice(0, 2).join(', ')}`;
    else if (status === 'UNKNOWN') reason = `Thiếu dữ liệu: ${unknown.slice(0, 2).join(', ')}`;
    else reason = `Chưa đạt (${hit}/${tot})`;

    return {
      side: 'BUY', name, code, title, role, stage, status,
      score_passed: hit, score_total: tot, score_str: `${hit}/${tot}`,
      core_str: `${cPass}/${cTot}`, support_str: `${sPass}/${sTot}`,
      passed_items: passed, missing_items: missing, unknown_items: unknown,
      reason_summary: reason,
    };
  }

  function evaluateAllBuyStrategies(tb) {
    const th = BUY_CFG.thresholds;
    const m1c = BUY_CFG.m1;
    const t = tb.t;
    const {
      o, h, l, c, v, delta, oi, oiOpen, rsi6, rsi14, upper, mid, lower, bb, atr, atrPct, vr,
      delta10Sum, deltaRatio, deltaRatio3, deltaRatio10,
      spotDelta, spotDeltaRatio, spotDeltaRatio3, spotCvd, spotVol,
      oiChg1, oiChg3, premZ50, globalLsZ50Buy, topVsGlobalLs, fundingBps, fundingZ50, fundingPct8h,
      ema200, macdDif, macdDea, macdHist, macdHistRising, macdDifRising, macdGoldenCross,
      closePosInBar, lowerWickRatio, bullReject, smallBody, isGreen, greenCloseGtPrev,
      bullAbsorption, volDry, sweepLow20, failedBreakBbLow, touchBbLow20, bbDetachLow,
      distMa20Atr, ma20Slope3Atr, distLow20Atr, holdMa20_2, holdMa20_3, priorInUptrend,
      rsi6RiseFromMin20, rsi6Chg1, rsi6TurnUp, rsi6BullDiv, rsi14BullDiv,
      futCvdBullDiv20, spotCvdBullDiv20, oiFlushProxy, reclaimValAtT,
    } = tb;

    // Anti-Late Context (exact port of btc_buy_bot/strategies/risk_flags.py)
    const earlyOk = (isFin(distLow20Atr[t]) && isFin(bb[t]) && isFin(rsi6[t]))
      ? (distLow20Atr[t] <= th.early_max_dist_low20_atr && bb[t] <= th.early_max_bb && rsi6[t] < th.early_max_rsi6)
      : null;
    const confirmOk = (isFin(distMa20Atr[t]) && isFin(rsi6[t]))
      ? (distMa20Atr[t] <= th.confirm_max_dist_ma20_atr && rsi6[t] < th.confirm_max_rsi6)
      : null;
    const overextendedT3 = (isFin(distLow20Atr[t]) && distLow20Atr[t] > th.too_late_dist_low20_atr)
      || (isFin(distMa20Atr[t]) && distMa20Atr[t] > th.too_late_ma20_atr && isFin(fundingZ50[t]) && fundingZ50[t] >= th.too_late_funding_z50);

    const d1Pos = isFin(deltaRatio[t]) ? deltaRatio[t] > 0 : null;
    const d3Pos = isFin(deltaRatio3[t]) ? deltaRatio3[t] > 0 : null;
    const d10Pos = isFin(deltaRatio10[t]) ? deltaRatio10[t] > 0 : null;
    const sp1Pos = isFin(spotDeltaRatio[t]) ? spotDeltaRatio[t] > 0 : null;
    const sp3Pos = isFin(spotDeltaRatio3[t]) ? spotDeltaRatio3[t] > 0 : null;
    const fundNegOrLow = isFin(fundingZ50[t]) ? fundingZ50[t] <= 0.0 : null;
    const fundExtreme = triOr([
      isFin(fundingBps[t]) ? fundingBps[t] < 0.0 : null,
      isFin(fundingZ50[t]) ? fundingZ50[t] <= -1.0 : null,
    ]);
    const premDisc = isFin(premZ50[t]) ? premZ50[t] <= -1.0 : null;
    const glsCool = isFin(globalLsZ50Buy[t]) ? globalLsZ50Buy[t] <= 0.0 : null;
    const smartGtCrowd = isFin(topVsGlobalLs[t]) ? topVsGlobalLs[t] > 1.0 : null;
    const vrGe = (thr) => isFin(vr[t]) ? vr[t] >= thr : null;
    const cposGe = (thr) => isFin(closePosInBar[t]) ? closePosInBar[t] >= thr : null;
    const r6RiseGe = (thr) => isFin(rsi6RiseFromMin20[t]) ? rsi6RiseFromMin20[t] >= thr : null;
    const r6ChgPos = isFin(rsi6Chg1[t]) ? rsi6Chg1[t] > 0 : null;
    const atrOk = isFin(atrPct[t]) ? atrPct[t] >= th.atr_pct_min : null;

    // ---- 1. M1 (`BUY_M1_SweepRsi6Macd` — 100% exact port of _eval_m1_single_bar in buy_rules.py) ----
    function evalM1At(idx) {
      if (idx < 22) return { raw: false, c1: null, c2: null, c3: null, c4: null, c5: null, s1: null };
      const wS = Math.max(20, idx - m1c.sweep_lookback_bars);
      const swIdxs = [];
      let swUnk = false;
      for (let k = wS; k < idx; k++) {
        let pLo20 = Infinity;
        for (let m = k - 20; m < k; m++) if (l[m] < pLo20) pLo20 = l[m];
        const rngK = h[k] - l[k];
        const cposK = rngK > 0 ? (c[k] - l[k]) / rngK : NaN;
        const sfp20 = isFin(pLo20) && l[k] < pLo20 && c[k] > pLo20;
        const sfpVal = false;
        let bbSw = false;
        if (isFin(lower[k]) && isFin(atr[k]) && isFin(cposK)) {
          bbSw = l[k] < lower[k] && cposK >= m1c.sweep_close_pos_min && c[k] >= lower[k] - m1c.sweep_bb_atr_tol * atr[k];
        } else { swUnk = true; }
        if (sfp20 || sfpVal || bbSw) swIdxs.push(k);
      }
      let kSw = -1, c1 = swUnk ? null : false;
      if (swIdxs.length) {
        kSw = swIdxs.reduce((best, k) => l[k] < l[best] ? k : best, swIdxs[0]);
        c1 = true;
      }
      let lowSw = Infinity;
      for (let k = wS; k <= idx; k++) if (l[k] < lowSw) lowSw = l[k];
      const c2 = (isFin(c[idx]) && isFin(lower[idx]) && isFin(bb[idx]) && isFin(lowSw))
        ? (c[idx] > lowSw && c[idx] > lower[idx] && bb[idx] >= m1c.bb_min && bb[idx] <= m1c.bb_max) : null;

      let rMin = Infinity, rAny = false;
      for (let k = wS; k < idx; k++) if (isFin(rsi6[k])) { rAny = true; if (rsi6[k] < rMin) rMin = rsi6[k]; }
      let c3 = null;
      if (isFin(rsi6[idx]) && isFin(rsi6[idx - 1]) && rAny) {
        let trapHit = false;
        for (let k = Math.max(0, idx - m1c.rsi6_trap_bars); k < idx; k++) if (isFin(rsi6[k]) && rsi6[k] >= m1c.rsi6_trap_overbought) trapHit = true;
        const rngT = Math.max(h[idx] - l[idx], 1e-9);
        const cposT = (c[idx] - l[idx]) / rngT;
        const heavyRed = c[idx] < o[idx] && cposT < 0.50;
        c3 = (rMin < m1c.rsi6_oversold) && (rsi6[idx] > rsi6[idx - 1]) && ((rsi6[idx] - rMin) >= m1c.rsi6_min_rise)
          && (rsi6[idx] <= m1c.rsi6_max_cap) && !trapHit && !heavyRed;
      }

      let c4 = null;
      if (kSw >= 0) {
        const bStart = Math.max(kSw + 1, idx - 3);
        if (bStart >= idx) c4 = false;
        else {
          let sumV = 0, cntV = 0, okV = true;
          for (let k = bStart; k < idx; k++) { if (isFin(v[k])) { sumV += v[k]; cntV++; } else okV = false; }
          if (okV && cntV > 0 && isFin(v[kSw])) {
            const vb = sumV / cntV;
            c4 = (vb < m1c.vol_dry_ratio_sweep * v[kSw]) || (isFin(tb.vMa20[idx]) && vb < tb.vMa20[idx]);
          }
        }
      } else {
        const bStart = Math.max(0, idx - 3);
        let sumV = 0, cntV = 0, okV = true;
        for (let k = bStart; k < idx; k++) { if (isFin(v[k])) { sumV += v[k]; cntV++; } else okV = false; }
        if (okV && cntV > 0 && isFin(tb.vMa20[idx])) c4 = (sumV / cntV) < tb.vMa20[idx];
      }

      let c5 = null;
      if (isFin(macdHist[idx]) && isFin(macdHist[idx - 1]) && isFin(macdDif[idx]) && isFin(macdDif[idx - 1]) && isFin(ema200[idx])) {
        const hr = macdHist[idx] > macdHist[idx - 1];
        const dr = macdDif[idx] > macdDif[idx - 1];
        c5 = (c[idx] > ema200[idx]) ? hr : (hr && dr);
      }

      const refSpIdx = kSw >= 0 ? kSw : wS;
      let s1 = null;
      if (isFin(spotCvd[idx]) && isFin(spotCvd[refSpIdx]) && isFin(tb.vMa20[idx])) {
        s1 = (spotCvd[idx] - spotCvd[refSpIdx]) >= -m1c.spot_cvd_drop_vol_mult * tb.vMa20[idx];
      }
      return { raw: c1 === true && c2 === true && c3 === true && c4 === true && c5 === true && s1 === true, c1, c2, c3, c4, c5, s1 };
    }
    const m1Now = evalM1At(t);
    let m1Cooldown = false;
    if (m1Now.raw) {
      const simS = Math.max(22, t - 24);
      let lastS = -999;
      for (let j = simS; j < t; j++) {
        if (j - lastS < 8) continue;
        if (evalM1At(j).raw) lastS = j;
      }
      if (t - lastS < 8) m1Cooldown = true;
    }
    const sM1 = finalizeBuyStrategy('M1', 'BUY_M1_SweepRsi6Macd', 'Quét hỗ trợ + Tách BOLL DN + RSI(6) hồi nhẹ + MACD', 'TRIGGER_T1', 'STAGE1_EARLY', [
      ['Quét thanh khoản hỗ trợ 1–8n (Đáy 20n / BOLL DN)', m1Now.c1],
      ['Tách vào trong BOLL DN (%b 0.05–0.48, giữ trên đáy quét)', m1Now.c2],
      ['RSI(6) < 30 hồi nhẹ (+4.5..≤45, không bẫy quá mua)', m1Now.c3],
      ['Volume nhịp đi ngang cạn dần (<0.85x sweep hoặc <MA20)', m1Now.c4],
      ['Bộ lọc MACD (12,26,9) + EMA200 Grade A/B', m1Now.c5],
    ], [['Spot CVD không xả sập so với nến quét', m1Now.s1]], 1, true, 'BUY', true);
    if (m1Cooldown && sM1.status === 'BUY') sM1.status = 'WATCH';

    // ---- 2..13: Remaining 12 active btc_buy_bot strategies (100% exact buy_rules.py) ----
    const sBUY04 = finalizeBuyStrategy('BUY04', 'BUY_N4_DivVolRev', 'Phân kỳ tăng + Volume hấp thụ + Delta dương', 'TRIGGER_T1', 'STAGE1_EARLY', [
      ['Phân kỳ tăng (RSI6/RSI14/FutCVD/SpotCVD)', triOr([rsi6BullDiv[t], rsi14BullDiv[t], futCvdBullDiv20[t], spotCvdBullDiv20[t]])],
      ['Volume ≥ 1.2x MA20', vrGe(1.2)],
      ['Futures Delta > 0', d1Pos],
      ['Đóng cửa nửa trên nến (≥50%)', cposGe(0.50)],
    ], [['Funding Z50 ≤ 0.0', fundNegOrLow], ['Râu dưới ≥ 30% biên độ', isFin(lowerWickRatio[t]) ? lowerWickRatio[t] >= 0.30 : null]], 1, earlyOk);

    const sBUY02 = finalizeBuyStrategy('BUY02', 'BUY_N2_CrowdSqueeze', 'Funding/Premium cực âm + Quét đáy/OI Flush', 'TRIGGER_T1', 'STAGE1_EARLY', [
      ['Funding <0 / Z50≤-1 hoặc Prem Z50≤-1', triOr([fundExtreme, premDisc])],
      ['Quét đáy 20n / Phá BB dưới giả / OI Flush', triOr([sweepLow20[t], failedBreakBbLow[t], oiFlushProxy[t]])],
      ['Futures Delta > 0 hoặc Nến xanh', triOr([d1Pos, isGreen[t]])],
      ['Volume ≥ 1.0x MA20', vrGe(1.0)],
    ], [['Global L/S Z50 ≤ 0.0', glsCool], ['Spot Delta > 0', sp1Pos]], 1, earlyOk);

    // BUY08 exact Branch A OR Branch B (buy_rules.py lines 761-818)
    const b8a1 = triOr([sweepLow20[t], failedBreakBbLow[t], bullAbsorption[t]]);
    const b8a2 = vrGe(1.2);
    const b8a3 = d1Pos;
    const b8a4 = triOr([fundNegOrLow, isFin(premZ50[t]) ? premZ50[t] <= -0.5 : null, isFin(spotDeltaRatio[t]) ? spotDeltaRatio[t] > 0.02 : null]);
    const brA = triAnd([b8a1, b8a2, b8a3, b8a4]);
    const b8b1 = triAnd([r6RiseGe(12.0), r6ChgPos]);
    const b8b2 = isFin(deltaRatio3[t]) ? deltaRatio3[t] > 0.02 : null;
    const b8b3 = d10Pos;
    const b8b4 = vrGe(1.0);
    const b8b5 = fundNegOrLow;
    const brB = triAnd([b8b1, b8b2, b8b3, b8b4, b8b5]);
    const aSc = [b8a1, b8a2, b8a3, b8a4].filter((x) => x === true).length;
    const bSc = [b8b1, b8b2, b8b3, b8b4, b8b5].filter((x) => x === true).length;
    const useA = brA === true || (brB !== true && (aSc / 4.0) >= (bSc / 5.0));
    const b8Checks = useA ? [
      ['Quét đáy 20n / Phá BB dưới giả / Bull Absorption', b8a1],
      ['Volume ≥ 1.2x MA20', b8a2],
      ['Futures Delta > 0', b8a3],
      ['Funding Z50≤0 / Prem≤-0.5 / SpotDelta>2%', b8a4],
    ] : [
      ['RSI6 bật ≥ 12 từ đáy 20n & đang tăng', b8b1],
      ['Futures Delta 3n > +2% vol', b8b2],
      ['Futures Delta 10n > 0', b8b3],
      ['Volume ≥ 1.0x MA20', b8b4],
      ['Funding Z50 ≤ 0.0', b8b5],
    ];
    const sBUY08 = finalizeBuyStrategy('BUY08', 'BUY_N8_HybridCore', useA ? 'Hybrid Core (Nhánh A)' : 'Hybrid Core (Nhánh B)', 'TRIGGER_T1', 'STAGE1_EARLY', b8Checks, [], 0, earlyOk);
    const orAB = triOr([brA, brB]);
    if (orAB === true && earlyOk === true) sBUY08.status = 'BUY';
    else if (orAB === true && earlyOk === false) sBUY08.status = 'LATE';
    else if (orAB === null && sBUY08.status === 'FALSE') sBUY08.status = 'UNKNOWN';

    const sINV07 = finalizeBuyStrategy('INV_BUY07', 'INV_BUY07_FailBBDelta', 'Phá BB dưới giả + Delta & Delta10 dương + ATR% cao', 'SNIPER_T1', 'STAGE1_EARLY', [
      ['Phá BB dưới thất bại (Low≤Lower & Close>Lower)', failedBreakBbLow[t]],
      ['Futures Delta > 0', isFin(delta[t]) ? delta[t] > 0 : null],
      ['Delta tích lũy 10 nến > 0', isFin(delta10Sum[t]) ? delta10Sum[t] > 0 : null],
      ['Biến động cao ATR14/Close ≥ 1.2%', atrOk],
    ], [], 0, true);

    // BUY07 exact fresh_h2 (buy_rules.py lines 845-880)
    let freshH2 = null;
    if (t >= 11 && isFin(c[t - 2]) && isFin(mid[t - 2])) {
      let okW = true, cntBelow = 0;
      for (let k = t - 11; k < t - 1; k++) {
        if (!isFin(c[k]) || !isFin(mid[k])) { okW = false; break; }
        if (c[k] <= mid[k]) cntBelow++;
      }
      if (okW) freshH2 = holdMa20_2[t] && (c[t - 2] <= mid[t - 2]) && (cntBelow >= 3);
    }
    const sBUY07 = finalizeBuyStrategy('BUY07', 'BUY_N7_MA20Confirm2B', 'Xác nhận giữ MA20 (2 nến) + Delta10 dương', 'CONFIRM_T2', 'STAGE2_CONFIRM', [
      ['Lần đầu giữ Close > MA20 2 nến (sau ≥3/10n dưới MA20)', freshH2],
      ['Futures Delta 10 nến > 0', d10Pos],
      ['Volume ≥ 0.9x MA20', vrGe(0.9)],
    ], [
      ['Spot Delta 3 nến > 0', sp3Pos],
      ['OI 3 nến tăng > 0', isFin(oiChg3[t]) ? oiChg3[t] > 0 : null],
      ['Độ dốc MA20 3n > -0.05 ATR', isFin(ma20Slope3Atr[t]) ? ma20Slope3Atr[t] > -0.05 : null],
    ], 1, confirmOk, 'CONFIRM');

    // BUY09 exact fresh_h3 (buy_rules.py lines 885-916)
    let freshH3 = null;
    if (t >= 17 && isFin(c[t - 3]) && isFin(mid[t - 3])) {
      let okW = true, cntBelow = 0;
      for (let k = t - 17; k < t - 2; k++) {
        if (!isFin(c[k]) || !isFin(mid[k])) { okW = false; break; }
        if (c[k] <= mid[k]) cntBelow++;
      }
      if (okW) freshH3 = holdMa20_3[t] && (c[t - 3] <= mid[t - 3]) && (cntBelow >= 5);
    }
    const sBUY09 = finalizeBuyStrategy('BUY09', 'BUY_N9_TrendConfirm3B', 'Xác nhận mạnh giữ MA20 (3 nến) + Cầu nối tiếp', 'CONFIRM_T2', 'STAGE2_CONFIRM', [
      ['Lần đầu giữ Close > MA20 3 nến (sau ≥5/15n dưới MA20)', freshH3],
      ['Futures Delta 10 nến > 0', d10Pos],
      ['Spot Delta 3n > 0 hoặc Funding Z50 ≤ 0.5', triOr([sp3Pos, isFin(fundingZ50[t]) ? fundingZ50[t] <= 0.5 : null])],
    ], [], 0, confirmOk, 'CONFIRM');

    const sBUY01 = finalizeBuyStrategy('BUY01', 'BUY_N1_AbsorbFlow', 'Hấp thụ lực bán & Quét thanh khoản đáy', 'REFERENCE', 'STAGE1_EARLY', [
      ['Quét đáy 20n / Phá BB dưới giả / Bull Absorption', triOr([sweepLow20[t], failedBreakBbLow[t], bullAbsorption[t]])],
      ['Volume ≥ 1.3x MA20', vrGe(1.3)],
      ['Futures Delta > 0 hoặc Spot Delta > 0', triOr([d1Pos, sp1Pos])],
      ['Đóng cửa nửa trên nến (≥50%)', cposGe(0.50)],
    ], [['Futures Delta 3n > 0', d3Pos], ['RSI6 bật ≥ 5 điểm từ đáy 20n', r6RiseGe(5.0)]], 1, earlyOk);

    const sBUY03 = finalizeBuyStrategy('BUY03', 'BUY_N3_SpotSmartFlow', 'Dòng tiền Spot & Smart Money (không giới hạn BB)', 'REFERENCE', 'STAGE1_EARLY', [
      ['BB %b ≤ 0.45', isFin(bb[t]) ? bb[t] <= 0.45 : null],
      ['Spot Delta 3n > +3% vol', isFin(spotDeltaRatio3[t]) ? spotDeltaRatio3[t] > 0.03 : null],
      ['Futures Delta 3n > 0', d3Pos],
      ['Volume ≥ 1.0x MA20', vrGe(1.0)],
      ['RSI6 đang tăng (chg1 > 0)', r6ChgPos],
      ['Nến xanh (Close > Open)', isGreen[t]],
    ], [['Funding Z50 ≤ 0.0', fundNegOrLow], ['Top/Global L/S > 1.0', smartGtCrowd]], 1, earlyOk);

    const sBUY05 = finalizeBuyStrategy('BUY05', 'BUY_N5_VALReclaim', 'Tái chiếm VAL Volume Profile (15m-proxy H1/H4)', 'REFERENCE', 'STAGE1_EARLY', [
      ['Tái chiếm VAL (Low≤VAL & Close>VAL)', tb.tf === '15m' ? null : reclaimValAtT],
      ['Volume ≥ 1.1x MA20', vrGe(1.1)],
      ['Futures Delta > 0 hoặc Spot Delta > 0', triOr([d1Pos, sp1Pos])],
      ['Nến xanh (Close > Open)', isGreen[t]],
    ], [['Funding Z50 ≤ 0.0', fundNegOrLow], ['RSI6 đang tăng (chg1 > 0)', r6ChgPos]], 1, earlyOk);

    const sBUY06 = finalizeBuyStrategy('BUY06', 'BUY_N6_UptrendPullback', 'Nhịp chỉnh trong xu hướng tăng (EMA20 > EMA50)', 'REFERENCE', 'CONTINUATION', [
      ['Đang trong Uptrend (Close[t-1]>EMA50 & EMA20>EMA50)', priorInUptrend[t]],
      ['BB %b ≤ 0.35', isFin(bb[t]) ? bb[t] <= 0.35 : null],
      ['Futures Delta 3n > 0', d3Pos],
      ['Nến xanh (Close > Open)', isGreen[t]],
      ['Volume ≥ 0.9x MA20', vrGe(0.9)],
    ], [['Spot Delta > 0', sp1Pos], ['Funding Z50 ≤ 0.5', isFin(fundingZ50[t]) ? fundingZ50[t] <= 0.5 : null]], 1, earlyOk);

    const sINV09 = finalizeBuyStrategy('INV_BUY09', 'INV_BUY09_CrowdShort', 'Đám đông cực bi quan (BB≤0.25 & GLS Z50≤-1.5)', 'SMALL_SAMPLE', 'STAGE1_EARLY', [
      ['BB %b ≤ 0.25', isFin(bb[t]) ? bb[t] <= 0.25 : null],
      ['Global L/S Z50 ≤ -1.5', isFin(globalLsZ50Buy[t]) ? globalLsZ50Buy[t] <= -1.5 : null],
    ], [], 0, true);

    const sINV1112 = {
      side: 'BUY', name: 'INV_BUY11_12', code: 'INV_BUY11_12_TickVP',
      title: 'Footprint Sell Absorption & VP Tick (dự kiến)', role: 'RESEARCH', stage: 'UNKNOWN',
      status: 'UNKNOWN', score_passed: 0, score_total: 0, score_str: '0/0',
      core_str: '0/0', support_str: '0/0',
      passed_items: [], missing_items: [],
      unknown_items: ['Chưa chốt ngưỡng kiểm định 5 năm (chỉ có mẫu 30 ngày H1)'],
      reason_summary: 'Thiếu dữ liệu: Chưa chốt ngưỡng kiểm định 5 năm',
    };

    // ---- 14..23: Remaining 10 Inverted Research BUY combos (exact phase3_4_combinations_backtest.py) ----
    const rejOrGreen = bullReject[t] || greenCloseGtPrev[t];
    const volAny = volDry[t] || bullAbsorption[t];
    const body = Math.abs(c[t] - o[t]);
    const smallGreenCandle = smallBody[t] || bullReject[t] || (isGreen[t] && isFin(atr[t]) && body <= 0.5 * atr[t]);
    const stalled = isFin(atr[t]) && Math.abs(c[t] - c[t - 3]) <= 0.5 * atr[t];

    let d3HasNan = false, d3s = 0, v3s = 0, p5HasNan = false, p5s = 0;
    for (let k = t - 2; k <= t; k++) { if (!isFin(delta[k])) d3HasNan = true; else d3s += delta[k]; v3s += v[k]; }
    for (let k = t - 7; k <= t - 3; k++) { if (!isFin(delta[k])) p5HasNan = true; else p5s += delta[k]; }
    const flow = (!d3HasNan && v3s > 0) ? (d3s / v3s) : NaN;
    const flatAfterSell = (d3HasNan || p5HasNan || !isFin(flow)) ? null : (p5s < 0 && Math.abs(flow) <= th.cvd_flat);

    const oiUp = (isFin(oi[t]) && isFin(oiOpen[t])) ? oi[t] > oiOpen[t] : null;
    const oiRise3 = (t >= 3 && isFin(oi[t]) && isFin(oi[t - 3]) && oi[t - 3] > 0) ? ((oi[t] / oi[t - 3] - 1.0) >= th.oi_drop) : null;
    const oiConsecUp = (t >= 2 && isFin(oi[t]) && isFin(oi[t - 1]) && isFin(oi[t - 2])) ? (oi[t] > oi[t - 1] && oi[t - 1] > oi[t - 2]) : null;
    const oiRise = triOr([oiRise3, oiConsecUp]);
    const oiFlatUp = (t >= 3 && isFin(oi[t]) && isFin(oi[t - 3])) ? (oi[t] >= oi[t - 3] * 0.999) : null;
    let priorOiDown = null;
    if (t >= 9 && isFin(oi[t - 9])) {
      let mn = Infinity, hasF = false;
      for (let k = t - 4; k < t; k++) if (isFin(oi[k])) { hasF = true; if (oi[k] < mn) mn = oi[k]; }
      if (hasF) priorOiDown = mn < oi[t - 9];
    }
    const oiTurnUp = triAnd([oiUp, priorOiDown]);
    const oiDown3 = (t >= 3 && isFin(oi[t]) && isFin(oi[t - 3])) ? (oi[t] < oi[t - 3]) : null;
    const oiAbnormalBuy = triOr([oiRise, triAnd([stalled, oiDown3])]);

    // Double bottom (INV_BUY02)
    const qb = l[t] <= l[t - 1] ? t : t - 1;
    let pb = -1;
    if (isFin(atr[t])) {
      const minI = Math.max(1, qb - 30);
      for (let i = qb - 2; i >= minI; i--) {
        if (l[i] <= l[i - 1] && l[i] < l[i + 1] && l[qb] <= l[i] + th.peak_atr * atr[t]) {
          const maxPQ = Math.max(l[i], l[qb]);
          let midMinL = Infinity, midMaxH = -Infinity;
          for (let k = i + 1; k < qb; k++) {
            if (l[k] < midMinL) midMinL = l[k];
            if (h[k] > midMaxH) midMaxH = h[k];
          }
          if (midMinL >= maxPQ && (midMaxH - maxPQ) >= 0.5 * atr[t]) { pb = i; break; }
        }
      }
    }
    const twoBot = pb >= 0;
    const divBot = twoBot && isFin(rsi6[pb]) && isFin(rsi6[qb]) && rsi6[pb] < th.rsi_oversold && (rsi6[qb] - rsi6[pb]) >= th.rsi_div;
    let cvdivBot = false;
    if (twoBot) {
      let anyNan = false, segSum = 0;
      for (let k = pb + 1; k <= qb; k++) { if (!isFin(delta[k])) { anyNan = true; break; } segSum += delta[k]; }
      cvdivBot = anyNan ? null : (segSum > 0);
    }
    const bb2Bot = twoBot && isFin(bb[pb]) && isFin(bb[qb]) && bb[pb] <= th.bb_near_low && bb[qb] <= th.bb_near_low;
    const vol2Bot = twoBot && v[qb] < v[pb];

    // Sideways bottom (INV_BUY03)
    let sideBot = false;
    if (isFin(atr[t]) && t >= 25) {
      let lAMin = Infinity;
      for (let k = t - 19; k <= t; k++) if (l[k] < lAMin) lAMin = l[k];
      for (let nn = 4; nn <= 12; nn++) {
        let zhMax = -Infinity, zlMin = Infinity, zcMax = -Infinity, bcMax = -Infinity;
        for (let k = t - nn + 1; k <= t; k++) {
          if (h[k] > zhMax) zhMax = h[k];
          if (l[k] < zlMin) zlMin = l[k];
          if (c[k] > zcMax) zcMax = c[k];
        }
        for (let k = t - nn - 7; k <= t - nn; k++) if (c[k] > bcMax) bcMax = c[k];
        if ((zhMax - zlMin) <= th.sideways_atr * atr[t] && zlMin <= lAMin + atr[t] && zcMax < bcMax - atr[t]) {
          sideBot = true; break;
        }
      }
    }

    // Prior swing support (INV_BUY04)
    let priorSup = false;
    if (isFin(atr[t]) && t >= 60) {
      const tol = th.peak_atr * atr[t];
      for (let i = t - 59; i < t - 2; i++) {
        if (Math.abs(l[t] - l[i]) <= tol && l[i] < l[i - 1] && l[i] < l[i + 1]) { priorSup = true; break; }
      }
    }

    // Drop sequence (INV_SGK_BUY)
    let h20M = -Infinity, l20M = Infinity, iMaxH = 0, iMinL = 0;
    for (let k = t - 19; k <= t; k++) {
      if (h[k] > h20M) { h20M = h[k]; iMaxH = k; }
      if (l[k] < l20M) { l20M = l[k]; iMinL = k; }
    }
    const dropSeq = isFin(atr[t]) && (h20M - l20M) >= 2.0 * atr[t] && iMinL > iMaxH;
    const sgkBotCvd = triOr([cvdivBot, isFin(flow) ? (flow < -th.cvd_flat && stalled) : null]);

    const sINV01 = finalizeBuyStrategy('INV_BUY01', 'INV_BUY01_Exhaust', 'Đảo chiều SELL01: Suy kiệt bán đáy', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['RSI6 quay đầu lên từ <30', rsi6TurnUp[t]], ['BB tách dải dưới', bbDetachLow[t]],
      ['Volume cạn', volDry[t]], ['Nến nhỏ/râu dưới từ chối', smallBody[t] || bullReject[t]],
    ], [['CVD chững sau bán', flatAfterSell], ['OI quay đầu tăng', oiTurnUp]], 1, true);

    const sINV02 = finalizeBuyStrategy('INV_BUY02', 'INV_BUY02_DblBotDiv', 'Đảo chiều SELL02: 2 đáy phân kỳ', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['Cấu trúc 2 đáy', twoBot], ['Phân kỳ RSI6 đáy', divBot], ['Phân kỳ CVD đáy', cvdivBot], ['Nến từ chối/xanh', rejOrGreen],
    ], [['2 đáy vùng BB thấp', bb2Bot], ['Vol đáy 2 giảm/hấp thụ', vol2Bot || bullAbsorption[t]], ['OI đi ngang/tăng', oiFlatUp]], 2, true);

    const sINV03 = finalizeBuyStrategy('INV_BUY03', 'INV_BUY03_SideOI', 'Đảo chiều SELL03: Sideway đáy + OI tăng', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['Đi ngang vùng đáy', sideBot], ['OI tăng rõ', oiRise], ['RSI6 quay đầu lên', rsi6TurnUp[t]], ['BB tách dải dưới', bbDetachLow[t]],
    ], [['CVD chững sau bán', flatAfterSell], ['Volume cạn', volDry[t]], ['Nến nhỏ/từ chối/xanh nhỏ', smallGreenCandle]], 2, true);

    const sINV04 = finalizeBuyStrategy('INV_BUY04', 'INV_BUY04_SupConf', 'Đảo chiều SELL04: Hội tụ vùng hỗ trợ', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['Chạm BB dưới', touchBbLow20[t]], ['Hỗ trợ cũ', priorSup], ['RSI6 quay đầu lên', rsi6TurnUp[t]],
      ['Nến từ chối đáy', bullReject[t]], ['Delta > 0', d1Pos], ['OI tăng', oiUp], ['Volume cạn/hấp thụ', volAny],
    ], [], 0, true);

    const sINV_SGK = finalizeBuyStrategy('INV_SGK_BUY', 'INV_SGK_BUY', 'Đảo chiều SGK: Bộ chuẩn 7 đk đáy', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['Nhịp giảm ≥2 ATR', dropSeq], ['Chạm BB dưới/Hỗ trợ cũ', touchBbLow20[t] || priorSup],
      ['RSI6 hồi/Phân kỳ', rsi6TurnUp[t] || divBot], ['Nến từ chối/xanh', rejOrGreen],
    ], [['Vol cạn/hấp thụ', volAny], ['CVD phân kỳ/chững', sgkBotCvd], ['BB tách dải dưới', bbDetachLow[t]], ['OI bất thường đáy', oiAbnormalBuy]], 3, true);

    const sINV05 = finalizeBuyStrategy('INV_BUY05', 'INV_BUY05_SweepPrem', 'Đảo chiều SELL05: Sweep Low20 + Prem âm', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['Quét đáy 20 nến', sweepLow20[t]], ['Premium Z50 ≤ -1.0', premDisc],
    ], [], 0, true);

    const sINV06 = finalizeBuyStrategy('INV_BUY06', 'INV_BUY06_SweepDelta', 'Đảo chiều SELL06: Sweep Low20 + Delta+ + ATR%', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['Quét đáy 20 nến', sweepLow20[t]], ['Delta > 0', d1Pos], ['ATR% ≥ 1.2%', atrOk],
    ], [], 0, true);

    const sINV08 = finalizeBuyStrategy('INV_BUY08', 'INV_BUY08_B02ATR', 'Đảo chiều SELL08: INV_BUY02 + ATR%', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['INV_BUY02 đạt', sINV02.status === 'BUY' ? true : (sINV02.status === 'UNKNOWN' ? null : false)],
      ['ATR% ≥ 1.2%', atrOk],
    ], [], 0, true);

    const sINV10 = finalizeBuyStrategy('INV_BUY10', 'INV_BUY10_RSIBounce', 'Đảo chiều SELL10: RSI6 bật ≥15đ từ đáy', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['RSI6 hồi ≥15đ từ đáy 20n', r6RiseGe(15.0)], ['RSI6 đang tăng', r6ChgPos],
    ], [], 0, true);

    const qbA = triAnd([sweepLow20[t], d1Pos]);
    const qbB = triAnd([failedBreakBbLow[t], d1Pos, d10Pos]);
    const qbC = sINV02.status === 'BUY' ? true : (sINV02.status === 'UNKNOWN' ? null : false);
    const sINV_QCORE = finalizeBuyStrategy('INV_QCORE_BUY', 'INV_QCORE_BUY', 'Đảo chiều Q-Core đáy (Research)', 'INVERTED_REF', 'RESEARCH_5Y', [
      ['ATR% ≥ 1.2%', atrOk], ['Đạt nhánh A / B / C đáy', triOr([qbA, qbB, qbC])],
    ], [], 0, true);

    // 5 BUY Risk Flags (exact port of btc_buy_bot/strategies/risk_flags.py)
    const rf = BUY_CFG.risk_flags;
    const riskFlags = [];
    if (isFin(spotDeltaRatio3[t]) && spotDeltaRatio3[t] < rf.spot_delta3_deep_neg) {
      riskFlags.push(`Spot Delta 3 nến âm sâu (${(spotDeltaRatio3[t] * 100).toFixed(1)}% < -3%) — cảnh báo hồi do Futures/short-cover`);
    }
    if (isFin(globalLsZ50Buy[t]) && globalLsZ50Buy[t] >= rf.global_ls_z50_crowded_long) {
      riskFlags.push(`Global L/S Z50 cao (${globalLsZ50Buy[t] >= 0 ? '+' : ''}${globalLsZ50Buy[t].toFixed(2)} ≥ +1.2) — đám đông ôm Long đông, dễ quét đáy 2`);
    }
    if (isFin(fundingPct8h[t]) && fundingPct8h[t] >= rf.funding_high_pct_8h) {
      riskFlags.push(`Funding dương cao (+${fundingPct8h[t].toFixed(4)}%/8h ≥ +0.03%) — chi phí giữ LONG cao, dễ bẫy Long`);
    }
    if (isFin(vr[t]) && vr[t] <= rf.vol_dry_ratio) {
      riskFlags.push(`Volume cạn (${vr[t].toFixed(2)}x ≤ 0.8x MA20) — rủi ro đáy giả / thiếu lực hấp thụ`);
    }
    if (isFin(ema200[t]) && c[t] < ema200[t]) {
      riskFlags.push('Giá vẫn dưới EMA200 — cấu trúc dài hạn chưa đảo hoàn toàn');
    }

    const active13 = [sM1, sBUY04, sBUY02, sBUY08, sINV07, sBUY07, sBUY09, sBUY01, sBUY03, sBUY05, sBUY06, sINV09, sINV1112];
    const inverted10 = [sINV01, sINV02, sINV03, sINV04, sINV_SGK, sINV05, sINV06, sINV08, sINV10, sINV_QCORE];
    const all23 = [...active13, ...inverted10];

    return {
      strategies: all23,
      active_bot_13: active13,
      inverted_research_10: inverted10,
      t1_triggered: active13.filter((s) => s.status === 'BUY' && (s.role === 'TRIGGER_T1' || s.role === 'SNIPER_T1')),
      t2_confirmed: active13.filter((s) => s.status === 'CONFIRM' && s.role === 'CONFIRM_T2'),
      ref_triggered: all23.filter((s) => s.status === 'BUY' && !['TRIGGER_T1', 'SNIPER_T1', 'CONFIRM_T2'].includes(s.role)),
      watching: all23.filter((s) => s.status === 'WATCH'),
      late_hits: all23.filter((s) => s.status === 'LATE'),
      unknowns: all23.filter((s) => s.status === 'UNKNOWN'),
      risk_flags: riskFlags,
      timing: {
        early_anti_late_ok: earlyOk, confirm_anti_late_ok: confirmOk, overextended_t3: overextendedT3,
        dist_low20_atr: distLow20Atr[t], dist_ma20_atr: distMa20Atr[t],
      },
    };
  }

  // =========================================================================
  // 4. EXACT ML V3.0 FEATURE PIPELINE & A4 / A5 GBDT / 5-PATH INFERENCE
  //    (100% parity with `train_and_audit_v2.py` + `deep_audit_v2.py` + `export_model_v3.py`)
  // =========================================================================
  function ewmAlpha(arr, alpha, minP = 1) {
    const out = new Array(arr.length).fill(NaN);
    let prev = NaN, cnt = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!isFin(v)) { out[i] = cnt >= minP ? prev : NaN; continue; }
      cnt++;
      prev = isFin(prev) ? (alpha * v + (1.0 - alpha) * prev) : v;
      out[i] = cnt >= minP ? prev : NaN;
    }
    return out;
  }

  function wilderRsiEwm(closes, period) {
    const n = closes.length;
    const g = new Array(n).fill(NaN);
    const l = new Array(n).fill(NaN);
    for (let i = 1; i < n; i++) {
      const d = closes[i] - closes[i - 1];
      g[i] = d > 0 ? d : 0;
      l[i] = d < 0 ? -d : 0;
    }
    const ag = ewmAlpha(g, 1.0 / period, period);
    const al = ewmAlpha(l, 1.0 / period, period);
    return closes.map((_, i) => {
      if (!isFin(ag[i]) || !isFin(al[i])) return NaN;
      if (al[i] === 0) return ag[i] === 0 ? 50.0 : 100.0;
      return 100.0 - 100.0 / (1.0 + ag[i] / al[i]);
    });
  }

  function rollingMedian(arr, w) {
    const out = new Array(arr.length).fill(NaN);
    for (let i = w - 1; i < arr.length; i++) {
      const vals = [];
      for (let k = i - w + 1; k <= i; k++) if (isFin(arr[k])) vals.push(arr[k]);
      if (vals.length < w) continue;
      vals.sort((a, b) => a - b);
      const m = vals.length >> 1;
      out[i] = (vals.length & 1) ? vals[m] : 0.5 * (vals[m - 1] + vals[m]);
    }
    return out;
  }

  function rollingStdSample(arr, w) {
    const out = new Array(arr.length).fill(NaN);
    for (let i = w - 1; i < arr.length; i++) {
      let s = 0, cnt = 0;
      for (let k = i - w + 1; k <= i; k++) if (isFin(arr[k])) { s += arr[k]; cnt++; }
      if (cnt < w) continue;
      const m = s / cnt;
      let v = 0;
      for (let k = i - w + 1; k <= i; k++) { const d = arr[k] - m; v += d * d; }
      out[i] = Math.sqrt(v / (cnt - 1));
    }
    return out;
  }

  function rollingMax(arr, w, minP) {
    const mp = minP == null ? w : minP;
    const out = new Array(arr.length).fill(NaN);
    for (let i = 0; i < arr.length; i++) {
      let mx = -Infinity, cnt = 0;
      for (let k = Math.max(0, i - w + 1); k <= i; k++) if (isFin(arr[k])) { if (arr[k] > mx) mx = arr[k]; cnt++; }
      if (cnt >= mp) out[i] = mx;
    }
    return out;
  }

  function rollingMin(arr, w, minP) {
    const mp = minP == null ? w : minP;
    const out = new Array(arr.length).fill(NaN);
    for (let i = 0; i < arr.length; i++) {
      let mn = Infinity, cnt = 0;
      for (let k = Math.max(0, i - w + 1); k <= i; k++) if (isFin(arr[k])) { if (arr[k] < mn) mn = arr[k]; cnt++; }
      if (cnt >= mp) out[i] = mn;
    }
    return out;
  }

  function computeA4FeatureVectorAtLast(futBars, oiCloseArr) {
    const n = futBars.length;
    const t = n - 1;
    const o = futBars.map((b) => b.o);
    const h = futBars.map((b) => b.h);
    const l = futBars.map((b) => b.l);
    const c = futBars.map((b) => b.c);
    const v = futBars.map((b) => b.v);
    const delta = futBars.map((b) => (isFin(b.tb) && isFin(b.v)) ? (2 * b.tb - b.v) : 0.0);

    const ma20 = rollingMeanStrict(c, 20, 20);
    const ema50 = ewmSpan(c, 50);
    const ema200 = ewmSpan(c, 200);
    const bbSd = rollingStdPop(c, 20, 20);
    const bbUp = ma20.map((m, i) => m + 2.0 * bbSd[i]);
    const bbDn = ma20.map((m, i) => m - 2.0 * bbSd[i]);
    const bbSpan = bbUp.map((u, i) => u - bbDn[i]);
    const bb = c.map((ci, i) => bbSpan[i] > 0 ? (ci - bbDn[i]) / bbSpan[i] : NaN);
    const bbWidth = bbSpan.map((s, i) => ma20[i] > 0 ? s / ma20[i] : NaN);
    const bbWidthMed20 = rollingMedian(bbWidth, 20);

    const tr = c.map((_, i) => i === 0 ? (h[i] - l[i]) : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
    const atr14 = ewmAlpha(tr, 1.0 / 14.0, 14);
    const atrMed20 = rollingMedian(atr14, 20);
    const atrPct = atr14.map((a, i) => c[i] > 0 ? a / c[i] * 100.0 : NaN);

    const rsi6 = wilderRsiEwm(c, 6);
    const rsi14 = wilderRsiEwm(c, 14);

    const ema12 = ewmSpan(c, 12);
    const ema26 = ewmSpan(c, 26);
    const macdLine = ema12.map((x, i) => x - ema26[i]);
    const macdSig = ewmSpan(macdLine, 9);
    const macdHist = macdLine.map((x, i) => x - macdSig[i]);

    const hi20 = rollingMax(h, 20, 20);
    const lo20 = rollingMin(l, 20, 20);
    const volMa20 = rollingMeanStrict(v, 20, 20);
    const vr20 = v.map((vi, i) => volMa20[i] > 0 ? vi / volMa20[i] : NaN);
    const volMa3 = rollingMeanStrict(v, 3, 3);
    const volMa10 = rollingMeanStrict(v, 10, 10);
    const d1 = delta.map((di, i) => v[i] > 0 ? di / v[i] : NaN);
    const d3Sum = rollingSumStrict(delta, 3, 3);
    const v3Sum = rollingSumStrict(v, 3, 3);
    const d3 = d3Sum.map((x, i) => v3Sum[i] > 0 ? x / v3Sum[i] : NaN);
    const d10Sum = rollingSumStrict(delta, 10, 10);
    const v10Sum = rollingSumStrict(v, 10, 10);
    const d10 = d10Sum.map((x, i) => v10Sum[i] > 0 ? x / v10Sum[i] : NaN);

    const rsi6Max5 = rollingMax(rsi6, 5, 5);
    const rsi6Min5 = rollingMin(rsi6, 5, 5);
    const rsi6Max20 = rollingMax(rsi6, 20, 20);
    const rsi6Min20 = rollingMin(rsi6, 20, 20);
    const bbMax20 = rollingMax(bb, 20, 20);
    const bbMin20 = rollingMin(bb, 20, 20);
    const hi10 = rollingMax(h, 10, 10);
    const lo10 = rollingMin(l, 10, 10);
    const r14Max10 = rollingMax(rsi14, 10, 10);
    const r14Min10 = rollingMin(rsi14, 10, 10);
    const hi60Prev = rollingMax(h, 60, 20);
    const lo60Prev = rollingMin(l, 60, 20);

    // Causal OB tracker (exact port of deep_audit_v2.py lines 246-285)
    let activeBear = [], activeBull = [];
    let distBearOb = 4.0, distBullOb = 4.0;
    for (let i = 2; i < n; i++) {
      const ai = atr14[i];
      if (!isFin(ai) || ai <= 0) continue;
      if (activeBear.length) activeBear = activeBear.filter((ob) => c[i] <= ob[1]);
      if (activeBull.length) activeBull = activeBull.filter((ob) => c[i] >= ob[0]);
      if (o[i] - c[i] >= 1.2 * ai) {
        const obHi = h[i - 1];
        const obLo = Math.max(obHi - 1.35 * ai, Math.min(o[i - 1], c[i - 1]));
        activeBear.push([obLo, obHi]);
        if (activeBear.length > 8) activeBear = activeBear.slice(-8);
      }
      if (c[i] - o[i] >= 1.2 * ai) {
        const obLo = l[i - 1];
        const obHi = Math.min(obLo + 1.35 * ai, Math.max(o[i - 1], c[i - 1]));
        activeBull.push([obLo, obHi]);
        if (activeBull.length > 8) activeBull = activeBull.slice(-8);
      }
      if (i === t) {
        const above = activeBear.filter((ob) => ob[1] > c[i] * 1.0003);
        if (above.length) {
          let best = Infinity;
          for (const ob of above) best = Math.min(best, Math.max(0, ob[0] - c[i]));
          distBearOb = Math.min(8.0, best / ai);
        }
        const below = activeBull.filter((ob) => ob[0] < c[i] * 0.9997);
        if (below.length) {
          let best = Infinity;
          for (const ob of below) best = Math.min(best, Math.max(0, c[i] - ob[1]));
          distBullOb = Math.min(8.0, best / ai);
        }
      }
    }

    // OI features at bar t (matching deep_audit_v2.py)
    const oi = oiCloseArr || new Array(n).fill(NaN);
    const oiChg1 = (t >= 1 && isFin(oi[t]) && isFin(oi[t - 1]) && oi[t - 1] > 0) ? clip((oi[t] - oi[t - 1]) / oi[t - 1] * 100.0, -15, 15) : 0.0;
    const oiChg3 = (t >= 3 && isFin(oi[t]) && isFin(oi[t - 3]) && oi[t - 3] > 0) ? clip((oi[t] - oi[t - 3]) / oi[t - 3] * 100.0, -25, 25) : 0.0;
    const oiMa20 = rollingMeanStrict(oi, 20, 20);
    const oiSd20 = rollingStdSample(oi, 20);
    const oiZ20 = (isFin(oi[t]) && isFin(oiMa20[t]) && isFin(oiSd20[t]) && oiSd20[t] > 0) ? clip((oi[t] - oiMa20[t]) / oiSd20[t], -4, 4) : 0.0;

    // Evaluate all 37 base features at bar t
    const at = atr14[t];
    const ret1 = (c[t] - c[t - 1]) / at;
    const ret3 = (c[t] - c[t - 3]) / at;
    const ret5 = (c[t] - c[t - 5]) / at;
    const ret10 = (c[t] - c[t - 10]) / at;
    const ret20 = (c[t] - c[t - 20]) / at;

    const prevAboveUp = (c[t - 1] > bbUp[t - 1]) && (c[t] <= bbUp[t]);
    const prevBelowDn = (c[t - 1] < bbDn[t - 1]) && (c[t] >= bbDn[t]);
    const bbReenter = (prevBelowDn ? 1 : 0) - (prevAboveUp ? 1 : 0);

    const distMa20 = clip((c[t] - ma20[t]) / at, -5, 5);
    const distMa20Sq = Math.sign(distMa20) * Math.pow(Math.min(Math.abs(distMa20), 4.0), 2) / 4.0;
    const rng20 = hi20[t] - lo20[t];

    const nearHi10 = (h[t] >= hi10[t] - 0.25 * at) && (ret5 > 0.4);
    const nearLo10 = (l[t] <= lo10[t] + 0.25 * at) && (ret5 < -0.4);
    const bearDiv = (nearHi10 && rsi14[t] < r14Max10[t] - 4.0) ? -clip((r14Max10[t] - rsi14[t]) / 15.0, 0, 1.5) : 0.0;
    const bullDiv = (nearLo10 && rsi14[t] > r14Min10[t] + 4.0) ? clip((rsi14[t] - r14Min10[t]) / 15.0, 0, 1.5) : 0.0;
    const rsiDiv10 = bearDiv + bullDiv;

    const cvdPriceDiv5 = (ret5 > 0.5 && d3[t] < 0) ? -clip(ret5 * (-d3[t]), 0, 2.0)
      : ((ret5 < -0.5 && d3[t] > 0) ? clip((-ret5) * d3[t], 0, 2.0) : 0.0);

    const barRng = Math.max(h[t] - l[t], 1e-9);
    const bodyRatio = (c[t] - o[t]) / barRng;
    const uWick = h[t] - Math.max(o[t], c[t]);
    const lWick = Math.min(o[t], c[t]) - l[t];
    const wickAsym = (lWick - uWick) / barRng;

    const ema50Sl5 = clip((ema50[t] - ema50[t - 5]) / at, -4, 4);
    const ma20Sl5 = clip((ma20[t] - ma20[t - 5]) / at, -4, 4);
    const bbPos = clip(bb[t] - 0.5, -1, 1);
    const bbWidthRel = clip(bbWidth[t] / bbWidthMed20[t] - 1.0, -0.8, 2.5);
    const rsi6Norm = clip((rsi6[t] - 50.0) / 50.0, -1, 1);
    const rsi6DropMax5 = clip((rsi6[t] - rsi6Max5[t]) / 50.0, -1.5, 0.0);
    const rsi6RiseMin5 = clip((rsi6[t] - rsi6Min5[t]) / 50.0, 0.0, 1.5);
    const macdSlope1 = clip((macdHist[t] - macdHist[t - 1]) / at, -2.0, 2.0);
    const volRatio310 = Math.log(clip(volMa3[t] / Math.max(volMa10[t], 1e-9), 0.2, 5.0));
    const atrRegime = Math.log(clip(at / Math.max(atrMed20[t], 1e-9), 0.3, 3.0));

    const featMap = {
      ema50_slope5_atr: ema50Sl5,
      ema50_slope20_atr: clip((ema50[t] - ema50[t - 20]) / at, -6, 6),
      ma20_slope5_atr: ma20Sl5,
      close_vs_ema200_atr: clip((c[t] - ema200[t]) / at, -6, 6),
      dist_ma20_atr: distMa20,
      dist_ma20_signed_sq: distMa20Sq,
      bb_pos: bbPos,
      bb_width_rel: bbWidthRel,
      bb_reenter: bbReenter,
      pos_range20: clip((c[t] - lo20[t]) / Math.max(rng20, 1e-9) - 0.5, -0.5, 0.5),
      dist_swing_hi20_atr: clip((hi20[t] - c[t]) / at, 0, 6),
      dist_swing_lo20_atr: clip((c[t] - lo20[t]) / at, 0, 6),
      ret1_atr: clip(ret1, -5, 5),
      ret3_atr: clip(ret3, -6, 6),
      ret5_atr: clip(ret5, -7, 7),
      ret10_atr: clip(ret10, -9, 9),
      ret20_atr: clip(ret20, -12, 12),
      ret_decel_3_10: clip((ret3 / 3.0) - (ret10 / 10.0), -3, 3),
      rsi6_norm: rsi6Norm,
      rsi14_norm: clip((rsi14[t] - 50.0) / 50.0, -1, 1),
      rsi6_chg1: clip((rsi6[t] - rsi6[t - 1]) / 50.0, -1.5, 1.5),
      rsi6_chg3: clip((rsi6[t] - rsi6[t - 3]) / 50.0, -1.8, 1.8),
      rsi6_drop_from_max5: rsi6DropMax5,
      rsi6_rise_from_min5: rsi6RiseMin5,
      rsi_div_10: clip(rsiDiv10, -1.5, 1.5),
      macd_hist_atr: clip(macdHist[t] / at, -3.0, 3.0),
      macd_slope1_atr: macdSlope1,
      macd_slope3_atr: clip((macdHist[t] - macdHist[t - 3]) / at, -3.0, 3.0),
      log_vr20: Math.log(clip(vr20[t], 0.1, 8.0)),
      vol_ratio_3_10: volRatio310,
      delta_ratio_1: clip(d1[t], -1, 1),
      delta_ratio_3: clip(d3[t], -1, 1),
      delta_ratio_10: clip(d10[t], -1, 1),
      cvd_price_div_5: clip(cvdPriceDiv5, -2, 2),
      body_ratio: clip(bodyRatio, -1, 1),
      wick_asym: clip(wickAsym, -1, 1),
      atr_regime: atrRegime,
    };

    // 9-mechanism exhaustion scores (exact port of deep_audit_v2.py lines 288-326)
    const cvd3Pct = d3[t] * 100.0;
    const rsiTopRoll = rsi6Max5[t] >= 75.0 && (rsi6[t] - rsi6Max5[t]) <= -5.0;
    const rsiBotBounce = rsi6Min5[t] <= 25.0 && (rsi6[t] - rsi6Min5[t]) >= 5.0;
    const upTrend = ((c[t] > ma20[t] ? 1 : 0) + (ma20Sl5 > 0.15 ? 1 : 0) + (ema50Sl5 > 0.1 ? 1 : 0) + (c[t] > ema200[t] ? 1 : 0)) >= 3;
    const dnTrend = ((c[t] < ma20[t] ? 1 : 0) + (ma20Sl5 < -0.15 ? 1 : 0) + (ema50Sl5 < -0.1 ? 1 : 0) + (c[t] < ema200[t] ? 1 : 0)) >= 3;
    const nearBearOb = distBearOb <= 1.6;
    const nearBullOb = distBullOb <= 1.6;

    const topRisk = clip(
      (rsiTopRoll ? 22 : 0)
      + ((bbReenter < 0 || (bb[t] >= 0.85 && bodyRatio < -0.15)) ? 16 : 0)
      + (rsiDiv10 < -0.2 ? 14 : 0)
      + ((ret5 > 0.5 && (delta[t] < 0 || cvd3Pct < 0)) ? 15 : 0)
      + (distMa20 >= 1.8 ? 14 : 0)
      + ((ret5 > 0.8 && (vr20[t] < 0.9 || volRatio310 < -0.15)) ? 10 : 0)
      + ((ret5 > 0.6 && (oiChg1 < 0 || oiChg3 < 0)) ? 9 : 0)
      + ((nearBearOb && ret5 > 0.3) ? 12 : 0)
      + ((upTrend && macdHist[t] < macdHist[t - 1] && delta[t] < 0) ? 10 : 0),
      0, 100
    );
    const botRisk = clip(
      (rsiBotBounce ? 22 : 0)
      + ((bbReenter > 0 || (bb[t] <= 0.15 && bodyRatio > 0.15)) ? 16 : 0)
      + (rsiDiv10 > 0.2 ? 14 : 0)
      + ((ret5 < -0.5 && (delta[t] > 0 || cvd3Pct > 0)) ? 15 : 0)
      + (distMa20 <= -1.8 ? 14 : 0)
      + ((ret5 < -0.8 && (vr20[t] < 0.9 || volRatio310 < -0.15)) ? 10 : 0)
      + ((ret5 < -0.6 && (oiChg1 < 0 || oiChg3 < 0)) ? 9 : 0)
      + ((nearBullOb && ret5 < -0.3) ? 12 : 0)
      + ((dnTrend && macdHist[t] > macdHist[t - 1] && delta[t] > 0) ? 10 : 0),
      0, 100
    );

    // Block B (Ext OI/OB/Risk)
    const oiPriceDiv = (ret5 > 0.6 && oiChg3 < 0) ? -clip((-oiChg3) / 3.0, 0, 2)
      : ((ret5 < -0.6 && oiChg3 < 0) ? clip((-oiChg3) / 3.0, 0, 2) : 0.0);
    featMap.oi_chg1_pct = oiChg1;
    featMap.oi_chg3_pct = oiChg3;
    featMap.oi_z20 = oiZ20;
    featMap.oi_price_div = oiPriceDiv;
    featMap.dist_bear_ob_atr = distBearOb;
    featMap.dist_bull_ob_atr = distBullOb;
    featMap.ob_asym = (distBullOb - distBearOb) / 8.0;
    featMap.dist_hi60_atr = isFin(hi60Prev[t - 1]) ? clip((hi60Prev[t - 1] - c[t]) / at, -2, 10) : 3.0;
    featMap.dist_lo60_atr = isFin(lo60Prev[t - 1]) ? clip((c[t] - lo60Prev[t - 1]) / at, -2, 10) : 3.0;
    featMap.top_risk_norm = topRisk / 100.0;
    featMap.bot_risk_norm = botRisk / 100.0;
    featMap.net_risk_norm = (botRisk - topRisk) / 100.0;

    // Block C (Causal combo triggers matching deep_audit_v2.py lines 328-404)
    const bodyAbs = Math.abs(c[t] - o[t]);
    const rejTop = uWick >= 1.5 * bodyAbs && uWick >= 0.4 * barRng;
    const rejBot = lWick >= 1.5 * bodyAbs && lWick >= 0.4 * barRng;
    const smBar = bodyAbs <= 0.3 * at;
    const atr12 = atrPct[t] >= 1.2;
    const dryV = vr20[t] <= 0.75;
    const swHi = h[t] > hi20[t - 1] && c[t] < hi20[t - 1];
    const swLo = l[t] < lo20[t - 1] && c[t] > lo20[t - 1];
    const fBbUp = h[t] >= bbUp[t] && c[t] < bbUp[t];
    const fBbDn = l[t] <= bbDn[t] && c[t] > bbDn[t];
    const rTurnDn = rsi6Max20[t] > 70 && (rsi6Max20[t] - rsi6[t]) >= 8 && rsi6[t] < rsi6[t - 1];
    const rTurnUp = rsi6Min20[t] < 30 && (rsi6[t] - rsi6Min20[t]) >= 8 && rsi6[t] > rsi6[t - 1];
    const bbDetDn = bbMax20[t] >= 0.95 && (bbMax20[t] - bb[t]) >= 0.15;
    const bbDetUp = bbMin20[t] <= 0.05 && (bb[t] - bbMin20[t]) >= 0.15;

    const s01 = ((smBar || rejTop) && rTurnDn && bbDetDn && dryV) ? 1 : 0;
    const s02 = (rejTop && vr20[t] >= 1.3 && delta[t] < 0) ? 1 : 0;
    const s06 = (swHi && delta[t] < 0 && atr12) ? 1 : 0;
    const s07 = (fBbUp && delta[t] < 0 && d10Sum[t] < 0 && atr12) ? 1 : 0;
    const s08 = (s02 && atr12) ? 1 : 0;
    const s09 = (rejTop && vr20[t] >= 1.5 && bb[t] >= 0.8) ? 1 : 0;
    const s10 = (rsi6Max20[t] >= 70 && (rsi6Max20[t] - rsi6[t]) >= 12 && macdHist[t] < 0) ? 1 : 0;
    const sSgk = (rTurnDn && bbDetDn && dryV && oiChg1 < 0) ? 1 : 0;
    const qProx = (swHi && atr12 && delta[t] < 0) ? 1 : 0;
    const sellCoreCnt = s02 + s06 + s07 + s08 + qProx;
    const sellAllCnt = s01 + s02 + s06 + s07 + s08 + s09 + s10 + sSgk;

    let swLo8 = false, r6Min6 = Infinity;
    for (let k = Math.max(1, t - 7); k <= t; k++) if (l[k] < lo20[k - 1] && c[k] > lo20[k - 1]) swLo8 = true;
    for (let k = Math.max(0, t - 5); k <= t; k++) if (rsi6[k] < r6Min6) r6Min6 = rsi6[k];
    const r6OsRec = r6Min6 < 30 && rsi6[t] <= 45 && rsi6[t] > rsi6[t - 1];
    const bM1 = (swLo8 && bbDetUp && r6OsRec && dryV && macdHist[t] > macdHist[t - 1]) ? 1 : 0;
    const b02 = (rejBot && vr20[t] >= 1.3 && delta[t] > 0) ? 1 : 0;
    const b04 = (rsi6[t] <= 30 && delta[t] > 0 && c[t] > o[t]) ? 1 : 0;
    const b08 = (c[t] > ma20[t] && l[t] <= ma20[t] + 0.35 * at && delta[t] > 0 && macdHist[t] > macdHist[t - 1]) ? 1 : 0;
    const b09 = (c[t] > ma20[t] && macdHist[t] > 0 && macdHist[t] > macdHist[t - 1]) ? 1 : 0;
    const invB07 = (fBbDn && delta[t] > 0 && d10Sum[t] > 0 && atr12) ? 1 : 0;
    const invB10 = (rsi6Min20[t] <= 30 && (rsi6[t] - rsi6Min20[t]) >= 12 && macdHist[t] > 0) ? 1 : 0;
    const buyT1Cnt = bM1 + b02 + b04 + b08 + invB07;
    const buyAllCnt = buyT1Cnt + b09 + invB10;

    featMap.sell_core_cnt = sellCoreCnt;
    featMap.sell_all_cnt = sellAllCnt;
    featMap.sell_s06_s07 = s06 + s07;
    featMap.sell_s10 = s10;
    featMap.sell_sgk = sSgk;
    featMap.buy_t1_cnt = buyT1Cnt;
    featMap.buy_all_cnt = buyAllCnt;
    featMap.buy_m1 = bM1;
    featMap.buy09 = b09;
    featMap.net_combo_bias = buyAllCnt - sellAllCnt;

    // Block D (12 Nonlinear Interactions — exact port of build_interaction_features)
    featMap.int_trend_x_distma20 = clip(ema50Sl5 * distMa20, -10, 10);
    featMap.int_bb_x_rsi_drop = clip(bbPos * rsi6DropMax5, -10, 10);
    featMap.int_bb_x_rsi_rise = clip(bbPos * rsi6RiseMin5, -10, 10);
    featMap.int_distma_x_delta3 = clip(distMa20 * featMap.delta_ratio_3, -10, 10);
    featMap.int_distma_x_vol310 = clip(distMa20 * volRatio310, -10, 10);
    featMap.int_rsi6_x_macdslope = clip(rsi6Norm * macdSlope1, -10, 10);
    featMap.int_ret5_x_oichg3 = clip(featMap.ret5_atr * oiChg3 / 5.0, -10, 10);
    featMap.int_toprisk_x_sell = clip(featMap.top_risk_norm * (1.0 + sellAllCnt), -10, 10);
    featMap.int_botrisk_x_buy = clip(featMap.bot_risk_norm * (1.0 + buyAllCnt), -10, 10);
    featMap.int_atr_x_bbwidth = clip(atrRegime * bbWidthRel, -10, 10);
    featMap.int_abs_ret5 = clip(Math.abs(featMap.ret5_atr), -10, 10);
    featMap.int_abs_distma = clip(Math.abs(distMa20), -10, 10);

    return {
      featMap, topRisk, botRisk, distBearOb, distBullOb, upTrend, dnTrend,
      rsiTopRoll, rsiBotBounce, atr14AtT: at, ma20AtT: ma20[t],
    };
  }

  function softmaxArr(logits) {
    const mx = Math.max(...logits);
    const ex = logits.map((z) => Math.exp(z - mx));
    const sm = ex.reduce((a, b) => a + b, 0);
    return ex.map((v) => v / sm);
  }

  function digitizeOne(val, edges) {
    // Matches np.digitize(x, edges) where right=False: count of edges <= val
    let lo = 0, hi = edges.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (val >= edges[mid]) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function evalGbdtTree(node, xBin) {
    if (node.length === 1) return node[0];
    if (node.length === 4 && typeof node[2] === 'number') {
      return xBin[node[0]] <= node[1] ? node[2] : node[3];
    }
    const child = xBin[node[0]] <= node[1] ? node[2] : node[3];
    return evalGbdtTree(child, xBin);
  }

  function predictBrainV3(tf, modelBundle, futBars, oiCloseArr) {
    const tfM = modelBundle.timeframes[tf];
    const featRes = computeA4FeatureVectorAtLast(futBars, oiCloseArr);
    const fnames = tfM.feature_names_a4;
    const xRawA4 = fnames.map((nm) => {
      const v = featRes.featMap[nm];
      return isFin(v) ? v : 0.0;
    });
    const mu = tfM.scaler_a4.mu;
    const sd = tfM.scaler_a4.sd;
    const zA4 = xRawA4.map((v, i) => (v - mu[i]) / sd[i]);
    const zA4Clip = zA4.map((v) => clip(v, -5.0, 5.0));

    // 1. Main 3-class model (A4 on M15, A5 GBDT on H1/H4)
    const mm = tfM.main_model;
    let mainLogits = [0, 0, 0];
    if (mm.type === 'linear_a4') {
      for (let k = 0; k < 3; k++) {
        let s = mm.b[k];
        for (let i = 0; i < zA4.length; i++) s += zA4[i] * mm.W[i][k];
        mainLogits[k] = s / mm.T;
      }
    } else {
      const g = mm.gbdt;
      const xRawA3 = xRawA4.slice(0, tfM.n_features_a3);
      const xBin = xRawA3.map((v, i) => digitizeOne(v, g.edges[i]));
      const F = g.init_b.slice();
      for (let r = 0; r < g.trees.length; r++) {
        for (let k = 0; k < 3; k++) F[k] += g.lr * evalGbdtTree(g.trees[r][k], xBin);
      }
      mainLogits = F.map((v) => v / mm.T);
    }
    const pMain = softmaxArr(mainLogits); // [SELL, SIDEWAY, BUY]

    // 2. 5-Path Multinomial (on clipped zA4)
    const p5m = tfM.path5_model;
    const logits5 = [];
    for (let k = 0; k < 5; k++) {
      let s = p5m.b[k];
      for (let i = 0; i < zA4Clip.length; i++) s += zA4Clip[i] * p5m.W[i][k];
      logits5.push(s / p5m.T);
    }
    const p5Arr = softmaxArr(logits5);
    const pathNames = modelBundle.path_names;
    const path5 = {};
    pathNames.forEach((nm, idx) => { path5[nm] = p5Arr[idx]; });

    // 3. Binary models: fast_dip, fast_rip, both_sweep
    const evalBin = (bm) => {
      let s = bm.b;
      for (let i = 0; i < zA4Clip.length; i++) s += zA4Clip[i] * bm.w[i];
      const z = clip(s / bm.T, -20.0, 20.0);
      return 1.0 / (1.0 + Math.exp(-z));
    };
    const pFastDip = evalBin(tfM.fast_dip_model);
    const pFastRip = evalBin(tfM.fast_rip_model);
    const pBothSweep = evalBin(tfM.both_sweep_model);

    // Exhaustion bucket lookup (empirical 5Y stats)
    const bucketKey = (score) => score >= 81 ? '81-100' : score >= 61 ? '61-80' : score >= 41 ? '41-60' : score >= 21 ? '21-40' : '0-20';
    const topBucket = tfM.historical_base_rates.exhaustion_top_hist[bucketKey(featRes.topRisk)] || null;
    const botBucket = tfM.historical_base_rates.exhaustion_bot_hist[bucketKey(featRes.botRisk)] || null;

    return {
      arch: mm.arch,
      probs3: { SELL: pMain[0], SIDEWAY: pMain[1], BUY: pMain[2] },
      path5,
      pFastDip,
      pFastRip,
      pBothSweep,
      topRisk: featRes.topRisk,
      botRisk: featRes.botRisk,
      topBucket,
      botBucket,
      distBearOb: featRes.distBearOb,
      distBullOb: featRes.distBullOb,
      upTrend: featRes.upTrend,
      dnTrend: featRes.dnTrend,
      historical_base_rates: tfM.historical_base_rates,
      fresh_holdout_audit: tfM.fresh_holdout_audit,
      spec: tfM.spec,
    };
  }

  // =========================================================================
  // 5. INDEPENDENT CONFLICT ANALYZER (NEVER forces Web == Bot!)
  // =========================================================================
  function analyzeWebBotConflict(tf, brain, sellEval, buyEval, tb) {
    const t = tb.t;
    const p = brain.probs3;
    const webDir = (p.BUY >= p.SELL && p.BUY >= p.SIDEWAY) ? 'BUY'
      : ((p.SELL >= p.BUY && p.SELL >= p.SIDEWAY) ? 'SELL' : 'SIDEWAY');
    const webEdge = Math.abs(p.BUY - p.SELL) * 100.0;

    const sellAlert = sellEval.alert_level; // CONFIRMED / SELL / WATCH / null
    const sellNames = sellEval.primary_signals.map((s) => s.name);
    const sellNear = sellEval.watching.map((s) => `${s.name}(${s.score_str})`);

    const buyStrong = [...buyEval.t1_triggered, ...buyEval.t2_confirmed];
    const buyNames = buyStrong.map((s) => s.name);
    const buyNear = buyEval.watching.filter((s) => ['TRIGGER_T1', 'SNIPER_T1', 'CONFIRM_T2'].includes(s.role)).map((s) => `${s.name}(${s.score_str})`);

    const hasSellBot = sellAlert !== null || sellEval.triggered.length > 0;
    const hasBuyBot = buyStrong.length > 0;

    let type = 'ALIGNED_OR_NEUTRAL';
    let headline = 'Không có xung đột lớn giữa Mô hình 5 năm và Bot tín hiệu';
    const reasons = [];

    if (webDir === 'BUY' && hasSellBot) {
      type = 'WEB_BUY_VS_BOT_SELL';
      headline = `Xung đột: Web 5 năm nghiêng BUY (${Math.round(p.BUY * 100)}%) nhưng Bot SELL báo ${sellAlert || 'SELL'} (${sellNames.join(', ') || sellEval.triggered.map((s) => s.name).join(', ')})`;
      reasons.push(`Khác mục tiêu đo: Mô hình ${brain.arch} dự báo giá đóng cửa sau ${brain.spec.horizon_label} (khi xu hướng nền/đà tăng còn ưu thế nhẹ), trong khi Bot SELL bắt nhịp suy kiệt/đảo chiều sớm ngay tại nến đóng.`);
      if (brain.pFastDip >= 0.45) {
        reasons.push(`Thực tế mô hình vẫn thấy rủi ro chỉnh ngắn Fast Dip = ${Math.round(brain.pFastDip * 100)}% và Quét 2 đầu = ${Math.round(brain.pBothSweep * 100)}% (đường đi Giảm→Tăng hoặc Tăng→Giảm vẫn đáng kể).`);
      }
      if (isFin(tb.bb[t]) && tb.bb[t] >= 0.70) reasons.push(`Giá đang ở vùng cao (BB%b=${tb.bb[t].toFixed(2)}, RSI6=${isFin(tb.rsi6[t]) ? tb.rsi6[t].toFixed(1) : 'N/A'}) → rủi ro rung lắc ngắn hạn tăng.`);
      if (sellEval.risk_flags.length) reasons.push(`Cảnh báo ngược chiều từ Bot SELL: ${sellEval.risk_flags.slice(0, 2).join('; ')}.`);
    } else if (webDir === 'SELL' && hasBuyBot) {
      type = 'WEB_SELL_VS_BOT_BUY';
      headline = `Xung đột: Web 5 năm nghiêng SELL (${Math.round(p.SELL * 100)}%) nhưng Bot BUY báo ${buyNames.join(', ')}`;
      reasons.push(`Khác khung phản ứng: Mô hình ${brain.arch} đánh giá áp lực xu hướng giảm cuối kỳ ${brain.spec.horizon_label}, còn Bot BUY phát hiện lực hấp thụ/quét đáy sớm tại nến hiện tại.`);
      if (brain.pFastRip >= 0.45) {
        reasons.push(`Mô hình vẫn ghi nhận khả năng hồi nhanh Fast Rip = ${Math.round(brain.pFastRip * 100)}% (và Quét 2 đầu = ${Math.round(brain.pBothSweep * 100)}%).`);
      }
      if (buyEval.risk_flags.length) reasons.push(`Cảnh báo ngược chiều từ Bot BUY: ${buyEval.risk_flags.slice(0, 2).join('; ')}.`);
    } else if (webDir === 'SIDEWAY' && (hasSellBot || hasBuyBot)) {
      type = 'WEB_SIDEWAY_VS_BOT_SIGNAL';
      const botSide = hasSellBot ? `Bot SELL (${sellAlert || 'SELL'}: ${sellNames.join(', ') || sellEval.triggered.map((s) => s.name).join(', ')})`
        : `Bot BUY (${buyNames.join(', ')})`;
      headline = `Lệch nhịp: Web 5 năm đánh giá biên hẹp/Sideway (${Math.round(p.SIDEWAY * 100)}%, chênh BUY-SELL chỉ ${webEdge.toFixed(1)}đ) trong khi ${botSide} kích hoạt`;
      reasons.push(`Xác suất đóng cửa vượt ±${brain.spec.atr_k} ATR sau ${brain.spec.horizon_label} chưa áp đảo, nhưng tại biên trên/dưới vẫn xuất hiện tín hiệu phản ứng giá từ bộ quy tắc Bot.`);
      if (hasSellBot) reasons.push(`Nhịp chỉnh Tầng 1 (~0.9 ATR) có xác suất thực nghiệm cao hơn nhiều so với phá vỡ xu hướng ngay lập tức.`);
      if (hasBuyBot) reasons.push(`Nhịp hồi kỹ thuật Tầng 1 (~0.9 ATR) có cơ sở hơn là kỳ vọng đảo chiều tăng mạnh ngay.`);
    } else if (hasSellBot && hasBuyBot) {
      type = 'BOT_BOTH_SIDES';
      headline = `Hai chiều giao tranh: Bot SELL (${sellNames.join(', ')}) và Bot BUY (${buyNames.join(', ')}) cùng xuất hiện`;
      reasons.push(`Nguy cơ quét 2 đầu (Both Dip & Rip = ${Math.round(brain.pBothSweep * 100)}%) — ưu tiên chờ nến xác nhận phá vỡ cấu trúc rõ ràng.`);
    } else if (webDir === 'BUY' && sellNear.length >= 2) {
      type = 'SOFT_CAUTION_TOP';
      headline = `Lưu ý phân kỳ nhẹ: Web nghiêng BUY (${Math.round(p.BUY * 100)}%) nhưng có ${sellNear.length} bộ SELL đang hình thành (${sellNear.slice(0, 3).join(', ')})`;
      reasons.push(`Chưa có lệnh SELL kích hoạt hoàn chỉnh, nhưng động lượng vùng cao đang chững lại — theo dõi rủi ro chỉnh ngắn (Fast Dip ${Math.round(brain.pFastDip * 100)}%).`);
    } else if (webDir === 'SELL' && buyNear.length >= 2) {
      type = 'SOFT_CAUTION_BOT';
      headline = `Lưu ý phân kỳ nhẹ: Web nghiêng SELL (${Math.round(p.SELL * 100)}%) nhưng có ${buyNear.length} bộ BUY đang hình thành (${buyNear.slice(0, 3).join(', ')})`;
      reasons.push(`Chưa kích hoạt BUY đầy đủ, nhưng lực bán tại vùng thấp bắt đầu có dấu hiệu hấp thụ — theo dõi rủi ro bật hồi (Fast Rip ${Math.round(brain.pFastRip * 100)}%).`);
    } else {
      reasons.push(`Mô hình 5 năm (${brain.arch}) và hệ thống 14 SELL / 23 BUY hiện không phát sinh mâu thuẫn trực diện.`);
    }

    return { type, headline, reasons, webDir, hasSellBot, hasBuyBot };
  }

  global.BtcBrainV3 = {
    VERSION: '3.0.0',
    SELL_CFG,
    BUY_CFG,
    buildBotIndicatorTable,
    evaluateAllSellStrategies,
    evaluateAllBuyStrategies,
    predictBrainV3,
    analyzeWebBotConflict,
    computeVolumeProfileFrom1m,
    computeRollingVpProxyFrom15mAtT,
  };
})(typeof window !== 'undefined' ? window : globalThis);
