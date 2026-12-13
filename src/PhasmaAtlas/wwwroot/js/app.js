// 《探灵手账 · PhasmaAtlas》主控模块：状态管理、画布平移缩放、侧边卷宗、原生 WPF 浮窗桥接

import { EVIDENCES, EVIDENCE_MAP, GHOSTS, DIFFICULTIES } from '../data/ghosts.js';
import { runDeduction } from './deduction.js';
import { buildTreeModel, computeLayout, renderTreeToDom } from './treeRenderer.js';
import { initSmudgeTimer, initBpmTapper } from './tools.js';

const STORAGE_KEY = 'phasma_atlas_prefs_v1';

const state = {
  theme: 'dark',           // 'dark' | 'parchment'
  difficulty: 3,           // 3 | 2 | 1 | 0
  viewMode: 'evidence',    // 'evidence' | 'speed' | 'sanity' | 'catalog'
  evidenceStates: {},      // id -> 0 (未查) | 1 (已确认) | -1 (已排除)
  manualExcluded: new Set(),
  expandedGhosts: new Set(),
  branchOverrides: new Map(),
  expandAll: false,
  hideExcluded: false,
  searchQuery: '',
  dossierGhostId: null,
  speedFilter: null,
  bpmHighlightActive: false,
  // 画布平移与缩放
  cam: { x: 24, y: 54, scale: 1 },
  lastBounds: { width: 900, height: 600 },
  // 宿主窗口状态
  host: {
    isNative: Boolean(window.chrome && window.chrome.webview),
    topmost: true,
    compact: false,
    opacity: 0.96,
    hotkey: 'both'
  }
};

// DOM 引用
const els = {
  html: document.documentElement,
  dragRegion: document.getElementById('dragRegion'),
  difficultyGroup: document.getElementById('difficultyGroup'),
  btnTheme: document.getElementById('btnTheme'),
  themeLabel: document.getElementById('themeLabel'),
  nativeControls: document.getElementById('nativeControls'),
  btnTopmost: document.getElementById('btnTopmost'),
  btnCompact: document.getElementById('btnCompact'),
  btnHotkey: document.getElementById('btnHotkey'),
  hotkeyLabel: document.getElementById('hotkeyLabel'),
  opacitySlider: document.getElementById('opacitySlider'),
  btnMin: document.getElementById('btnMin'),
  btnMax: document.getElementById('btnMax'),
  btnClose: document.getElementById('btnClose'),
  evidenceStrip: document.getElementById('evidenceStrip'),
  statusReadout: document.getElementById('statusReadout'),
  possibleCount: document.getElementById('possibleCount'),
  btnReset: document.getElementById('btnReset'),
  viewModeGroup: document.getElementById('viewModeGroup'),
  searchInput: document.getElementById('searchInput'),
  searchBox: document.querySelector('.search-box'),
  btnSearchClear: document.getElementById('btnSearchClear'),
  btnHideExcluded: document.getElementById('btnHideExcluded'),
  btnExpandToggle: document.getElementById('btnExpandToggle'),
  expandLabel: document.getElementById('expandLabel'),
  btnZoomOut: document.getElementById('btnZoomOut'),
  btnZoomIn: document.getElementById('btnZoomIn'),
  zoomReadout: document.getElementById('zoomReadout'),
  btnFit: document.getElementById('btnFit'),
  recommendBanner: document.getElementById('recommendBanner'),
  treeViewport: document.getElementById('treeViewport'),
  treeWorld: document.getElementById('treeWorld'),
  treeLinks: document.getElementById('treeLinks'),
  treeNodes: document.getElementById('treeNodes'),
  dossierDrawer: document.getElementById('dossierDrawer'),
  dossierEn: document.getElementById('dossierEn'),
  dossierTitle: document.getElementById('dossierTitle'),
  dossierBody: document.getElementById('dossierBody'),
  btnCloseDossier: document.getElementById('btnCloseDossier'),
  btnSmudgeToggle: document.getElementById('btnSmudgeToggle'),
  btnSmudgeReset: document.getElementById('btnSmudgeReset'),
  smudgeClock: document.getElementById('smudgeClock'),
  smudgeFill: document.getElementById('smudgeFill'),
  btnBpmTap: document.getElementById('btnBpmTap'),
  btnBpmClear: document.getElementById('btnBpmClear'),
  bpmReadout: document.getElementById('bpmReadout'),
  btnBpmHighlight: document.getElementById('btnBpmHighlight')
};

