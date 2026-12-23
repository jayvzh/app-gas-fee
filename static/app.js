/* 燃气费用统计 —— 前端逻辑
   原生 JS，无框架、无构建、无外部依赖。 */

(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  var state = {
    config: {
      max_cost: '50',
      default_range: '30d',
      records_per_page: '5',
      retention_days: '0',
      sample_data: '0'
    },
    range: '30d',
    page: 1,
    points: [],
    granularity: 'day',
    anomalies: [],
    stats: null,
    totalRecords: 0,
    token: localStorage.getItem('gasfee_token') || ''
  };

  /* ------------------------------------------------------------------ */
  /* 基础工具                                                            */
  /* ------------------------------------------------------------------ */

  function $(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function pad(value) { return value < 10 ? '0' + value : String(value); }

  function toInputValue(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
      'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  var toastTimer = null;
  function toast(message, duration) {
    var node = $('toast');
    node.textContent = message;
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.hidden = true; }, duration || 2400);
  }

  function openModal(title, bodyHtml, footHtml) {
    $('modal-title').textContent = title;
    $('modal-body').innerHTML = bodyHtml;
    $('modal-foot').innerHTML = footHtml || '';
    $('modal-mask').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    $('modal-mask').hidden = true;
    document.body.style.overflow = '';
  }

  /* ------------------------------------------------------------------ */
  /* API                                                                */
  /* ------------------------------------------------------------------ */

  function headers(extra) {
    var result = extra || {};
    if (state.token) { result['X-Token'] = state.token; }
    return result;
  }

  function handleUnauthorized() {
    state.token = '';
    localStorage.removeItem('gasfee_token');
    openLogin();
  }

  function api(path, options) {
    options = options || {};
    var opts = {
      method: options.method || 'GET',
      headers: headers(options.body ? { 'Content-Type': 'application/json' } : {})
    };
    if (options.body !== undefined) { opts.body = JSON.stringify(options.body); }

    return fetch(path, opts).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (res.status === 401) { handleUnauthorized(); throw new Error('口令无效'); }
        if (!res.ok || (data && data.success === false)) {
          throw new Error((data && data.error) || ('请求失败（' + res.status + '）'));
        }
        return data || {};
      });
    });
  }

  function download(path, filename) {
    return fetch(path, { headers: headers() }).then(function (res) {
      if (res.status === 401) { handleUnauthorized(); throw new Error('口令无效'); }
      if (!res.ok) { throw new Error('导出失败'); }
      return res.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 数据加载                                                            */
  /* ------------------------------------------------------------------ */

  function loadConfig() {
    return api('/api/config').then(function (data) {
      state.config = data;
      state.range = data.default_range || '30d';
      syncRangeTabs();
      renderSampleBanner();
    });
  }

  function refresh() {
    var limit = Math.max(1, parseInt(state.config.records_per_page, 10) || 10);
    var offset = (state.page - 1) * limit;
    return Promise.all([
      api('/api/stats?range=' + encodeURIComponent(state.range)),
      api('/api/daily-costs?range=' + encodeURIComponent(state.range)),
      api('/api/records?limit=' + limit + '&offset=' + offset),
      api('/api/monthly-costs?months=12')
    ]).then(function (results) {
      state.stats = results[0];
      state.points = results[1].points || [];
      state.granularity = results[1].granularity || 'day';
      state.totalRecords = results[2].total || 0;
      state.anomalies = results[1].anomalies || [];
      state.recordMap = {};
      (results[2].items || []).forEach(function (item) { state.recordMap[item.id] = item; });
      renderStats();
      renderChart();
      renderAnomalies();
      renderRecords(results[2].items || []);
      renderPager(results[2].total || 0, limit, offset);
      renderMonthly(results[3].items || []);
    }).catch(function (error) {
      toast(error.message || '加载失败');
    });
  }

  /* ------------------------------------------------------------------ */
  /* 渲染：异常区间提示                                                  */
  /* ------------------------------------------------------------------ */

  function renderAnomalies() {
    var anomalies = state.anomalies || [];
    var banner = $('anomaly-banner');
    if (!anomalies.length) {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    $('anomaly-text').innerHTML = '检测到 <b>' + anomalies.length +
      '</b> 个异常区间（负消耗或时间跨度异常），这些区间<b>未计入费用</b>，请检查相邻记录的余额是否录入正确。';
  }

  function openAnomalyDetail() {
    var anomalies = state.anomalies || [];
    var body = '<p class="note">以下区间因数据异常被跳过，未参与费用分摊：</p><div class="detail-list" style="margin-top:10px">';
    anomalies.forEach(function (item) {
      body += '<div class="detail-row"><span>' + escapeHtml(item.start.slice(0, 16)) +
        ' → ' + escapeHtml(item.end.slice(0, 16)) + '</span><span>' + escapeHtml(item.detail) + '</span></div>';
    });
    body += '</div>';
    openModal('异常区间', body, '<button class="btn btn-ghost btn-block" type="button" id="an-close">关闭</button>');
    $('an-close').addEventListener('click', closeModal);
  }

  /* ------------------------------------------------------------------ */
  /* 渲染：统计                                                          */
  /* ------------------------------------------------------------------ */

  function renderStats() {
    var stats = state.stats || {};
    $('stat-total').textContent = (stats.total_cost != null ? stats.total_cost.toFixed(2) : '--');
    $('stat-avg').textContent = (stats.avg_cost != null ? stats.avg_cost.toFixed(2) : '--');
    $('stat-count').textContent = stats.records != null ? stats.records : '--';

    var max = stats.max_day;
    $('stat-max').textContent = max ? max.cost.toFixed(2) : '--';
    $('stat-max-date').textContent = max ? max.date.slice(5) : ' ';

    var parts = [];
    if (stats.covered_days != null) { parts.push('覆盖 ' + stats.covered_days + ' 天'); }
    if (stats.incomplete_days != null) { parts.push('非完整日 ' + stats.incomplete_days + ' 天'); }
    $('stat-foot').textContent = parts.length ? parts.join(' · ') : ' ';
  }

  function renderSampleBanner() {
    $('sample-banner').hidden = state.config.sample_data !== '1';
  }

  /* ------------------------------------------------------------------ */
  /* 渲染：图表                                                          */
  /* ------------------------------------------------------------------ */

  function svgEl(name, attrs) {
    var node = document.createElementNS(SVG_NS, name);
    for (var key in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, key)) {
        node.setAttribute(key, attrs[key]);
      }
    }
    return node;
  }

  function barColor(point) {
    if (point.has_multiple_records) { return '#9333EA'; }
    if (point.is_complete) { return '#0080FF'; }
    return '#FF9900';
  }

  function axisLabel(dateStr) {
    if (state.granularity === 'month') { return dateStr; }
    return dateStr.slice(5);
  }

  /* 取整到易读刻度：1 / 1.2 / 1.5 / 2 / 2.5 / 3 / 4 / 5 / 6 / 8 / 10 × 10^n */
  var NICE_STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

  function niceCeiling(value) {
    if (!(value > 0)) { return 1; }
    var exp = Math.floor(Math.log10(value));
    var base = Math.pow(10, exp);
    var frac = value / base;
    for (var i = 0; i < NICE_STEPS.length; i++) {
      if (frac <= NICE_STEPS[i] + 1e-9) { return NICE_STEPS[i] * base; }
    }
    return base * 10;
  }

  function renderChart() {
    var svg = $('chart');
    var scroll = $('chart-scroll');
    var empty = $('chart-empty');
    var points = state.points;

    while (svg.firstChild) { svg.removeChild(svg.firstChild); }

    if (!points.length) {
      empty.hidden = false;
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      $('chart-meta').textContent = '费用（元）· 峰值 --';
      $('chart-hint').textContent = '至少添加两条记录后即可计算每日费用';
      return;
    }
    empty.hidden = true;

    var count = points.length;
    var barW = 34, gap = 8;
    if (count > 14) { barW = 24; gap = 6; }
    if (count > 30) { barW = 16; gap = 4; }
    if (count > 60) { barW = 10; gap = 3; }
    if (count > 120) { barW = 6; gap = 2; }

    var padX = 10, padTop = 22, padBottom = 26;
    var plotH = 180;
    var height = padTop + plotH + padBottom;
    var width = padX * 2 + count * (barW + gap);
    var baseline = padTop + plotH;

    // Y 轴自动贴合数据峰值：取整到易读刻度，且不会突破用户设定的默认上限
    var actualMax = 0;
    points.forEach(function (point) { if (point.cost > actualMax) { actualMax = point.cost; } });
    var configuredMax = Number(state.config.max_cost) || 0;
    var ceiling;
    if (actualMax <= 0) {
      ceiling = configuredMax > 0 ? configuredMax : 1;
    } else {
      ceiling = niceCeiling(actualMax);
      if (actualMax <= configuredMax && ceiling > configuredMax) { ceiling = configuredMax; }
    }

    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);

    [0, 0.5, 1].forEach(function (ratio) {
      var y = baseline - plotH * ratio;
      svg.appendChild(svgEl('line', {
        x1: 0, x2: width, y1: y, y2: y,
        stroke: ratio === 0 ? '#d9e3ef' : '#eef3f9', 'stroke-width': 1
      }));
    });

    var maxLabels = Math.max(3, Math.floor((scroll.clientWidth || 320) / 56));
    var labelStep = Math.max(1, Math.ceil(count / maxLabels));

    points.forEach(function (point, index) {
      var x = padX + index * (barW + gap);
      var ratio = Math.max(0, Math.min(1, point.cost / ceiling));
      var barH = point.cost > 0 ? Math.max(3, ratio * plotH) : 1;
      var y = baseline - barH;
      var color = barColor(point);

      var group = svgEl('g', {});
      group.appendChild(svgEl('rect', {
        x: x, y: padTop, width: barW, height: plotH, fill: 'transparent'
      }));
      group.appendChild(svgEl('rect', {
        x: x, y: y, width: barW, height: barH,
        rx: Math.min(3, barW / 3), fill: color,
        opacity: point.cost > 0 ? 1 : 0.22
      }));

      if (barW >= 22) {
        var value = svgEl('text', {
          x: x + barW / 2, y: y - 5, 'text-anchor': 'middle',
          fill: color, 'font-size': 9.5, 'font-family': 'inherit'
        });
        value.textContent = point.cost < 0.01 ? '0' : point.cost.toFixed(barW >= 30 ? 2 : 1);
        group.appendChild(value);
      }

      if (index % labelStep === 0 || index === count - 1) {
        var label = svgEl('text', {
          x: x + barW / 2, y: baseline + 15, 'text-anchor': 'middle',
          fill: '#8b9bb0', 'font-size': 9.5, 'font-family': 'inherit'
        });
        label.textContent = axisLabel(point.date);
        group.appendChild(label);
      }

      group.addEventListener('click', function () { onBarClick(point); });

      svg.appendChild(group);
    });

    $('chart-meta').textContent = '费用（元）· 峰值 ' + (actualMax > 0 ? actualMax.toFixed(2) : '--') +
      (state.granularity === 'day' ? '' : ' · 已按' + (state.granularity === 'week' ? '周' : '月') + '聚合');
    $('chart-hint').textContent = state.granularity === 'day'
      ? '左右滑动查看更多 · 点击柱子查看当日明细'
      : '数据点过多，已按' + (state.granularity === 'week' ? '周' : '月') + '聚合显示';

    scroll.scrollLeft = scroll.scrollWidth;
  }

  function onBarClick(point) {
    if (state.granularity !== 'day') {
      toast(point.date + '：合计 ' + point.cost.toFixed(2) + ' 元（' + (point.days || 0) + ' 天）');
      return;
    }
    openDayDetail(point.date);
  }

  /* ------------------------------------------------------------------ */
  /* 渲染：记录 / 分页 / 月度                                             */
  /* ------------------------------------------------------------------ */

  function renderRecords(items) {
    var list = $('record-list');
    $('records-total').textContent = state.totalRecords ? ('共 ' + state.totalRecords + ' 条') : '';

    if (!items.length) {
      list.innerHTML = '<p class="empty">暂无记录，点击下方「添加记录」开始录入燃气表读数</p>';
      return;
    }

    list.innerHTML = items.map(function (item) {
      var meta = [];
      meta.push('<span>余额 ' + item.balance.toFixed(2) + ' 元</span>');
      if (item.top_up > 0) {
        meta.push('<span class="up">充值 +' + item.top_up.toFixed(2) + ' 元</span>');
      }
      if (item.cost_since_prev != null) {
        meta.push('<span class="cost">区间 ' + item.interval_hours + 'h · 消耗 ' +
          item.cost_since_prev.toFixed(2) + ' 元</span>');
      }
      return '<button class="record-item" type="button" data-id="' + item.id + '">' +
        '<div class="record-main">' +
        '<div class="record-time">' + escapeHtml(item.dt.slice(0, 16)) + '</div>' +
        '<div class="record-meta">' + meta.join('') + '</div>' +
        '</div><span class="record-arrow">›</span></button>';
    }).join('');
  }

  function renderPager(total, limit, offset) {
    var pager = $('pager');
    var pages = Math.max(1, Math.ceil(total / limit));
    var current = Math.floor(offset / limit) + 1;
    if (pages <= 1) { pager.innerHTML = ''; return; }
    pager.innerHTML =
      '<button type="button" data-dir="-1"' + (current <= 1 ? ' disabled' : '') + '>‹</button>' +
      '<span>' + current + ' / ' + pages + '</span>' +
      '<button type="button" data-dir="1"' + (current >= pages ? ' disabled' : '') + '>›</button>';
  }

  function renderMonthly(items) {
    var list = $('monthly-list');
    if (!items.length) {
      list.innerHTML = '<p class="empty">暂无数据</p>';
      return;
    }
    var max = items.reduce(function (acc, item) { return Math.max(acc, item.cost); }, 0) || 1;
    list.innerHTML = items.slice().reverse().map(function (item) {
      var width = Math.max(2, Math.round((item.cost / max) * 100));
      return '<div class="monthly-row">' +
        '<span class="monthly-name">' + escapeHtml(item.month) + '</span>' +
        '<span class="monthly-bar"><i style="width:' + width + '%"></i></span>' +
        '<span class="monthly-value">' + item.cost.toFixed(2) + ' 元</span>' +
        '</div>';
    }).join('');
  }

  function syncRangeTabs() {
    var buttons = document.querySelectorAll('#range-tabs button');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle('active', buttons[i].getAttribute('data-range') === state.range);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 弹窗：记录表单                                                      */
  /* ------------------------------------------------------------------ */

  function openRecordModal(record) {
    var isEdit = !!(record && record.id);
    var defaultValue = isEdit ? record.dt.slice(0, 16).replace(' ', 'T') : toInputValue(new Date());

    var body =
      '<div class="field">' +
      '<label for="f-dt">日期时间 <span class="muted">（YYYY-MM-DD HH:MM）</span></label>' +
      '<input type="datetime-local" id="f-dt" value="' + defaultValue + '" step="60">' +
      '<button class="btn btn-ghost btn-sm" type="button" id="f-now" style="margin-top:8px">使用当前时间</button>' +
      '</div>' +
      '<div class="field">' +
      '<label for="f-balance">燃气余额（元）</label>' +
      '<input type="number" id="f-balance" step="0.01" min="0" inputmode="decimal" placeholder="燃气表当前显示的剩余金额" value="' +
      (isEdit ? record.balance : '') + '">' +
      '</div>' +
      '<div class="field">' +
      '<label for="f-topup">本次充值金额（元）</label>' +
      '<input type="number" id="f-topup" step="0.01" min="0" inputmode="decimal" placeholder="没有充值请填 0" value="' +
      (isEdit ? record.top_up : 0) + '">' +
      '<p class="hint">充值金额指「在这个时间点之前刚充值的钱」，没有则填 0。</p>' +
      '</div>' +
      (isEdit ? '<p class="note warn">删除后，跨越该时间点的费用分摊会重新计算。</p>' : '');

    var foot =
      (isEdit
        ? '<button class="btn btn-soft-danger" type="button" id="f-delete">删除</button>'
        : '<button class="btn btn-ghost" type="button" id="f-cancel">取消</button>') +
      '<button class="btn btn-primary" type="button" id="f-save">' +
      (isEdit ? '保存修改' : '保存') + '</button>';

    openModal(isEdit ? '编辑燃气记录' : '添加燃气记录', body, foot);

    $('f-now').addEventListener('click', function () {
      $('f-dt').value = toInputValue(new Date());
    });
    $('f-cancel') && $('f-cancel').addEventListener('click', closeModal);
    $('f-delete') && $('f-delete').addEventListener('click', function () {
      deleteRecord(record.id);
    });
    $('f-save').addEventListener('click', function () {
      saveRecord(record);
    });
  }

  function saveRecord(record) {
    var dt = $('f-dt').value;
    if (!dt) { toast('请选择日期时间'); return; }
    var balance = $('f-balance').value;
    if (balance === '' || balance === null) { toast('请输入燃气余额'); return; }
    var topUp = $('f-topup').value === '' ? 0 : $('f-topup').value;

    var payload = {
      dt: dt.replace('T', ' '),
      balance: Number(balance),
      top_up: Number(topUp)
    };

    var request = record && record.id
      ? api('/api/records/' + record.id, { method: 'PUT', body: payload })
      : api('/api/records', { method: 'POST', body: payload });

    request.then(function () {
      closeModal();
      toast(record && record.id ? '已保存修改' : '添加成功');
      state.page = 1;
      return loadConfig().then(refresh);
    }).catch(function (error) {
      toast(error.message || '保存失败');
    });
  }

  function deleteRecord(id) {
    openModal('删除记录', '<p class="note warn">删除后该时间点前后的费用分摊会重新计算，此操作不可撤销。</p>',
      '<button class="btn btn-ghost" type="button" id="d-cancel">取消</button>' +
      '<button class="btn btn-danger" type="button" id="d-submit">确认删除</button>');
    $('d-cancel').addEventListener('click', closeModal);
    $('d-submit').addEventListener('click', function () {
      api('/api/records/' + id, { method: 'DELETE' }).then(function () {
        closeModal();
        toast('已删除');
        return refresh();
      }).catch(function (error) { toast(error.message || '删除失败'); });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 弹窗：当日明细                                                      */
  /* ------------------------------------------------------------------ */

  function openDayDetail(date) {
    api('/api/day-detail?date=' + encodeURIComponent(date)).then(function (data) {
      var body = '<div class="detail-total"><span>' + escapeHtml(data.date) +
        ' 总消耗</span><span>' + data.cost.toFixed(2) + ' 元</span></div>';
      body += '<div class="detail-list">';
      body += '<div class="detail-row"><span>覆盖时长</span><span>' + data.hours.toFixed(2) + ' 小时</span></div>';
      body += '<div class="detail-row"><span>日类型</span><span>' +
        (data.is_complete ? '完整日' : '非完整日') + '</span></div>';
      body += '<div class="detail-row"><span>当天记录</span><span>' + data.records.length + ' 条</span></div>';
      body += '</div>';

      if (data.slices.length) {
        body += '<h4 style="margin:14px 0 8px;font-size:13px;color:#6b7c93">区间切片</h4><div class="detail-list">';
        data.slices.forEach(function (slice) {
          body += '<div class="detail-row"><span>' + escapeHtml(slice.start.slice(11)) +
            ' → ' + escapeHtml(slice.end.slice(11)) + '</span><span>' +
            slice.hours.toFixed(2) + 'h · ' + slice.cost.toFixed(2) + ' 元</span></div>';
        });
        body += '</div>';
      }

      if (data.records.length) {
        body += '<h4 style="margin:14px 0 8px;font-size:13px;color:#6b7c93">当天原始记录</h4><div class="detail-list">';
        data.records.forEach(function (record) {
          body += '<div class="detail-row"><span>' + escapeHtml(record.dt.slice(5, 16)) +
            '</span><span>余额 ' + record.balance.toFixed(2) +
            (record.top_up > 0 ? ' · 充值 +' + record.top_up.toFixed(2) : '') + '</span></div>';
        });
        body += '</div>';
      }

      openModal(date + ' 明细', body, '<button class="btn btn-ghost btn-block" type="button" id="dd-close">关闭</button>');
      $('dd-close').addEventListener('click', closeModal);
    }).catch(function (error) {
      toast(error.message || '加载失败');
    });
  }

  /* ------------------------------------------------------------------ */
  /* 弹窗：设置                                                          */
  /* ------------------------------------------------------------------ */

  function openSettings() {
    var config = state.config;
    var ranges = [
      ['7d', '近 7 天'], ['30d', '近 30 天'], ['90d', '近 90 天'],
      ['365d', '近 1 年'], ['month', '本月'], ['all', '全部']
    ];
    var options = ranges.map(function (item) {
      return '<option value="' + item[0] + '"' +
        (config.default_range === item[0] ? ' selected' : '') + '>' + item[1] + '</option>';
    }).join('');

    var body =
      '<div class="settings-group">' +
      '<h4>图表</h4>' +
      '<div class="field"><label for="s-max">Y 轴默认上限（元）</label>' +
      '<input type="number" id="s-max" step="1" min="1" value="' + escapeHtml(config.max_cost) + '">' +
      '<p class="hint">Y 轴会自动贴合数据峰值（取整到易读刻度）；本值作为默认上限，' +
      '实际峰值更高时以峰值为准。</p></div>' +
      '<div class="field"><label for="s-range">默认显示范围</label>' +
      '<select id="s-range">' + options + '</select></div>' +
      '</div>' +
      '<div class="settings-group">' +
      '<h4>列表</h4>' +
      '<div class="field"><label for="s-page">历史记录每页条数</label>' +
      '<input type="number" id="s-page" min="1" max="200" value="' +
      escapeHtml(config.records_per_page) + '"></div>' +
      '</div>' +
      '<div class="settings-group">' +
      '<h4>数据</h4>' +
      '<div class="field"><label for="s-retention">原始记录保留天数</label>' +
      '<input type="number" id="s-retention" min="0" max="3650" value="' +
      escapeHtml(config.retention_days) + '">' +
      '<p class="hint">0 表示永久保留。燃气数据很稀疏（每年约 12 条），保留不会导致数据库膨胀；' +
      '若设置保留期，超期记录会在每日维护时清理，届时跨天分摊会出现断层。</p></div>' +
      '<div class="action-list">' +
      '<button class="btn btn-ghost btn-sm" type="button" id="s-export-csv">导出 CSV</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" id="s-copy-text">导出文本并复制</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" id="s-import">导入数据</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" id="s-purge">清理指定日期之前的记录</button>' +
      (state.totalRecords === 0
        ? '<button class="btn btn-ghost btn-sm" type="button" id="s-sample">载入示例数据</button>' : '') +
      '<button class="btn btn-soft-danger btn-sm" type="button" id="s-clear">清空所有记录</button>' +
      '</div></div>' +
      '<div class="settings-group"><h4>关于</h4>' +
      '<p class="note">数据保存在服务端 SQLite 单文件数据库中，容器重建不会丢失（挂载 data 目录即可）。' +
      '<br>当前记录数：' + state.totalRecords + ' 条</p></div>';

    var foot = '<button class="btn btn-ghost" type="button" id="s-cancel">关闭</button>' +
      '<button class="btn btn-primary" type="button" id="s-save">保存设置</button>';

    openModal('设置', body, foot);

    $('s-cancel').addEventListener('click', closeModal);
    $('s-save').addEventListener('click', saveSettings);
    $('s-export-csv').addEventListener('click', function () {
      download('/api/export.csv', exportName('csv')).catch(function (e) { toast(e.message); });
    });
    $('s-copy-text').addEventListener('click', copyExportText);
    $('s-import').addEventListener('click', openImport);
    $('s-purge').addEventListener('click', openPurge);
    $('s-clear').addEventListener('click', clearAll);
    $('s-sample') && $('s-sample').addEventListener('click', function () {
      api('/api/records/sample', { method: 'POST' }).then(function () {
        closeModal();
        toast('已载入示例数据');
        return loadConfig().then(refresh);
      }).catch(function (error) { toast(error.message || '载入失败'); });
    });
  }

  function exportName(ext) {
    var now = new Date();
    return 'gas_records_' + now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' +
      pad(now.getDate()) + '.' + ext;
  }

  // 浏览器剪贴板没有统一容量上限，保守限制 1 MiB，超出时改用 CSV。
  var COPY_TEXT_MAX_BYTES = 1024 * 1024;

  function copyExportText() {
    if (state.totalRecords === 0) {
      toast('暂无记录可复制');
      return;
    }
    fetch('/api/export.csv', { headers: headers() }).then(function (res) {
      if (res.status === 401) { handleUnauthorized(); throw new Error('口令无效'); }
      if (!res.ok) { throw new Error('导出失败'); }
      return res.text();
    }).then(function (text) {
      text = text.replace(/^\uFEFF/, '');
      if (new Blob([text]).size > COPY_TEXT_MAX_BYTES) {
        toast('导出文本超过 1 MiB，无法复制，请使用导出 CSV', 3600);
        return;
      }
      return copyText(text).then(function () {
        toast('已复制 ' + state.totalRecords + ' 条记录，可直接粘贴到导入框', 3200);
      }).catch(function () {
        openCopyFallback(text);
      });
    }).catch(function (error) {
      toast(error.message || '导出失败');
    });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () {
        return copyTextBySelection(text);
      });
    }
    // 局域网 HTTP 下 Clipboard API 可能不可用，execCommand 仍可作为兜底。
    return copyTextBySelection(text);
  }

  function copyTextBySelection(text) {
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      var copied = false;
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      area.style.top = '0';
      document.body.appendChild(area);
      try {
        area.focus();
        area.select();
        area.setSelectionRange(0, text.length);
        copied = document.execCommand('copy');
      } catch (e) {
        copied = false;
      }
      document.body.removeChild(area);
      if (copied) { resolve(); } else { reject(new Error('复制失败')); }
    });
  }

  function openCopyFallback(text) {
    var body =
      '<div class="field"><label for="cf-text">自动复制失败，请手动复制</label>' +
      '<textarea id="cf-text" readonly>' + escapeHtml(text) + '</textarea>' +
      '<p class="hint">可手动全选后复制；手机端可长按文本选择“复制”。</p></div>';
    var foot = '<button class="btn btn-ghost" type="button" id="cf-close">关闭</button>' +
      '<button class="btn btn-primary" type="button" id="cf-copy">复制全部</button>';
    openModal('复制导出文本', body, foot);

    var area = $('cf-text');
    area.focus();
    area.select();

    $('cf-close').addEventListener('click', closeModal);
    $('cf-copy').addEventListener('click', function () {
      copyText(text).then(function () {
        closeModal();
        toast('文本已复制，可直接粘贴到导入框');
      }).catch(function () {
        area.focus();
        area.select();
        toast('请手动全选并复制');
      });
    });
  }

  function saveSettings() {
    var payload = {
      max_cost: Number($('s-max').value),
      default_range: $('s-range').value,
      records_per_page: Number($('s-page').value),
      retention_days: Number($('s-retention').value)
    };
    api('/api/config', { method: 'PUT', body: payload }).then(function (data) {
      state.config = data;
      closeModal();
      toast('设置已保存');
      state.page = 1;
      return refresh();
    }).catch(function (error) { toast(error.message || '保存失败'); });
  }

  function clearAll() {
    openModal('清空所有记录',
      '<p class="note warn">此操作将永久删除全部燃气记录与计算结果，删除后无法恢复，是否确认继续？</p>',
      '<button class="btn btn-ghost" type="button" id="c-cancel">取消</button>' +
      '<button class="btn btn-danger" type="button" id="c-submit">确认清空</button>');
    $('c-cancel').addEventListener('click', closeModal);
    $('c-submit').addEventListener('click', function () {
      api('/api/records/clear', { method: 'POST' }).then(function (data) {
        closeModal();
        toast('已清空 ' + data.deleted + ' 条记录');
        state.page = 1;
        return loadConfig().then(refresh);
      }).catch(function (error) { toast(error.message || '清空失败'); });
    });
  }

  function openPurge() {
    var today = new Date();
    var body =
      '<div class="field"><label for="p-before">删除该日期之前的全部记录</label>' +
      '<input type="date" id="p-before" value="' + toInputValue(today).slice(0, 10) + '">' +
      '<p class="hint">该日期当天及之后的记录会完整保留。删除后跨天分摊会在这个时间点断开，请先导出备份。</p></div>' +
      '<p class="note warn">此操作不可撤销。</p>';
    var foot = '<button class="btn btn-ghost" type="button" id="p-cancel">取消</button>' +
      '<button class="btn btn-danger" type="button" id="p-submit">确认清理</button>';

    openModal('清理历史记录', body, foot);
    $('p-cancel').addEventListener('click', closeModal);
    $('p-submit').addEventListener('click', function () {
      var before = $('p-before').value;
      if (!before) { toast('请选择日期'); return; }
      api('/api/records/purge', { method: 'POST', body: { before: before } })
        .then(function (data) {
          closeModal();
          toast('已清理 ' + data.deleted + ' 条记录');
          state.page = 1;
          return loadConfig().then(refresh);
        }).catch(function (error) { toast(error.message || '清理失败'); });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 弹窗：导入                                                          */
  /* ------------------------------------------------------------------ */

  function openImport() {
    var body =
      '<div class="field"><label for="i-file">选择 CSV 文件</label>' +
      '<input type="file" id="i-file" accept=".csv,.txt,text/csv,text/plain"></div>' +
      '<div class="field"><label for="i-text">或直接粘贴文本</label>' +
      '<textarea id="i-text" placeholder="2026-01-01 08:00,150.00,0&#10;2026-01-02 09:00,140.20,0"></textarea>' +
      '<p class="hint">每行一条记录，格式：日期时间,余额,充值金额（充值金额可省略，默认为 0）</p></div>' +
      '<div class="field"><label>时间冲突处理</label>' +
      '<div class="radio-row">' +
      '<label><input type="radio" name="conflict" value="skip" checked>跳过重复</label>' +
      '<label><input type="radio" name="conflict" value="overwrite">覆盖已有</label>' +
      '</div></div>';

    var foot = '<button class="btn btn-ghost" type="button" id="i-cancel">取消</button>' +
      '<button class="btn btn-primary" type="button" id="i-submit">开始导入</button>';

    openModal('导入数据', body, foot);

    $('i-cancel').addEventListener('click', closeModal);
    $('i-submit').addEventListener('click', function () {
      var conflict = 'skip';
      var checked = document.querySelector('input[name="conflict"]:checked');
      if (checked) { conflict = checked.value; }

      var file = $('i-file').files && $('i-file').files[0];
      var text = $('i-text').value.trim();

      if (file) {
        var reader = new FileReader();
        reader.onload = function () {
          submitImport(String(reader.result || ''), conflict);
        };
        reader.onerror = function () { toast('读取文件失败'); };
        reader.readAsText(file, 'UTF-8');
      } else if (text) {
        submitImport(text, conflict);
      } else {
        toast('请选择文件或粘贴数据');
      }
    });
  }

  function submitImport(text, conflict) {
    api('/api/import', { method: 'POST', body: { csv: text, conflict: conflict } })
      .then(function (data) {
        closeModal();
        var message = '导入完成：新增 ' + data.inserted + ' 条';
        if (data.updated) { message += '，更新 ' + data.updated + ' 条'; }
        if (data.skipped) { message += '，跳过 ' + data.skipped + ' 条'; }
        toast(message, 3200);
        state.page = 1;
        return loadConfig().then(refresh);
      }).catch(function (error) { toast(error.message || '导入失败'); });
  }

  /* ------------------------------------------------------------------ */
  /* 弹窗：访问口令                                                      */
  /* ------------------------------------------------------------------ */

  function openLogin() {
    var body = '<div class="field"><label for="a-token">访问口令</label>' +
      '<input type="password" id="a-token" placeholder="请输入服务配置的访问口令">' +
      '<p class="hint">该服务已启用访问口令保护，未授权的请求会被拒绝。</p></div>';
    openModal('需要访问口令', body,
      '<button class="btn btn-primary btn-block" type="button" id="a-submit">进入</button>');

    var input = $('a-token');
    function submit() {
      var value = input.value.trim();
      if (!value) { toast('请输入访问口令'); return; }
      state.token = value;
      localStorage.setItem('gasfee_token', value);
      closeModal();
      loadConfig().then(refresh).catch(function () {
        state.token = '';
        localStorage.removeItem('gasfee_token');
        openLogin();
      });
    }
    $('a-submit').addEventListener('click', submit);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { submit(); }
    });
    setTimeout(function () { input.focus(); }, 50);
  }

  /* ------------------------------------------------------------------ */
  /* 事件绑定                                                            */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    $('modal-close').addEventListener('click', closeModal);
    $('modal-mask').addEventListener('click', function (event) {
      if (event.target === $('modal-mask')) { closeModal(); }
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !$('modal-mask').hidden) { closeModal(); }
    });

    $('btn-add').addEventListener('click', function () { openRecordModal(null); });
    $('btn-settings').addEventListener('click', openSettings);
    $('banner-dismiss').addEventListener('click', function () {
      $('sample-banner').hidden = true;
    });
    $('anomaly-detail').addEventListener('click', openAnomalyDetail);

    $('range-tabs').addEventListener('click', function (event) {
      var button = event.target.closest('button[data-range]');
      if (!button) { return; }
      state.range = button.getAttribute('data-range');
      state.page = 1;
      syncRangeTabs();
      refresh();
    });

    $('record-list').addEventListener('click', function (event) {
      var item = event.target.closest('.record-item');
      if (!item) { return; }
      var id = Number(item.getAttribute('data-id'));
      var record = state.recordMap ? state.recordMap[id] : null;
      if (record) { openRecordModal(record); }
    });

    $('pager').addEventListener('click', function (event) {
      var button = event.target.closest('button[data-dir]');
      if (!button || button.disabled) { return; }
      state.page += Number(button.getAttribute('data-dir'));
      if (state.page < 1) { state.page = 1; }
      refresh();
    });

    window.addEventListener('resize', function () {
      clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(renderChart, 200);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 启动                                                                */
  /* ------------------------------------------------------------------ */

  function init() {
    bindEvents();
    api('/api/auth-status').then(function (data) {
      if (data.required && !state.token) {
        openLogin();
        return;
      }
      return loadConfig().then(refresh);
    }).catch(function (error) {
      toast(error.message || '无法连接服务');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
