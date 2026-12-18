/* 拾图 · 前端逻辑（原生 JS，无依赖） */
(() => {
  'use strict';

  /* ================= 常量 ================= */
  const PAGE = 150;
  const SETTINGS_KEY = 'shitu.settings.v1';
  const SAMPLE = {
    xhs: 'https://www.rednote.com/discovery/item/683e8f9a000000002202fed1',
    douyin: 'https://www.douyin.com/note/7668299666311970405',
    wechat: 'https://mp.weixin.qq.com/s/4yHArSoqKwGnHozFTJEHjw'
  };
  const PLATFORM = {
    xhs: { name: '小红书', cls: 'xhs' },
    douyin: { name: '抖音', cls: 'douyin' },
    wechat: { name: '微信公众号', cls: 'wechat' },
    generic: { name: '网页', cls: 'generic' }
  };
  const KIND = { images: '图集', video: '视频', article: '文章' };
  const DEFAULT_SETTINGS = { mode: 'title', custom: '图片', digits: 2, start: 1, pack: 'zip', fmt: 'jpg' };
  const DEFAULT_NOTE = '一次最多 6 条 · 公众号 1–3 秒，小红书 / 抖音约 10 秒 · 限额见页底';

  /* ================= 工具 ================= */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const cssStr = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const pad = (n, len) => String(n).padStart(len, '0');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clampInt = (v, min, max, dflt) => {
    const n = parseInt(v, 10);
    if (!Number.isFinite(n)) return dflt;
    return Math.max(min, Math.min(max, n));
  };
  const sanitize = (s) => {
    let out = String(s || '').replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/[#%&{}$!'@+`=]/g, '')
      .replace(/\s+/g, ' ').trim()
      .replace(/^[.\s]+|[.\s]+$/g, '');
    if (!out) out = '图片';
    const chars = Array.from(out);
    if (chars.length > 60) out = chars.slice(0, 60).join('').trim();
    return out || '图片';
  };
  const fmtBytes = (n) => {
    const b = Number(n) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB';
    return (b / 1024 / 1024).toFixed(1) + ' MB';
  };
  const guessExt = (u) => {
    const m = String(u || '').match(/\.(png|jpe?g|gif|webp|bmp|avif)(?:[?#]|$)/i);
    if (!m) return 'jpg';
    const e = m[1].toLowerCase();
    return e === 'jpeg' ? 'jpg' : e;
  };
  const extFromType = (type) => {
    const t = String(type || '').toLowerCase();
    if (t.includes('image/jpeg')) return 'jpg';
    if (t.includes('image/png')) return 'png';
    if (t.includes('image/webp')) return 'webp';
    if (t.includes('image/gif')) return 'gif';
    if (t.includes('image/avif')) return 'avif';
    return '';
  };
  const friendly = (msg) => {
    const s = String(msg || '').trim();
    if (!s) return '下载失败，请稍后重试';
    if (/Failed to fetch|NetworkError|Load failed|network/i.test(s)) return '网络连接中断，请检查网络后重试';
    if (/HTTP\s*4\d\d|HTTP\s*5\d\d/i.test(s)) return '图片服务器暂时无法访问，请稍后重试';
    return s.slice(0, 100);
  };
  const keyOf = (item, im) => item.id + '#' + im.index;
  const isMobile = () => window.matchMedia('(max-width: 879px)').matches ||
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

  function loadSettings() {
    const fallback = Object.assign({}, DEFAULT_SETTINGS);
    try {
      const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      const s = Object.assign({}, fallback, raw || {});
      if (['title', 'custom', 'seq'].indexOf(s.mode) < 0) s.mode = 'title';
      s.digits = Number(s.digits) === 3 ? 3 : 2;
      s.pack = s.pack === 'each' ? 'each' : 'zip';
      s.fmt = s.fmt === 'keep' ? 'keep' : 'jpg';
      s.start = clampInt(s.start, 0, 9999, 1);
      s.custom = typeof s.custom === 'string' ? s.custom.slice(0, 40) : '图片';
      return s;
    } catch (e) {
      return fallback;
    }
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) { /* 忽略隐私模式限制 */ }
  }

  /* ================= 状态 ================= */
  const state = {
    items: [],
    errors: [],
    selected: new Set(),
    expanded: new Set(),
    shown: {},
    settings: loadSettings(),
    busy: false,
    stage: null,
    lb: { list: [], i: 0 },
    run: null
  };

  /* ================= 元素 ================= */
  const el = {
    input: $('#linkInput'),
    chips: $('#platformChips'),
    inputNote: $('#inputNote'),
    inputError: $('#inputError'),
    parseBtn: $('#parseBtn'),
    stageCard: $('#stageCard'),
    stageTitle: $('#stageTitle'),
    stageTime: $('#stageTime'),
    stageBarFill: $('#stageBarFill'),
    globalError: $('#globalError'),
    resultsSection: $('#resultsSection'),
    resultCount: $('#resultCount'),
    cards: $('#cards'),
    errorList: $('#errorList'),
    emptyState: $('#emptyState'),
    bottombar: $('#bottombar'),
    selSummary: $('#selSummary'),
    openSettings: $('#openSettings'),
    settingsScrim: $('#settingsScrim'),
    settingsSheet: $('#settingsSheet'),
    closeSettings: $('#closeSettings'),
    cancelSettings: $('#cancelSettings'),
    segMode: $('#segMode'),
    segDigits: $('#segDigits'),
    segPack: $('#segPack'),
    segFmt: $('#segFmt'),
    customNameField: $('#customNameField'),
    customName: $('#customName'),
    startSeq: $('#startSeq'),
    previewList: $('#previewList'),
    previewNote: $('#previewNote'),
    zipHint: $('#zipHint'),
    packHint: $('#packHint'),
    startDownload: $('#startDownload'),
    progressScrim: $('#progressScrim'),
    progressModal: $('#progressModal'),
    pmTitle: $('#pmTitle'),
    pmSub: $('#pmSub'),
    pmPercent: $('#pmPercent'),
    pmDone: $('#pmDone'),
    pmSize: $('#pmSize'),
    pmFailed: $('#pmFailed'),
    pmBar: $('#pmBar'),
    pmList: $('#pmList'),
    pmFoot: $('#pmFoot'),
    closeProgress: $('#closeProgress'),
    lightbox: $('#lightbox'),
    lbImg: $('#lbImg'),
    lbPrev: $('#lbPrev'),
    lbNext: $('#lbNext'),
    lbClose: $('#lbClose'),
    lbCounter: $('#lbCounter'),
    lbTitle: $('#lbTitle'),
    lbPick: $('#lbPick'),
    healthDot: $('#healthDot'),
    healthText: $('#healthText')
  };

  /* ================= 链接识别 ================= */
  /* ⚠ 与后端 lib/links.js 的 extractUrls 保持同一套规则（两处必须一起改）：
     ? & = 是 query 的一部分必须保留（小红书的 xsec_token 就在里面），
     句尾标点放到匹配之后再剥，且不能剥结尾的 '='。 */
  const URL_RE = /https?:\/\/[^\s<>"'，。；;、！!()（）【】\[\]{}《》「」『』\u4e00-\u9fff]+/gi;

  function detectLinks(text) {
    const src = String(text || '').replace(/&amp;/gi, '&');
    const found = src.match(URL_RE) || [];
    const out = [];
    for (let raw of found) {
      let u = raw.trim();
      u = u.replace(/[\u200b\u200e\u200f\ufeff]/g, '');
      u = u.replace(/[.,;:!?'"。！？，；、：）)】\]}>》」』\s]+$/, '');
      u = u.replace(/[?&]+$/, '');
      if (!/^https?:\/\//i.test(u)) continue;
      if (out.indexOf(u) < 0) out.push(u);
    }
    return out;
  }
  function platformOf(u) {
    let host = '';
    try { host = new URL(u).hostname.toLowerCase(); } catch (e) { return 'generic'; }
    if (/(^|\.)(xiaohongshu\.com|xhslink\.com|xhslink\.cn|rednote\.com)$/.test(host)) return 'xhs';
    if (/(^|\.)(douyin\.com|iesdouyin\.com)$/.test(host)) return 'douyin';
    if (host === 'mp.weixin.qq.com') return 'wechat';
    return 'generic';
  }
  function renderChips() {
    const links = detectLinks(el.input.value);
    if (!links.length) {
      el.chips.hidden = true;
      el.chips.innerHTML = '';
      el.inputNote.textContent = DEFAULT_NOTE;
      el.inputNote.classList.remove('warn');
      return;
    }
    const order = [];
    const counts = {};
    links.forEach((u) => {
      const p = platformOf(u);
      if (!counts[p]) { counts[p] = 0; order.push(p); }
      counts[p] += 1;
    });
    el.chips.hidden = false;
    el.chips.innerHTML = order.map((p) => {
      const info = PLATFORM[p] || PLATFORM.generic;
      return '<span class="chip ' + info.cls + '"><i></i>' + info.name +
        (counts[p] > 1 ? ' <b>×' + counts[p] + '</b>' : '') + '</span>';
    }).join('') + (links.length > 6 ? '<span class="chip more">已识别 ' + links.length + ' 条，仅解析前 6 条</span>' : '');
    el.inputNote.textContent = '已识别 ' + Math.min(links.length, 6) + ' 条链接 · 公众号 1–3 秒，小红书 / 抖音约 10 秒';
    el.inputNote.classList.toggle('warn', links.length > 6);
  }

  /* ================= 提示 ================= */
  function showInputError(msg) {
    el.inputError.textContent = msg;
    el.inputError.hidden = false;
  }
  function hideInputError() { el.inputError.hidden = true; }
  function showGlobalError(msg) {
    el.globalError.textContent = msg;
    el.globalError.hidden = false;
  }
  function hideGlobalError() { el.globalError.hidden = true; }

  /* ================= 解析 ================= */
  function setBusy(busy) {
    state.busy = busy;
    el.parseBtn.disabled = busy;
    el.parseBtn.classList.toggle('is-busy', busy);
    el.parseBtn.innerHTML = busy
      ? '<span class="spinner"></span><span>解析中…</span>'
      : '<svg class="ic"><use href="#i-spark"/></svg><span>解析图片</span>';
  }

  function resetStageSteps() {
    $$('.step', el.stageCard).forEach((li) => {
      li.classList.remove('active', 'done');
      const em = $('em', li);
      if (em) em.textContent = '等待中';
    });
  }
  function setStep(n, mode) {
    const li = $('.step[data-s="' + n + '"]', el.stageCard);
    if (!li) return;
    li.classList.remove('active', 'done');
    if (mode) li.classList.add(mode);
    const em = $('em', li);
    if (em) em.textContent = mode === 'done' ? '已完成' : mode === 'active' ? '进行中' : '等待中';
  }
  function startStage() {
    stopStage(true);
    el.stageCard.hidden = false;
    resetStageSteps();
    el.stageTitle.textContent = '正在识别链接…';
    el.stageBarFill.style.width = '8%';
    el.stageTime.textContent = '0.0s';
    setStep(1, 'active');
    const t0 = performance.now();
    const timers = [];
    timers.push(setTimeout(() => {
      setStep(1, 'done'); setStep(2, 'active');
      el.stageTitle.textContent = '正在打开页面…';
      el.stageBarFill.style.width = '34%';
    }, 700));
    timers.push(setTimeout(() => {
      setStep(2, 'done'); setStep(3, 'active');
      el.stageTitle.textContent = '正在提取图片…';
      el.stageBarFill.style.width = '68%';
    }, 2400));
    const tick = setInterval(() => {
      el.stageTime.textContent = ((performance.now() - t0) / 1000).toFixed(1) + 's';
    }, 200);
    state.stage = { timers, tick };
  }
  function stopStage(hide) {
    if (!state.stage) { if (hide) el.stageCard.hidden = true; return; }
    state.stage.timers.forEach((t) => clearTimeout(t));
    clearInterval(state.stage.tick);
    state.stage = null;
    if (hide) {
      setTimeout(() => { el.stageCard.hidden = true; }, 240);
    }
  }
  function finishStage(ok) {
    if (!state.stage) return;
    state.stage.timers.forEach((t) => clearTimeout(t));
    clearInterval(state.stage.tick);
    state.stage = null;
    if (ok) {
      setStep(1, 'done'); setStep(2, 'done'); setStep(3, 'done');
      el.stageTitle.textContent = '图片已提取完成';
      el.stageBarFill.style.width = '100%';
      setTimeout(() => { el.stageCard.hidden = true; }, 420);
    } else {
      el.stageCard.hidden = true;
    }
  }

  async function doParse() {
    if (state.busy) return;
    const text = el.input.value.trim();
    hideInputError();
    hideGlobalError();
    if (!text) {
      showInputError('请先粘贴链接，或点击下方示例链接填入一条真实可用的链接');
      el.input.focus();
      return;
    }
    const links = detectLinks(text);
    if (!links.length) {
      showInputError('没有识别到链接。请粘贴完整的 https://… 链接，或直接粘贴 App 里的整段分享文字');
      el.input.focus();
      return;
    }
    setBusy(true);
    startStage();
    let payload = null;
    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      });
      try { payload = await res.json(); } catch (e) { payload = null; }
      if (!res.ok || !payload || !payload.ok) {
        const msg = (payload && payload.message) ||
          (res.status === 429 ? '操作太频繁，请稍等一会儿再试' : '解析服务暂时不可用，请稍后重试');
        finishStage(false);
        showGlobalError(msg);
        return;
      }
      addResults(payload);
      finishStage(true);
    } catch (e) {
      finishStage(false);
      showGlobalError('网络连接中断，未能提交解析请求，请检查网络后重试');
    } finally {
      setBusy(false);
    }
  }

  /* ================= 结果渲染 ================= */
  function addResults(data) {
    const items = Array.isArray(data.items) ? data.items : [];
    const errors = Array.isArray(data.errors) ? data.errors : [];
    // 每次解析都以本次粘贴的链接为准：先清空上一次的结果，避免新旧文章混在一起被误打包
    const hadOld = state.items.length > 0 || state.errors.length > 0;
    const oldIds = new Set(state.items.map((x) => x.id));
    const sameSet = items.length > 0 && items.length === oldIds.size && items.every((it) => it && oldIds.has(it.id));
    if (hadOld && !sameSet) {
      state.items = [];
      state.errors = [];
      state.selected.clear();
    }
    let appended = 0;
    items.forEach((it) => {
      if (!it || !it.id) return;
      const exists = state.items.findIndex((x) => x.id === it.id);
      if (exists >= 0) state.items[exists] = it; else { state.items.push(it); appended += 1; }
      (it.images || []).forEach((im) => state.selected.add(keyOf(it, im)));
    });
    errors.forEach((er) => {
      if (!er) return;
      if (!state.errors.some((x) => x.input === er.input && x.code === er.code)) state.errors.push(er);
    });
    if (state.items.length || state.errors.length) renderResults();
    if (appended > 0) {
      setTimeout(() => {
        el.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    }
  }

  function totalImages() {
    return state.items.reduce((n, it) => n + (it.images || []).length, 0);
  }
  function selectedCount() { return state.selected.size; }

  function imgHtml(item, im) {
    const k = keyOf(item, im);
    const on = state.selected.has(k);
    return '<figure class="thumb' + (on ? ' on' : '') + '" data-key="' + esc(k) + '" data-item="' + esc(item.id) + '" data-idx="' + esc(im.index) + '">' +
      '<img src="' + esc(im.proxy) + '" alt="' + esc((item.title || '图片') + ' 第 ' + im.index + ' 张') + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" />' +
      '<span class="shade"></span>' +
      '<button class="pick" type="button" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="选择第 ' + esc(im.index) + ' 张图片">' +
        '<span class="pick-dot"><svg class="ic"><use href="#i-check"/></svg></span>' +
      '</button>' +
      '<span class="idx">' + esc(im.index) + '</span>' +
    '</figure>';
  }

  function cardHtml(item, i) {
    const info = PLATFORM[item.platform] || PLATFORM.generic;
    const imgs = item.images || [];
    const shown = Math.min(state.shown[item.id] || PAGE, imgs.length);
    const title = item.title || '未命名链接';
    const kind = KIND[item.kind] || '图片';
    const seq = state.expanded.has(item.id);
    return '<article class="src-card" data-item="' + esc(item.id) + '" style="--d:' + Math.min(i, 6) * 60 + 'ms">' +
      '<header class="src-head">' +
        '<div class="src-top">' +
          '<span class="badge b-' + info.cls + '">' + info.name + '</span>' +
          '<span class="src-author">' + (item.author ? '@' + esc(item.author) : '') + '</span>' +
          '<span class="src-count">' + imgs.length + ' 张</span>' +
          '<button class="group-all" type="button" data-act="group"' + (imgs.length ? '' : ' disabled') + '>全选</button>' +
        '</div>' +
        '<h3 class="src-title' + (seq ? ' expanded' : '') + '" data-act="title" title="点击展开 / 收起标题">' + esc(title) + '</h3>' +
        '<p class="src-meta">' + kind + ' · ' + imgs.length + ' 张图片' +
          (item.took ? ' · 用时 ' + (item.took / 1000).toFixed(1) + ' 秒' : '') + '</p>' +
      '</header>' +
      (item.notice ? '<p class="notice">' + esc(item.notice) + '</p>' : '') +
      '<div class="grid" data-grid="' + esc(item.id) + '">' +
        imgs.slice(0, shown).map((im) => imgHtml(item, im)).join('') +
      '</div>' +
      (imgs.length > shown ? '<button class="more-btn" type="button" data-act="more">加载更多（还有 ' + (imgs.length - shown) + ' 张）</button>' : '') +
    '</article>';
  }

  function errHtml(er) {
    const p = PLATFORM[er.platform] || PLATFORM.generic;
    return '<div class="err-card">' +
      '<svg class="ic"><use href="#i-alert"/></svg>' +
      '<div class="err-body">' +
        '<div class="err-top"><span class="badge b-' + p.cls + '">' + (er.platformName || p.name) + '</span><span class="err-code">解析失败</span></div>' +
        '<p class="err-msg">' + esc(er.message || '这条链接没能解析成功，请稍后重试') + '</p>' +
        '<p class="err-input" title="' + esc(er.input) + '">' + esc(er.input) + '</p>' +
      '</div>' +
    '</div>';
  }

  function renderResults() {
    const hasAny = state.items.length > 0 || state.errors.length > 0;
    el.emptyState.hidden = hasAny;
    el.resultsSection.hidden = !hasAny;
    el.cards.innerHTML = state.items.map((it, i) => cardHtml(it, i)).join('');
    el.errorList.innerHTML = state.errors.map(errHtml).join('');
    const n = totalImages();
    el.resultCount.textContent = state.items.length
      ? '· ' + state.items.length + ' 个来源 / ' + n + ' 张图片'
      : '';
    updateSelectionUI();
    updatePreview();
    requestAnimationFrame(markClampedTitles);
    setTimeout(markClampedTitles, 260);
  }

  function markClampedTitles() {
    $$('.src-title', el.cards).forEach((t) => {
      if (t.classList.contains('expanded')) { t.classList.remove('clamped'); return; }
      t.classList.toggle('clamped', t.scrollHeight > t.clientHeight + 2);
    });
  }

  function updateSelectionUI() {
    const total = totalImages();
    const sel = selectedCount();
    el.selSummary.innerHTML = '已选 <b>' + sel + '</b> 张 / 共 <i>' + total + '</i> 张';
    el.bottombar.hidden = !(state.items.length || state.errors.length);
    $$('.src-card', el.cards).forEach((card) => {
      const item = state.items.find((x) => x.id === card.dataset.item);
      if (!item) return;
      const imgs = item.images || [];
      const picked = imgs.filter((im) => state.selected.has(keyOf(item, im))).length;
      const btn = $('.group-all', card);
      if (btn) {
        btn.textContent = (imgs.length && picked === imgs.length) ? '取消全选' : '全选';
        btn.classList.toggle('on', imgs.length > 0 && picked === imgs.length);
      }
      $$('.thumb', card).forEach((t) => {
        const on = state.selected.has(t.dataset.key);
        t.classList.toggle('on', on);
        const pick = $('.pick', t);
        if (pick) pick.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
  }

  function toggleKey(k) {
    if (!k) return;
    if (state.selected.has(k)) state.selected.delete(k); else state.selected.add(k);
    updateSelectionUI();
    if (!el.settingsSheet.hidden) updatePreview();
  }

  function itemById(id) { return state.items.find((x) => x.id === id); }

  function loadMore(id) {
    const item = itemById(id);
    if (!item) return;
    const imgs = item.images || [];
    const shown = state.shown[id] || PAGE;
    const next = Math.min(shown + PAGE, imgs.length);
    if (next <= shown) return;
    state.shown[id] = next;
    const grid = el.cards.querySelector('.grid[data-grid="' + cssStr(id) + '"]');
    if (!grid) return;
    const holder = document.createElement('div');
    holder.innerHTML = imgs.slice(shown, next).map((im) => imgHtml(item, im)).join('');
    const frag = document.createDocumentFragment();
    while (holder.firstChild) frag.appendChild(holder.firstChild);
    grid.appendChild(frag);
    const card = grid.closest('.src-card');
    const btn = card ? $('.more-btn', card) : null;
    if (btn) {
      if (next >= imgs.length) btn.remove();
      else btn.textContent = '加载更多（还有 ' + (imgs.length - next) + ' 张）';
    }
    updateSelectionUI();
  }

  /* ================= 图片事件（网格） ================= */
  function bindCards() {
    el.cards.addEventListener('click', (e) => {
      const pick = e.target.closest('.pick');
      if (pick) {
        e.preventDefault();
        const thumb = pick.closest('.thumb');
        if (thumb) toggleKey(thumb.dataset.key);
        return;
      }
      const group = e.target.closest('[data-act="group"]');
      if (group) {
        const card = group.closest('.src-card');
        const item = card && itemById(card.dataset.item);
        if (!item) return;
        const imgs = item.images || [];
        const all = imgs.length > 0 && imgs.every((im) => state.selected.has(keyOf(item, im)));
        imgs.forEach((im) => {
          const k = keyOf(item, im);
          if (all) state.selected.delete(k); else state.selected.add(k);
        });
        updateSelectionUI();
        if (!el.settingsSheet.hidden) updatePreview();
        return;
      }
      const more = e.target.closest('[data-act="more"]');
      if (more) {
        const card = more.closest('.src-card');
        if (card) loadMore(card.dataset.item);
        return;
      }
      const title = e.target.closest('[data-act="title"]');
      if (title) {
        const card = title.closest('.src-card');
        if (!card) return;
        const id = card.dataset.item;
        if (state.expanded.has(id)) {
          state.expanded.delete(id);
          title.classList.remove('expanded');
          requestAnimationFrame(markClampedTitles);
        } else {
          state.expanded.add(id);
          title.classList.add('expanded');
          title.classList.remove('clamped');
        }
        return;
      }
      const thumb = e.target.closest('.thumb');
      if (thumb) openLightbox(thumb.dataset.key);
    });
    el.cards.addEventListener('load', (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG') t.classList.add('loaded');
    }, true);
    el.cards.addEventListener('error', (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG') {
        const thumb = t.closest('.thumb');
        if (thumb) thumb.classList.add('bad');
      }
    }, true);
  }

  /* ================= 选择工具条 ================= */
  $$('.sel-actions [data-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.act;
      const all = [];
      state.items.forEach((it) => (it.images || []).forEach((im) => all.push(keyOf(it, im))));
      if (act === 'all') all.forEach((k) => state.selected.add(k));
      else if (act === 'none') state.selected.clear();
      else if (act === 'invert') all.forEach((k) => { if (state.selected.has(k)) state.selected.delete(k); else state.selected.add(k); });
      updateSelectionUI();
      if (!el.settingsSheet.hidden) updatePreview();
    });
  });

  /* ================= 灯箱 ================= */
  function lbList() {
    const list = [];
    state.items.forEach((it) => {
      (it.images || []).forEach((im) => list.push({ key: keyOf(it, im), im, title: it.title || '' }));
    });
    return list;
  }
  function openLightbox(key) {
    const list = lbList();
    const i = list.findIndex((x) => x.key === key);
    if (i < 0) return;
    state.lb = { list, i };
    el.lightbox.hidden = false;
    document.body.classList.add('lock');
    requestAnimationFrame(() => el.lightbox.classList.add('open'));
    showLb();
  }
  function showLb() {
    const { list, i } = state.lb;
    const cur = list[i];
    if (!cur) return;
    el.lightbox.classList.remove('ready');
    el.lbImg.src = cur.im.proxy;
    el.lbImg.alt = (cur.title ? cur.title + ' ' : '') + '第 ' + cur.im.index + ' 张';
    el.lbCounter.textContent = (i + 1) + '/' + list.length;
    el.lbTitle.textContent = cur.title;
    syncLbPick(cur.key);
  }
  function syncLbPick(key) {
    if (!el.lbPick) return;
    const on = state.selected.has(key);
    el.lbPick.classList.toggle('on', on);
    el.lbPick.querySelector('span').textContent = on ? '已勾选' : '勾选这张';
    el.lbPick.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function lbStep(delta) {
    const len = state.lb.list.length;
    if (!len) return;
    state.lb.i = (state.lb.i + delta + len) % len;
    showLb();
  }
  function closeLightbox() {
    el.lightbox.classList.remove('open');
    setTimeout(() => {
      el.lightbox.hidden = true;
      el.lightbox.classList.remove('ready');
      el.lbImg.removeAttribute('src');
      unlockIfIdle();
    }, 220);
  }
  el.lbImg.addEventListener('load', () => el.lightbox.classList.add('ready'));
  el.lbImg.addEventListener('error', () => el.lightbox.classList.add('ready'));
  el.lbClose.addEventListener('click', closeLightbox);
  el.lbPrev.addEventListener('click', () => lbStep(-1));
  el.lbNext.addEventListener('click', () => lbStep(1));
  if (el.lbPick) {
    el.lbPick.addEventListener('click', (e) => {
      e.stopPropagation();
      const cur = state.lb && state.lb.list[state.lb.i];
      if (!cur) return;
      toggleKey(cur.key);
      syncLbPick(cur.key);
    });
  }
  el.lightbox.addEventListener('click', (e) => {
    if (e.target === el.lightbox || e.target.classList.contains('lb-fig')) closeLightbox();
  });
  (function bindSwipe() {
    let sx = 0, sy = 0, st = 0;
    el.lightbox.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      if (!t) return;
      sx = t.clientX; sy = t.clientY; st = Date.now();
    }, { passive: true });
    el.lightbox.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      if (Date.now() - st > 800) return;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) lbStep(dx < 0 ? 1 : -1);
    }, { passive: true });
  })();

  /* ================= 弹层基础 ================= */
  function showOverlay(node, scrim) {
    node.hidden = false;
    scrim.hidden = false;
    document.body.classList.add('lock');
    requestAnimationFrame(() => {
      node.classList.add('open');
      scrim.classList.add('open');
    });
  }
  function hideOverlay(node, scrim) {
    node.classList.remove('open');
    scrim.classList.remove('open');
    setTimeout(() => {
      node.hidden = true;
      scrim.hidden = true;
      unlockIfIdle();
    }, 280);
  }
  function unlockIfIdle() {
    if (el.settingsSheet.hidden && el.progressModal.hidden && el.lightbox.hidden) {
      document.body.classList.remove('lock');
    }
  }

  /* ================= 设置抽屉 ================= */
  function syncSettingsUI() {
    const s = state.settings;
    $$('#segMode button').forEach((b) => {
      const on = b.dataset.v === s.mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $$('#segDigits button').forEach((b) => {
      const on = Number(b.dataset.v) === s.digits;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $$('#segPack button').forEach((b) => {
      const on = b.dataset.v === s.pack;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $$('#segFmt button').forEach((b) => {
      const on = b.dataset.v === s.fmt;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    el.customNameField.hidden = s.mode !== 'custom';
    if (document.activeElement !== el.customName) el.customName.value = s.custom;
    if (document.activeElement !== el.startSeq) el.startSeq.value = String(s.start);
    el.packHint.textContent = s.pack === 'zip'
      ? 'ZIP 适合一次带走全部；完成后会生成一个压缩包。'
      : '逐张下载会连续保存，相邻图片间隔 0.6 秒，浏览器可能询问是否允许下载多个文件。';
  }

  function nameBase(item) {
    const s = state.settings;
    if (s.mode === 'seq') return '';
    if (s.mode === 'custom') return sanitize(String(s.custom || '').trim() || item.title || '图片');
    return sanitize(item.title || '图片');
  }

  function computePlan(useSample) {
    const s = state.settings;
    const picked = [];
    state.items.forEach((item) => {
      (item.images || []).forEach((im) => {
        if (state.selected.has(keyOf(item, im))) picked.push({ item, im });
      });
    });
    let sample = false;
    if (!picked.length && useSample) {
      state.items.forEach((item) => {
        (item.images || []).forEach((im) => {
          if (picked.length < 3) picked.push({ item, im });
        });
      });
      if (picked.length) sample = true;
      if (!picked.length) {
        const demo = { id: 'demo', title: '夏天的yeah', platform: 'xhs' };
        picked.push({ item: demo, im: { index: 1, url: 'demo.jpg', proxy: '' } });
        sample = true;
      }
    }
    const digits = s.digits === 3 ? 3 : 2;
    let seq = Number(s.start) || 0;
    const rows = picked.map(({ item, im }) => {
      const base = nameBase(item);
      const num = pad(seq, digits);
      seq += 1;
      const ext = s.fmt === 'jpg' ? 'jpg' : guessExt(im.url);
      return {
        base: s.mode === 'seq' ? num : (base + '-' + num),
        ext,
        item,
        im
      };
    });
    return { rows: rows, sample: sample, count: picked.length };
  }

  function zipBaseName(plan) {
    const s = state.settings;
    if (s.mode === 'seq') return '图片';
    if (s.mode === 'custom' && String(s.custom || '').trim()) return sanitize(s.custom.trim());
    const first = plan.rows[0];
    return sanitize((first && first.item.title) || '图片');
  }

  function updatePreview() {
    if (el.settingsSheet.hidden) return;
    const plan = computePlan(true);
    const s = state.settings;
    const rows = plan.rows.slice(0, 3);
    el.previewList.innerHTML = rows.map((r) => '<li class="' + (plan.sample ? 'sample' : '') + '">' + esc(r.base + '.' + r.ext) + '</li>').join('') ||
      '<li class="sample">暂无可用文件名</li>';
    el.previewNote.textContent = plan.sample
      ? '示例（未选图片）'
      : '前 3 个 / 共 ' + plan.count + ' 张';
    if (el.zipHint) {
      if (s.pack === 'zip') {
        el.zipHint.textContent = '压缩包名称：' + zipBaseName(plan) + '.zip';
        el.zipHint.hidden = false;
      } else {
        el.zipHint.hidden = true;
      }
    }
    const selected = selectedCount();
    el.startDownload.disabled = selected === 0;
    el.startDownload.textContent = selected === 0 ? '请先选择图片' : (s.pack === 'zip' ? '开始打包（' + selected + ' 张）' : '开始逐张下载（' + selected + ' 张）');
  }

  function openSettings() {
    syncSettingsUI();
    if (!el.settingsSheet.hidden) return;
    showOverlay(el.settingsSheet, el.settingsScrim);
    updatePreview();
  }
  function closeSettings() {
    if (el.settingsSheet.hidden) return;
    hideOverlay(el.settingsSheet, el.settingsScrim);
  }
  el.openSettings.addEventListener('click', openSettings);
  el.closeSettings.addEventListener('click', closeSettings);
  el.cancelSettings.addEventListener('click', closeSettings);
  el.settingsScrim.addEventListener('click', closeSettings);

  function onSeg(seg, key, cast) {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      state.settings[key] = cast ? cast(b.dataset.v) : b.dataset.v;
      syncSettingsUI();
      saveSettings();
      updatePreview();
    });
  }
  onSeg(el.segMode, 'mode');
  onSeg(el.segDigits, 'digits', (v) => (Number(v) === 3 ? 3 : 2));
  onSeg(el.segPack, 'pack');
  onSeg(el.segFmt, 'fmt');

  el.customName.addEventListener('input', () => {
    state.settings.custom = el.customName.value.slice(0, 40);
    saveSettings();
    updatePreview();
  });
  el.customName.addEventListener('blur', () => {
    if (!el.customName.value.trim()) el.customName.value = '';
  });
  el.startSeq.addEventListener('input', () => {
    const raw = el.startSeq.value;
    if (raw === '') return;
    state.settings.start = clampInt(raw, 0, 9999, 1);
    saveSettings();
    updatePreview();
  });
  el.startSeq.addEventListener('blur', () => {
    state.settings.start = clampInt(el.startSeq.value, 0, 9999, 1);
    el.startSeq.value = String(state.settings.start);
    saveSettings();
    updatePreview();
  });

  /* ================= 下载执行 ================= */
  function beginDownload() {
    const plan = computePlan(false);
    if (!plan.rows.length) return;
    const start = Number(state.settings.start) || 0;
    const items = plan.rows.map((r, i) => ({
      url: r.im.url,
      proxy: r.im.proxy,
      name: r.base,
      platform: r.item.platform || 'generic',
      seq: start + i
    }));
    const mode = state.settings.pack === 'each' ? 'each' : 'zip';
    const base = zipBaseName(plan);
    closeSettings();
    startRun(mode, items, base);
  }
  el.startDownload.addEventListener('click', beginDownload);

  function startRun(mode, items, zipBase) {
    if (state.run && state.run.es) { try { state.run.es.close(); } catch (e) { /* ignore */ } }
    state.run = { mode, items, zipBase, jobId: '', zipName: '', lastJob: null, done: false, autoDone: false };
    openProgress(items.length, mode);
    if (mode === 'zip') runZip();
    else runEach();
  }

  function openProgress(count, mode) {
    el.pmTitle.textContent = mode === 'zip' ? '正在打包下载' : '正在逐张保存';
    el.pmSub.textContent = count + ' 张图片 · 请保持页面打开';
    el.pmPercent.textContent = '0%';
    el.pmBar.style.width = '0%';
    el.pmDone.textContent = '已完成 0/' + count;
    el.pmSize.textContent = '0 B';
    el.pmFailed.textContent = '失败 0';
    el.pmFailed.classList.remove('warn');
    el.pmList.innerHTML = '';
    el.pmFoot.innerHTML = '<p class="pm-hint">正在准备下载…</p>';
    el.closeProgress.disabled = true;
    if (el.progressModal.hidden) showOverlay(el.progressModal, el.progressScrim);
  }

  function renderProgress(job) {
    const total = Number(job.total) || 0;
    const done = Number(job.done) || 0;
    const failed = Number(job.failed) || 0;
    const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
    el.pmPercent.textContent = pct + '%';
    el.pmBar.style.width = pct + '%';
    el.pmDone.textContent = '已完成 ' + done + '/' + total;
    el.pmSize.textContent = fmtBytes(job.bytes);
    el.pmFailed.textContent = '失败 ' + failed;
    el.pmFailed.classList.toggle('warn', failed > 0);
    if (state.run && state.run.zipName) {
      el.pmSub.textContent = state.run.zipName + ' · 共 ' + total + ' 张';
    }
    el.pmList.innerHTML = (job.items || []).map((it) => {
      let st = '';
      let tag = '';
      let cls = 'pending';
      if (it.status === 'done') {
        cls = 'done';
        st = '<svg class="ic"><use href="#i-check"/></svg>';
        tag = (it.ext ? it.ext.toUpperCase() + ' · ' : '') + fmtBytes(it.size);
      } else if (it.status === 'failed') {
        cls = 'failed';
        st = '<svg class="ic"><use href="#i-alert"/></svg>';
        tag = it.error || '下载失败';
      } else if (it.status === 'downloading') {
        cls = 'downloading';
        st = '<span class="ring"></span>';
        tag = '下载中';
      } else {
        st = '<svg class="ic"><use href="#i-clock"/></svg>';
        tag = '等待中';
      }
      return '<div class="pm-row ' + cls + '">' +
        '<span class="st">' + st + '</span>' +
        '<span class="nm">' + esc(it.name || '图片') + '</span>' +
        '<span class="tag">' + esc(tag) + '</span>' +
      '</div>';
    }).join('');
  }

  async function runZip() {
    const run = state.run;
    let res = null;
    let data = null;
    try {
      res = await fetch('/api/zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: run.items.map((it) => ({ url: it.url, name: it.name, platform: it.platform, seq: it.seq })),
          zipName: run.zipBase,
          fmt: state.settings.fmt
        })
      });
      try { data = await res.json(); } catch (e) { data = null; }
    } catch (e) {
      finishRunError('网络连接中断，无法创建压缩包任务，请检查网络后重试');
      return;
    }
    if (!data || !data.ok || !res.ok) {
      finishRunError((data && data.message) || (res.status === 429 ? '操作太频繁，请稍候再试' : '打包任务创建失败，请稍后重试'));
      return;
    }
    run.jobId = data.jobId;
    run.zipName = data.zipName || (run.zipBase + '.zip');
    el.pmSub.textContent = run.zipName + ' · 共 ' + data.total + ' 张';
    const es = new EventSource('/api/zip/' + encodeURIComponent(data.jobId) + '/events');
    run.es = es;
    let gotMessage = false;
    es.onmessage = (ev) => {
      gotMessage = true;
      let job = null;
      try { job = JSON.parse(ev.data); } catch (e) { return; }
      if (!job || !job.id) return;
      renderProgress(job);
      if (job.state !== 'running') {
        try { es.close(); } catch (e) { /* ignore */ }
        run.es = null;
        finishRun(job);
      }
    };
    es.onerror = () => {
      if (!state.run || state.run.done) return;
      if (!gotMessage) el.pmSub.textContent = '进度连接不稳定，正在自动重连…';
    };
  }

  async function runEach() {
    const run = state.run;
    const job = {
      id: 'local', state: 'running', total: run.items.length, done: 0, failed: 0, bytes: 0,
      items: run.items.map((it) => ({ name: it.name, status: 'pending', error: '', ext: '', size: 0 }))
    };
    renderProgress(job);
    for (let i = 0; i < run.items.length; i += 1) {
      const it = run.items[i];
      job.items[i].status = 'downloading';
      renderProgress(job);
      try {
        const join = it.proxy.indexOf('?') >= 0 ? '&' : '?';
        const url = it.proxy + join + 'dl=1&name=' + encodeURIComponent(it.name) + '&fmt=' + state.settings.fmt;
        const resp = await fetch(url, { credentials: 'same-origin' });
        if (!resp.ok) {
          let msg = '';
          try { const j = await resp.json(); msg = j && j.message; } catch (e) { msg = ''; }
          if (!msg && resp.status === 403) msg = '图片链接已失效，请重新解析';
          if (!msg) msg = '图片下载失败，请稍后重试';
          throw new Error(msg);
        }
        const blob = await resp.blob();
        if (!blob.size) throw new Error('服务器返回了空文件，请稍后重试');
        const ext = extFromType(resp.headers.get('content-type')) || guessExt(it.name);
        saveBlob(blob, it.name + '.' + ext);
        job.items[i].status = 'done';
        job.items[i].ext = ext;
        job.items[i].size = blob.size;
        job.bytes += blob.size;
        job.done += 1;
      } catch (err) {
        job.items[i].status = 'failed';
        job.items[i].error = friendly(err && err.message);
        job.failed += 1;
        job.done += 1;
      }
      renderProgress(job);
      if (i < run.items.length - 1) await sleep(600);
    }
    job.state = job.failed === job.total ? 'error' : 'done';
    finishRun(job);
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
  }

  function saveZip() {
    const run = state.run;
    if (!run || !run.jobId || !run.lastJob || run.lastJob.state !== 'done') return;
    const a = document.createElement('a');
    a.href = '/api/zip/' + encodeURIComponent(run.jobId) + '/file';
    a.download = run.zipName || '图片.zip';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 1500);
  }

  function failedOf(job) {
    const out = [];
    (job.items || []).forEach((it, i) => { if (it.status === 'failed') out.push(i); });
    return out;
  }

  function finishRun(job) {
    const run = state.run;
    if (!run || run.done) return;
    run.done = true;
    run.lastJob = job;
    el.closeProgress.disabled = false;
    // 标题要随状态变化，否则完成后仍显示「正在打包下载」让人误以为还没结束
    el.pmTitle.textContent = job.state === 'error'
      ? (run.mode === 'zip' ? '打包失败' : '保存失败')
      : (run.mode === 'zip' ? '打包完成' : '保存完成');
    const failed = Number(job.failed) || 0;
    const failedIdx = failedOf(job);
    const canRetry = failedIdx.length > 0;
    let html = '';

    if (job.state === 'error') {
      html += '<p class="pm-note">' + esc(job.error || ('全部 ' + job.total + ' 张图片都下载失败，可能是图片已过期或网络异常')) + '</p>';
      if (canRetry) html += '<button class="btn primary" type="button" data-pm="retry"><svg class="ic"><use href="#i-refresh"/></svg>重试失败项</button>';
      html += '<div class="foot-row"><button class="btn ghost" type="button" data-pm="close">关闭</button></div>';
    } else if (run.mode === 'zip') {
      if (failed > 0) {
        html += '<p class="pm-note warn">有 ' + failed + ' 张下载失败，压缩包里只包含成功的 ' + (Number(job.done) - failed) + ' 张。</p>';
      }
      html += '<button class="btn primary" type="button" data-pm="save"><svg class="ic"><use href="#i-down"/></svg>下载压缩包 · ' + fmtBytes(job.bytes) + '</button>';
      html += '<div class="foot-row">' +
        (canRetry ? '<button class="btn ghost" type="button" data-pm="retry"><svg class="ic"><use href="#i-refresh"/></svg>重试失败项</button>' : '') +
        '<button class="btn ghost" type="button" data-pm="close">关闭</button>' +
      '</div>';
      if (isMobile()) {
        html += '<p class="pm-hint">下载已就绪，点击上方按钮保存压缩包（手机不会自动跳转下载）。</p>';
      } else {
        html += '<p class="pm-hint">已自动开始下载，若未开始请点击上方按钮。</p>';
      }
      if (!isMobile() && !run.autoDone) {
        run.autoDone = true;
        setTimeout(saveZip, 550);
      }
    } else {
      if (failed > 0) {
        html += '<p class="pm-note warn">已保存 ' + (Number(job.done) - failed) + ' 张，' + failed + ' 张失败。</p>';
      } else {
        html += '<p class="pm-hint">全部 ' + job.total + ' 张已保存到浏览器下载目录。</p>';
      }
      html += '<div class="foot-row">' +
        (canRetry ? '<button class="btn primary" type="button" data-pm="retry"><svg class="ic"><use href="#i-refresh"/></svg>重试失败项</button>' : '') +
        '<button class="btn ' + (canRetry ? 'ghost' : 'primary') + '" type="button" data-pm="close">完成</button>' +
      '</div>';
      if (canRetry) html += '<p class="pm-hint">逐张重试时会按顺序继续保存失败的图片。</p>';
    }
    el.pmFoot.innerHTML = html;
  }

  function finishRunError(msg) {
    if (!state.run) return;
    state.run.lastJob = { state: 'error', items: [], failed: 0, total: state.run.items.length, done: 0, bytes: 0, id: '', error: msg };
    el.pmPercent.textContent = '0%';
    el.pmBar.style.width = '0%';
    el.closeProgress.disabled = false;
    el.pmFoot.innerHTML = '<p class="pm-note">' + esc(msg) + '</p>' +
      '<button class="btn primary" type="button" data-pm="retry"><svg class="ic"><use href="#i-refresh"/></svg>重新尝试</button>' +
      '<div class="foot-row"><button class="btn ghost" type="button" data-pm="close">关闭</button></div>';
    state.run.done = true;
  }

  function retryFailed() {
    const run = state.run;
    if (!run || !run.lastJob) return;
    const job = run.lastJob;
    const idx = failedOf(job);
    let items;
    if (idx.length) {
      items = idx.map((i) => run.items[i]).filter(Boolean);
    } else {
      items = run.items.slice();
    }
    if (!items.length) return;
    const mode = run.mode;
    const base = run.zipBase;
    if (run.es) { try { run.es.close(); } catch (e) { /* ignore */ } }
    startRun(mode, items, base);
  }

  function closeProgress() {
    if (!state.run || !state.run.done) return;
    if (state.run.es) { try { state.run.es.close(); } catch (e) { /* ignore */ } state.run.es = null; }
    hideOverlay(el.progressModal, el.progressScrim);
  }

  el.closeProgress.addEventListener('click', closeProgress);
  el.progressScrim.addEventListener('click', () => { if (state.run && state.run.done) closeProgress(); });
  el.pmFoot.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pm]');
    if (!b) return;
    const act = b.dataset.pm;
    if (act === 'save') saveZip();
    else if (act === 'retry') retryFailed();
    else if (act === 'close') closeProgress();
  });

  /* ================= 空状态示例 ================= */
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sample]');
    if (!b) return;
    const key = b.dataset.sample;
    const url = SAMPLE[key];
    if (!url) return;
    el.input.value = url;
    el.input.dispatchEvent(new Event('input', { bubbles: true }));
    el.input.focus();
    if (window.matchMedia('(max-width: 880px)').matches) {
      el.input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  /* ================= 键盘 ================= */
  document.addEventListener('keydown', (e) => {
    if (!el.lightbox.hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); lbStep(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); lbStep(1); }
      return;
    }
    if (!el.settingsSheet.hidden && e.key === 'Escape') {
      e.preventDefault();
      closeSettings();
      return;
    }
    if (!el.progressModal.hidden && e.key === 'Escape') {
      e.preventDefault();
      closeProgress();
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && document.activeElement === el.input) {
      e.preventDefault();
      doParse();
    }
  });

  /* ================= 输入 ================= */
  el.input.addEventListener('input', () => {
    renderChips();
    hideInputError();
  });
  el.input.addEventListener('paste', () => {
    setTimeout(() => { renderChips(); hideInputError(); }, 0);
  });
  el.parseBtn.addEventListener('click', doParse);

  /* ================= 健康检查 ================= */
  (async function health() {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch('/api/health', { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(timer);
      const data = await res.json();
      if (res.ok && data && data.ok) {
        el.healthDot.classList.add('on');
        el.healthText.textContent = '服务正常';
      } else {
        el.healthDot.classList.add('off');
        el.healthText.textContent = '服务未响应';
      }
    } catch (e) {
      el.healthDot.classList.add('off');
      el.healthText.textContent = '服务未响应';
    }
  })();

  /* ================= 启动 ================= */
  bindCards();
  syncSettingsUI();
  renderChips();
  let rzTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(rzTimer);
    rzTimer = setTimeout(markClampedTitles, 160);
  });
})();