function postNative(payload) {
  if (window.chrome && window.chrome.webview) {
    window.chrome.webview.postMessage(payload);
  }
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p.theme === 'dark' || p.theme === 'parchment') state.theme = p.theme;
    if ([0, 1, 2, 3].includes(p.difficulty)) state.difficulty = p.difficulty;
  } catch { /* ignore */ }
}

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      theme: state.theme,
      difficulty: state.difficulty
    }));
  } catch { /* ignore */ }
}

function applyTheme(theme) {
  state.theme = theme;
  els.html.setAttribute('data-theme', theme);
  els.themeLabel.textContent = theme === 'dark' ? '暗室' : '手账';
  postNative({ action: 'setThemeBg', color: theme === 'dark' ? '#14110f' : '#eee4d0' });
  savePrefs();
}

function renderDifficultyGroup() {
  els.difficultyGroup.innerHTML = DIFFICULTIES.map(d => `
    <button class="seg-btn ${state.difficulty === d.id ? 'active' : ''}" data-diff="${d.id}" title="${d.desc}">${d.short}</button>
  `).join('');
  els.difficultyGroup.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.difficulty = Number(btn.dataset.diff);
      savePrefs();
      renderDifficultyGroup();
      updateAll(true);
    });
  });
}

function renderEvidenceBar(deduction) {
  const frag = document.createDocumentFragment();
  for (const ev of EVIDENCES) {
    const st = state.evidenceStates[ev.id] || 0;
    const stat = deduction.evidenceStats[ev.id];
    const isRec = deduction.recommendedNext?.id === ev.id && deduction.confirmedIds.length > 0;

    const btn = document.createElement('button');
    btn.className = [
      'ev-stamp',
      st === 1 ? 'state-confirmed' : '',
      st === -1 ? 'state-excluded' : '',
      stat.impossible ? 'state-impossible' : '',
      isRec ? 'is-recommended' : ''
    ].filter(Boolean).join(' ');
    btn.title = `${ev.name}（${ev.en}）\n${ev.hint}\n\n左键：未查 → 确认 → 排除\n右键：直接标记/取消排除`;

    btn.innerHTML = `
      <span class="ev-icon">${ev.icon}</span>
      <span class="ev-name">${ev.name}</span>
      <span class="ev-count">${stat.count}</span>
      <span class="ev-mark">${st === 1 ? '✓' : '✗'}</span>
    `;

    btn.addEventListener('click', () => {
      const cur = state.evidenceStates[ev.id] || 0;
      const next = cur === 0 ? 1 : (cur === 1 ? -1 : 0);
      state.evidenceStates[ev.id] = next;
      updateAll(true);
    });

    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const cur = state.evidenceStates[ev.id] || 0;
      state.evidenceStates[ev.id] = cur === -1 ? 0 : -1;
      updateAll(true);
    });

    frag.appendChild(btn);
  }
  els.evidenceStrip.innerHTML = '';
  els.evidenceStrip.appendChild(frag);

  // 状态计数读数
  const cnt = deduction.possibleGhosts.length;
  els.statusReadout.classList.remove('locked', 'empty');
  if (cnt === 1) {
    els.statusReadout.classList.add('locked');
    els.possibleCount.textContent = `已锁定：${deduction.possibleGhosts[0].zh}`;
  } else if (cnt === 0) {
    els.statusReadout.classList.add('empty');
    els.possibleCount.textContent = '0 / 30（矛盾）';
  } else {
    els.possibleCount.textContent = `${cnt} / ${GHOSTS.length}`;
  }
}

