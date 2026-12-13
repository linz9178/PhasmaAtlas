// 《探灵手账 · PhasmaAtlas》v2.0 主控模块
// 支持 6 大难度预设、双阶段（证据 → 行为）推理树、动态实战行为排查栏、BPM 倍率折算、原生 WPF 浮窗桥接

import {
  EVIDENCES,
  EVIDENCE_MAP,
  GHOSTS,
  DIFFICULTIES,
  DIFFICULTY_MAP,
  BEHAVIOR_CLUES
} from '../data/ghosts.js';
import { runDeduction } from './deduction.js';
import { buildTreeModel, computeLayout, renderTreeToDom } from './treeRenderer.js';
import { initSmudgeTimer, initBpmTapper } from './tools.js';

const STORAGE_KEY = 'phasma_atlas_prefs_v2';

const state = {
  theme: 'dark',                 // 'dark' | 'parchment'
  difficultyId: 'professional',  // 'amateur' | 'intermediate' | 'professional' | 'nightmare' | 'insanity' | 'zero'
  viewMode: 'evidence',          // 'evidence' | 'speed' | 'sanity' | 'catalog'
  evidenceStates: {},            // id -> 0 | 1 | -1
  activeClues: new Set(),        // Set<clueId>
  behaviorBarOpen: false,        // 噩梦/癫狂/0证自动展开，3证默认折叠可手动开关
  behaviorTab: 'smart',          // 'smart' | 'env' | 'hunt' | 'tell'
  manualExcluded: new Set(),
  expandedGhosts: new Set(),
  branchOverrides: new Map(),
  expandAll: false,
  hideExcluded: false,
  searchQuery: '',
  dossierGhostId: null,
  speedFilter: null,
  bpmHighlightActive: false,
  cam: { x: 24, y: 54, scale: 1 },
  lastBounds: { width: 900, height: 600 },
  host: {
    isNative: Boolean(window.chrome && window.chrome.webview),
    topmost: true,
    compact: false,
    opacity: 0.96,
    hotkey: 'both'
  }
};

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
  btnBehaviorBar: document.getElementById('btnBehaviorBar'),
  clueActiveCount: document.getElementById('clueActiveCount'),
  behaviorBar: document.getElementById('behaviorBar'),
  behaviorTabs: document.getElementById('behaviorTabs'),
  behaviorChips: document.getElementById('behaviorChips'),
  btnClearClues: document.getElementById('btnClearClues'),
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
  btnBpmMult: document.getElementById('btnBpmMult'),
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
    if (p.difficultyId && DIFFICULTY_MAP[p.difficultyId]) {
      state.difficultyId = p.difficultyId;
    }
  } catch { /* ignore */ }
}

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      theme: state.theme,
      difficultyId: state.difficultyId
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
  els.difficultyGroup.innerHTML = DIFFICULTIES.map(d => {
    const text = d.evidenceCap < 3 && d.id !== 'zero' ? `${d.short}·${d.evidenceCap}证` : d.short;
    return `<button class="seg-btn ${state.difficultyId === d.id ? 'active' : ''}" data-diff="${d.id}" title="${d.label}\n${d.desc}">${text}</button>`;
  }).join('');

  els.difficultyGroup.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextId = btn.dataset.diff;
      state.difficultyId = nextId;
      const diff = DIFFICULTY_MAP[nextId];
      // 切换到噩梦(2证)/癫狂(1证)/0证时自动展开实战行为排查栏；切回3证若无已选行为则清爽收起
      if (diff.evidenceCap < 3) {
        state.behaviorBarOpen = true;
      } else if (state.activeClues.size === 0) {
        state.behaviorBarOpen = false;
      }
      state.branchOverrides.clear();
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
    const isRec = deduction.recommendedEvidence?.id === ev.id && deduction.confirmedIds.length > 0;
    const isMimicOrbOnly = stat.isMimicOrbOnly && st === 0;

    const btn = document.createElement('button');
    btn.className = [
      'ev-stamp',
      st === 1 ? 'state-confirmed' : '',
      st === -1 ? 'state-excluded' : '',
      stat.impossible ? 'state-impossible' : '',
      isRec ? 'is-recommended' : '',
      isMimicOrbOnly ? 'is-mimic-orb-only' : ''
    ].filter(Boolean).join(' ');

    const diffHint = deduction.cap === 2 || deduction.cap === 1
      ? `\n（${deduction.diff.short}隐藏了部分证据：右键排除仅淘汰必出该证据或剩余证据不足的灵体）`
      : '';
    const mimicHint = isMimicOrbOnly
      ? `\n★ 当前标准证据槽已满，但仍建议查灵球以确认/排除【拟魂】！`
      : '';

    btn.title = `${ev.name}（${ev.en}）\n${ev.hint}${mimicHint}${diffHint}\n\n左键：未查 → 确认 → 排除\n右键：直接标记/取消排除`;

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
      state.branchOverrides.clear();
      updateAll(true);
    });

    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const cur = state.evidenceStates[ev.id] || 0;
      state.evidenceStates[ev.id] = cur === -1 ? 0 : -1;
      state.branchOverrides.clear();
      updateAll(true);
    });

    frag.appendChild(btn);
  }
  els.evidenceStrip.innerHTML = '';
  els.evidenceStrip.appendChild(frag);

  // 行为排查切换按钮计数
  const clueCnt = state.activeClues.size;
  els.btnBehaviorBar.classList.toggle('active', state.behaviorBarOpen || clueCnt > 0);
  els.clueActiveCount.hidden = clueCnt === 0;
  els.clueActiveCount.textContent = String(clueCnt);

  // 状态计数读数
  const cnt = deduction.possibleGhosts.length;
  els.statusReadout.classList.remove('locked', 'empty');
  if (cnt === 1) {
    els.statusReadout.classList.add('locked');
    els.possibleCount.textContent = `锁定：${deduction.possibleGhosts[0].zh}`;
  } else if (cnt === 0) {
    els.statusReadout.classList.add('empty');
    els.possibleCount.textContent = '0 / 30（冲突）';
  } else {
    els.possibleCount.textContent = `${cnt} / ${GHOSTS.length}`;
  }
}

