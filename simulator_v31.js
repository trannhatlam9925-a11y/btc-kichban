/**
 * BTCUSDT Interactive 5-Scenario Visual Simulator V3.1 (ChatGPT-Style)
 * - Mini sparkline per scenario card (real solid line + 5-stage dashed path)
 * - Large interactive scenario simulator canvas:
 *    * Real candlesticks (solid) + MA20 + BB + Bearish/Bullish OB + FVG + Potential Liquidity
 *    * Numbered 5-stage hypothetical dashed path (①→②→③→④→⑤) + Confirmation & Invalidation lines
 *    * Action Wait Zone highlight
 *    * Bottom RSI6 real (solid) + indicator-to-watch (dashed) with explicit non-forecast disclaimer
 */
(function (global) {
  'use strict';

  const isFin = (v) => typeof v === 'number' && Number.isFinite(v);

  function drawMiniScenarioSparkline(cv, chartBars, sc) {
    if (!cv || !chartBars || !chartBars.length || !sc) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth || 130, H = cv.clientHeight || 42;
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#070d18'; ctx.fillRect(0, 0, W, H);

    const recent = chartBars.slice(-14).map(b => b[4]);
    const fut = sc.stages.map(st => st.price);
    const all = [...recent, ...fut];
    let yMin = Math.min(...all), yMax = Math.max(...all);
    const pad = Math.max((yMax - yMin) * 0.14, 15);
    yMin -= pad; yMax += pad;
    const yOf = p => 4 + (yMax - p) / (yMax - yMin) * (H - 8);
    const totalPts = recent.length + fut.length;
    const xOf = i => 4 + (i / Math.max(1, totalPts - 1)) * (W - 8);
    const divX = xOf(recent.length - 1);

    // Forecast zone tint
    ctx.fillStyle = 'rgba(15, 26, 47, 0.85)';
    ctx.fillRect(divX, 0, W - divX, H);
    ctx.strokeStyle = '#334155'; ctx.lineWidth = 0.8; ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(divX, 0); ctx.lineTo(divX, H); ctx.stroke();
    ctx.setLineDash([]);

    // Real price solid
    ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.4;
    ctx.beginPath();
    recent.forEach((p, i) => i ? ctx.lineTo(xOf(i), yOf(p)) : ctx.moveTo(xOf(i), yOf(p)));
    ctx.stroke();

    // Hypothetical 5-stage dashed
    ctx.strokeStyle = sc.color; ctx.lineWidth = 1.8; ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(divX, yOf(recent[recent.length - 1]));
    fut.forEach((p, idx) => ctx.lineTo(xOf(recent.length + idx), yOf(p)));
    ctx.stroke();
    ctx.setLineDash([]);

    // End dot
    const lastX = xOf(totalPts - 1), lastY = yOf(fut[fut.length - 1]);
    ctx.fillStyle = sc.color;
    ctx.beginPath(); ctx.arc(lastX, lastY, 2.6, 0, Math.PI * 2); ctx.fill();
  }

  function drawLargeScenarioSimulator(cv, d, sc) {
    if (!cv || cv.offsetParent === null || !d || !sc) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const W = cv.clientWidth || 360, H = cv.clientHeight || 410;
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#070d18'; ctx.fillRect(0, 0, W, H);
    const compact = W < 480;
    const bars = (d.chartBars || []).slice(-26);
    const n = bars.length;
    if (!n) return;

    const padL = 8, padR = compact ? 54 : 66, padT = 24, padB = 20;
    const plotW = W - padL - padR, availH = H - padT - padB;
    const pTop = padT, pH = availH * 0.72;
    const rTop = pTop + pH + 14, rH = availH * 0.24;

    const stageCols = 13;
    const colW = plotW / (n + stageCols);
    const xOf = i => padL + (i + 0.5) * colW;
    const divX = padL + n * colW + 2;

    // Forecast simulation background
    ctx.fillStyle = '#0e192e';
    ctx.fillRect(divX, pTop, padL + plotW - divX, pH);
    ctx.fillRect(divX, rTop, padL + plotW - divX, rH);

    // Price Y-bounds including candles, OB, FVG, liquidity, stages, confirm, invalid
    const res = d.obSR.res, sup = d.obSR.sup, liq = d.liqFvg;
    let yMin = Infinity, yMax = -Infinity;
    for (const b of bars) { if (b[3] < yMin) yMin = b[3]; if (b[2] > yMax) yMax = b[2]; }
    for (const st of sc.stages) { if (st.price < yMin) yMin = st.price; if (st.price > yMax) yMax = st.price; }
    yMin = Math.min(yMin, sup.lo, sc.confirmPx, sc.invalidPx);
    yMax = Math.max(yMax, res.hi, sc.confirmPx, sc.invalidPx);
    const yPad = Math.max((yMax - yMin) * 0.11, 35);
    yMin -= yPad; yMax += yPad;
    const yOf = p => pTop + (yMax - p) / (yMax - yMin) * pH;

    // Grid & Y-axis labels
    ctx.font = (compact ? '9.5px' : '10.5px') + ' ui-monospace, monospace';
    ctx.strokeStyle = '#17253d'; ctx.lineWidth = 1;
    for (let k = 0; k <= 5; k++) {
      const val = yMin + (yMax - yMin) * (k / 5), yy = yOf(val);
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + plotW, yy); ctx.stroke();
      ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'left';
      ctx.fillText(Math.round(val).toLocaleString('en-US'), padL + plotW + 5, yy + 3.5);
    }

    // Bearish OB & Bullish OB zones
    const yR1 = yOf(res.hi), yR0 = yOf(res.lo);
    ctx.fillStyle = 'rgba(239,68,68,0.18)';
    ctx.fillRect(padL, yR1, plotW, Math.max(yR0 - yR1, 5));
    ctx.strokeStyle = 'rgba(239,68,68,0.65)'; ctx.lineWidth = 1;
    ctx.strokeRect(padL, yR1, plotW, Math.max(yR0 - yR1, 5));

    const yS1 = yOf(sup.hi), yS0 = yOf(sup.lo);
    ctx.fillStyle = 'rgba(34,197,94,0.18)';
    ctx.fillRect(padL, yS1, plotW, Math.max(yS0 - yS1, 5));
    ctx.strokeStyle = 'rgba(34,197,94,0.65)'; ctx.lineWidth = 1;
    ctx.strokeRect(padL, yS1, plotW, Math.max(yS0 - yS1, 5));

    // Causal FVG overlay (if present)
    if (liq && liq.bearFvg) {
      const fy1 = yOf(liq.bearFvg.hi), fy0 = yOf(liq.bearFvg.lo);
      ctx.fillStyle = 'rgba(168,85,247,0.14)'; ctx.fillRect(divX - colW * 4, fy1, plotW - (divX - padL) + colW * 4, Math.max(fy0 - fy1, 4));
    }
    if (liq && liq.bullFvg) {
      const fy1 = yOf(liq.bullFvg.hi), fy0 = yOf(liq.bullFvg.lo);
      ctx.fillStyle = 'rgba(56,189,248,0.14)'; ctx.fillRect(divX - colW * 4, fy1, plotW - (divX - padL) + colW * 4, Math.max(fy0 - fy1, 4));
    }

    // Potential Upper / Lower Liquidity dotted lines
    if (liq && isFin(liq.upperLiq) && liq.upperLiq <= yMax && liq.upperLiq >= yMin) {
      const yL = yOf(liq.upperLiq);
      ctx.strokeStyle = 'rgba(250,204,21,0.45)'; ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(padL, yL); ctx.lineTo(padL + plotW, yL); ctx.stroke();
    }
    if (liq && isFin(liq.lowerLiq) && liq.lowerLiq <= yMax && liq.lowerLiq >= yMin) {
      const yL = yOf(liq.lowerLiq);
      ctx.strokeStyle = 'rgba(250,204,21,0.45)'; ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(padL, yL); ctx.lineTo(padL + plotW, yL); ctx.stroke();
    }
    ctx.setLineDash([]);

    // Confirmation & Invalidation lines (only in forecast region to avoid clutter)
    const yConf = yOf(sc.confirmPx), yInv = yOf(sc.invalidPx);
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.1; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(divX, yConf); ctx.lineTo(padL + plotW, yConf); ctx.stroke();
    ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 1.0; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(divX, yInv); ctx.lineTo(padL + plotW, yInv); ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'right';
    ctx.fillStyle = '#7dd3fc'; ctx.fillText(`✓ Xác nhận ${Math.round(sc.confirmPx).toLocaleString('en-US')}`, padL + plotW - 3, yConf - 3);
    ctx.fillStyle = '#d8b4fe'; ctx.fillText(`✕ Vô hiệu ${Math.round(sc.invalidPx).toLocaleString('en-US')}`, padL + plotW - 3, yInv + 10);

    // Zone labels (left)
    ctx.textAlign = 'left'; ctx.font = 'bold 9.5px sans-serif';
    ctx.fillStyle = '#fca5a5'; ctx.fillText(res.shortName + ` (${Math.round(res.lo)}–${Math.round(res.hi)})`, padL + 4, Math.max(pTop + 11, yR1 - 3));
    ctx.fillStyle = '#86efac'; ctx.fillText(sup.shortName + ` (${Math.round(sup.lo)}–${Math.round(sup.hi)})`, padL + 4, Math.min(pTop + pH - 4, yS0 + 11));

    // BB & MA20 (real solid)
    ctx.strokeStyle = 'rgba(56,189,248,0.45)'; ctx.lineWidth = 0.9; ctx.setLineDash([3, 3]);
    ctx.beginPath(); bars.forEach((b, i) => i ? ctx.lineTo(xOf(i), yOf(b[6])) : ctx.moveTo(xOf(i), yOf(b[6]))); ctx.stroke();
    ctx.beginPath(); bars.forEach((b, i) => i ? ctx.lineTo(xOf(i), yOf(b[8])) : ctx.moveTo(xOf(i), yOf(b[8]))); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 1.5;
    ctx.beginPath(); bars.forEach((b, i) => i ? ctx.lineTo(xOf(i), yOf(b[7])) : ctx.moveTo(xOf(i), yOf(b[7]))); ctx.stroke();

    // Real candlesticks (solid)
    const cw = Math.max(2.6, colW * 0.68);
    bars.forEach((b, i) => {
      const xx = xOf(i), col = b[4] >= b[1] ? '#22c55e' : '#ef4444';
      ctx.strokeStyle = col; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(xx, yOf(b[2])); ctx.lineTo(xx, yOf(b[3])); ctx.stroke();
      const yO = yOf(b[1]), yC = yOf(b[4]);
      ctx.fillStyle = col;
      ctx.fillRect(xx - cw / 2, Math.min(yO, yC), cw, Math.max(Math.abs(yC - yO), 1.8));
    });

    // Divider line
    ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(divX, pTop); ctx.lineTo(divX, rTop + rH); ctx.stroke();
    ctx.setLineDash([]);

    // Current price dot
    const xNow = xOf(n - 1), yNow = yOf(d.close);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(xNow, yNow, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    // 5-Stage Hypothetical Path (dashed) + Numbered Circles ①..⑤
    const stageXs = sc.stages.map((_, idx) => divX + ((idx + 1) / (sc.stages.length + 0.5)) * (padL + plotW - divX - 6));
    const stageYs = sc.stages.map(st => yOf(st.price));

    // Action Wait Zone highlight around Stage 3-4 (where confirmation happens)
    const wzX = stageXs[2] - 8, wzW = (stageXs[3] - stageXs[2]) + 16;
    ctx.fillStyle = 'rgba(56,189,248,0.10)';
    ctx.fillRect(wzX, pTop + 2, wzW, pH - 4);
    ctx.fillStyle = '#7dd3fc'; ctx.font = 'bold 8.5px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('VÙNG CHỜ XÁC NHẬN', wzX + wzW / 2, pTop + 12);

    ctx.strokeStyle = sc.color; ctx.lineWidth = 2.4; ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(xNow, yNow);
    for (let i = 0; i < sc.stages.length; i++) ctx.lineTo(stageXs[i], stageYs[i]);
    ctx.stroke();
    ctx.setLineDash([]);

    for (let i = 0; i < sc.stages.length; i++) {
      const sx = stageXs[i], sy = stageYs[i];
      ctx.fillStyle = sc.color;
      ctx.beginPath(); ctx.arc(sx, sy, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#070d18'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#070d18'; ctx.font = 'bold 9.5px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(String(sc.stages[i].num), sx, sy + 3.2);
    }

    // Header banner inside canvas
    ctx.fillStyle = 'rgba(11,19,32,0.92)';
    ctx.fillRect(padL, 2, plotW, 19);
    ctx.font = 'bold ' + (compact ? '10px' : '11px') + ' sans-serif'; ctx.textAlign = 'left';
    ctx.fillStyle = sc.color;
    ctx.fillText(`MÔ PHỎNG #${sc.rank}: ${sc.icon} ${sc.name} — ${sc.prob}% (Nền 5Y: ${sc.base}%)`, padL + 5, 14.5);

    // Bottom Indicator Panel: Real RSI6 (solid) + Watch RSI6 Path (dashed)
    ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1;
    ctx.strokeRect(padL, rTop, plotW, rH);
    const yR = v => rTop + (100 - clip(v, 5, 95)) / 100 * rH;
    ctx.strokeStyle = 'rgba(239,68,68,0.35)'; ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(padL, yR(70)); ctx.lineTo(padL + plotW, yR(70)); ctx.stroke();
    ctx.strokeStyle = 'rgba(34,197,94,0.35)';
    ctx.beginPath(); ctx.moveTo(padL, yR(30)); ctx.lineTo(padL + plotW, yR(30)); ctx.stroke();
    ctx.setLineDash([]);

    // Real RSI6 solid
    ctx.strokeStyle = '#f472b6'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    bars.forEach((b, i) => i ? ctx.lineTo(xOf(i), yR(b[9])) : ctx.moveTo(xOf(i), yR(b[9])));
    ctx.stroke();

    // Hypothetical RSI6 needed to confirm (dashed)
    ctx.strokeStyle = sc.color; ctx.lineWidth = 1.7; ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(xNow, yR(bars[n - 1][9]));
    for (let i = 0; i < sc.stages.length; i++) ctx.lineTo(stageXs[i], yR(sc.stages[i].rsi));
    ctx.stroke();
    ctx.setLineDash([]);

    // Explicit labels & non-forecast disclaimer
    ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'left';
    ctx.fillStyle = '#f472b6'; ctx.fillText(`RSI6 thật: ${bars[n - 1][9]}`, padL + 4, rTop + 10);
    ctx.fillStyle = '#fde68a'; ctx.textAlign = 'right';
    ctx.fillText(compact ? 'Nét đứt = cần quan sát xác nhận' : 'Nét đứt = diễn biến chỉ báo CẦN QUAN SÁT để xác nhận (không phải dự báo chính xác)', padL + plotW - 4, rTop + 10);

    // X-axis dates
    ctx.fillStyle = '#94a3b8'; ctx.font = '9px ui-monospace, monospace'; ctx.textAlign = 'center';
    const step = Math.max(1, Math.floor(n / 4));
    for (let i = 0; i < n; i += step) if (n - 1 - i >= 3) ctx.fillText(bars[i][0], xOf(i), H - 5);
    ctx.fillText('ĐÓNG', xNow, H - 5);
    ctx.fillStyle = sc.color;
    ctx.fillText('①→⑤ MÔ PHỎNG', (divX + padL + plotW) / 2, H - 5);
  }

  function clip(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

  global.BtcSimV31 = {
    drawMiniScenarioSparkline,
    drawLargeScenarioSimulator,
  };
})(typeof window !== 'undefined' ? window : globalThis);