function renderRecommendBanner(deduction) {
  const cnt = deduction.possibleGhosts.length;
  els.recommendBanner.className = 'recommend-banner';

  if (cnt === 0) {
    els.recommendBanner.hidden = false;
    els.recommendBanner.classList.add('alert');
    els.recommendBanner.innerHTML = `当前证据组合不存在对应鬼魂 — 请检查是否误排、切换难度，或按 <strong>R</strong> 重开一局。`;
    return;
  }

  if (cnt === 1) {
    const g = deduction.possibleGhosts[0];
    els.recommendBanner.hidden = false;
    els.recommendBanner.classList.add('locked');
    els.recommendBanner.innerHTML = `已唯一锁定 <strong>${g.zh}（${g.en}）</strong> — 树状图已自动展开其完整手账与实战验证。`;
    return;
  }

  if (state.bpmHighlightActive && typeof state.speedFilter === 'number') {
    const hitCount = deduction.possibleGhosts.filter(g => deduction.results.get(g.id).speedMatch).length;
    els.recommendBanner.hidden = false;
    els.recommendBanner.innerHTML = `脚步测速高亮中（约 <strong>${state.speedFilter.toFixed(2)} m/s</strong>）：命中 <strong>${hitCount}</strong> 只候选灵体。`;
    return;
  }

  if (state.viewMode === 'evidence' && deduction.confirmedIds.length === 0 && !state.searchQuery.trim()) {
    els.recommendBanner.hidden = false;
    els.recommendBanner.innerHTML = `点击上方<strong>证据印章</strong>或树中分支即可实时剪枝；点击任意鬼魂卡片向右展开<strong>思维导图档案</strong>。`;
    return;
  }

  if (deduction.recommendedNext && state.viewMode === 'evidence') {
    const recEv = EVIDENCE_MAP[deduction.recommendedNext.id];
    els.recommendBanner.hidden = false;
    els.recommendBanner.innerHTML = `建议优先核验 <strong>${recEv.name}</strong>（可区分当前 ${deduction.recommendedNext.total} 只候选中的 ${deduction.recommendedNext.count} 只）。`;
    return;
  }

  els.recommendBanner.hidden = true;
}

function openDossier(ghostId) {
  const g = GHOSTS.find(item => item.id === ghostId);
  if (!g) return;
  state.dossierGhostId = ghostId;

  els.dossierEn.textContent = `${g.en.toUpperCase()}${g.isNew ? ' · NEW ENTITY' : ''}`;
  els.dossierTitle.textContent = g.alias ? `${g.zh}（${g.alias}）` : g.zh;

  const evRows = g.evidences.map(id => {
    const e = EVIDENCE_MAP[id];
    const hit = state.evidenceStates[id] === 1;
    const isForced = g.forcedEvidence === id;
    return `<span class="ev-chip ${hit ? 'hit' : (isForced ? 'forced' : '')}">${e.name}${isForced ? ' · 必出' : ''}</span>`;
  }).join('') + (g.fakeEvidence ? `<span class="ev-chip fake">伪·灵球（恒定可见）</span>` : '');

  els.dossierBody.innerHTML = `
    <div class="dossier-section">
      <div class="dossier-sec-title">证据组合</div>
      <div class="ghost-ev-row" style="margin-bottom:0">${evRows}</div>
    </div>
    <div class="dossier-section">
      <div class="dossier-sec-title">猎杀与移速面板</div>
      <div class="dossier-kv">
        <span class="dossier-k">理智阈值</span><span class="dossier-v">${g.huntSanityLabel}</span>
        <span class="dossier-k">移速范围</span><span class="dossier-v mono">${g.speedLabel}</span>
        <span class="dossier-k">视野加速</span><span class="dossier-v">${g.los}</span>
      </div>
    </div>
    <div class="dossier-section">
      <div class="dossier-sec-title">核心机制与特征</div>
      <ul class="detail-list">${g.traits.map(t => `<li>${t}</li>`).join('')}</ul>
    </div>
    <div class="dossier-section">
      <div class="dossier-sec-title">实战快速验证 / 0 证据测试</div>
      <div class="dossier-test-box">${g.quickTest}</div>
    </div>
  `;

  els.dossierDrawer.classList.add('open');
  els.dossierDrawer.setAttribute('aria-hidden', 'false');
}