function renderBehaviorBar(deduction) {
  els.behaviorBar.hidden = !state.behaviorBarOpen;
  els.btnClearClues.hidden = state.activeClues.size === 0;
  if (!state.behaviorBarOpen) return;

  els.behaviorTabs.querySelectorAll('.beh-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.group === state.behaviorTab);
  });

  let list = [];
  if (state.behaviorTab === 'smart') {
    // 当前有效模式：已选中的放最前面 + 其余按区分度排序，只展示对当前候选鬼真正有区分力的测试！
    const activeOnes = BEHAVIOR_CLUES.filter(c => state.activeClues.has(c.id));
    const usefulOnes = BEHAVIOR_CLUES
      .filter(c => !state.activeClues.has(c.id) && deduction.clueStats[c.id].useful)
      .sort((a, b) => deduction.clueStats[b.id].eliminatedIfClicked - deduction.clueStats[a.id].eliminatedIfClicked);
    list = [...activeOnes, ...usefulOnes];
  } else {
    list = BEHAVIOR_CLUES.filter(c => c.group === state.behaviorTab);
  }

  if (list.length === 0) {
    els.behaviorChips.innerHTML = `<span class="beh-empty-hint">${deduction.possibleGhosts.length <= 1 ? '已锁定或无更多可区分行为。' : '当前候选已无更多单一捷径，请结合树状图中的移速/圣木测试排查。'}</span>`;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const clue of list) {
    const st = deduction.clueStats[clue.id];
    const btn = document.createElement('button');
    btn.className = [
      'beh-chip',
      `kind-${clue.kind}`,
      st.active ? 'active' : '',
      (!st.active && !st.useful && state.behaviorTab !== 'smart') ? 'dimmed' : ''
    ].filter(Boolean).join(' ');
    btn.title = `${clue.label}\n${clue.hint}`;

    const deltaTag = st.active
      ? '✓'
      : (st.useful ? `-${st.eliminatedIfClicked}` : '');

    btn.innerHTML = `<span>${clue.short}</span>${deltaTag ? `<span class="beh-delta">${deltaTag}</span>` : ''}`;
    btn.addEventListener('click', () => {
      if (state.activeClues.has(clue.id)) state.activeClues.delete(clue.id);
      else state.activeClues.add(clue.id);
      state.branchOverrides.clear();
      updateAll(true);
    });
    frag.appendChild(btn);
  }
  els.behaviorChips.innerHTML = '';
  els.behaviorChips.appendChild(frag);
}

