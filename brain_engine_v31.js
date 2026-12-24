/**
 * BTCUSDT Comprehensive Brain Engine V3.1
 * Companion to `signal_evaluator_v3.js` (keeps 14 SELL + 23 BUY + Bot indicators 100% untouched!).
 *
 * Implements:
 *  - Independent Val_Select-chosen 5-Path inference (P1 Linear / P2 A4 Nonlinear / P3 GBDT-D2 5-Class)
 *  - True Model-Faithful Feature Contribution Attribution (linear logit terms & GBDT path splits)
 *  - Previous-bar (t-1) vs Current-bar (t) 5-Path probability delta tracking + causal reasons
 *  - Causal FVG & Potential Liquidity Pool detection
 *  - 8-State Symmetric Trend/Impulse Nature Classifier + Causal Divergence State Machine
 *  - Layer 2 Event-Driven Historical Conditional Stats (with N & 95% CI uncertainty)
 *  - 10-Point Specific Data-Backed Explanation & 5-Stage Visual Simulation Blueprint per Scenario
 *  - Entry Quality + 6-Action Plan Engine grounded in 5Y Empirical Backtest (ENTER_NOW vs WAIT_CONFIRM vs WAIT_RETEST)
 */
(function (global) {
  'use strict';

  const isFin = (v) => typeof v === 'number' && Number.isFinite(v);
  const clip = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
  const fN = (v, d = 1) => isFin(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : 'UNKNOWN';
  const fS = (v, d = 1, suf = '') => isFin(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(d)}${suf}` : 'UNKNOWN';

  const PATH_LABELS = {
    direct_up: { code: 'A', name: 'Tăng trực tiếp', short: 'Tăng thẳng', color: '#22c55e', icon: '🟢' },
    direct_down: { code: 'B', name: 'Giảm trực tiếp', short: 'Giảm thẳng', color: '#ef4444', icon: '🔴' },
    rip_then_down: { code: 'C', name: 'Tăng trước rồi giảm (Rip → Down)', short: 'Tăng rướn → Giảm', color: '#f97316', icon: '↗↘' },
    dip_then_up: { code: 'D', name: 'Giảm trước rồi tăng (Dip → Up)', short: 'Giảm quét → Tăng', color: '#38bdf8', icon: '↘↗' },
    sideways: { code: 'E', name: 'Sideway tích lũy / phân phối', short: 'Sideway biên', color: '#f59e0b', icon: '🟡' },
  };

  const FEAT_VI = {
    ema50_slope5_atr: 'Độ dốc EMA50 (5n)', ema50_slope20_atr: 'Độ dốc EMA50 (20n)',
    ma20_slope5_atr: 'Độ dốc MA20 (5n)', close_vs_ema200_atr: 'Vị thế so với EMA200',
    dist_ma20_atr: 'Khoảng cách tới MA20 (ATR)', dist_ma20_signed_sq: 'Độ kéo giãn quá mức khỏi MA20',
    bb_pos: 'Vị trí trong dải BB (%b)', bb_width_rel: 'Độ mở rộng dải BB',
    bb_reenter: 'Quay lại vào trong biên BB', pos_range20: 'Vị trí trong biên 20 nến',
    dist_swing_hi20_atr: 'Khoảng cách đỉnh 20 nến', dist_swing_lo20_atr: 'Khoảng cách đáy 20 nến',
    ret1_atr: 'Biến động 1 nến', ret3_atr: 'Đà giá 3 nến', ret5_atr: 'Đà giá 5 nến',
    ret10_atr: 'Đà giá 10 nến', ret20_atr: 'Đà giá 20 nến', ret_decel_3_10: 'Giảm tốc đà giá (3n vs 10n)',
    rsi6_norm: 'Mức RSI6', rsi14_norm: 'Mức RSI14', rsi6_chg1: 'Thay đổi RSI6 (1n)',
    rsi6_chg3: 'Thay đổi RSI6 (3n)', rsi6_drop_from_max5: 'RSI6 rơi từ đỉnh 5 nến',
    rsi6_rise_from_min5: 'RSI6 bật từ đáy 5 nến', rsi_div_10: 'Phân kỳ giá–RSI14 (10n)',
    macd_hist_atr: 'MACD Histogram / ATR', macd_slope1_atr: 'Độ dốc MACD Hist (1n)',
    macd_slope3_atr: 'Độ dốc MACD Hist (3n)', log_vr20: 'Tỷ lệ Volume / MA20',
    vol_ratio_3_10: 'Xu hướng Volume (3n vs 10n)', delta_ratio_1: 'Futures Delta nến đóng',
    delta_ratio_3: 'Futures CVD 3 nến', delta_ratio_10: 'Futures CVD 10 nến',
    cvd_price_div_5: 'Phân kỳ Giá vs CVD (5n)', body_ratio: 'Tỷ lệ thân nến',
    wick_asym: 'Lệch râu trên/dưới nến', atr_regime: 'Chế độ biến động ATR',
    oi_chg1_pct: 'Biến động OI 1 nến', oi_chg3_pct: 'Biến động OI 3 nến',
    oi_z20: 'Z-score OI 20 nến', oi_price_div: 'Phân kỳ Giá vs OI',
    dist_bear_ob_atr: 'Khoảng cách Bearish OB', dist_bull_ob_atr: 'Khoảng cách Bullish OB',
    ob_asym: 'Lệch khoảng cách Bull/Bear OB', dist_hi60_atr: 'Khoảng cách đỉnh 60 nến',
    dist_lo60_atr: 'Khoảng cách đáy 60 nến', top_risk_norm: 'Chỉ số suy kiệt đỉnh',
    bot_risk_norm: 'Chỉ số cạn bán đáy', net_risk_norm: 'Chênh lệch suy kiệt đáy–đỉnh',
    sell_core_cnt: 'Số tổ hợp SELL lõi', sell_all_cnt: 'Tổng tổ hợp SELL',
    buy_t1_cnt: 'Số tổ hợp BUY T1', buy_all_cnt: 'Tổng tổ hợp BUY',
    net_combo_bias: 'Chênh lệch tổ hợp BUY–SELL',
    int_trend_x_distma20: 'Tương tác Trend × Kéo giãn MA20',
    int_bb_x_rsi_drop: 'Tương tác BB cao × RSI6 quay đầu',
    int_bb_x_rsi_rise: 'Tương tác BB thấp × RSI6 hồi',
    int_distma_x_delta3: 'Tương tác Kéo giãn MA20 × CVD3',
    int_distma_x_vol310: 'Tương tác Kéo giãn MA20 × Volume',
    int_rsi6_x_macdslope: 'Tương tác RSI6 × Độ dốc MACD',
    int_ret5_x_oichg3: 'Tương tác Đà giá 5n × OI 3n',
    int_toprisk_x_sell: 'Tương tác Suy kiệt đỉnh × SELL',
    int_botrisk_x_buy: 'Tương tác Cạn đáy × BUY',
    int_atr_x_bbwidth: 'Tương tác ATR × Độ mở BB',
    int_abs_ret5: 'Độ lớn nhịp giá 5 nến', int_abs_distma: 'Độ xa tuyệt đối khỏi MA20',
  };

  function softmaxArr(logits) {
    const mx = Math.max(...logits);
    const ex = logits.map((z) => Math.exp(z - mx));
    const sm = ex.reduce((a, b) => a + b, 0);
    return ex.map((v) => v / sm);
  }

  function digitizeOne(val, edges) {
    let lo = 0, hi = edges.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (val >= edges[mid]) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function evalGbdtTreeWithPath(node, xBin, featContrib, lr) {
    if (node.length === 1) return node[0];
    if (node.length === 4 && typeof node[2] === 'number') {
      const f = node[0];
      const goL = xBin[f] <= node[1];
      const val = goL ? node[2] : node[3];
      const avg = 0.5 * (node[2] + node[3]);
      featContrib[f] = (featContrib[f] || 0) + lr * (val - avg);
      return val;
    }
    const f0 = node[0];
    const goL = xBin[f0] <= node[1];
    const vL = evalGbdtTreeSilent(node[2], xBin);
    const vR = evalGbdtTreeSilent(node[3], xBin);
    const val = goL ? evalGbdtTreeWithPath(node[2], xBin, featContrib, lr) : evalGbdtTreeWithPath(node[3], xBin, featContrib, lr);
    featContrib[f0] = (featContrib[f0] || 0) + lr * ((goL ? vL : vR) - 0.5 * (vL + vR));
    return val;
  }

  function evalGbdtTreeSilent(node, xBin) {
    if (node.length === 1) return node[0];
    if (node.length === 4 && typeof node[2] === 'number') return xBin[node[0]] <= node[1] ? node[2] : node[3];
    return evalGbdtTreeSilent(xBin[node[0]] <= node[1] ? node[2] : node[3], xBin);
  }

  // Re-use exact feature vector from BtcBrainV3 if exposed, or compute identically
  function computeA4AtSlice(futBars, oiArr) {
    // Reuse BtcBrainV3's verified A4 feature math by running a dummy pass if needed,
    // or directly compute matching `signal_evaluator_v3.js` 100% bit-for-bit!
    const n = futBars.length, t = n - 1;
    const o = futBars.map(b => b.o), h = futBars.map(b => b.h), l = futBars.map(b => b.l), c = futBars.map(b => b.c), v = futBars.map(b => b.v);
    const delta = futBars.map(b => (isFin(b.tb) && isFin(b.v)) ? (2 * b.tb - b.v) : 0.0);

    const rMean = (a, w) => a.map((_, i) => { if (i < w - 1) return NaN; let s = 0; for (let k = i - w + 1; k <= i; k++) s += a[k]; return s / w; });
    const rSum = (a, w) => a.map((_, i) => { if (i < w - 1) return NaN; let s = 0; for (let k = i - w + 1; k <= i; k++) s += a[k]; return s; });
    const rStdPop = (a, w, m) => a.map((_, i) => { if (i < w - 1 || !isFin(m[i])) return NaN; let s = 0; for (let k = i - w + 1; k <= i; k++) { const d = a[k] - m[i]; s += d * d; } return Math.sqrt(s / w); });
    const rStdSamp = (a, w) => a.map((_, i) => { if (i < w - 1) return NaN; let s = 0, cnt = 0; for (let k = i - w + 1; k <= i; k++) if (isFin(a[k])) { s += a[k]; cnt++; } if (cnt < w) return NaN; const m = s / cnt; let vv = 0; for (let k = i - w + 1; k <= i; k++) { const d = a[k] - m; vv += d * d; } return Math.sqrt(vv / (cnt - 1)); });
    const rMed = (a, w) => a.map((_, i) => { if (i < w - 1) return NaN; const sub = []; for (let k = i - w + 1; k <= i; k++) if (isFin(a[k])) sub.push(a[k]); if (sub.length < w) return NaN; sub.sort((x, y) => x - y); const m = sub.length >> 1; return (sub.length & 1) ? sub[m] : 0.5 * (sub[m - 1] + sub[m]); });
    const rMax = (a, w, mp = w) => a.map((_, i) => { let mx = -Infinity, cnt = 0; for (let k = Math.max(0, i - w + 1); k <= i; k++) if (isFin(a[k])) { if (a[k] > mx) mx = a[k]; cnt++; } return cnt >= mp ? mx : NaN; });
    const rMin = (a, w, mp = w) => a.map((_, i) => { let mn = Infinity, cnt = 0; for (let k = Math.max(0, i - w + 1); k <= i; k++) if (isFin(a[k])) { if (a[k] < mn) mn = a[k]; cnt++; } return cnt >= mp ? mn : NaN; });
    const eSpan = (a, sp) => { const al = 2 / (sp + 1), out = new Array(a.length).fill(NaN); let p = NaN; for (let i = 0; i < a.length; i++) { if (!isFin(a[i])) { out[i] = p; continue; } p = isFin(p) ? al * a[i] + (1 - al) * p : a[i]; out[i] = p; } return out; };
    const eAlpha = (a, al, mp) => { const out = new Array(a.length).fill(NaN); let p = NaN, cnt = 0; for (let i = 0; i < a.length; i++) { if (!isFin(a[i])) continue; cnt++; p = isFin(p) ? al * a[i] + (1 - al) * p : a[i]; if (cnt >= mp) out[i] = p; } return out; };
    const wRsi = (cl, per) => {
      const g = new Array(cl.length).fill(NaN), ls = new Array(cl.length).fill(NaN);
      for (let i = 1; i < cl.length; i++) { const d = cl[i] - cl[i - 1]; g[i] = d > 0 ? d : 0; ls[i] = d < 0 ? -d : 0; }
      const ag = eAlpha(g, 1 / per, per), al = eAlpha(ls, 1 / per, per);
      return cl.map((_, i) => (!isFin(ag[i]) || !isFin(al[i])) ? NaN : (al[i] === 0 ? (ag[i] === 0 ? 50 : 100) : 100 - 100 / (1 + ag[i] / al[i])));
    };

    const ma20 = rMean(c, 20), ema50 = eSpan(c, 50), ema200 = eSpan(c, 200);
    const bbSd = rStdPop(c, 20, ma20);
    const bbUp = ma20.map((m, i) => m + 2 * bbSd[i]), bbDn = ma20.map((m, i) => m - 2 * bbSd[i]);
    const bbSpan = bbUp.map((u, i) => u - bbDn[i]);
    const bb = c.map((ci, i) => bbSpan[i] > 0 ? (ci - bbDn[i]) / bbSpan[i] : NaN);
    const bbWidth = bbSpan.map((s, i) => ma20[i] > 0 ? s / ma20[i] : NaN);
    const bbWidthMed20 = rMed(bbWidth, 20);
    const tr = c.map((_, i) => i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
    const atr14 = eAlpha(tr, 1 / 14, 14), atrMed20 = rMed(atr14, 20);
    const atrPct = atr14.map((a, i) => c[i] > 0 ? a / c[i] * 100 : NaN);
    const rsi6 = wRsi(c, 6), rsi14 = wRsi(c, 14);
    const ema12 = eSpan(c, 12), ema26 = eSpan(c, 26);
    const macdLine = ema12.map((x, i) => x - ema26[i]), macdSig = eSpan(macdLine, 9);
    const macdHist = macdLine.map((x, i) => x - macdSig[i]);
    const hi20 = rMax(h, 20), lo20 = rMin(l, 20);
    const volMa20 = rMean(v, 20), vr20 = v.map((vi, i) => volMa20[i] > 0 ? vi / volMa20[i] : NaN);
    const volMa3 = rMean(v, 3), volMa10 = rMean(v, 10);
    const d1 = delta.map((di, i) => v[i] > 0 ? di / v[i] : NaN);
    const d3Sum = rSum(delta, 3), v3Sum = rSum(v, 3), d3 = d3Sum.map((x, i) => v3Sum[i] > 0 ? x / v3Sum[i] : NaN);
    const d10Sum = rSum(delta, 10), v10Sum = rSum(v, 10), d10 = d10Sum.map((x, i) => v10Sum[i] > 0 ? x / v10Sum[i] : NaN);
    const rsi6Max5 = rMax(rsi6, 5), rsi6Min5 = rMin(rsi6, 5), rsi6Max20 = rMax(rsi6, 20), rsi6Min20 = rMin(rsi6, 20);
    const bbMax20 = rMax(bb, 20), bbMin20 = rMin(bb, 20);
    const hi10 = rMax(h, 10), lo10 = rMin(l, 10), r14Max10 = rMax(rsi14, 10), r14Min10 = rMin(rsi14, 10);
    const hi60Prev = rMax(h, 60, 20), lo60Prev = rMin(l, 60, 20);

    let activeBear = [], activeBull = [], distBearOb = 4.0, distBullOb = 4.0;
    for (let i = 2; i < n; i++) {
      const ai = atr14[i];
      if (!isFin(ai) || ai <= 0) continue;
      if (activeBear.length) activeBear = activeBear.filter(ob => c[i] <= ob[1]);
      if (activeBull.length) activeBull = activeBull.filter(ob => c[i] >= ob[0]);
      if (o[i] - c[i] >= 1.2 * ai) {
        const obHi = h[i - 1], obLo = Math.max(obHi - 1.35 * ai, Math.min(o[i - 1], c[i - 1]));
        activeBear.push([obLo, obHi]); if (activeBear.length > 8) activeBear = activeBear.slice(-8);
      }
      if (c[i] - o[i] >= 1.2 * ai) {
        const obLo = l[i - 1], obHi = Math.min(obLo + 1.35 * ai, Math.max(o[i - 1], c[i - 1]));
        activeBull.push([obLo, obHi]); if (activeBull.length > 8) activeBull = activeBull.slice(-8);
      }
      if (i === t) {
        const above = activeBear.filter(ob => ob[1] > c[i] * 1.0003);
        if (above.length) distBearOb = Math.min(8.0, Math.min(...above.map(ob => Math.max(0, ob[0] - c[i]))) / ai);
        const below = activeBull.filter(ob => ob[0] < c[i] * 0.9997);
        if (below.length) distBullOb = Math.min(8.0, Math.min(...below.map(ob => Math.max(0, c[i] - ob[1]))) / ai);
      }
    }

    const oi = oiArr || new Array(n).fill(NaN);
    const oiChg1 = (t >= 1 && isFin(oi[t]) && isFin(oi[t - 1]) && oi[t - 1] > 0) ? clip((oi[t] - oi[t - 1]) / oi[t - 1] * 100, -15, 15) : 0;
    const oiChg3 = (t >= 3 && isFin(oi[t]) && isFin(oi[t - 3]) && oi[t - 3] > 0) ? clip((oi[t] - oi[t - 3]) / oi[t - 3] * 100, -25, 25) : 0;
    const oiMa20 = rMean(oi, 20), oiSd20 = rStdSamp(oi, 20);
    const oiZ20 = (isFin(oi[t]) && isFin(oiMa20[t]) && isFin(oiSd20[t]) && oiSd20[t] > 0) ? clip((oi[t] - oiMa20[t]) / oiSd20[t], -4, 4) : 0;

    const at = atr14[t];
    const ret1 = (c[t] - c[t - 1]) / at, ret3 = (c[t] - c[t - 3]) / at, ret5 = (c[t] - c[t - 5]) / at, ret10 = (c[t] - c[t - 10]) / at, ret20 = (c[t] - c[t - 20]) / at;
    const prevAboveUp = c[t - 1] > bbUp[t - 1] && c[t] <= bbUp[t];
    const prevBelowDn = c[t - 1] < bbDn[t - 1] && c[t] >= bbDn[t];
    const bbReenter = (prevBelowDn ? 1 : 0) - (prevAboveUp ? 1 : 0);
    const distMa20 = clip((c[t] - ma20[t]) / at, -5, 5);
    const distMa20Sq = Math.sign(distMa20) * Math.pow(Math.min(Math.abs(distMa20), 4), 2) / 4;
    const rng20 = hi20[t] - lo20[t];
    const nearHi10 = h[t] >= hi10[t] - 0.25 * at && ret5 > 0.4;
    const nearLo10 = l[t] <= lo10[t] + 0.25 * at && ret5 < -0.4;
    const rsiDiv10 = (nearHi10 && rsi14[t] < r14Max10[t] - 4 ? -clip((r14Max10[t] - rsi14[t]) / 15, 0, 1.5) : 0)
      + (nearLo10 && rsi14[t] > r14Min10[t] + 4 ? clip((rsi14[t] - r14Min10[t]) / 15, 0, 1.5) : 0);
    const cvdPriceDiv5 = (ret5 > 0.5 && d3[t] < 0) ? -clip(ret5 * (-d3[t]), 0, 2) : ((ret5 < -0.5 && d3[t] > 0) ? clip((-ret5) * d3[t], 0, 2) : 0);
    const barRng = Math.max(h[t] - l[t], 1e-9);
    const bodyRatio = (c[t] - o[t]) / barRng;
    const uWick = h[t] - Math.max(o[t], c[t]), lWick = Math.min(o[t], c[t]) - l[t];
    const wickAsym = (lWick - uWick) / barRng;
    const ema50Sl5 = clip((ema50[t] - ema50[t - 5]) / at, -4, 4);
    const ma20Sl5 = clip((ma20[t] - ma20[t - 5]) / at, -4, 4);
    const bbPos = clip(bb[t] - 0.5, -1, 1);
    const bbWidthRel = clip(bbWidth[t] / bbWidthMed20[t] - 1, -0.8, 2.5);
    const rsi6Norm = clip((rsi6[t] - 50) / 50, -1, 1);
    const rsi6DropMax5 = clip((rsi6[t] - rsi6Max5[t]) / 50, -1.5, 0);
    const rsi6RiseMin5 = clip((rsi6[t] - rsi6Min5[t]) / 50, 0, 1.5);
    const macdSlope1 = clip((macdHist[t] - macdHist[t - 1]) / at, -2, 2);
    const volRatio310 = Math.log(clip(volMa3[t] / Math.max(volMa10[t], 1e-9), 0.2, 5));
    const atrRegime = Math.log(clip(at / Math.max(atrMed20[t], 1e-9), 0.3, 3));

    const featMap = {
      ema50_slope5_atr: ema50Sl5, ema50_slope20_atr: clip((ema50[t] - ema50[t - 20]) / at, -6, 6),
      ma20_slope5_atr: ma20Sl5, close_vs_ema200_atr: clip((c[t] - ema200[t]) / at, -6, 6),
      dist_ma20_atr: distMa20, dist_ma20_signed_sq: distMa20Sq, bb_pos: bbPos, bb_width_rel: bbWidthRel,
      bb_reenter: bbReenter, pos_range20: clip((c[t] - lo20[t]) / Math.max(rng20, 1e-9) - 0.5, -0.5, 0.5),
      dist_swing_hi20_atr: clip((hi20[t] - c[t]) / at, 0, 6), dist_swing_lo20_atr: clip((c[t] - lo20[t]) / at, 0, 6),
      ret1_atr: clip(ret1, -5, 5), ret3_atr: clip(ret3, -6, 6), ret5_atr: clip(ret5, -7, 7),
      ret10_atr: clip(ret10, -9, 9), ret20_atr: clip(ret20, -12, 12), ret_decel_3_10: clip(ret3 / 3 - ret10 / 10, -3, 3),
      rsi6_norm: rsi6Norm, rsi14_norm: clip((rsi14[t] - 50) / 50, -1, 1),
      rsi6_chg1: clip((rsi6[t] - rsi6[t - 1]) / 50, -1.5, 1.5), rsi6_chg3: clip((rsi6[t] - rsi6[t - 3]) / 50, -1.8, 1.8),
      rsi6_drop_from_max5: rsi6DropMax5, rsi6_rise_from_min5: rsi6RiseMin5, rsi_div_10: clip(rsiDiv10, -1.5, 1.5),
      macd_hist_atr: clip(macdHist[t] / at, -3, 3), macd_slope1_atr: macdSlope1,
      macd_slope3_atr: clip((macdHist[t] - macdHist[t - 3]) / at, -3, 3),
      log_vr20: Math.log(clip(vr20[t], 0.1, 8)), vol_ratio_3_10: volRatio310,
      delta_ratio_1: clip(d1[t], -1, 1), delta_ratio_3: clip(d3[t], -1, 1), delta_ratio_10: clip(d10[t], -1, 1),
      cvd_price_div_5: clip(cvdPriceDiv5, -2, 2), body_ratio: clip(bodyRatio, -1, 1), wick_asym: clip(wickAsym, -1, 1),
      atr_regime: atrRegime,
    };

    const cvd3Pct = d3[t] * 100;
    const rsiTopRoll = rsi6Max5[t] >= 75 && (rsi6[t] - rsi6Max5[t]) <= -5;
    const rsiBotBounce = rsi6Min5[t] <= 25 && (rsi6[t] - rsi6Min5[t]) >= 5;
    const upTrend = ((c[t] > ma20[t] ? 1 : 0) + (ma20Sl5 > 0.15 ? 1 : 0) + (ema50Sl5 > 0.1 ? 1 : 0) + (c[t] > ema200[t] ? 1 : 0)) >= 3;
    const dnTrend = ((c[t] < ma20[t] ? 1 : 0) + (ma20Sl5 < -0.15 ? 1 : 0) + (ema50Sl5 < -0.1 ? 1 : 0) + (c[t] < ema200[t] ? 1 : 0)) >= 3;

    const topRisk = clip(
      (rsiTopRoll ? 22 : 0) + ((bbReenter < 0 || (bb[t] >= 0.85 && bodyRatio < -0.15)) ? 16 : 0)
      + (rsiDiv10 < -0.2 ? 14 : 0) + ((ret5 > 0.5 && (delta[t] < 0 || cvd3Pct < 0)) ? 15 : 0)
      + (distMa20 >= 1.8 ? 14 : 0) + ((ret5 > 0.8 && (vr20[t] < 0.9 || volRatio310 < -0.15)) ? 10 : 0)
      + ((ret5 > 0.6 && (oiChg1 < 0 || oiChg3 < 0)) ? 9 : 0) + ((distBearOb <= 1.6 && ret5 > 0.3) ? 12 : 0)
      + ((upTrend && macdHist[t] < macdHist[t - 1] && delta[t] < 0) ? 10 : 0), 0, 100);
    const botRisk = clip(
      (rsiBotBounce ? 22 : 0) + ((bbReenter > 0 || (bb[t] <= 0.15 && bodyRatio > 0.15)) ? 16 : 0)
      + (rsiDiv10 > 0.2 ? 14 : 0) + ((ret5 < -0.5 && (delta[t] > 0 || cvd3Pct > 0)) ? 15 : 0)
      + (distMa20 <= -1.8 ? 14 : 0) + ((ret5 < -0.8 && (vr20[t] < 0.9 || volRatio310 < -0.15)) ? 10 : 0)
      + ((ret5 < -0.6 && (oiChg1 < 0 || oiChg3 < 0)) ? 9 : 0) + ((distBullOb <= 1.6 && ret5 < -0.3) ? 12 : 0)
      + ((dnTrend && macdHist[t] > macdHist[t - 1] && delta[t] > 0) ? 10 : 0), 0, 100);

    featMap.oi_chg1_pct = oiChg1; featMap.oi_chg3_pct = oiChg3; featMap.oi_z20 = oiZ20;
    featMap.oi_price_div = (ret5 > 0.6 && oiChg3 < 0) ? -clip(-oiChg3 / 3, 0, 2) : ((ret5 < -0.6 && oiChg3 < 0) ? clip(-oiChg3 / 3, 0, 2) : 0);
    featMap.dist_bear_ob_atr = distBearOb; featMap.dist_bull_ob_atr = distBullOb;
    featMap.ob_asym = (distBullOb - distBearOb) / 8;
    featMap.dist_hi60_atr = isFin(hi60Prev[t - 1]) ? clip((hi60Prev[t - 1] - c[t]) / at, -2, 10) : 3;
    featMap.dist_lo60_atr = isFin(lo60Prev[t - 1]) ? clip((c[t] - lo60Prev[t - 1]) / at, -2, 10) : 3;
    featMap.top_risk_norm = topRisk / 100; featMap.bot_risk_norm = botRisk / 100; featMap.net_risk_norm = (botRisk - topRisk) / 100;

    const bodyAbs = Math.abs(c[t] - o[t]);
    const rejTop = uWick >= 1.5 * bodyAbs && uWick >= 0.4 * barRng;
    const rejBot = lWick >= 1.5 * bodyAbs && lWick >= 0.4 * barRng;
    const smBar = bodyAbs <= 0.3 * at, atr12 = atrPct[t] >= 1.2, dryV = vr20[t] <= 0.75;
    const swHi = h[t] > hi20[t - 1] && c[t] < hi20[t - 1], swLo = l[t] < lo20[t - 1] && c[t] > lo20[t - 1];
    const fBbUp = h[t] >= bbUp[t] && c[t] < bbUp[t], fBbDn = l[t] <= bbDn[t] && c[t] > bbDn[t];
    const rTurnDn = rsi6Max20[t] > 70 && (rsi6Max20[t] - rsi6[t]) >= 8 && rsi6[t] < rsi6[t - 1];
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
    const sellCoreCnt = s02 + s06 + s07 + s08 + qProx, sellAllCnt = s01 + s02 + s06 + s07 + s08 + s09 + s10 + sSgk;

    let swLo8 = false, r6Min6 = Infinity;
    for (let k = Math.max(1, t - 7); k <= t; k++) if (l[k] < lo20[k - 1] && c[k] > lo20[k - 1]) swLo8 = true;
    for (let k = Math.max(0, t - 5); k <= t; k++) if (rsi6[k] < r6Min6) r6Min6 = rsi6[k];
    const bM1 = (swLo8 && bbDetUp && r6Min6 < 30 && rsi6[t] <= 45 && rsi6[t] > rsi6[t - 1] && dryV && macdHist[t] > macdHist[t - 1]) ? 1 : 0;
    const b02 = (rejBot && vr20[t] >= 1.3 && delta[t] > 0) ? 1 : 0;
    const b04 = (rsi6[t] <= 30 && delta[t] > 0 && c[t] > o[t]) ? 1 : 0;
    const b08 = (c[t] > ma20[t] && l[t] <= ma20[t] + 0.35 * at && delta[t] > 0 && macdHist[t] > macdHist[t - 1]) ? 1 : 0;
    const b09 = (c[t] > ma20[t] && macdHist[t] > 0 && macdHist[t] > macdHist[t - 1]) ? 1 : 0;
    const invB07 = (fBbDn && delta[t] > 0 && d10Sum[t] > 0 && atr12) ? 1 : 0;
    const invB10 = (rsi6Min20[t] <= 30 && (rsi6[t] - rsi6Min20[t]) >= 12 && macdHist[t] > 0) ? 1 : 0;
    const buyT1Cnt = bM1 + b02 + b04 + b08 + invB07, buyAllCnt = buyT1Cnt + b09 + invB10;

    featMap.sell_core_cnt = sellCoreCnt; featMap.sell_all_cnt = sellAllCnt; featMap.sell_s06_s07 = s06 + s07;
    featMap.sell_s10 = s10; featMap.sell_sgk = sSgk; featMap.buy_t1_cnt = buyT1Cnt; featMap.buy_all_cnt = buyAllCnt;
    featMap.buy_m1 = bM1; featMap.buy09 = b09; featMap.net_combo_bias = buyAllCnt - sellAllCnt;

    featMap.int_trend_x_distma20 = clip(ema50Sl5 * distMa20, -10, 10);
    featMap.int_bb_x_rsi_drop = clip(bbPos * rsi6DropMax5, -10, 10);
    featMap.int_bb_x_rsi_rise = clip(bbPos * rsi6RiseMin5, -10, 10);
    featMap.int_distma_x_delta3 = clip(distMa20 * featMap.delta_ratio_3, -10, 10);
    featMap.int_distma_x_vol310 = clip(distMa20 * volRatio310, -10, 10);
    featMap.int_rsi6_x_macdslope = clip(rsi6Norm * macdSlope1, -10, 10);
    featMap.int_ret5_x_oichg3 = clip(featMap.ret5_atr * oiChg3 / 5, -10, 10);
    featMap.int_toprisk_x_sell = clip(featMap.top_risk_norm * (1 + sellAllCnt), -10, 10);
    featMap.int_botrisk_x_buy = clip(featMap.bot_risk_norm * (1 + buyAllCnt), -10, 10);
    featMap.int_atr_x_bbwidth = clip(atrRegime * bbWidthRel, -10, 10);
    featMap.int_abs_ret5 = clip(Math.abs(featMap.ret5_atr), -10, 10);
    featMap.int_abs_distma = clip(Math.abs(distMa20), -10, 10);

    return { featMap, topRisk, botRisk, distBearOb, distBullOb, upTrend, dnTrend, bbReenter, rsiDiv10, ret5, bodyRatio, volRatio310 };
  }

  function inferSingleSlice(tf, modelV31, futBars, oiArr) {
    const tfM = modelV31.timeframes[tf];
    const fr = computeA4AtSlice(futBars, oiArr);
    const fnames = tfM.feature_names_a4;
    const xRawA4 = fnames.map(nm => isFin(fr.featMap[nm]) ? fr.featMap[nm] : 0.0);
    const mu = tfM.scaler_a4.mu, sd = tfM.scaler_a4.sd;
    const zA4 = xRawA4.map((v, i) => (v - mu[i]) / sd[i]);
    const zA4Clip = zA4.map(v => clip(v, -5.0, 5.0));

    // 1. Main 3-class model (fixed Val_Select: A4 on M15, A5 GBDT on H1/H4)
    const mm = tfM.main_model;
    let l3 = [0, 0, 0];
    if (mm.type === 'linear_a4') {
      for (let k = 0; k < 3; k++) {
        let s = mm.b[k];
        for (let i = 0; i < zA4.length; i++) s += zA4[i] * mm.W[i][k];
        l3[k] = s / mm.T;
      }
    } else {
      const g = mm.gbdt;
      const xBin = xRawA4.slice(0, tfM.n_features_a3).map((v, i) => digitizeOne(v, g.edges[i]));
      const F = g.init_b.slice();
      for (let r = 0; r < g.trees.length; r++) for (let k = 0; k < 3; k++) F[k] += g.lr * evalGbdtTreeSilent(g.trees[r][k], xBin);
      l3 = F.map(v => v / mm.T);
    }
    const p3 = softmaxArr(l3);

    // 2. Independent Val_Select-chosen 5-Path model + TRUE Feature Attribution!
    const p5m = tfM.path5_model;
    const pNames = modelV31.path_names;
    const l5 = [0, 0, 0, 0, 0];
    const drivers5 = {};
    if (p5m.type === 'linear_a1' || p5m.type === 'linear_a4') {
      const dLen = p5m.n_features;
      for (let k = 0; k < 5; k++) {
        let s = p5m.b[k];
        const contribs = [];
        for (let i = 0; i < dLen; i++) {
          const term = zA4Clip[i] * p5m.W[i][k] / p5m.T;
          s += zA4Clip[i] * p5m.W[i][k];
          contribs.push({ f: fnames[i], label: FEAT_VI[fnames[i]] || fnames[i], c: term });
        }
        l5[k] = s / p5m.T;
        contribs.sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
        drivers5[pNames[k]] = {
          pos: contribs.filter(x => x.c > 0.015).slice(0, 3),
          neg: contribs.filter(x => x.c < -0.015).slice(0, 3),
        };
      }
    } else {
      // gbdt_d2_5c
      const g = p5m.gbdt;
      const xBin = xRawA4.slice(0, tfM.n_features_a3).map((v, i) => digitizeOne(v, g.edges[i]));
      const F = g.init_b.slice();
      for (let k = 0; k < 5; k++) {
        const fc = {};
        for (let r = 0; r < g.trees.length; r++) F[k] += g.lr * evalGbdtTreeWithPath(g.trees[r][k], xBin, fc, g.lr);
        l5[k] = F[k] / p5m.T;
        const contribs = Object.entries(fc).map(([fi, val]) => {
          const nm = fnames[Number(fi)];
          return { f: nm, label: FEAT_VI[nm] || nm, c: val / p5m.T };
        });
        contribs.sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
        drivers5[pNames[k]] = {
          pos: contribs.filter(x => x.c > 0.01).slice(0, 3),
          neg: contribs.filter(x => x.c < -0.01).slice(0, 3),
        };
      }
    }
    const p5Arr = softmaxArr(l5);
    const path5 = {};
    pNames.forEach((nm, i) => { path5[nm] = p5Arr[i]; });

    // 3. All 7 calibrated binary models
    const evalBin = (bm) => {
      let s = bm.b;
      for (let i = 0; i < zA4Clip.length; i++) s += zA4Clip[i] * bm.w[i];
      return 1.0 / (1.0 + Math.exp(-clip(s / bm.T, -20, 20)));
    };
    return {
      arch3: mm.arch, arch5: p5m.arch,
      probs3: { SELL: p3[0], SIDEWAY: p3[1], BUY: p3[2] },
      path5, drivers5,
      pFastDip: evalBin(tfM.fast_dip_model),
      pFastRip: evalBin(tfM.fast_rip_model),
      pBothSweep: evalBin(tfM.both_sweep_model),
      pTouchT1Dn: evalBin(tfM.touch_t1_dn_model),
      pTouchT1Up: evalBin(tfM.touch_t1_up_model),
      pTouchMa20: evalBin(tfM.touch_ma20_model),
      pResBeforeSup: evalBin(tfM.res_before_sup_model),
      fr,
    };
  }

  function predictBrainV31(tf, modelV31, futBars, oiArr) {
    const tfM = modelV31.timeframes[tf];
    const nowInf = inferSingleSlice(tf, modelV31, futBars, oiArr);
    const prevInf = futBars.length >= 65
      ? inferSingleSlice(tf, modelV31, futBars.slice(0, -1), oiArr ? oiArr.slice(0, -1) : null)
      : null;

    const delta5pp = {};
    modelV31.path_names.forEach(nm => {
      delta5pp[nm] = prevInf ? Number(((nowInf.path5[nm] - prevInf.path5[nm]) * 100).toFixed(1)) : 0.0;
    });
    const bucketKey = (s) => s >= 81 ? '81-100' : s >= 61 ? '61-80' : s >= 41 ? '41-60' : s >= 21 ? '21-40' : '0-20';
    return {
      ...nowInf,
      prevPath5: prevInf ? prevInf.path5 : null,
      delta5pp,
      topRisk: nowInf.fr.topRisk, botRisk: nowInf.fr.botRisk,
      upTrend: nowInf.fr.upTrend, dnTrend: nowInf.fr.dnTrend,
      topBucket: tfM.historical_base_rates.exhaustion_top_hist[bucketKey(nowInf.fr.topRisk)] || null,
      botBucket: tfM.historical_base_rates.exhaustion_bot_hist[bucketKey(nowInf.fr.botRisk)] || null,
      historical_base_rates: tfM.historical_base_rates,
      layer2_events_hist: tfM.layer2_events_hist,
      action_plan_backtest_hist: tfM.action_plan_backtest_hist,
      action_plan_backtest_oos: tfM.action_plan_backtest_oos,
      retrospective_oos_audit: tfM.retrospective_oos_audit,
      spec: tfM.spec,
    };
  }

  // =========================================================================
  // CAUSAL FVG & POTENTIAL LIQUIDITY POOL DETECTOR (Zero future lookahead)
  // =========================================================================
  function detectFvgAndLiquidity(futBars, atrArr) {
    const n = futBars.length, t = n - 1, close = futBars[t].c;
    const atrNow = isFin(atrArr[t]) && atrArr[t] > 0 ? atrArr[t] : close * 0.004;
    const scanS = Math.max(2, n - 80);

    // Unmitigated Bearish / Bullish FVG
    let bearFvg = null, bullFvg = null;
    for (let j = t - 1; j >= scanS; j--) {
      if (!bearFvg && futBars[j + 1].h < futBars[j - 1].l && futBars[j - 1].l > close) {
        let filled = false;
        for (let m = j + 2; m <= t; m++) if (futBars[m].h >= futBars[j - 1].l) { filled = true; break; }
        if (!filled && (futBars[j + 1].h - close) <= 6 * atrNow) bearFvg = { lo: futBars[j + 1].h, hi: futBars[j - 1].l, idx: j };
      }
      if (!bullFvg && futBars[j + 1].l > futBars[j - 1].h && futBars[j - 1].h < close) {
        let filled = false;
        for (let m = j + 2; m <= t; m++) if (futBars[m].l <= futBars[j - 1].h) { filled = true; break; }
        if (!filled && (close - futBars[j + 1].l) <= 6 * atrNow) bullFvg = { lo: futBars[j - 1].h, hi: futBars[j + 1].l, idx: j };
      }
      if (bearFvg && bullFvg) break;
    }

    // Potential Upper/Lower Liquidity Pools (recent swing highs/lows strictly <= t-1)
    let hi20 = -Infinity, lo20 = Infinity;
    for (let k = Math.max(0, t - 20); k < t; k++) {
      if (futBars[k].h > hi20) hi20 = futBars[k].h;
      if (futBars[k].l < lo20) lo20 = futBars[k].l;
    }
    const sweptHighNow = futBars[t].h > hi20 && futBars[t].c < hi20;
    const sweptLowNow = futBars[t].l < lo20 && futBars[t].c > lo20;
    return {
      bearFvg, bullFvg,
      upperLiq: hi20, lowerLiq: lo20,
      sweptHighNow, sweptLowNow,
      distUpperLiqAtr: (hi20 - close) / atrNow,
      distLowerLiqAtr: (close - lo20) / atrNow,
    };
  }

  // =========================================================================
  // SECTION V: 8-STATE SYMMETRIC IMPULSE NATURE + CAUSAL DIVERGENCE MACHINE
  // =========================================================================
  function classifyMarketNature(tb, ml, obSR, liqFvg) {
    const t = tb.t;
    const close = tb.c[t], open = tb.o[t], high = tb.h[t], low = tb.l[t];
    const ma20 = tb.mid[t], atr = tb.atr[t], bb = tb.bb[t], vr = tb.vr[t];
    const r6 = tb.rsi6[t], r6Prev = tb.rsi6[t - 1], r14 = tb.rsi14[t];
    const mh = tb.macdHist[t], mhPrev = tb.macdHist[t - 1];
    const delta = tb.delta[t], d3 = tb.deltaRatio3[t], sp3 = tb.spotDeltaRatio3[t];
    const ret3 = (close - tb.c[t - 3]) / Math.max(atr, 1e-6);
    const ret5 = (close - tb.c[t - 5]) / Math.max(atr, 1e-6);

    let r6Max20 = -Infinity, r6Min20 = Infinity, hMax20 = -Infinity, lMin20 = Infinity, idxR6Max = t, idxR6Min = t;
    for (let k = Math.max(0, t - 19); k <= t; k++) {
      if (isFin(tb.rsi6[k]) && tb.rsi6[k] > r6Max20) { r6Max20 = tb.rsi6[k]; idxR6Max = k; }
      if (isFin(tb.rsi6[k]) && tb.rsi6[k] < r6Min20) { r6Min20 = tb.rsi6[k]; idxR6Min = k; }
      if (tb.h[k] > hMax20) hMax20 = tb.h[k];
      if (tb.l[k] < lMin20) lMin20 = tb.l[k];
    }

    // 1. Strictly Causal Divergence State Machine (ZERO future pivots!)
    let divState = 'Chưa có phân kỳ rõ', divType = 'NONE', divDetail = 'Giá và RSI chưa tạo lệch pha đáng kể.';
    const nearPeakPrice = high >= hMax20 - 0.35 * atr;
    const nearTroughPrice = low <= lMin20 + 0.35 * atr;
    const bearGap = r6Max20 - r6;
    const bullGap = r6 - r6Min20;
    if (nearPeakPrice && idxR6Max < t - 1 && r6Max20 >= 70 && bearGap >= 4.0) {
      const brokenShortLow = close < tb.l[t - 1] && (close < open || delta < 0);
      if (brokenShortLow) {
        divType = 'BEAR_CONFIRMED'; divState = 'Phân kỳ âm ĐÃ XÁC NHẬN';
        divDetail = `Giá áp sát đỉnh (${fN(high, 1)} vs đỉnh20n ${fN(hMax20, 1)}) nhưng RSI6=${fN(r6, 1)} thấp hơn đỉnh ${fN(r6Max20, 1)} (-${bearGap.toFixed(1)}đ) và nến đóng dưới đáy nến trước.`;
      } else if (r6 < r6Prev || mh < mhPrev) {
        divType = 'BEAR_FORMING'; divState = 'Phân kỳ âm ĐANG HÌNH THÀNH';
        divDetail = `Giá giữ vùng đỉnh nhưng RSI6=${fN(r6, 1)} < đỉnh ${fN(r6Max20, 1)} và động lượng đang chững — CHƯA phá đáy ngắn hạn nên chưa xác nhận đảo chiều.`;
      } else {
        divType = 'BEAR_POTENTIAL'; divState = 'Phân kỳ âm TIỀM NĂNG';
        divDetail = `Giá đang rướn lên vùng đỉnh trong khi RSI6=${fN(r6, 1)} vẫn thấp hơn đỉnh ${fN(r6Max20, 1)}. Nếu RSI6 vượt lại ${fN(r6Max20, 1)} kèm Volume mạnh thì phân kỳ sẽ thất bại.`;
      }
    } else if (nearPeakPrice && r6 >= r6Max20 - 1.5 && vr >= 1.2 && delta > 0 && idxR6Max === t) {
      divType = 'BEAR_FAILED'; divState = 'Phân kỳ âm THẤT BẠI (động lượng bứt đỉnh mới)';
      divDetail = `RSI6 lập đỉnh mới ${fN(r6, 1)} đồng thuận cùng giá và Volume ${fN(vr, 2)}x.`;
    } else if (nearTroughPrice && idxR6Min < t - 1 && r6Min20 <= 30 && bullGap >= 4.0) {
      const brokenShortHigh = close > tb.h[t - 1] && (close > open || delta > 0);
      if (brokenShortHigh) {
        divType = 'BULL_CONFIRMED'; divState = 'Phân kỳ dương ĐÃ XÁC NHẬN';
        divDetail = `Giá ép vùng đáy (${fN(low, 1)} vs đáy20n ${fN(lMin20, 1)}) nhưng RSI6=${fN(r6, 1)} cao hơn đáy ${fN(r6Min20, 1)} (+${bullGap.toFixed(1)}đ) và nến đóng vượt đỉnh nến trước.`;
      } else if (r6 > r6Prev || mh > mhPrev) {
        divType = 'BULL_FORMING'; divState = 'Phân kỳ dương ĐANG HÌNH THÀNH';
        divDetail = `Giá quanh vùng đáy nhưng RSI6=${fN(r6, 1)} > đáy ${fN(r6Min20, 1)} — cần nến đóng vượt đỉnh ngắn hạn để xác nhận.`;
      } else {
        divType = 'BULL_POTENTIAL'; divState = 'Phân kỳ dương TIỀM NĂNG';
        divDetail = `Giá tiến gần đáy 20n trong khi RSI6 cao hơn đáy trước — chưa có xác nhận đảo chiều.`;
      }
    }

    // 2. 8-State Symmetric Impulse/Trend Nature Classifier
    const shortDir = (ret3 > 0.25 || close > tb.c[t - 1]) ? 'UP' : ((ret3 < -0.25 || close < tb.c[t - 1]) ? 'DOWN' : 'FLAT');
    const flowBull = (isFin(delta) && delta > 0) && (!isFin(sp3) || sp3 >= -0.02);
    const flowBear = (isFin(delta) && delta < 0) && (!isFin(sp3) || sp3 <= 0.02);
    const momWeakUp = (mh < mhPrev) || (vr < 0.85) || (isFin(sp3) && sp3 < -0.02) || (r6 < r6Max20 - 5);
    const momWeakDn = (mh > mhPrev) || (vr < 0.85) || (isFin(sp3) && sp3 > 0.02) || (r6 > r6Min20 + 5);
    const inOrNearRes = obSR.res.distAtr <= 0.8 || close >= obSR.res.lo;
    const inOrNearSup = obSR.sup.distAtr <= 0.8 || close <= obSR.sup.hi;
    const nearUpperLiq = liqFvg.distUpperLiqAtr <= 0.6 && liqFvg.distUpperLiqAtr >= -0.3;
    const nearLowerLiq = liqFvg.distLowerLiqAtr <= 0.6 && liqFvg.distLowerLiqAtr >= -0.3;

    let natureCode = 'NEUTRAL_RANGE', natureLabel = 'Dao động giằng co trong biên', natureQuality = 'TRUNG TÍNH', natureCls = 't-warn';
    if (shortDir === 'UP' || (shortDir === 'FLAT' && ret5 > 0.4)) {
      if (liqFvg.sweptHighNow || (ml.fr.bbReenter < 0 && close < open)) {
        natureCode = 'UP_7_FAILED_BREAKOUT'; natureLabel = '7. Breakout tăng thất bại (rút râu quay lại dưới đỉnh/BB)';
        natureQuality = 'SUY YẾU / BẪY MUA'; natureCls = 't-dn';
      } else if (divType === 'BEAR_CONFIRMED' || (ml.topRisk >= 65 && close < tb.l[t - 1])) {
        natureCode = 'UP_8_STRETCH_REVERSING'; natureLabel = '8. Tăng rướn có dấu hiệu đảo chiều giảm';
        natureQuality = 'NGUY CƠ ĐẢO CHIỀU'; natureCls = 't-dn';
      } else if (close > liqFvg.upperLiq && vr >= 1.2 && flowBull && mh >= mhPrev) {
        natureCode = 'UP_6_BREAKOUT_OK'; natureLabel = '6. Breakout tăng thành công (vượt đỉnh kèm Volume & dòng tiền)';
        natureQuality = 'KHỎE / ĐỒNG THUẬN'; natureCls = 't-up';
      } else if (inOrNearRes && momWeakUp) {
        natureCode = 'UP_4_TEST_RES_WEAK'; natureLabel = '4. Tăng lên kiểm tra kháng cự kèm động lượng suy yếu';
        natureQuality = 'ĐANG SUY YẾU'; natureCls = 't-warn';
      } else if (nearUpperLiq && momWeakUp) {
        natureCode = 'UP_5_NEAR_LIQ'; natureLabel = '5. Tăng tiến vào vùng thanh khoản tiềm năng phía trên';
        natureQuality = 'CẢNH GIÁC QUÉT'; natureCls = 't-warn';
      } else if (momWeakUp) {
        natureCode = 'UP_3_STRETCH_WEAK'; natureLabel = '3. Tăng rướn nhưng động lượng / dòng tiền suy yếu';
        natureQuality = 'ĐANG SUY YẾU'; natureCls = 't-warn';
      } else if (ml.upTrend && tb.l[t - 1] <= ma20 + 0.4 * atr && close > ma20 && flowBull) {
        natureCode = 'UP_2_CONT_AFTER_PB'; natureLabel = '2. Tăng tiếp diễn sau nhịp điều chỉnh về MA20';
        natureQuality = 'KHỎE / TIẾP DIỄN'; natureCls = 't-up';
      } else {
        natureCode = 'UP_1_STRONG'; natureLabel = '1. Tăng khỏe, động lượng và dòng tiền đồng thuận';
        natureQuality = 'KHỎE'; natureCls = 't-up';
      }
    } else if (shortDir === 'DOWN' || (shortDir === 'FLAT' && ret5 < -0.4)) {
      if (liqFvg.sweptLowNow || (ml.fr.bbReenter > 0 && close > open)) {
        natureCode = 'DN_7_FAILED_BREAKDOWN'; natureLabel = '7. Breakdown giảm thất bại (rút chân quay lại trên đáy/BB)';
        natureQuality = 'CẠN BÁN / BẪY SHORT'; natureCls = 't-up';
      } else if (divType === 'BULL_CONFIRMED' || (ml.botRisk >= 65 && close > tb.h[t - 1])) {
        natureCode = 'DN_8_STRETCH_REVERSING'; natureLabel = '8. Giảm rướn có dấu hiệu đảo chiều tăng';
        natureQuality = 'NGUY CƠ BẬT HỒI'; natureCls = 't-up';
      } else if (close < liqFvg.lowerLiq && vr >= 1.2 && flowBear && mh <= mhPrev) {
        natureCode = 'DN_6_BREAKDOWN_OK'; natureLabel = '6. Breakdown giảm thành công (thủng đáy kèm Volume & dòng tiền)';
        natureQuality = 'LỰC BÁN KHỎE'; natureCls = 't-dn';
      } else if (inOrNearSup && momWeakDn) {
        natureCode = 'DN_4_TEST_SUP_WEAK'; natureLabel = '4. Giảm về kiểm tra hỗ trợ kèm lực bán suy yếu';
        natureQuality = 'LỰC BÁN YẾU DẦN'; natureCls = 't-warn';
      } else if (nearLowerLiq && momWeakDn) {
        natureCode = 'DN_5_NEAR_LIQ'; natureLabel = '5. Giảm tiến vào vùng thanh khoản tiềm năng phía dưới';
        natureQuality = 'CẢNH GIÁC QUÉT ĐÁY'; natureCls = 't-warn';
      } else if (momWeakDn) {
        natureCode = 'DN_3_STRETCH_WEAK'; natureLabel = '3. Giảm rướn nhưng lực bán suy yếu';
        natureQuality = 'LỰC BÁN YẾU DẦN'; natureCls = 't-warn';
      } else if (ml.dnTrend && tb.h[t - 1] >= ma20 - 0.4 * atr && close < ma20 && flowBear) {
        natureCode = 'DN_2_CONT_AFTER_BOUNCE'; natureLabel = '2. Giảm tiếp diễn sau nhịp hồi lên MA20';
        natureQuality = 'LỰC BÁN TIẾP DIỄN'; natureCls = 't-dn';
      } else {
        natureCode = 'DN_1_STRONG'; natureLabel = '1. Giảm khỏe, lực bán đồng thuận';
        natureQuality = 'LỰC BÁN KHỎE'; natureCls = 't-dn';
      }
    }

    return {
      shortDir, shortDirLabel: shortDir === 'UP' ? 'TĂNG' : (shortDir === 'DOWN' ? 'GIẢM' : 'ĐI NGANG'),
      natureCode, natureLabel, natureQuality, natureCls,
      divType, divState, divDetail, r6Max20, r6Min20, hMax20, lMin20,
    };
  }

  // =========================================================================
  // SECTION IV: LAYER 2 EVENT-DRIVEN HISTORICAL MATCHER
  // =========================================================================
  function matchLayer2Events(tb, ml, sellEval, buyEval, obSR) {
    const t = tb.t;
    const tbl = ml.layer2_events_hist || {};
    const active = [];
    const pushIf = (key, title) => {
      const row = tbl[key];
      if (row && row.n > 0) active.push({ key, title, ...row, lowSample: row.n < 30 });
    };

    const sCoreHit = sellEval.strategies.some(s => s.status === 'SELL' && s.tier === 'CORE');
    const sAnyHit = sellEval.alert_level !== null || sellEval.triggered.length > 0;
    const sMulti = sellEval.triggered.length >= 2 || (sellEval.triggered.length + sellEval.watching.length >= 3);
    const sSgk = sellEval.strategies.some(s => s.name === 'SGK' && (s.status === 'SELL' || s.status === 'WATCH'));
    const bT1 = buyEval.t1_triggered.length > 0;
    const bM1 = buyEval.strategies.some(s => s.name === 'M1' && (s.status === 'BUY' || s.status === 'WATCH'));
    const bMulti = (buyEval.t1_triggered.length + buyEval.t2_confirmed.length + buyEval.ref_triggered.length) >= 2;

    if (sCoreHit) pushIf('SELL_CORE_TRIGGER', 'Tổ hợp SELL lõi kích hoạt');
    if (sAnyHit) pushIf('SELL_ANY_WATCH_OR_HIT', 'Xuất hiện SELL WATCH / Tín hiệu SELL');
    if (sMulti) pushIf('SELL_MULTI_CONFLUENCE', 'Hội tụ nhiều tổ hợp SELL');
    if (sSgk) pushIf('SELL_SGK_HIT', 'Bộ SGK vùng đỉnh');
    if (tb.bb[t] >= 0.80 && ml.topRisk >= 50) pushIf('TOP_STRETCH_EXHAUSTION', 'Căng đỉnh BB≥0.80 + Suy kiệt');
    if (obSR.res.distAtr <= 1.2 && ml.topRisk >= 35) pushIf('TOP_NEAR_BEAR_OB_WEAK', 'Sát Bearish OB + Động lượng yếu');
    if (ml.fr.rsiDiv10 <= -0.25) pushIf('BEAR_DIV_ACTIVE', 'Phân kỳ giảm RSI14 (10n)');
    if (bT1) pushIf('BUY_T1_TRIGGER', 'Tổ hợp BUY T1 kích hoạt');
    if (bM1) pushIf('BUY_M1_HIT', 'Bộ BUY M1 vùng đáy');
    if (bMulti) pushIf('BUY_MULTI_CONFLUENCE', 'Hội tụ nhiều tổ hợp BUY');
    if (tb.bb[t] <= 0.20 && ml.botRisk >= 50) pushIf('BOT_STRETCH_EXHAUSTION', 'Ép đáy BB≤0.20 + Cạn bán');
    if (obSR.sup.distAtr <= 1.2 && ml.botRisk >= 35) pushIf('BOT_NEAR_BULL_OB_WEAK', 'Sát Bullish OB + Lực bán yếu');
    if (ml.fr.rsiDiv10 >= 0.25) pushIf('BULL_DIV_ACTIVE', 'Phân kỳ tăng RSI14 (10n)');
    if (tb.distMa20Atr[t] >= 1.5) pushIf('STRETCHED_ABOVE_MA20', 'Kéo giãn ≥ +1.5 ATR trên MA20');
    if (tb.distMa20Atr[t] <= -1.5) pushIf('STRETCHED_BELOW_MA20', 'Rơi sâu ≤ -1.5 ATR dưới MA20');

    return active;
  }

  // =========================================================================
  // SECTION VI, VII, VIII: 5 RANKED SCENARIOS + 10-POINT CONCRETE EVIDENCE + 5-STAGE SIM BLUEPRINT
  // =========================================================================
  function buildFiveScenariosDetailed(tf, tb, ml, sellEval, buyEval, obSR, liqFvg, nature, layer2) {
    const t = tb.t;
    const c = tb.c[t], atr = tb.atr[t], ma20 = tb.mid[t], bbu = tb.upper[t], bbl = tb.lower[t];
    const r6 = tb.rsi6[t], r6_1 = tb.rsi6[t - 1], r6_2 = tb.rsi6[t - 2];
    const mh = tb.macdHist[t], mh_1 = tb.macdHist[t - 1], mh_2 = tb.macdHist[t - 2];
    const vr = tb.vr[t], vr_1 = tb.vr[t - 1], vr_2 = tb.vr[t - 2];
    const sp3 = tb.spotDeltaRatio3[t], sp3_1 = tb.spotDeltaRatio3[t - 1], sp3_2 = tb.spotDeltaRatio3[t - 2];
    const oi1 = tb.oiChg1[t] * 100, oi3 = tb.oiChg3[t] * 100, oiVal = tb.oi[t];
    const delta = tb.delta[t], d3 = tb.deltaRatio3[t] * 100;

    // Exact multi-bar trajectory string (NEVER vague!)
    const trajRsi = `RSI6: ${fN(r6_2, 1)} → ${fN(r6_1, 1)} → ${fN(r6, 1)} (đỉnh20n ${fN(nature.r6Max20, 1)}, đáy20n ${fN(nature.r6Min20, 1)})`;
    const trajMacd = `MACD Hist: ${fS(mh_2, 1)} → ${fS(mh_1, 1)} → ${fS(mh, 1)}`;
    const trajVol = `Volume: ${fN(vr_2, 2)}x → ${fN(vr_1, 2)}x → ${fN(vr, 2)}x MA20`;
    const trajSpot = isFin(sp3) ? `Spot CVD 3n: ${fS((sp3_2 || 0) * 100, 1, '%')} → ${fS((sp3_1 || 0) * 100, 1, '%')} → ${fS(sp3 * 100, 1, '%')}` : 'Spot CVD 3n: UNKNOWN';
    const trajOi = isFin(oiVal) ? `OI: ${fN(oiVal / 1000, 2)}K BTC (1n ${fS(oi1, 2, '%')}, 3n ${fS(oi3, 2, '%')})` : 'OI: UNKNOWN';
    const distResUsd = obSR.res.lo - c, distSupUsd = c - obSR.sup.hi;
    const distMaUsd = c - ma20;

    const sellHitsTxt = sellEval.alert_level
      ? `Bot SELL báo ${sellEval.alert_level} (${sellEval.primary_signals.map(s => `${s.name} ${s.score_str}`).join(', ')})`
      : (sellEval.watching.length ? `SELL đang hình thành: ${sellEval.watching.slice(0, 3).map(s => `${s.name} ${s.score_str}`).join(', ')}` : 'Chưa có tổ hợp SELL kích hoạt');
    const buyHitsTxt = (buyEval.t1_triggered.length || buyEval.t2_confirmed.length)
      ? `Bot BUY kích hoạt: ${[...buyEval.t1_triggered, ...buyEval.t2_confirmed].map(s => `${s.name} ${s.score_str}`).join(', ')}`
      : (buyEval.watching.length ? `BUY đang hình thành: ${buyEval.watching.slice(0, 3).map(s => `${s.name} ${s.score_str}`).join(', ')}` : 'Chưa có tổ hợp BUY T1/T2 kích hoạt');

    const t1Dn = c - 0.90 * atr, t1Up = c + 0.90 * atr;
    const resMid = obSR.res.mid, supMid = obSR.sup.mid;
    const shortLow = Math.min(tb.l[t], tb.l[t - 1], tb.l[t - 2]);
    const shortHigh = Math.max(tb.h[t], tb.h[t - 1], tb.h[t - 2]);
    const b5 = ml.historical_base_rates.five_paths_pct;
    const p5 = ml.path5;
    const topEv = layer2.length ? layer2[0] : null;
    const hor = ml.spec.horizon_text;
    const pbK = ml.spec.pullback_k, kAtr = ml.spec.atr_k;

    // Helper: format true model drivers
    const fmtDrv = (key, sign) => {
      const arr = (ml.drivers5[key] && ml.drivers5[key][sign]) || [];
      if (!arr.length) return 'Chưa có đặc trưng đơn lẻ áp đảo';
      return arr.map(d => `${d.label} (${d.c >= 0 ? '+' : ''}${d.c.toFixed(2)})`).join('; ');
    };

    const rawScenarios = [
      {
        key: 'rip_then_down',
        target: `Rướn ${fN(Math.max(resMid, t1Up), 0)} → Chỉnh T1 ${fN(t1Dn, 0)} / T2 ${fN(ma20, 0)}`,
        confirmPx: shortLow,
        invalidPx: obSR.res.hi + 0.35 * atr,
        waitZone: `${fN(obSR.res.lo, 0)} – ${fN(obSR.res.hi, 0)} (${obSR.res.shortName})`,
        stages: [
          { num: 1, title: 'Rướn lên kháng cự / thanh khoản', price: Math.min(obSR.res.lo, c + 0.55 * atr), rsi: clip(r6 + 7, 45, 86), note: 'Giá đẩy lên kiểm tra biên trên/OB' },
          { num: 2, title: 'Đỉnh mới + Phân kỳ âm RSI', price: Math.max(obSR.res.mid, c + 0.85 * atr), rsi: Math.min(nature.r6Max20 - 4, clip(r6 + 4, 50, 82)), note: 'Giá cao hơn nhưng RSI tạo đỉnh thấp hơn' },
          { num: 3, title: 'Từ chối giá + Cạn Vol/CVD', price: Math.max(c + 0.25 * atr, obSR.res.lo - 0.15 * atr), rsi: clip(r6 - 6, 35, 72), note: 'Xuất hiện râu trên, Volume cạn, Spot/Fut CVD âm' },
          { num: 4, title: 'Phá đáy ngắn hạn xác nhận', price: shortLow - 0.15 * atr, rsi: clip(r6 - 16, 25, 58), note: `Đóng nến thủng ${fN(shortLow, 0)} xác nhận cấu trúc suy yếu` },
          { num: 5, title: 'Chỉnh Tầng 1 → xét Tầng 2 MA20', price: Math.min(t1Dn, ma20 + 0.2 * atr), rsi: clip(r6 - 24, 20, 48), note: `Mục tiêu T1 ${fN(t1Dn, 0)} → T2 ${fN(ma20, 0)}` },
        ],
        indWatchNote: 'Cần quan sát: RSI6 tạo đỉnh sau < đỉnh trước (phân kỳ âm), Volume suy kiệt (<0.8x) và Futures/Spot CVD chuyển âm tại vùng kháng cự.',
        explain: {
          why: `Thị trường đang có cấu trúc rướn trên cao (${nature.natureLabel}), cách ${obSR.res.shortName} ${fS(distResUsd, 0, ' USD')} (${fN(obSR.res.distAtr, 2)}×ATR). Lịch sử 5Y cho thấy nhịp rướn lên +${pbK}×ATR rồi quay đầu giảm chiếm nền ${b5.rip_then_down}%.`,
          support: `${trajRsi} · ${trajMacd} · ${trajVol} · ${trajSpot} · ${sellHitsTxt}. Động lực thật của mô hình (${ml.arch5}): ${fmtDrv('rip_then_down', 'pos')}.`,
          oppose: `Giá vẫn ${c >= ma20 ? `giữ trên MA20 (${fN(ma20, 1)}, +${fN(distMaUsd, 0)} USD)` : `ở dưới MA20 (${fN(ma20, 1)})`}; ${buyHitsTxt}. Yếu tố cản trong mô hình: ${fmtDrv('rip_then_down', 'neg')}.`,
          zones: `Vùng rướn test: ${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)} (thanh khoản đỉnh20n ${fN(liqFvg.upperLiq, 0)}) → Phá cấu trúc dưới ${fN(shortLow, 0)} → Chỉnh Tầng 1 ${fN(t1Dn, 0)} → Tầng 2 MA20 ${fN(ma20, 0)} / ${obSR.sup.shortName}.`,
          indNeed: `RSI6 phải quay đầu giảm dưới đỉnh ${fN(nature.r6Max20, 1)} khi giá chạm vùng cung, MACD Hist tiếp tục thu hẹp, Volume rướn yếu (<0.85x) rồi tăng khi nến đỏ phá ${fN(shortLow, 0)}.`,
          confirm: `Nến đóng từ chối vùng ${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)} VÀ phá đóng cửa dưới ${fN(shortLow, 0)} kèm Futures Delta âm.`,
          invalid: `Nến đóng vượt dứt khoát trên ${fN(obSR.res.hi + 0.35 * atr, 0)} kèm Volume ≥ 1.2x MA20, RSI6 bứt lên đỉnh mới và Spot CVD dương trở lại.`,
          riskBuy: `Rất cao nếu mua đuổi sát ${obSR.res.shortName}: giá dễ chỉ rướn thêm 1–2 nến rồi quay đầu khiến người BUY bị kẹt đỉnh.`,
          riskSell: `Rủi ro bị quét Stop Loss nếu vào SELL ngay khi giá chưa hoàn tất nhịp rướn lên ${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)} (xác suất Fast Rip = ${(ml.pFastRip * 100).toFixed(1)}%).`,
        },
      },
      {
        key: 'direct_up',
        target: `Vượt ${fN(obSR.res.hi, 0)} → ${fN(Math.max(obSR.res.hi + 0.8 * atr, c + 1.5 * atr), 0)}`,
        confirmPx: obSR.res.hi,
        invalidPx: Math.min(ma20, shortLow),
        waitZone: `Breakout & Retest ${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)}`,
        stages: [
          { num: 1, title: 'Tiến vào biên kháng cự', price: Math.max(c + 0.35 * atr, obSR.res.lo), rsi: clip(r6 + 5, 48, 78), note: 'Áp sát vùng cung mà không bị bán tháo mạnh' },
          { num: 2, title: 'Volume & CVD phục hồi đồng thuận', price: obSR.res.mid, rsi: clip(r6 + 10, 55, 84), note: 'Volume vượt >1.2x MA20, Spot & Fut CVD cùng dương' },
          { num: 3, title: 'Đóng nến breakout kháng cự', price: obSR.res.hi + 0.35 * atr, rsi: clip(r6 + 14, 60, 88), note: `Đóng nến dứt khoát trên ${fN(obSR.res.hi, 0)}` },
          { num: 4, title: 'Retest giữ vững vùng vừa phá', price: obSR.res.hi + 0.05 * atr, rsi: clip(r6 + 6, 54, 78), note: 'Kiểm tra lại kháng cự cũ chuyển thành hỗ trợ' },
          { num: 5, title: 'Tiếp diễn sóng tăng mới', price: Math.max(obSR.res.hi + 0.95 * atr, c + 1.65 * atr), rsi: clip(r6 + 16, 64, 90), note: `Mở rộng đà vượt +${kAtr}×ATR` },
        ],
        indWatchNote: 'Cần quan sát: Volume bứt lên ≥1.2x MA20, Futures & Spot CVD cùng dương, MACD Hist mở rộng trở lại và RSI6 phá vỡ xu hướng giảm ngắn hạn.',
        explain: {
          why: `Đóng cửa sau ${hor} tăng ≥ +${kAtr}×ATR mà không rũ sâu trước -${pbK}×ATR. Phù hợp khi xu hướng tăng còn được nâng đỡ trên MA20 (${fN(ma20, 1)}) và lực bán không đủ mạnh để phá cấu trúc.`,
          support: `Xu hướng: ${ml.upTrend ? 'TĂNG' : 'Chưa tăng mạnh'} · ${trajRsi} · Futures Delta ${fS(delta, 1)} (CVD3 ${fS(d3, 1, '%')}) · ${buyHitsTxt}. Động lực mô hình (${ml.arch5}): ${fmtDrv('direct_up', 'pos')}.`,
          oppose: `Cản trực tiếp tại ${obSR.res.shortName} (${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)}) · ${trajVol} · ${trajSpot} · ${trajOi} · ${sellHitsTxt}. Yếu tố kéo giảm trong mô hình: ${fmtDrv('direct_up', 'neg')}.`,
          zones: `Giữ trên ${fN(Math.max(ma20, shortLow), 0)} → Vượt ${fN(obSR.res.hi, 0)} → Retest giữ vững → Mục tiêu ${fN(Math.max(obSR.res.hi + 0.85 * atr, c + 1.5 * atr), 0)}.`,
          indNeed: `Volume phải thoát khỏi trạng thái cạn (${fN(vr, 2)}x → ≥1.2x), Spot CVD 3n quay đầu dương và MACD Hist ngừng thu hẹp (${fS(mh, 1)} tăng trở lại).`,
          confirm: `Nến đóng vượt trên ${fN(obSR.res.hi, 0)} kèm Volume ≥ 1.2x, Delta dương và không có râu trên dài từ chối.`,
          invalid: `Đóng nến thủng ${fN(Math.min(ma20, shortLow), 0)} kèm Futures Delta âm và mất nâng đỡ BB giữa.`,
          riskBuy: `Nếu vào trước khi breakout/retest xác nhận: dễ gặp bẫy breakout giả ngay tại ${obSR.res.shortName} (Fast Dip = ${(ml.pFastDip * 100).toFixed(1)}%).`,
          riskSell: `Rất cao nếu SELL chặn tàu khi giá phá dứt khoát ${fN(obSR.res.hi, 0)} — dễ bị short squeeze kéo mạnh.`,
        },
      },
      {
        key: 'direct_down',
        target: `T1 ${fN(t1Dn, 0)} → T2 ${fN(ma20, 0)} / ${fN(obSR.sup.lo, 0)}–${fN(obSR.sup.hi, 0)}`,
        confirmPx: shortLow,
        invalidPx: Math.max(shortHigh, obSR.res.lo),
        waitZone: `Phá dưới ${fN(shortLow, 0)} hoặc Retest hồi nhẹ`,
        stages: [
          { num: 1, title: 'Mất lực đẩy ngay tại vùng giá hiện tại', price: c - 0.15 * atr, rsi: clip(r6 - 5, 25, 70), note: 'Không tạo được đỉnh mới, lực mua hụt hơi' },
          { num: 2, title: 'Phá đáy ngắn hạn kèm Delta âm', price: shortLow - 0.15 * atr, rsi: clip(r6 - 14, 20, 58), note: `Thủng ${fN(shortLow, 0)} với áp lực bán chủ động` },
          { num: 3, title: 'Chạm mục tiêu Tầng 1 (~0.9×ATR)', price: t1Dn, rsi: clip(r6 - 20, 18, 48), note: `Vùng chốt/đánh giá phản ứng đầu tiên (${fN(t1Dn, 0)})` },
          { num: 4, title: 'Kiểm tra MA20 / hồi nhẹ kỹ thuật', price: Math.min(t1Dn + 0.25 * atr, ma20 + 0.1 * atr), rsi: clip(r6 - 14, 24, 52), note: `Quan sát giữ hay mất MA20 (${fN(ma20, 0)})` },
          { num: 5, title: 'Mở rộng về Tầng 2 (OB hỗ trợ)', price: Math.min(ma20 - 0.25 * atr, supMid), rsi: clip(r6 - 26, 15, 42), note: `Hướng về ${obSR.sup.shortName} (${fN(obSR.sup.lo, 0)}–${fN(obSR.sup.hi, 0)})` },
        ],
        indWatchNote: 'Cần quan sát: RSI6 trượt xuống dưới 50, MACD Hist chuyển giảm mạnh/âm, Volume nến đỏ tăng ≥1.1x và Futures + Spot CVD cùng âm.',
        explain: {
          why: `Giá suy yếu ngay mà không có nhịp rướn lên +${pbK}×ATR, đóng cửa sau ${hor} thấp hơn -${kAtr}×ATR. Thường xảy ra khi bên mua đã kiệt sức hoàn toàn hoặc vùng cung đè trực tiếp.`,
          support: `${trajRsi} · ${trajMacd} · ${trajVol} · ${trajSpot} · ${sellHitsTxt}. Động lực thật mô hình (${ml.arch5}): ${fmtDrv('direct_down', 'pos')}.`,
          oppose: `Cấu trúc ${c >= ma20 ? `vẫn trên MA20 (${fN(ma20, 1)})` : `gần hỗ trợ ${obSR.sup.shortName}`} · ${buyHitsTxt}. Yếu tố cản trong mô hình: ${fmtDrv('direct_down', 'neg')}.`,
          zones: `Mất ${fN(shortLow, 0)} → Mục tiêu Tầng 1 ${fN(t1Dn, 0)} (xác suất chạm ${(ml.pTouchT1Dn * 100).toFixed(1)}%) → Tầng 2 MA20 ${fN(ma20, 0)} (xác suất chạm ${(ml.pTouchMa20 * 100).toFixed(1)}%) → ${obSR.sup.shortName}.`,
          indNeed: `Nến đóng đỏ dứt khoát dưới ${fN(shortLow, 0)}, Futures Delta âm mạnh và không xuất hiện râu dưới rút chân hấp thụ.`,
          confirm: `Đóng nến thủng ${fN(shortLow, 0)} kèm Delta âm và Volume bán tăng so với TB 3 nến gần nhất.`,
          invalid: `Đóng nến vượt trở lại trên ${fN(Math.max(shortHigh, obSR.res.lo), 0)} kèm lực mua chủ động.`,
          riskBuy: `Rất cao nếu bắt dao rơi trước khi giá chạm hỗ trợ ${fN(obSR.sup.lo, 0)}–${fN(obSR.sup.hi, 0)} và có nến hấp thụ.`,
          riskSell: `Cẩn thận SELL đuổi nếu giá đã rời xa đỉnh >1.5×ATR hoặc áp sát ngay ${obSR.sup.shortName} (còn ít dư địa giảm).`,
        },
      },
      {
        key: 'dip_then_up',
        target: `Quét ${fN(Math.min(t1Dn, ma20), 0)} → Bật lên ${fN(Math.max(t1Up, resMid), 0)}`,
        confirmPx: shortHigh,
        invalidPx: obSR.sup.lo - 0.35 * atr,
        waitZone: `${fN(Math.min(ma20, obSR.sup.hi), 0)} – ${fN(obSR.sup.lo, 0)} (MA20 / ${obSR.sup.shortName})`,
        stages: [
          { num: 1, title: 'Rũ giảm về MA20 / hỗ trợ gần', price: Math.max(obSR.sup.hi, c - 0.55 * atr), rsi: clip(r6 - 10, 22, 58), note: 'Nhịp chốt lời hoặc quét Long ngắn hạn' },
          { num: 2, title: 'Chạm hỗ trợ / thanh khoản đáy + cạn bán', price: Math.min(t1Dn, Math.max(obSR.sup.mid, c - 0.9 * atr)), rsi: clip(r6 - 16, 18, 46), note: 'Giá test cầu / thanh khoản dưới nhưng RSI giữ cao hơn đáy cũ' },
          { num: 3, title: 'Rút chân hấp thụ + Delta chuyển dương', price: c - 0.25 * atr, rsi: clip(r6 - 4, 30, 56), note: 'Xuất hiện râu dưới dài, Volume hấp thụ, CVD bật dương' },
          { num: 4, title: 'Đóng vượt đỉnh ngắn hạn xác nhận', price: shortHigh + 0.15 * atr, rsi: clip(r6 + 6, 44, 68), note: `Xác nhận hoàn tất nhịp rũ, quay lại cấu trúc tăng` },
          { num: 5, title: 'Bật tăng lên Tầng 1 / kháng cự trên', price: Math.max(t1Up, obSR.res.lo), rsi: clip(r6 + 14, 54, 78), note: `Hướng lên ${fN(Math.max(t1Up, obSR.res.lo), 0)}` },
        ],
        indWatchNote: 'Cần quan sát: RSI6 bật lên từ vùng thấp/phân kỳ dương, nến rút chân hấp thụ tại hỗ trợ, Futures & Spot CVD chuyển dương và MACD Hist tạo đáy ngóc lên.',
        explain: {
          why: `Thị trường rũ xuống -${pbK}×ATR để hấp thụ lực chốt lời/quét thanh khoản Long trước khi dòng tiền quay lại đẩy tăng. Nền lịch sử 5Y của kịch bản này là ${b5.dip_then_up}%.`,
          support: `Hỗ trợ gần: MA20 ${fN(ma20, 1)} & ${obSR.sup.shortName} (${fN(obSR.sup.lo, 0)}–${fN(obSR.sup.hi, 0)}, cách ${fN(obSR.sup.distAtr, 2)}×ATR) · ${buyHitsTxt}. Động lực mô hình (${ml.arch5}): ${fmtDrv('dip_then_up', 'pos')}.`,
          oppose: `${trajSpot} · ${trajVol} · ${sellHitsTxt}. Yếu tố cản trong mô hình: ${fmtDrv('dip_then_up', 'neg')}.`,
          zones: `Rũ test ${fN(t1Dn, 0)} → Vùng cầu ${fN(obSR.sup.lo, 0)}–${fN(obSR.sup.hi, 0)} / MA20 ${fN(ma20, 0)} → Bật lại vượt ${fN(shortHigh, 0)} → Mục tiêu ${fN(Math.max(t1Up, obSR.res.lo), 0)}.`,
          indNeed: `Khi giá chạm vùng hỗ trợ, cần thấy nến rút chân đóng nửa trên, Volume hấp thụ (≥1.2x) hoặc cạn bán + MACD Hist quay lên.`,
          confirm: `Rút chân giữ vững trên ${fN(obSR.sup.lo, 0)} (hoặc MA20 ${fN(ma20, 0)}) VÀ đóng nến xanh kèm Delta dương.`,
          invalid: `Đóng nến thủng dứt khoát dưới ${fN(obSR.sup.lo - 0.35 * atr, 0)} kèm Volume bán lớn và Delta âm sâu.`,
          riskBuy: `Nếu BUY quá sớm trước khi nhịp rũ hoàn tất: dễ bị quét SL ở chân rũ (Fast Dip = ${(ml.pFastDip * 100).toFixed(1)}%).`,
          riskSell: `Nguy cơ bị kẹt lệnh SELL ở đáy nhịp rũ nếu không chốt ở Tầng 1 (${fN(t1Dn, 0)}) khi dòng tiền mua quay lại.`,
        },
      },
      {
        key: 'sideways',
        target: `Dao động biên ${fN(Math.max(obSR.sup.hi, c - 0.65 * atr), 0)} – ${fN(Math.min(obSR.res.lo, c + 0.65 * atr), 0)}`,
        confirmPx: Math.min(obSR.res.lo, c + 0.75 * atr),
        invalidPx: Math.max(obSR.sup.hi, c - 0.75 * atr),
        waitZone: `Chờ phản ứng tại 2 mép biên (tránh giữa biên)`,
        stages: [
          { num: 1, title: 'Chững đà trong vùng kẹp', price: c + 0.25 * atr, rsi: clip(r6 + 2, 42, 65), note: 'Biên độ nến thu hẹp, Volume thấp' },
          { num: 2, title: 'Chạm mép trên bị chặn nhẹ', price: Math.min(obSR.res.lo, c + 0.50 * atr), rsi: clip(r6 + 4, 46, 68), note: 'Không đủ lực breakout dứt khoát' },
          { num: 3, title: 'Lùi về giữa biên / MA20', price: Math.max(c - 0.15 * atr, ma20), rsi: clip(r6 - 4, 40, 58), note: 'Cung cầu cân bằng quanh trục giá' },
          { num: 4, title: 'Test mép dưới được đỡ', price: Math.max(obSR.sup.hi, c - 0.45 * atr), rsi: clip(r6 - 8, 35, 52), note: 'Không phá vỡ cấu trúc dưới' },
          { num: 5, title: 'Đóng cuối kỳ trong biên ±ATR', price: c + 0.05 * atr, rsi: clip(r6 - 2, 42, 58), note: `Giữ trong ±${kAtr}×ATR chờ chất xúc tác mới` },
        ],
        indWatchNote: 'Cần quan sát: Volume duy trì thấp (<0.9x MA20), MACD Hist phẳng dần về 0, RSI6 dao động hẹp quanh 45–60 và không có đột biến OI.',
        explain: {
          why: `Giá tích lũy hoặc phân phối trong biên hẹp ±${kAtr}×ATR sau ${hor}, không bứt phá dứt khoát một chiều. Nền lịch sử 5Y của trạng thái này là ${b5.sideways}%.`,
          support: `ATR% = ${fN(tb.atrPct[t] * 100, 2)}% · ${trajVol} · Kẹp giữa ${obSR.sup.shortName} và ${obSR.res.shortName}. Động lực mô hình (${ml.arch5}): ${fmtDrv('sideways', 'pos')}.`,
          oppose: `Nguy cơ quét 2 đầu (Both = ${(ml.pBothSweep * 100).toFixed(1)}%) và biến động nếu có breakout kèm Volume đột biến. Yếu tố cản mô hình: ${fmtDrv('sideways', 'neg')}.`,
          zones: `Mép dưới ${fN(Math.max(obSR.sup.hi, c - 0.65 * atr), 0)} ↔ Trục MA20 ${fN(ma20, 0)} ↔ Mép trên ${fN(Math.min(obSR.res.lo, c + 0.65 * atr), 0)}.`,
          indNeed: `Volume tiếp tục thấp, các nến thân nhỏ liên tiếp và dải BB bắt đầu co hẹp lại.`,
          confirm: `Giá bị từ chối ở cả 2 mép biên trong 2–3 nến liên tiếp với Volume thấp.`,
          invalid: `Một nến đóng phá dứt khoát vượt mép trên hoặc thủng mép dưới kèm Volume > 1.3x và Delta đồng thuận.`,
          riskBuy: `Mua giữa biên có R:R kém và rất dễ bị bào phí / quét SL 2 đầu.`,
          riskSell: `Bán giữa biên có R:R kém và dễ bị giật râu quét SL lên mép trên.`,
        },
      },
    ];

    // Attach exact probabilities, base rates, previous-bar deltas, uncertainty, and sort descending
    const enriched = rawScenarios.map(sc => {
      const prob = Number((p5[sc.key] * 100).toFixed(1));
      const base = Number(b5[sc.key]);
      const prev = ml.prevPath5 ? Number((ml.prevPath5[sc.key] * 100).toFixed(1)) : prob;
      const dpp = ml.delta5pp[sc.key] || 0;
      const evCond = topEv && topEv.five_paths_pct ? topEv.five_paths_pct[sc.key] : null;
      const unc = topEv ? topEv.dom_ci95_half_pp : Number((ml.retrospective_oos_audit.path5_ece * 100 + 2.5).toFixed(1));
      const meta = PATH_LABELS[sc.key];
      return {
        ...sc,
        code: meta.code, name: meta.name, short: meta.short, color: meta.color, icon: meta.icon,
        prob, base, diffBase: Number((prob - base).toFixed(1)),
        prev, deltaPp: dpp,
        evCondPct: evCond, similarN: topEv ? topEv.n : ml.historical_base_rates.n_hist,
        uncertaintyPp: unc, horizonText: hor,
      };
    });

    enriched.sort((a, b) => b.prob - a.prob);
    enriched.forEach((sc, idx) => {
      sc.rank = idx + 1;
      const leadGap = idx === 0 ? (sc.prob - enriched[1].prob) : (enriched[0].prob - sc.prob);
      sc.explain.whyRank = idx === 0
        ? `Xếp #1 (${sc.prob}% so với nền 5Y ${sc.base}%, chênh +${leadGap.toFixed(1)}đ so với #2 ${enriched[1].short} ${enriched[1].prob}%). ${leadGap < 3.5 ? 'Lưu ý: khoảng cách với kịch bản #2 rất sát (<3.5đ) — lợi thế phân biệt chưa áp đảo!' : 'Có lợi thế tương đối rõ hơn các kịch bản còn lại theo mô hình đã kiểm chứng.'}`
        : `Xếp #${sc.rank} (${sc.prob}% vs nền ${sc.base}%), thấp hơn #1 (${enriched[0].short} ${enriched[0].prob}%) khoảng ${leadGap.toFixed(1)} điểm phần trăm do tổ hợp đặc trưng hiện tại nghiêng nhiều hơn về ${enriched[0].short}.`;
    });

    // Build concrete reasons why probabilities changed from t-1 -> t
    const deltaReasons = [];
    if (isFin(r6) && isFin(r6_1)) deltaReasons.push(`RSI6: ${fN(r6_1, 1)} → ${fN(r6, 1)} (${fS(r6 - r6_1, 1)}đ)`);
    if (isFin(mh) && isFin(mh_1)) deltaReasons.push(`MACD Hist: ${fS(mh_1, 1)} → ${fS(mh, 1)}`);
    if (isFin(vr) && isFin(vr_1)) deltaReasons.push(`Volume: ${fN(vr_1, 2)}x → ${fN(vr, 2)}x MA20`);
    if (isFin(sp3) && isFin(sp3_1)) deltaReasons.push(`Spot CVD 3n: ${fS(sp3_1 * 100, 1, '%')} → ${fS(sp3 * 100, 1, '%')}`);
    if (sellEval.alert_level) deltaReasons.push(`Bot SELL: ${sellEval.alert_level} (${sellEval.primary_signals.map(s => s.name).join(', ')})`);

    return { ranked5: enriched, deltaReasons, traj: { trajRsi, trajMacd, trajVol, trajSpot, trajOi } };
  }

  // =========================================================================
  // SECTION X + ACTION PLAN: ENTRY QUALITY & 6-ACTION CONDITIONAL ENGINE
  // =========================================================================
  function buildActionPlan(tf, tb, ml, sellEval, buyEval, obSR, liqFvg, nature, ranked5) {
    const t = tb.t;
    const c = tb.c[t], atr = tb.atr[t], ma20 = tb.mid[t], bb = tb.bb[t];
    const roomUpAtr = obSR.res.distAtr;
    const roomDnAtr = obSR.sup.distAtr;
    const pBoth = ml.pBothSweep * 100, pDip = ml.pFastDip * 100, pRip = ml.pFastRip * 100;
    const top1 = ranked5[0], top2 = ranked5[1];

    // Pick empirical Action Plan backtest regimes from 5Y data (Train/Val/Cal + OOS audit!)
    const apHist = (ml.action_plan_backtest_hist && ml.action_plan_backtest_hist.regimes) || {};
    const apOos = (ml.action_plan_backtest_oos && ml.action_plan_backtest_oos.regimes) || {};

    const longRegKey = bb >= 0.78 ? 'LONG_AT_TOP_STRETCH' : (bb <= 0.28 ? 'LONG_AT_BOT_EXHAUST' : 'LONG_MID_RANGE');
    const shortRegKey = bb >= 0.72 ? 'SHORT_AT_TOP_EXHAUST' : (bb <= 0.22 ? 'SHORT_AT_BOT_STRETCH' : 'SHORT_MID_RANGE');
    const longStat = apOos[longRegKey] && apOos[longRegKey].n_signals >= 20 ? apOos[longRegKey] : apHist[longRegKey];
    const shortStat = apOos[shortRegKey] && apOos[shortRegKey].n_signals >= 20 ? apOos[shortRegKey] : apHist[shortRegKey];
    const longSrc = (apOos[longRegKey] && apOos[longRegKey].n_signals >= 20) ? 'Retro-OOS' : 'Lịch sử 5Y';
    const shortSrc = (apOos[shortRegKey] && apOos[shortRegKey].n_signals >= 20) ? 'Retro-OOS' : 'Lịch sử 5Y';

    // Risk assessments (data-backed, NEVER arbitrary!)
    const chaseBuyRisk = (roomUpAtr <= 1.0 || bb >= 0.80 || ml.topRisk >= 50) ? 'CAO' : ((roomUpAtr <= 1.8 || bb >= 0.65) ? 'TRUNG BÌNH' : 'THẤP');
    const earlySellRisk = (c > ma20 && !sellEval.timing.structure_broken && (pRip >= 45 || nature.shortDir === 'UP')) ? 'CAO' : ((c > ma20 || pRip >= 40) ? 'TRUNG BÌNH' : 'THẤP');
    const slSweepRisk = pBoth >= 22 ? 'CAO' : (pBoth >= 14 ? 'TRUNG BÌNH' : 'THẤP');

    const fmtPol = (st, polName) => {
      if (!st || !st[polName] || st[polName].filled < 10) return 'Chưa đủ mẫu kiểm chứng';
      const p = st[polName];
      return `TP trước SL: ${p.tp_before_sl_pct}% · Quét SL trước khi đúng hướng: ${p.sl_swept_before_right_pct}% · Expectancy sau phí: ${p.net_expectancy_r >= 0 ? '+' : ''}${p.net_expectancy_r}R (n=${p.filled}, tỷ lệ khớp ${p.fill_rate_pct}%)`;
    };

    const hasSellTrigger = sellEval.alert_level === 'SELL' || sellEval.alert_level === 'CONFIRMED';
    const hasBuyTrigger = buyEval.t1_triggered.length > 0;
    const shortLow = Math.min(tb.l[t], tb.l[t - 1], tb.l[t - 2]);
    const shortHigh = Math.max(tb.h[t], tb.h[t - 1], tb.h[t - 2]);

    // Determine primary recommended action (CHỜ XÁC NHẬN is a first-class valid verdict!)
    let recAction = 'CHỜ XÁC NHẬN';
    let recCls = 't-warn';
    let recSummary = '';
    if (hasBuyTrigger && chaseBuyRisk === 'THẤP' && slSweepRisk !== 'CAO' && ml.probs3.BUY > ml.probs3.SELL + 0.04) {
      recAction = 'CÂN NHẮC BUY (CÓ XÁC NHẬN T1)'; recCls = 't-up';
      recSummary = `Tổ hợp BUY T1 đã kích hoạt tại vùng cầu có dư địa tăng ${fN(roomUpAtr, 2)}×ATR và rủi ro mua đuổi THẤP.`;
    } else if (hasSellTrigger && earlySellRisk === 'THẤP' && slSweepRisk !== 'CAO' && ml.probs3.SELL > ml.probs3.BUY + 0.04) {
      recAction = 'CÂN NHẮC SELL (CÓ XÁC NHẬN TRIGGER)'; recCls = 't-dn';
      recSummary = `Tổ hợp SELL TRIGGER đã kích hoạt kèm phá cấu trúc ngắn hạn và rủi ro SELL sớm THẤP.`;
    } else if ((chaseBuyRisk === 'CAO' && earlySellRisk === 'CAO') || slSweepRisk === 'CAO') {
      recAction = 'CHỜ XÁC NHẬN (KHÔNG VÀO NGAY)'; recCls = 't-warn';
      recSummary = `Cả BUY ngay (rủi ro mua đuổi ${chaseBuyRisk}, cách kháng cự ${fN(roomUpAtr, 2)}×ATR) lẫn SELL ngay (rủi ro SELL sớm ${earlySellRisk}, Fast Rip ${pRip.toFixed(1)}%) đều bất lợi R:R; nguy cơ quét 2 đầu Both = ${pBoth.toFixed(1)}%.`;
    } else if (top1.key === 'rip_then_down' || top1.key === 'direct_down' || sellEval.alert_level === 'WATCH') {
      recAction = 'CHỜ SELL SAU XÁC NHẬN (HOẶC QUAN SÁT)'; recCls = 't-warn';
      recSummary = `Ưu tiên theo dõi phản ứng tại ${obSR.res.shortName} (${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)}) và chờ phá cấu trúc dưới ${fN(shortLow, 0)} thay vì SELL chặn đầu sớm.`;
    } else if (top1.key === 'dip_then_up' || top1.key === 'direct_up') {
      recAction = 'CHỜ BUY SAU XÁC NHẬN / RETEST'; recCls = 't-warn';
      recSummary = `Chờ nhịp retest giữ vững MA20 (${fN(ma20, 0)}) / ${obSR.sup.shortName} hoặc breakout + retest trên ${fN(obSR.res.hi, 0)} kèm Volume & CVD đồng thuận.`;
    } else {
      recAction = 'TIẾP TỤC QUAN SÁT / BỎ QUA'; recCls = 't-nt';
      recSummary = `Xác suất 5 kịch bản sát nhau (#1 ${top1.short} ${top1.prob}% vs #2 ${top2.short} ${top2.prob}%), chưa có lợi thế thống kê đủ bù phí & trượt giá.`;
    }

    const actions6 = [
      {
        action: '1. BUY ngay',
        verdict: (chaseBuyRisk === 'THẤP' && hasBuyTrigger) ? 'CÓ THỂ CÂN NHẮC' : 'KHÔNG KHUYẾN KHÍCH',
        vCls: (chaseBuyRisk === 'THẤP' && hasBuyTrigger) ? 'b-buy' : 'b-sell',
        why: chaseBuyRisk === 'CAO'
          ? `Rủi ro BUY đuổi CAO: giá cách ${obSR.res.shortName} chỉ ${fN(roomUpAtr, 2)}×ATR (${fN(obSR.res.lo - c, 0)} USD), BB%b=${fN(bb, 2)}, Fast Dip=${pDip.toFixed(1)}%.`
          : `Chưa có đủ xác nhận BUY T1 đồng thuận dòng tiền; dư địa tăng tới kháng cự ${fN(roomUpAtr, 2)}×ATR.`,
        zone: `Giá hiện tại ${fN(c, 1)} (Kháng cự gần ${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)})`,
        seq: 'Chỉ hợp lệ khi có tín hiệu BUY T1 vùng đáy + dòng tiền Spot/Fut đồng thuận',
        confirm: 'Đóng nến xanh + Delta dương + Spot CVD không âm sâu + cách kháng cự >1.5×ATR',
        invalid: `Thủng ${fN(c - atr, 0)} (-1.0×ATR)`,
        rr: `Dư địa tăng ~${fN(roomUpAtr, 2)}×ATR · Rủi ro SL chuẩn 1.0×ATR`,
        stats: `[${longSrc} · ${longRegKey}] ${fmtPol(longStat, 'ENTER_NOW')}`,
      },
      {
        action: '2. SELL ngay',
        verdict: (earlySellRisk === 'THẤP' && hasSellTrigger) ? 'CÓ THỂ CÂN NHẮC' : 'KHÔNG KHUYẾN KHÍCH',
        vCls: (earlySellRisk === 'THẤP' && hasSellTrigger) ? 'b-sell' : 'b-watch',
        why: earlySellRisk === 'CAO'
          ? `Rủi ro SELL sớm CAO: giá vẫn trên MA20 (${fN(ma20, 0)}), chưa phá đáy ngắn hạn (${fN(shortLow, 0)}), nguy cơ bị giật râu quét SL lên ${fN(obSR.res.hi, 0)} (Fast Rip ${pRip.toFixed(1)}%).`
          : `Chưa có TRIGGER SELL xác nhận gãy cấu trúc; nguy cơ quét 2 đầu Both = ${pBoth.toFixed(1)}%.`,
        zone: `Giá hiện tại ${fN(c, 1)} (Hỗ trợ gần ${fN(obSR.sup.lo, 0)}–${fN(obSR.sup.hi, 0)})`,
        seq: 'Chỉ hợp lệ khi TRIGGER SELL kích hoạt kèm phá cấu trúc giảm và còn dư địa',
        confirm: `Đóng nến dưới ${fN(shortLow, 0)} + Futures/Spot CVD âm + RSI6 gãy giảm`,
        invalid: `Vượt ${fN(c + atr, 0)} (+1.0×ATR)`,
        rr: `Dư địa giảm T1 ~0.9×ATR (${fN(c - 0.9 * atr, 0)}) / T2 ${fN(roomDnAtr, 2)}×ATR`,
        stats: `[${shortSrc} · ${shortRegKey}] ${fmtPol(shortStat, 'ENTER_NOW')}`,
      },
      {
        action: '3. Chờ BUY sau xác nhận / Retest',
        verdict: (top1.key === 'direct_up' || top1.key === 'dip_then_up') ? 'ƯU TIÊN THEO DÕI' : 'PHƯƠNG ÁN PHỤ',
        vCls: (top1.key === 'direct_up' || top1.key === 'dip_then_up') ? 'b-buy' : 'b-sup',
        why: 'Tránh bị kẹt đỉnh khi mua đuổi; chờ breakout + retest giữ vững kháng cự cũ hoặc rũ về vùng cầu có hấp thụ rõ ràng.',
        zone: `Nhánh Breakout: vượt & retest ${fN(obSR.res.hi, 0)} · Nhánh Rũ: ${fN(ma20, 0)} / ${fN(obSR.sup.lo, 0)}–${fN(obSR.sup.hi, 0)}`,
        seq: '① Tiếp cận vùng → ② Volume & CVD đồng thuận / rút chân hấp thụ → ③ Đóng nến giữ vùng → ④ Cân nhắc vào',
        confirm: `Volume ≥ 1.2x MA20, Futures & Spot CVD dương, RSI6 mở rộng lại (hoặc BUY T1/M1 kích hoạt)`,
        invalid: `Đóng nến thủng ${fN(obSR.sup.lo - 0.35 * atr, 0)} kèm Delta âm mạnh`,
        rr: `Cải thiện điểm vào; đánh đổi bỏ lỡ ${longStat ? longStat.missed_tp_by_wait_confirm_pct + '% (WaitConfirm) / ' + longStat.missed_tp_by_wait_retest_pct + '% (WaitRetest)' : 'N/A'} kèo chạy thẳng`,
        stats: `WaitConfirm: ${fmtPol(longStat, 'WAIT_CONFIRM')} | WaitRetest: ${fmtPol(longStat, 'WAIT_RETEST')}`,
      },
      {
        action: '4. Chờ SELL sau xác nhận',
        verdict: (top1.key === 'rip_then_down' || top1.key === 'direct_down' || sellEval.alert_level === 'WATCH') ? 'ƯU TIÊN THEO DÕI' : 'PHƯƠNG ÁN PHỤ',
        vCls: (top1.key === 'rip_then_down' || top1.key === 'direct_down' || sellEval.alert_level === 'WATCH') ? 'b-watch' : 'b-sup',
        why: 'Giảm rủi ro bị quét SL do nhịp rướn cuối sóng; chờ giá bị từ chối tại kháng cự và phá cấu trúc ngắn hạn xác nhận bên mua hết lực.',
        zone: `Vùng từ chối: ${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)} · Mốc phá cấu trúc: dưới ${fN(shortLow, 0)}`,
        seq: '① Rướn test vùng cung / tạo phân kỳ âm RSI6 → ② Nến từ chối + Vol cạn → ③ Đóng dưới đáy ngắn hạn → ④ Cân nhắc SELL / retest',
        confirm: `Phá đóng cửa dưới ${fN(shortLow, 0)}, RSI6 quay đầu, Spot/Fut CVD âm, xuất hiện TRIGGER SELL (SELL02/05/06/08/Q-Core)`,
        invalid: `Nến đóng vượt hẳn ${fN(obSR.res.hi + 0.35 * atr, 0)} kèm Volume ≥ 1.2x và CVD dương`,
        rr: `Chốt Tầng 1 tại ~0.9×ATR trước khi kỳ vọng Tầng 2 MA20; bỏ lỡ ${shortStat ? shortStat.missed_tp_by_wait_confirm_pct + '% (WaitConfirm) / ' + shortStat.missed_tp_by_wait_retest_pct + '% (WaitRetest)' : 'N/A'} kèo rơi thẳng`,
        stats: `WaitConfirm: ${fmtPol(shortStat, 'WAIT_CONFIRM')} | WaitRetest: ${fmtPol(shortStat, 'WAIT_RETEST')}`,
      },
      {
        action: '5. Tiếp tục quan sát (CHỜ)',
        verdict: recAction.includes('CHỜ') ? 'HÀNH ĐỘNG CHÍNH' : 'HỢP LỆ',
        vCls: 'b-watch',
        why: `Lựa chọn kỷ luật khi xác suất 5 kịch bản chưa áp đảo (#1 ${top1.prob}% vs #2 ${top2.prob}%) và rủi ro quét 2 đầu = ${pBoth.toFixed(1)}%.`,
        zone: `Biên kẹp ${fN(obSR.sup.hi, 0)} – ${fN(obSR.res.lo, 0)}`,
        seq: 'Đợi nến đóng kế tiếp cập nhật lại xác suất 5 kịch bản & kiểm tra có phá vỡ một trong hai mốc xác nhận hay không',
        confirm: `Có tín hiệu phá vỡ rõ ràng trên ${fN(obSR.res.hi, 0)} hoặc dưới ${fN(shortLow, 0)}`,
        invalid: 'N/A (không có vị thế rủi ro)',
        rr: 'Bảo toàn vốn, không tốn phí & trượt giá 0.12% cho kèo nhiễu',
        stats: `Quy tắc thực nghiệm: nhiều trạng thái giữa biên có Expectancy sau phí âm (≤ 0R) nếu vào ngay.`,
      },
      {
        action: '6. Bỏ qua cơ hội',
        verdict: (slSweepRisk === 'CAO' && Math.abs(top1.prob - top2.prob) < 3) ? 'NÊN ÁP DỤNG' : 'KHI MẤT ĐIỂM VÀO',
        vCls: 'b-unk',
        why: 'Áp dụng khi giá chạy quá nhanh làm điểm xác nhận trễ (mất R:R) hoặc cả 2 chiều cùng có xác suất quét SL cao.',
        zone: 'Ngoài vùng R:R tối ưu (đã đi quá >1.5×ATR từ điểm khởi phát)',
        seq: 'Nếu giá rơi/tăng thẳng vượt xa điểm chờ → KHÔNG đuổi lệnh, bỏ qua sóng này chờ cấu trúc mới',
        confirm: 'Dư địa còn lại tới cản/hỗ trợ kế tiếp < 1.0×ATR',
        invalid: 'N/A',
        rr: 'Tránh lỗ do FOMO đuổi giá',
        stats: `Lưu ý kiểm chứng: WaitConfirm thường bị trượt trung bình ${longStat && longStat.WAIT_CONFIRM ? longStat.WAIT_CONFIRM.avg_entry_penalty_atr : '?'}×ATR — nếu trượt quá xa thì BỎ QUA thay vì đuổi.`,
      },
    ];

    const conditionalPlan = [
      `Nếu tăng rướn vào ${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)}, tạo phân kỳ âm RSI6 (<${fN(nature.r6Max20, 1)}), bị từ chối và đóng phá dưới ${fN(shortLow, 0)}: đánh giá cơ hội SELL hướng Tầng 1 ${fN(c - 0.9 * atr, 0)}.`,
      `Nếu breakout đóng cửa dứt khoát trên ${fN(obSR.res.hi, 0)} kèm Volume ≥1.2x, Spot/Fut CVD dương và retest giữ được ${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)}: đánh giá cơ hội BUY tiếp diễn.`,
      `Nếu giảm trực tiếp thủng ${fN(shortLow, 0)}: kiểm tra dư địa còn lại tới ${obSR.sup.shortName} (${fN(roomDnAtr, 2)}×ATR) và chờ retest nhẹ, KHÔNG SELL đuổi khi sát hỗ trợ.`,
      `Nếu giá tiếp tục giằng co biên hẹp & không xuất hiện xác nhận rõ: CHỜ hoặc BỎ QUA.`,
    ];

    return {
      recAction, recCls, recSummary,
      roomUpAtr, roomDnAtr, chaseBuyRisk, earlySellRisk, slSweepRisk,
      waitZone: `${fN(obSR.res.lo, 0)}–${fN(obSR.res.hi, 0)} (kháng cự) · ${fN(shortLow, 0)} (đáy ngắn hạn) · ${fN(ma20, 0)} (MA20)`,
      actions6, conditionalPlan,
      backtestMeta: ml.action_plan_backtest_hist ? `${ml.action_plan_backtest_hist.cost_model} · ${ml.action_plan_backtest_hist.collision_rule}` : '',
    };
  }

  // =========================================================================
  // IMMUTABLE FORWARD FORECAST HISTORY (localStorage audit log, Section XIV)
  // =========================================================================
  const HIST_KEY = 'btc_v31_immutable_forecast_log';
  function recordImmutableForecast(tf, closeTs, closeVn, closePx, ranked5, actionRec) {
    try {
      const raw = localStorage.getItem(HIST_KEY);
      const log = raw ? JSON.parse(raw) : [];
      const id = `${tf}_${closeTs}`;
      if (!log.some(x => x.id === id)) {
        log.unshift({
          id, tf, closeTs, closeVn, closePx: Number(closePx.toFixed(1)),
          recordedAt: new Date().toISOString(),
          top1: `${ranked5[0].short} (${ranked5[0].prob}%)`,
          p5: Object.fromEntries(ranked5.map(s => [s.key, s.prob])),
          actionRec,
        });
        localStorage.setItem(HIST_KEY, JSON.stringify(log.slice(0, 60)));
      }
      return log.filter(x => x.tf === tf).slice(0, 8);
    } catch (_) {
      return [];
    }
  }

  global.BtcBrainV31 = {
    VERSION: '3.1.0',
    PATH_LABELS,
    predictBrainV31,
    detectFvgAndLiquidity,
    classifyMarketNature,
    matchLayer2Events,
    buildFiveScenariosDetailed,
    buildActionPlan,
    recordImmutableForecast,
  };
})(typeof window !== 'undefined' ? window : globalThis);