function closeDossier() {
  state.dossierGhostId = null;
  els.dossierDrawer.classList.remove('open');
  els.dossierDrawer.setAttribute('aria-hidden', 'true');
}

function applyCamera() {
  const { x, y, scale } = state.cam;
  els.treeWorld.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  els.zoomReadout.textContent = `${Math.round(scale * 100)}%`;
}

function fitToViewport(allowZoomOutFar = false) {
  const vw = els.treeViewport.clientWidth;
  const vh = els.treeViewport.clientHeight;
  const bw = state.lastBounds.width;
  const bh = state.lastBounds.height;
  if (!vw || !vh || !bw || !bh) return;

  const padTop = els.recommendBanner.hidden ? 54 : 84;
  const padRight = state.dossierGhostId ? 350 : 28;
  const availW = Math.max(240, vw - padRight - 28);
  const availH = Math.max(220, vh - padTop - 24);

  const fitW = availW / bw;
  const fitH = availH / bh;
  // 横向优先保证所有展开列（含鬼魂4条手账子分支）完整可见；纵向过长（如30鬼全景树）则保底清晰字号供拖拽浏览
  const targetScale = allowZoomOutFar
    ? Math.max(0.36, Math.min(1.0, Math.min(fitW, fitH)))
    : Math.max(0.56, Math.min(1.0, fitW, Math.max(0.76, fitH)));

  const scaledW = bw * targetScale;
  const scaledH = bh * targetScale;

  state.cam.scale = targetScale;
  state.cam.x = Math.round(20 + Math.max(0, (availW - scaledW) * 0.22));
  state.cam.y = scaledH <= availH
    ? Math.round(padTop + (availH - scaledH) * 0.48)
    : Math.round(padTop);
  applyCamera();
}

function zoomAt(factor, clientX, clientY) {
  const rect = els.treeViewport.getBoundingClientRect();
  const px = (clientX ?? (rect.left + rect.width / 2)) - rect.left;
  const py = (clientY ?? (rect.top + rect.height / 2)) - rect.top;

  const oldScale = state.cam.scale;
  const newScale = Math.max(0.32, Math.min(1.85, oldScale * factor));
  const ratio = newScale / oldScale;

  state.cam.x = px - (px - state.cam.x) * ratio;
  state.cam.y = py - (py - state.cam.y) * ratio;
  state.cam.scale = newScale;
  applyCamera();
}

const treeHandlers = {
  onConfirmEvidence(evId) {
    state.evidenceStates[evId] = 1;
    state.branchOverrides.clear();
    updateAll(true);
  },
  onUnconfirmEvidence(evId) {
    state.evidenceStates[evId] = 0;
    state.branchOverrides.clear();
    updateAll(true);
  },
  onExcludeEvidence(evId) {
    state.evidenceStates[evId] = -1;
    updateAll(true);
  },
  onToggleBranch(branchId, nextExpanded) {
    state.branchOverrides.set(branchId, nextExpanded);
    updateAll(false);
  },
  onToggleGhostBloom(nodeId) {
    if (state.expandedGhosts.has(nodeId)) {
      state.expandedGhosts.delete(nodeId);
    } else {
      state.expandedGhosts.clear();
      state.expandedGhosts.add(nodeId);
    }
    updateAll(true);
  },
  onToggleManualExclude(ghostId) {
    if (state.manualExcluded.has(ghostId)) state.manualExcluded.delete(ghostId);
    else state.manualExcluded.add(ghostId);
    updateAll(false);
  },
  onOpenDossier(ghostId) {
    openDossier(ghostId);
  }
};