function renderRecommendBanner(deduction) {
  const cnt = deduction.possibleGhosts.length;
  els.recommendBanner.className = 'recommend-banner';

  if (cnt === 0) {
    els.recommendBanner.hidden = false;
    els.recommendBanner.classList.add('alert');
    els.recommendBanner.innerHTML = `在【<strong>${deduction.diff.short}</strong>】下没有匹配灵体 — 请检查是否误排、切换难度，或按 <strong>R</strong> 重开。`;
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
    els.recommendBanner.innerHTML = `脚步测速高亮中（折算基准 <strong>${state.speedFilter.toFixed(2)} m/s</strong>）：命中 <strong>${hitCount}</strong> 只候选灵体。`;
    return;
  }

  // 残局行为推演阶段提示（噩梦满2证 / 癫狂满1证 / 0证模式）
  if (deduction.stage === 'behavior' && state.viewMode === 'evidence' && !state.searchQuery.trim()) {
    els.recommendBanner.hidden = false;
    const mimicHint = deduction.canCheckMimicOrb ? `（先查鬼房有无<strong>伪灵球</strong>以防拟魂）` : '';
    const topClue = deduction.recommendedClues[0];
    const clueHint = topClue ? `，或实测 <strong>${topClue.clue.label}</strong>（可排 ${topClue.eliminates} 只）` : '';
    els.recommendBanner.innerHTML = `<strong>${deduction.diff.short}（${deduction.diff.badge}）</strong>已切入<strong>残局行为推理树</strong>${mimicHint}${clueHint}。`;
    return;
  }

  if (state.viewMode === 'evidence' && deduction.confirmedIds.length === 0 && !state.searchQuery.trim()) {
    els.recommendBanner.hidden = false;
    const capNote = deduction.cap < 3
      ? `<strong>${deduction.diff.short}</strong>仅给 <strong>${deduction.cap}</strong> 项证据（必出证据已生效），凑齐后自动转行为排查树。`
      : `点击上方<strong>证据印章</strong>或树中分支实时剪枝；点任意鬼魂向右展开<strong>思维导图档案</strong>。`;
    els.recommendBanner.innerHTML = capNote;
    return;
  }

  if (deduction.recommendedEvidence && state.viewMode === 'evidence') {
    const recEv = EVIDENCE_MAP[deduction.recommendedEvidence.id];
    els.recommendBanner.hidden = false;
    els.recommendBanner.innerHTML = `建议优先核验 <strong>${recEv.name}</strong>（可区分当前 ${deduction.recommendedEvidence.total} 只候选中的 ${deduction.recommendedEvidence.count} 只）。`;
    return;
  }

  els.recommendBanner.hidden = true;
}

