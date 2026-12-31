/**
 * BTCUSDT Forward Test Statistics Panel (`THỐNG KÊ DỰ BÁO`)
 * Standalone UI module for `web_mobile_kichban/index.html`.
 *
 * - Reads immutable H1 & H4 Forward Test results generated 24/7 by VPS (`btc_web_forecast_ft`).
 * - Strictly separates H1 and H4 statistics.
 * - Accuracy formula: Correct / (Correct + Wrong) — excludes PENDING & MISSING_DATA.
 * - Time range filters: 24h, 3d, 7d, 30d, 90d, All.
 * - Zero modifications to Brain V3.1 inference, charts, or existing UI panels.
 */
(function (global) {
  'use strict';

  const DEFAULT_DATA_URLS = [
    'https://raw.githubusercontent.com/trannhatlam9925-a11y/btc-kichban/forward-test-data/forward_test_data.json',
    'https://api.github.com/repos/trannhatlam9925-a11y/btc-kichban/contents/forward_test_data.json?ref=forward-test-data',
  ];

  const SCENARIOS = [
    { key: 'direct_up', code: 'A', name: 'Tăng trực tiếp', short: 'Tăng thẳng', color: '#22c55e' },
    { key: 'direct_down', code: 'B', name: 'Giảm trực tiếp', short: 'Giảm thẳng', color: '#ef4444' },
    { key: 'rip_then_down', code: 'C', name: 'Tăng trước rồi giảm (Rip → Down)', short: 'Tăng rướn → Giảm', color: '#f97316' },
    { key: 'dip_then_up', code: 'D', name: 'Giảm trước rồi tăng (Dip → Up)', short: 'Giảm quét → Tăng', color: '#38bdf8' },
    { key: 'sideways', code: 'E', name: 'Sideway tích lũy / phân phối', short: 'Sideway biên', color: '#f59e0b' },
  ];
  const SCEN_MAP = Object.fromEntries(SCENARIOS.map(s => [s.key, s]));

  const RANGES = [
    { id: '24h', label: '24 giờ', ms: 24 * 3600 * 1000 },
    { id: '3d', label: '3 ngày', ms: 3 * 24 * 3600 * 1000 },
    { id: '7d', label: '7 ngày', ms: 7 * 24 * 3600 * 1000 },
    { id: '30d', label: '30 ngày', ms: 30 * 24 * 3600 * 1000 },
    { id: '90d', label: '90 ngày', ms: 90 * 24 * 3600 * 1000 },
    { id: 'all', label: 'Toàn bộ', ms: null },
  ];

  let FT_PAYLOAD = null;
  let ACTIVE_RANGE = 'all';
  let SHOW_ALL_HIST = { H1: false, H4: false };
  let LAST_ERR = null;

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function fNum(v, d = 1) {
    return (typeof v === 'number' && Number.isFinite(v))
      ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
      : '—';
  }

  function fPct(v) {
    return (typeof v === 'number' && Number.isFinite(v)) ? `${v.toFixed(1)}%` : '—';
  }

  function calcStats(records) {
    const total = records.length;
    let correct = 0, wrong = 0, pending = 0, missing = 0, probSum = 0;
    const byS = {};
    for (const sc of SCENARIOS) {
      byS[sc.key] = { ...sc, total: 0, correct: 0, wrong: 0, pending: 0, missing: 0, probSum: 0 };
    }
    for (const r of records) {
      if (r.status === 'CORRECT') correct++;
      else if (r.status === 'WRONG') wrong++;
      else if (r.status === 'PENDING') pending++;
      else if (r.status === 'MISSING_DATA') missing++;
      const p = Number(r.top1_prob);
      if (Number.isFinite(p)) probSum += p;

      const b = byS[r.top1];
      if (b) {
        b.total++;
        if (r.status === 'CORRECT') b.correct++;
        else if (r.status === 'WRONG') b.wrong++;
        else if (r.status === 'PENDING') b.pending++;
        else if (r.status === 'MISSING_DATA') b.missing++;
        if (Number.isFinite(p)) b.probSum += p;
      }
    }
    const settled = correct + wrong;
    const acc = settled > 0 ? (correct / settled) * 100.0 : null;
    const avgProb = total > 0 ? probSum / total : null;

    const perScenario = SCENARIOS.map(sc => {
      const b = byS[sc.key];
      const sSet = b.correct + b.wrong;
      return {
        ...b,
        settled: sSet,
        accuracy: sSet > 0 ? (b.correct / sSet) * 100.0 : null,
        avgProb: b.total > 0 ? b.probSum / b.total : null,
      };
    });

    return { total, correct, wrong, pending, missing, settled, accuracy: acc, avgProb, perScenario };
  }

  function statusBadge(st) {
    if (st === 'CORRECT') return '<span class="badge b-buy">ĐÚNG</span>';
    if (st === 'WRONG') return '<span class="badge b-sell">SAI</span>';
    if (st === 'PENDING') return '<span class="badge b-watch">ĐANG CHỜ</span>';
    return '<span class="badge b-unk">THIẾU DỮ LIỆU</span>';
  }

  function renderTfBlock(tf, horizonLabel, allRecords) {
    const st = calcStats(allRecords);
    const accCls = st.accuracy === null ? 't-nt' : (st.accuracy >= 40 ? 't-up' : (st.accuracy >= 25 ? 't-warn' : 't-dn'));
    const limit = SHOW_ALL_HIST[tf] ? allRecords.length : 25;
    const visRows = allRecords.slice(0, limit);

    const scenRows = st.perScenario.map(s => `
      <tr>
        <td><strong style="color:${s.color}">[${s.code}] ${esc(s.short)}</strong></td>
        <td class="mono">${s.total}</td>
        <td class="mono t-up">${s.correct}</td>
        <td class="mono t-dn">${s.wrong}</td>
        <td class="mono t-warn">${s.pending}${s.missing ? ` / ${s.missing}` : ''}</td>
        <td class="mono">${fPct(s.avgProb)}</td>
        <td class="mono"><strong>${s.settled > 0 ? fPct(s.accuracy) : 'Chưa có mẫu'}</strong></td>
      </tr>`).join('');

    const histRows = visRows.length ? visRows.map(r => {
      const topMeta = SCEN_MAP[r.top1] || { short: r.top1_vi || r.top1, color: '#e2e8f0' };
      const actMeta = r.actual ? (SCEN_MAP[r.actual] || { short: r.actual_vi || r.actual, color: '#cbd5e1' }) : null;
      const p5 = r.p5 || {};
      const p5Str = `A:${fNum(p5.direct_up,1)}% · B:${fNum(p5.direct_down,1)}% · C:${fNum(p5.rip_then_down,1)}% · D:${fNum(p5.dip_then_up,1)}% · E:${fNum(p5.sideways,1)}%`;
      const actCell = r.status === 'PENDING'
        ? `<span class="sec-sub">Hết hạn ${esc(r.expiry_vn || '')}</span>`
        : (actMeta
            ? `<strong style="color:${actMeta.color}">${esc(actMeta.short)}</strong><br><span class="sec-sub mono">Đóng ${fNum(r.actual_end_price,1)} (${r.actual_end_r >= 0 ? '+' : ''}${fNum(r.actual_end_r,2)} ATR)</span>`
            : '<span class="t-nt">Thiếu dữ liệu</span>');
      return `
        <tr>
          <td class="mono">${esc((r.time_vn || '').replace(' GMT+7', ''))}<br><span class="sec-sub">${esc(r.brain_ver || 'v3.1.0')}</span></td>
          <td class="mono">${fNum(r.price, 1)}</td>
          <td>
            <strong style="color:${topMeta.color}">${esc(topMeta.short)} (${fNum(r.top1_prob, 1)}%)</strong>
            <div class="sec-sub mono" style="font-size:10px">${esc(p5Str)}</div>
          </td>
          <td class="sec-sub">${esc(r.horizon_text || horizonLabel)}</td>
          <td>${actCell}</td>
          <td>${statusBadge(r.status)}</td>
        </tr>`;
    }).join('') : `<tr><td colspan="6" class="sec-sub" style="text-align:center;padding:12px">Chưa có bản ghi dự báo ${tf} trong khoảng thời gian đã chọn.</td></tr>`;

    const expandBtn = allRecords.length > 25
      ? `<div style="margin-top:6px;text-align:center"><button class="btn-refresh" onclick="BtcForwardTestPanel.toggleShowAll('${tf}')">${SHOW_ALL_HIST[tf] ? 'Thu gọn (25 bản ghi gần nhất)' : `Xem toàn bộ ${allRecords.length} bản ghi ${tf}`}</button></div>`
      : '';

    return `
      <div class="bot-panel" style="margin-top:10px">
        <div class="bot-head">
          <div><strong>📌 KHUNG ${tf}</strong> <span class="sec-sub">(Kỳ hạn gốc: ${esc(horizonLabel)} · Chấm Top 1 / 5 kịch bản)</span></div>
          <span class="badge b-sup">Đã chấm: ${st.settled} / ${st.total}</span>
        </div>
        <div class="dim-grid" style="grid-template-columns:repeat(auto-fit,minmax(135px,1fr))">
          <div class="dim-box">
            <div class="dim-k">Tổng số dự báo</div>
            <div class="dim-v mono">${st.total}</div>
            <div class="dim-s">Hết hạn đã chấm: ${st.settled}</div>
          </div>
          <div class="dim-box">
            <div class="dim-k">Đúng / Sai</div>
            <div class="dim-v mono"><span class="t-up">${st.correct} Đúng</span> · <span class="t-dn">${st.wrong} Sai</span></div>
            <div class="dim-s">Chờ: <strong class="t-warn">${st.pending}</strong> · Thiếu DL: <strong>${st.missing}</strong></div>
          </div>
          <div class="dim-box">
            <div class="dim-k">Tỷ lệ chính xác Top 1</div>
            <div class="dim-v mono ${accCls}">${st.settled > 0 ? fPct(st.accuracy) : 'Chưa đủ mẫu'}</div>
            <div class="dim-s">Công thức: Đúng / (Đúng + Sai)</div>
          </div>
          <div class="dim-box">
            <div class="dim-k">Xác suất Top 1 TB</div>
            <div class="dim-v mono">${fPct(st.avgProb)}</div>
            <div class="dim-s">So sánh độ hiệu chuẩn thực tế</div>
          </div>
        </div>

        <div style="margin-top:8px;font-weight:700;font-size:11.6px;color:#cbd5e1">Tỷ lệ chính xác theo từng loại kịch bản (${tf}):</div>
        <div class="tbl-wrap" style="margin-top:4px">
          <table>
            <thead>
              <tr>
                <th>Kịch bản Top 1</th><th>Tổng</th><th>Đúng</th><th>Sai</th><th>Chờ / Thiếu</th><th>XS TB</th><th>Chính xác</th>
              </tr>
            </thead>
            <tbody>${scenRows}</tbody>
          </table>
        </div>

        <details class="bot-details" open>
          <summary>🗂️ Lịch sử dự báo &amp; kết quả thực tế ${tf} (${allRecords.length} bản ghi)</summary>
          <div class="tbl-wrap" style="margin-top:5px">
            <table>
              <thead>
                <tr>
                  <th>Thời gian (VN)</th><th>Giá BTC</th><th>Top 1 &amp; 5 Kịch bản</th><th>Thời hạn</th><th>Kết quả thực tế</th><th>Đánh giá</th>
                </tr>
              </thead>
              <tbody>${histRows}</tbody>
            </table>
          </div>
          ${expandBtn}
        </details>
      </div>`;
  }

  function render() {
    const host = document.getElementById('ft-stats-sec');
    if (!host) return;

    const rangeBtns = RANGES.map(rg =>
      `<button class="tab${ACTIVE_RANGE === rg.id ? ' active' : ''}" onclick="BtcForwardTestPanel.setRange('${rg.id}')">${esc(rg.label)}</button>`
    ).join('');

    if (!FT_PAYLOAD) {
      host.innerHTML = `
        <div class="sec-head">
          <h2 class="sec-title">THỐNG KÊ DỰ BÁO <span class="sec-sub">(Forward Test tự động 24/7 trên VPS · H1 &amp; H4)</span></h2>
          <button class="btn-refresh" onclick="BtcForwardTestPanel.refresh()">🔄 Cập nhật thống kê</button>
        </div>
        <div class="note-box">${LAST_ERR ? `⚠️ Chưa tải được dữ liệu Forward Test (${esc(LAST_ERR)}). Hệ thống sẽ hiển thị ngay khi có dữ liệu đồng bộ từ VPS.` : '⏳ Đang tải dữ liệu Forward Test H1 & H4 từ VPS...'}</div>`;
      return;
    }

    const rangeObj = RANGES.find(r => r.id === ACTIVE_RANGE) || RANGES[RANGES.length - 1];
    const refNow = Math.max(Date.now(), Number(FT_PAYLOAD.generated_ts_ms) || 0);
    const cutoff = rangeObj.ms ? (refNow - rangeObj.ms) : 0;
    const allRecs = Array.isArray(FT_PAYLOAD.records) ? FT_PAYLOAD.records : [];
    const filtered = cutoff > 0 ? allRecs.filter(r => Number(r.close_ts_ms) >= cutoff) : allRecs;
    const h1Recs = filtered.filter(r => r.tf === 'H1');
    const h4Recs = filtered.filter(r => r.tf === 'H4');

    host.innerHTML = `
      <div class="sec-head">
        <div>
          <h2 class="sec-title">THỐNG KÊ DỰ BÁO <span class="sec-sub">(Forward Test tự động 24/7 · Brain ${esc(FT_PAYLOAD.brain_version || 'v3.1.0')})</span></h2>
          <div class="sec-sub">
            Bắt đầu Forward Test: <strong>${esc(FT_PAYLOAD.forward_test_started_vn || 'Đang khởi tạo')}</strong> ·
            Cập nhật VPS: <strong>${esc(FT_PAYLOAD.generated_vn || '—')}</strong> ·
            Phạm vi: <strong>H1 (24/ngày) &amp; H4 (6/ngày)</strong> (Bỏ qua M15)
          </div>
        </div>
        <button class="btn-refresh" onclick="BtcForwardTestPanel.refresh()">🔄 Cập nhật thống kê</button>
      </div>

      <div class="tabs" style="margin-top:2px;margin-bottom:6px">
        ${rangeBtns}
      </div>

      ${renderTfBlock('H1', '6 nến (6 giờ)', h1Recs)}
      ${renderTfBlock('H4', '6 nến (24 giờ)', h4Recs)}

      <div class="note-box">
        <strong>Quy tắc kiểm chứng Forward Test (bất biến 100%):</strong>
        ${esc(FT_PAYLOAD.scoring_rule || 'Chỉ chấm kịch bản Top 1 trong 5 kịch bản theo định nghĩa gốc V3.1. Tỷ lệ chính xác = Đúng / (Đúng + Sai).')}
        Mọi bản ghi được lưu tự động khi đóng nến H1/H4 trên VPS độc lập, không phụ thuộc lượt truy cập web và không ghi đè dự báo gốc.
        <br><span class="sec-sub">Ký hiệu 5 kịch bản: A = Tăng trực tiếp · B = Giảm trực tiếp · C = Tăng trước rồi giảm · D = Giảm trước rồi tăng · E = Sideway.</span>
      </div>`;
  }

  async function fetchFirstValid(urls) {
    const ts = Date.now();
    let lastErr = 'Không tải được dữ liệu';
    for (const base of urls) {
      try {
        const sep = base.includes('?') ? '&' : '?';
        const url = `${base}${sep}t=${ts}`;
        const opts = base.includes('api.github.com')
          ? { headers: { Accept: 'application/vnd.github.raw' } }
          : {};
        const r = await fetch(url, opts);
        if (!r.ok) {
          lastErr = `HTTP ${r.status}`;
          continue;
        }
        const data = await r.json();
        if (data && Array.isArray(data.records)) return data;
      } catch (e) {
        lastErr = e.message || String(e);
      }
    }
    throw new Error(lastErr);
  }

  async function refresh() {
    const customUrl = typeof global.BTC_FT_DATA_URL === 'string' && global.BTC_FT_DATA_URL ? [global.BTC_FT_DATA_URL] : [];
    const urls = [...customUrl, ...DEFAULT_DATA_URLS];
    try {
      LAST_ERR = null;
      FT_PAYLOAD = await fetchFirstValid(urls);
    } catch (e) {
      LAST_ERR = e.message || String(e);
    }
    render();
  }

  function setRange(id) {
    ACTIVE_RANGE = id;
    render();
  }

  function toggleShowAll(tf) {
    SHOW_ALL_HIST[tf] = !SHOW_ALL_HIST[tf];
    render();
  }

  function init() {
    render();
    refresh();
  }

  global.BtcForwardTestPanel = { init, refresh, setRange, toggleShowAll, render };
})(typeof window !== 'undefined' ? window : globalThis);