function updateAll(autoFit = false) {
  const deduction = runDeduction(state);
  renderEvidenceBar(deduction);
  renderRecommendBanner(deduction);

  const treeModel = buildTreeModel(state, deduction);
  const layout = computeLayout(treeModel);
  state.lastBounds = layout.bounds;

  renderTreeToDom(
    layout,
    state,
    deduction,
    { svgEl: els.treeLinks, nodesEl: els.treeNodes },
    treeHandlers
  );

  if (state.dossierGhostId) {
    openDossier(state.dossierGhostId);
  }

  if (autoFit) {
    requestAnimationFrame(() => fitToViewport(false));
  }
}

function resetInvestigation() {
  state.evidenceStates = {};
  state.manualExcluded.clear();
  state.expandedGhosts.clear();
  state.branchOverrides.clear();
  state.searchQuery = '';
  els.searchInput.value = '';
  els.searchBox.classList.remove('has-value');
  closeDossier();
  updateAll(true);
}

// ================= 画布交互：拖拽平移 + 滚轮缩放 =================
function initPanZoom() {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let originX = 0;
  let originY = 0;

  els.treeViewport.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.t-node-detail, button, input')) return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    originX = state.cam.x;
    originY = state.cam.y;
    els.treeViewport.classList.add('panning');
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    state.cam.x = originX + (e.clientX - startX);
    state.cam.y = originY + (e.clientY - startY);
    applyCamera();
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    els.treeViewport.classList.remove('panning');
  });

  els.treeViewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.11 : 0.9;
    zoomAt(factor, e.clientX, e.clientY);
  }, { passive: false });

  els.treeViewport.addEventListener('dblclick', (e) => {
    if (e.target.closest('.t-node')) return;
    fitToViewport(true);
  });

  window.addEventListener('resize', () => {
    fitToViewport(false);
  });
}

// ================= 原生浮窗桥接 =================
const HOTKEY_CYCLE = [
  { mode: 'both', label: 'F2/Ins' },
  { mode: 'f2', label: '仅 F2' },
  { mode: 'insert', label: '仅 Ins' },
  { mode: 'altg', label: 'Alt+G' },
  { mode: 'off', label: '热键关' }
];

function syncHostUi() {
  if (!state.host.isNative) {
    els.nativeControls.classList.add('hidden-web');
    return;
  }
  els.nativeControls.classList.remove('hidden-web');
  els.btnTopmost.classList.toggle('active', Boolean(state.host.topmost));
  els.btnCompact.classList.toggle('active', Boolean(state.host.compact));
  els.opacitySlider.value = Math.round((state.host.opacity ?? 0.96) * 100);
  const hk = HOTKEY_CYCLE.find(h => h.mode === state.host.hotkey) || HOTKEY_CYCLE[0];
  els.hotkeyLabel.textContent = hk.label;
}

function initHostBridge() {
  syncHostUi();
  if (!state.host.isNative) return;

  window.chrome.webview.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg && msg.type === 'hostState') {
      Object.assign(state.host, msg);
      syncHostUi();
    }
  });

  els.dragRegion.addEventListener('mousedown', (e) => {
    if (e.button === 0) {
      postNative({ action: 'drag' });
    }
  });
  els.dragRegion.addEventListener('dblclick', () => postNative({ action: 'maximize' }));

  els.btnMin.addEventListener('click', () => postNative({ action: 'minimize' }));
  els.btnMax.addEventListener('click', () => postNative({ action: 'maximize' }));
  els.btnClose.addEventListener('click', () => postNative({ action: 'close' }));
  els.btnTopmost.addEventListener('click', () => postNative({ action: 'toggleTopmost' }));
  els.btnCompact.addEventListener('click', () => postNative({ action: 'toggleCompact' }));

  els.opacitySlider.addEventListener('input', () => {
    const val = Number(els.opacitySlider.value) / 100;
    state.host.opacity = val;
    postNative({ action: 'setOpacity', value: val });
  });

  els.btnHotkey.addEventListener('click', () => {
    const idx = HOTKEY_CYCLE.findIndex(h => h.mode === state.host.hotkey);
    const next = HOTKEY_CYCLE[(idx + 1) % HOTKEY_CYCLE.length];
    state.host.hotkey = next.mode;
    postNative({ action: 'setHotkey', mode: next.mode });
    syncHostUi();
  });

  postNative({ action: 'requestHostState' });
}