function openDossier(ghostId, deduction) {
  const g = GHOSTS.find(item => item.id === ghostId);
  if (!g) return;
  state.dossierGhostId = ghostId;

  els.dossierEn.textContent = `${g.en.toUpperCase()}${g.isNew ? ' · NEW ENTITY' : ''}`;
  els.dossierTitle.textContent = g.alias ? `${g.zh}（${g.alias}）` : g.zh;

  const evRows = g.evidences.map(id => {
    const e = EVIDENCE_MAP[id];
    const hit = state.evidenceStates[id] === 1;
    const isForced = g.forcedEvidence === id;
    return `<span class="ev-chip ${hit ? 'hit' : (isForced ? 'forced' : '')}">${e.name}${isForced ? ' · 噩梦/癫狂必出' : ''}</span>`;
  }).join('') + (g.fakeEvidence ? `<span class="ev-chip fake">伪·灵球（0证局也可见）</span>` : '');

  const evalRes = deduction ? deduction.results.get(g.id) : null;
  const ruledNote = evalRes && !evalRes.possible
    ? `<div class="dossier-section" style="border-color:var(--crimson-border);background:var(--crimson-soft);color:var(--crimson);font-size:12px;">当前局已排除：${evalRes.reason}</div>`
    : '';

  els.dossierBody.innerHTML = `
    ${ruledNote}
    <div class="dossier-section">
      <div class="dossier-sec-title">证据组合与必出规则</div>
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
      <div class="dossier-sec-title">噩梦 / 癫狂 / 0 证据破局实测</div>
      <div class="dossier-test-box">${g.limitedEvTip}<br/><br/>${g.quickTest}</div>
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

let latestDeduction = null;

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
    state.branchOverrides.clear();
    updateAll(true);
  },
  onToggleClue(clueId) {
    if (state.activeClues.has(clueId)) state.activeClues.delete(clueId);
    else state.activeClues.add(clueId);
    state.branchOverrides.clear();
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
    openDossier(ghostId, latestDeduction);
  }
};

function updateAll(autoFit = false) {
  const deduction = runDeduction(state);
  latestDeduction = deduction;

  // 若在噩梦/癫狂满槽进入残局行为推演阶段，自动帮玩家打开行为排查栏
  if (deduction.stage === 'behavior' && deduction.cap < 3 && !state.behaviorBarOpen) {
    state.behaviorBarOpen = true;
  }

  renderEvidenceBar(deduction);
  renderBehaviorBar(deduction);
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
    openDossier(state.dossierGhostId, deduction);
  }

  if (autoFit) {
    requestAnimationFrame(() => fitToViewport(false));
  }
}

function resetInvestigation() {
  state.evidenceStates = {};
  state.activeClues.clear();
  state.manualExcluded.clear();
  state.expandedGhosts.clear();
  state.branchOverrides.clear();
  state.searchQuery = '';
  els.searchInput.value = '';
  els.searchBox.classList.remove('has-value');
  closeDossier();
  updateAll(true);
}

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
    if (e.button === 0) postNative({ action: 'drag' });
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

function bootstrap() {
  loadPrefs();
  if (DIFFICULTY_MAP[state.difficultyId]?.evidenceCap < 3) {
    state.behaviorBarOpen = true;
  }
  applyTheme(state.theme);
  renderDifficultyGroup();
  initHostBridge();
  initPanZoom();

  els.btnTheme.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'parchment' : 'dark');
  });

  els.btnBehaviorBar.addEventListener('click', () => {
    state.behaviorBarOpen = !state.behaviorBarOpen;
    updateAll(false);
  });

  els.behaviorTabs.querySelectorAll('.beh-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      state.behaviorTab = btn.dataset.group;
      renderBehaviorBar(latestDeduction);
    });
  });

  els.btnClearClues.addEventListener('click', () => {
    state.activeClues.clear();
    state.branchOverrides.clear();
    updateAll(true);
  });

  // 鼠标滚轮可直接横向滑动行为排查条
  els.behaviorChips.addEventListener('wheel', (e) => {
    if (els.behaviorChips.scrollWidth > els.behaviorChips.clientWidth) {
      e.preventDefault();
      els.behaviorChips.scrollLeft += e.deltaY || e.deltaX;
    }
  }, { passive: false });

  els.viewModeGroup.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      els.viewModeGroup.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.viewMode = btn.dataset.mode;
      state.branchOverrides.clear();
      updateAll(true);
    });
  });

  els.btnHideExcluded.addEventListener('click', () => {
    state.hideExcluded = !state.hideExcluded;
    els.btnHideExcluded.classList.toggle('active', state.hideExcluded);
    updateAll(true);
  });

  els.btnExpandToggle.addEventListener('click', () => {
    state.expandAll = !state.expandAll;
    state.branchOverrides.clear();
    els.btnExpandToggle.classList.toggle('active', state.expandAll);
    els.expandLabel.textContent = state.expandAll ? '收起分支' : '展开全树';
    updateAll(true);
  });

  els.btnZoomIn.addEventListener('click', () => zoomAt(1.16));
  els.btnZoomOut.addEventListener('click', () => zoomAt(0.86));
  els.btnFit.addEventListener('click', () => fitToViewport(true));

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

  els.btnReset.addEventListener('click', resetInvestigation);
  els.btnCloseDossier.addEventListener('click', closeDossier);

  const smudge = initSmudgeTimer({
    btnToggle: els.btnSmudgeToggle,
    btnReset: els.btnSmudgeReset,
    clockEl: els.smudgeClock,
    fillEl: els.smudgeFill
  });

  const bpm = initBpmTapper({
    btnTap: els.btnBpmTap,
    btnMult: els.btnBpmMult,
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

  window.addEventListener('keydown', (e) => {
    if (document.activeElement === els.searchInput) {
      if (e.key === 'Escape') els.searchInput.blur();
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