// ================= 启动与事件绑定 =================
function bootstrap() {
  loadPrefs();
  applyTheme(state.theme);
  renderDifficultyGroup();
  initHostBridge();
  initPanZoom();

  // 主题切换
  els.btnTheme.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'parchment' : 'dark');
  });

  // 树视图模式切换
  els.viewModeGroup.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      els.viewModeGroup.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.viewMode = btn.dataset.mode;
      state.branchOverrides.clear();
      updateAll(true);
    });
  });

  // 仅看候选切换
  els.btnHideExcluded.addEventListener('click', () => {
    state.hideExcluded = !state.hideExcluded;
    els.btnHideExcluded.classList.toggle('active', state.hideExcluded);
    updateAll(true);
  });

  // 展开/折叠全树
  els.btnExpandToggle.addEventListener('click', () => {
    state.expandAll = !state.expandAll;
    state.branchOverrides.clear();
    els.btnExpandToggle.classList.toggle('active', state.expandAll);
    els.expandLabel.textContent = state.expandAll ? '收起分支' : '展开全树';
    updateAll(true);
  });

  // 缩放与适配
  els.btnZoomIn.addEventListener('click', () => zoomAt(1.16));
  els.btnZoomOut.addEventListener('click', () => zoomAt(0.86));
  els.btnFit.addEventListener('click', () => fitToViewport(true));

  // 搜索框
  els.searchInput.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    els.searchBox.classList.toggle('has-value', Boolean(state.searchQuery));
    updateAll(true);
  });
  els.btnSearchClear.addEventListener('click', () => {
    state.searchQuery = '';
    els.searchInput.value = '';
    els.searchBox.classList.remove('has-value');
    updateAll(true);
  });

  // 重置与侧栏关闭
  els.btnReset.addEventListener('click', resetInvestigation);
  els.btnCloseDossier.addEventListener('click', closeDossier);

  // 底部外勤仪表：圣木计时 & 脚步测速
  const smudge = initSmudgeTimer({
    btnToggle: els.btnSmudgeToggle,
    btnReset: els.btnSmudgeReset,
    clockEl: els.smudgeClock,
    fillEl: els.smudgeFill
  });

  const bpm = initBpmTapper({
    btnTap: els.btnBpmTap,
    btnClear: els.btnBpmClear,
    readoutEl: els.bpmReadout,
    btnHighlight: els.btnBpmHighlight,
    onSpeedChange: (speed) => {
      state.speedFilter = speed;
      if (speed === null) {
        state.bpmHighlightActive = false;
        els.btnBpmHighlight.classList.remove('active');
      }
      if (state.bpmHighlightActive) updateAll(false);
    }
  });

  els.btnBpmHighlight.addEventListener('click', () => {
    if (state.speedFilter === null) return;
    state.bpmHighlightActive = !state.bpmHighlightActive;
    els.btnBpmHighlight.classList.toggle('active', state.bpmHighlightActive);
    updateAll(false);
  });

  // 窗口内快捷键
  window.addEventListener('keydown', (e) => {
    if (document.activeElement === els.searchInput) {
      if (e.key === 'Escape') {
        els.searchInput.blur();
      }
      return;
    }
    if (e.key === 'r' || e.key === 'R') {
      resetInvestigation();
    } else if (e.key === 'f' || e.key === 'F') {
      fitToViewport(true);
    } else if (e.key === 'F6') {
      e.preventDefault();
      smudge.toggle();
    } else if (e.code === 'Space') {
      e.preventDefault();
      bpm.tap();
    } else if (e.key === 'Escape') {
      closeDossier();
    }
  });

  updateAll(true);
}

bootstrap();
