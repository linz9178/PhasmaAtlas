// 《探灵手账 · PhasmaAtlas》交互式思维导图 / 推理树状图布局与渲染引擎
// 纯原生 SVG 贝塞尔连线 + 精算无重叠子树布局 + 平滑拖拽与滚轮缩放

import { EVIDENCES, EVIDENCE_MAP, GHOSTS, SPEED_BANDS, SANITY_BANDS, DIFFICULTIES } from '../data/ghosts.js';

const GAP_X = 64;
const GAP_Y_LEAF = 12;
const GAP_Y_BRANCH = 20;

const NODE_SIZES = {
  root: { w: 222, h: 98 },
  spine: { w: 164, h: 56 },
  branch: { w: 228, h: 56 },
  ghost: { w: 266, h: 122 },
  empty: { w: 280, h: 92 },
  detail: { w: 326, h: 78 }
};

function estimateDetailHeight(linesCount, charCount) {
  const estLines = Math.max(linesCount, Math.ceil(charCount / 24));
  return Math.max(60, 34 + estLines * 18);
}

function makeGhostDetailChildren(ghost, state) {
  const confirmed = state.evidenceStates;
  const evText = ghost.evidences.map(id => {
    const name = EVIDENCE_MAP[id].name;
    if (ghost.forcedEvidence === id) return `${name}（必出）`;
    return name;
  }).join(' · ') + (ghost.fakeEvidence ? ` + ${EVIDENCE_MAP[ghost.fakeEvidence].name}（恒定伪证）` : '');

  const traitsTextLen = ghost.traits.reduce((acc, t) => acc + t.length, 0);

  return [
    {
      id: `${ghost.id}::ev`,
      type: 'detail',
      kind: 'ev',
      kicker: '证据档案',
      text: evText,
      w: NODE_SIZES.detail.w,
      h: estimateDetailHeight(2, evText.length),
      edgeKind: 'detail',
      children: []
    },
    {
      id: `${ghost.id}::stats`,
      type: 'detail',
      kind: 'stats',
      kicker: '猎杀理智线 · 移速特性',
      text: `理智线：${ghost.huntSanityLabel}\n移速：${ghost.speedLabel}（${ghost.los}）`,
      w: NODE_SIZES.detail.w,
      h: estimateDetailHeight(3, ghost.huntSanityLabel.length + ghost.speedLabel.length + ghost.los.length + 14),
      edgeKind: 'detail',
      children: []
    },
    {
      id: `${ghost.id}::traits`,
      type: 'detail',
      kind: 'traits',
      kicker: '核心能力与弱点',
      list: ghost.traits,
      w: NODE_SIZES.detail.w,
      h: Math.max(82, 36 + ghost.traits.reduce((s, t) => s + Math.ceil(t.length / 22) * 18 + 6, 0)),
      edgeKind: 'detail',
      children: []
    },
    {
      id: `${ghost.id}::test`,
      type: 'detail',
      kind: 'test',
      kicker: '实战快速验证',
      text: ghost.quickTest,
      w: NODE_SIZES.detail.w,
      h: estimateDetailHeight(2, ghost.quickTest.length),
      edgeKind: 'detail',
      children: []
    }
  ];
}

function makeGhostNode(ghost, state, deduction, edgeKind = 'default', edgeLabel = '', autoBloom = false, branchKey = 'root') {
  const evalRes = deduction.results.get(ghost.id);
  const nodeId = `ghost::${branchKey}::${ghost.id}`;
  const bloomed = autoBloom || state.expandedGhosts.has(nodeId);
  const children = bloomed ? makeGhostDetailChildren(ghost, state) : [];

  return {
    id: nodeId,
    ghostId: ghost.id,
    type: 'ghost',
    ghost,
    evalRes,
    bloomed,
    edgeKind: evalRes.possible ? edgeKind : 'faded',
    edgeLabel: evalRes.possible ? edgeLabel : '',
    w: NODE_SIZES.ghost.w,
    h: NODE_SIZES.ghost.h,
    children
  };
}

function filterBySearch(ghosts, query) {
  if (!query) return ghosts;
  const q = query.trim().toLowerCase();
  if (!q) return ghosts;
  return ghosts.filter(g => {
    const haystack = [
      g.zh, g.alias, g.en, g.summary, g.quickTest,
      g.huntSanityLabel, g.speedLabel, g.los,
      ...g.traits,
      ...g.evidences.map(id => EVIDENCE_MAP[id].name)
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });
}

/**
 * 构建当前视图的完整树状数据结构
 */
export function buildTreeModel(state, deduction) {
  const diffObj = DIFFICULTIES.find(d => d.id === state.difficulty) || DIFFICULTIES[0];
  const hasSearch = Boolean(state.searchQuery && state.searchQuery.trim());

  const root = {
    id: 'root',
    type: 'root',
    kicker: `CASE · ${diffObj.short}`,
    title: '当前探灵推理树',
    possibleCount: deduction.possibleGhosts.length,
    totalCount: GHOSTS.length,
    confirmedCount: deduction.confirmedIds.length,
    excludedCount: deduction.excludedIds.length + state.manualExcluded.size,
    w: NODE_SIZES.root.w,
    h: NODE_SIZES.root.h,
    children: []
  };

  // 搜索模式下：直接列出命中的鬼魂并分组
  const poolBase = state.hideExcluded ? deduction.possibleGhosts : GHOSTS;
  const searchFiltered = filterBySearch(poolBase, state.searchQuery);

  if (hasSearch) {
    root.title = `检索：“${state.searchQuery.trim()}”`;
    if (searchFiltered.length === 0) {
      root.children.push({
        id: 'empty-search',
        type: 'empty',
        title: '未找到匹配灵体',
        sub: '试试搜索鬼名（如“雾影”、“Deogen”）或关键词（如“踩盐”、“白气”、“6指”）',
        edgeKind: 'faded',
        w: NODE_SIZES.empty.w,
        h: NODE_SIZES.empty.h,
        children: []
      });
      return root;
    }
    const autoBloom = searchFiltered.length === 1;
    root.children = searchFiltered.map(g => makeGhostNode(g, state, deduction, 'active', '', autoBloom));
    return root;
  }

  // ========= 视图 1：智能证据推理树 =========
  if (state.viewMode === 'evidence') {
    // 1. 先串起已确认的主干证据链
    let attachTarget = root;
    for (const evId of deduction.confirmedIds) {
      const ev = EVIDENCE_MAP[evId];
      const spineNode = {
        id: `spine::${evId}`,
        type: 'spine',
        evidenceId: evId,
        ev,
        edgeKind: 'spine',
        w: NODE_SIZES.spine.w,
        h: NODE_SIZES.spine.h,
        children: []
      };
      attachTarget.children.push(spineNode);
      attachTarget = spineNode;
    }

    const candidates = deduction.possibleGhosts;

    // 2. 零存活：矛盾提示
    if (candidates.length === 0) {
      attachTarget.children.push({
        id: 'empty-contradiction',
        type: 'empty',
        title: '无匹配灵体',
        sub: '当前证据组合与所选难度冲突，请检查是否误排除、漏切难度，或存在拟魂伪灵球。',
        edgeKind: 'mimic',
        w: NODE_SIZES.empty.w,
        h: NODE_SIZES.empty.h,
        children: []
      });
      return root;
    }

    // 3. 唯一锁定：直接挂胜利灵体并自动展开 4 条手账子分支！
    if (candidates.length === 1) {
      const winner = candidates[0];
      attachTarget.children.push(
        makeGhostNode(winner, state, deduction, 'spine', '已锁定', true)
      );
      return root;
    }

    // 4. 0 证据模式：按移速特征直接分叉（因为没有标准证据可查）
    if (state.difficulty === 0 && deduction.confirmedIds.length === 0) {
      buildBandBranches(attachTarget, candidates, state, deduction, 'speed');
      return root;
    }

    // 5. 计算剩余有区分度的未选证据分支
    const unpickedEvs = EVIDENCES.filter(e => (state.evidenceStates[e.id] || 0) === 0);
    const activeBranches = [];

    for (const ev of unpickedEvs) {
      const matched = candidates.filter(g => {
        const vis = g.id === 'mimic' ? [...g.evidences, 'orbs'] : g.evidences;
        return vis.includes(ev.id);
      });
      if (matched.length > 0) {
        activeBranches.push({ ev, matched });
      }
    }

    // 如果所有剩余候选都无法再被任何单一证据区分（如噩梦满2证据或癫狂满1证据），直接挂候选灵体！
    const realSlotsFull = deduction.confirmedIds.length >= state.difficulty && state.difficulty > 0;
    const onlyMimicCanAddMore = realSlotsFull && !candidates.some(g => g.id === 'mimic');

    if (activeBranches.length === 0 || onlyMimicCanAddMore) {
      attachTarget.children = candidates.map(g =>
        makeGhostNode(g, state, deduction, 'active', '', candidates.length <= 2)
      );
      return root;
    }

    // 按区分度排序：已选证据 >= 1 时按命中数降序，0 证据时保持标准 7 证据顺序
    if (deduction.confirmedIds.length > 0) {
      activeBranches.sort((a, b) => b.matched.length - a.matched.length);
    }

    // 智能自动展开策略：
    // - 剩余候选 <= 6 只（如已查出 2 项证据）或手动点了“展开全树”：全部自动展开，树形大小刚刚好 100% 清晰可见
    // - 剩余候选 7~14 只（如已查出 1 项证据）：自动展开最推荐的那条分支，其余分支带鬼名预览折叠，避免 30 张卡片堆成超高长条
    // - 0 项证据：7 条证据分支带预览折叠，点任意分支立即确认，点 + 立即展开
    const expandAllSmart = candidates.length <= 6 || state.expandAll;
    const autoOpenRecOnly = !expandAllSmart && deduction.confirmedIds.length > 0;

    for (const { ev, matched } of activeBranches) {
      const branchId = `evbranch::${ev.id}`;
      const isRec = deduction.recommendedNext?.id === ev.id;
      const defaultOpen = expandAllSmart || (autoOpenRecOnly && isRec);
      const isExpanded = state.branchOverrides.has(branchId)
        ? state.branchOverrides.get(branchId)
        : defaultOpen;

      const previewNames = matched.slice(0, 6).map(g => g.zh).join(' · ') + (matched.length > 6 ? ' …' : '');

      const branchNode = {
        id: branchId,
        type: 'branch',
        branchKind: 'evidence',
        evidenceId: ev.id,
        icon: ev.icon,
        title: `若查出：${ev.name}`,
        sub: isRec ? '推荐核验 · 左键确认' : '左键确认 · 右键排除',
        preview: !isExpanded ? previewNames : '',
        count: matched.length,
        tone: isRec ? 'accent' : 'neutral',
        isRecommended: isRec,
        expanded: isExpanded,
        edgeKind: isRec ? 'active' : 'default',
        w: NODE_SIZES.branch.w + 34,
        h: !isExpanded ? 70 : NODE_SIZES.branch.h,
        children: []
      };

      if (isExpanded) {
        branchNode.children = matched.map(g => {
          const isFakeOrbBranch = g.id === 'mimic' && ev.id === 'orbs';
          return makeGhostNode(
            g,
            state,
            deduction,
            isFakeOrbBranch ? 'mimic' : 'default',
            isFakeOrbBranch ? '伪灵球' : '',
            false,
            branchId
          );
        });
      }

      attachTarget.children.push(branchNode);
    }

    return root;
  }

  // ========= 视图 2：移速分类树（30鬼无重复全景） =========
  if (state.viewMode === 'speed') {
    root.title = '按猎杀移速分类';
    buildBandBranches(root, poolBase, state, deduction, 'speed');
    return root;
  }

  // ========= 视图 3：猎杀理智线树（30鬼无重复全景） =========
  if (state.viewMode === 'sanity') {
    root.title = '按猎杀理智线分类';
    buildBandBranches(root, poolBase, state, deduction, 'sanity');
    return root;
  }

  // ========= 视图 4：全图鉴总览树 =========
  root.title = '30 灵体完整图鉴';
  const groups = [
    { id: 'cat::classic', label: '经典 24 灵体', sub: '基础图鉴全阵容', tone: 'neutral', list: poolBase.filter(g => !g.isNew) },
    { id: 'cat::new6', label: '新版新增 6 灵体', sub: '加鲁 / 黛扬 / 奥班博 / 科莫斯 / 阿斯旺 / 代尔德加斯特', tone: 'accent', list: poolBase.filter(g => g.isNew) }
  ];
  for (const grp of groups) {
    if (grp.list.length === 0) continue;
    const isExpanded = state.branchOverrides.has(grp.id) ? state.branchOverrides.get(grp.id) : true;
    const possibleInGrp = grp.list.filter(g => deduction.results.get(g.id).possible).length;
    const branchNode = {
      id: grp.id,
      type: 'branch',
      branchKind: 'group',
      title: grp.label,
      sub: grp.sub,
      count: `${possibleInGrp}/${grp.list.length}`,
      tone: grp.tone,
      expanded: isExpanded,
      edgeKind: possibleInGrp > 0 ? 'active' : 'faded',
      w: NODE_SIZES.branch.w,
      h: NODE_SIZES.branch.h,
      children: isExpanded
        ? grp.list.map(g => makeGhostNode(g, state, deduction, 'default', '', false))
        : []
    };
    root.children.push(branchNode);
  }
  return root;
}

function buildBandBranches(parentNode, ghostList, state, deduction, mode) {
  const bands = mode === 'speed' ? Object.values(SPEED_BANDS) : Object.values(SANITY_BANDS);
  const key = mode === 'speed' ? 'speedBand' : 'sanityBand';

  for (const band of bands) {
    const list = ghostList.filter(g => g[key] === band.id);
    if (list.length === 0) continue;
    const branchId = `${mode}::${band.id}`;
    const isExpanded = state.branchOverrides.has(branchId) ? state.branchOverrides.get(branchId) : true;
    const aliveCnt = list.filter(g => deduction.results.get(g.id).possible).length;

    const branchNode = {
      id: branchId,
      type: 'branch',
      branchKind: 'group',
      title: band.label,
      sub: band.sub,
      count: state.hideExcluded ? `${list.length}` : `${aliveCnt}/${list.length}`,
      tone: band.tone,
      expanded: isExpanded,
      edgeKind: aliveCnt > 0 ? 'default' : 'faded',
      w: NODE_SIZES.branch.w + 14,
      h: NODE_SIZES.branch.h,
      children: isExpanded
        ? list.map(g => makeGhostNode(g, state, deduction, 'default', '', false))
        : []
    };
    parentNode.children.push(branchNode);
  }
}

/**
 * 递归计算无重叠横排思维导图坐标
 */
export function computeLayout(root) {
  function measure(node) {
    if (!node.children || node.children.length === 0) {
      node._subH = node.h;
      return node._subH;
    }
    const gap = node.children[0].type === 'branch' ? GAP_Y_BRANCH : GAP_Y_LEAF;
    let total = 0;
    for (let i = 0; i < node.children.length; i++) {
      total += measure(node.children[i]);
      if (i > 0) total += gap;
    }
    node._subH = Math.max(node.h, total);
    return node._subH;
  }

  const allNodes = [];
  const allEdges = [];

  function place(node, x, yTop) {
    node.x = x;
    node.y = yTop + (node._subH - node.h) / 2;
    allNodes.push(node);

    if (!node.children || node.children.length === 0) return;
    const gap = node.children[0].type === 'branch' ? GAP_Y_BRANCH : GAP_Y_LEAF;
    let totalChildrenH = 0;
    for (let i = 0; i < node.children.length; i++) {
      totalChildrenH += node.children[i]._subH;
      if (i > 0) totalChildrenH += gap;
    }

    let curY = yTop + (node._subH - totalChildrenH) / 2;
    const childX = x + node.w + GAP_X;

    for (const child of node.children) {
      place(child, childX, curY);
      allEdges.push({
        from: node,
        to: child,
        kind: child.edgeKind || 'default',
        label: child.edgeLabel || ''
      });
      curY += child._subH + gap;
    }
  }

  measure(root);
  place(root, 36, 36);

  let maxX = 0;
  let maxY = 0;
  for (const n of allNodes) {
    if (n.x + n.w > maxX) maxX = n.x + n.w;
    if (n.y + n.h > maxY) maxY = n.y + n.h;
  }

  return {
    nodes: allNodes,
    edges: allEdges,
    bounds: { width: maxX + 56, height: maxY + 56 }
  };
}

/**
 * 将树节点与 SVG 贝塞尔连线渲染到 DOM
 */
export function renderTreeToDom(layout, state, deduction, containers, handlers) {
  const { svgEl, nodesEl } = containers;
  const { nodes, edges, bounds } = layout;

  svgEl.setAttribute('width', bounds.width);
  svgEl.setAttribute('height', bounds.height);
  svgEl.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);

  // 1. 绘制平滑手绘感 SVG 三次贝塞尔曲线与节点铆点
  const svgParts = [];
  for (const edge of edges) {
    const x1 = edge.from.x + edge.from.w;
    const y1 = edge.from.y + edge.from.h / 2;
    const x2 = edge.to.x;
    const y2 = edge.to.y + edge.to.h / 2;
    const dx = Math.max(24, (x2 - x1) * 0.54);
    const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

    svgParts.push(`<path class="tree-path ${edge.kind}" d="${d}" />`);
    svgParts.push(`<circle class="tree-dot ${edge.kind}" cx="${x2}" cy="${y2}" r="2.7" />`);

    if (edge.label) {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const pillW = edge.label.length * 11 + 12;
      const pillH = 16;
      const kindCls = edge.kind === 'spine' ? 'spine' : '';
      svgParts.push(`<rect class="tree-edge-label-bg ${kindCls}" x="${mx - pillW / 2}" y="${my - pillH / 2}" width="${pillW}" height="${pillH}" rx="2" />`);
      svgParts.push(`<text class="tree-edge-label ${kindCls}" x="${mx}" y="${my + 3.5}" text-anchor="middle">${escapeHtml(edge.label)}</text>`);
    }
  }
  svgEl.innerHTML = svgParts.join('');

  // 2. 渲染 DOM 节点卡片
  const frag = document.createDocumentFragment();

  for (const node of nodes) {
    const el = document.createElement('div');
    el.style.left = `${node.x}px`;
    el.style.top = `${node.y}px`;
    el.style.width = `${node.w}px`;
    el.style.minHeight = `${node.h}px`;

    if (node.type === 'root') {
      el.className = 't-node t-node-root';
      const lockedCls = node.possibleCount === 1 ? 'sage' : (node.possibleCount === 0 ? 'crimson' : '');
      el.innerHTML = `
        <div class="root-kicker">${escapeHtml(node.kicker)}</div>
        <div class="root-title">${escapeHtml(node.title)}</div>
        <div class="root-meta">
          <span class="root-pill ${lockedCls}">候选 ${node.possibleCount}/${node.totalCount}</span>
          <span class="root-pill">已确认 ${node.confirmedCount}</span>
          ${node.excludedCount > 0 ? `<span class="root-pill crimson">已排 ${node.excludedCount}</span>` : ''}
        </div>
      `;
    } else if (node.type === 'spine') {
      el.className = 't-node t-node-spine';
      el.title = '左键点击可取消确认此证据';
      el.innerHTML = `
        <div class="spine-row">
          <span class="spine-icon">${node.ev.icon}</span>
          <span class="spine-title">${escapeHtml(node.ev.name)}</span>
        </div>
        <div class="spine-sub">✓ 已确认证据（点击取消）</div>
      `;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        handlers.onUnconfirmEvidence(node.evidenceId);
      });
    } else if (node.type === 'branch') {
      el.className = `t-node t-node-branch tone-${node.tone || 'neutral'} ${node.isRecommended ? 'is-recommended' : ''}`;
      el.innerHTML = `
        <div class="branch-main">
          ${node.icon ? `<span class="branch-icon">${node.icon}</span>` : ''}
          <div class="branch-texts">
            <div class="branch-title">${escapeHtml(node.title)}</div>
            <div class="branch-sub">${escapeHtml(node.sub)}</div>
            ${node.preview ? `<div class="branch-preview">${escapeHtml(node.preview)}</div>` : ''}
          </div>
        </div>
        <div class="branch-right">
          <span class="branch-count">${escapeHtml(String(node.count))}</span>
          <button class="branch-toggle" title="${node.expanded ? '折叠分支' : '展开分支'}">${node.expanded ? '−' : '+'}</button>
        </div>
      `;
      const toggleBtn = el.querySelector('.branch-toggle');
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handlers.onToggleBranch(node.id, !node.expanded);
      });

      if (node.branchKind === 'evidence') {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          handlers.onConfirmEvidence(node.evidenceId);
        });
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          handlers.onExcludeEvidence(node.evidenceId);
        });
      } else {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          handlers.onToggleBranch(node.id, !node.expanded);
        });
      }
    } else if (node.type === 'ghost') {
      const g = node.ghost;
      const isWinner = deduction.possibleGhosts.length === 1 && node.evalRes.possible;
      const speedHit = state.bpmHighlightActive && typeof state.speedFilter === 'number' && node.evalRes.speedMatch && node.evalRes.possible;
      el.className = [
        't-node t-node-ghost',
        node.bloomed ? 'selected' : '',
        isWinner ? 'locked-winner' : '',
        !node.evalRes.possible ? 'ruled-out' : '',
        speedHit ? 'speed-hit' : ''
      ].filter(Boolean).join(' ');

      const evChips = g.evidences.map(evId => {
        const hit = state.evidenceStates[evId] === 1;
        const isForced = g.forcedEvidence === evId;
        const cls = hit ? 'hit' : (isForced ? 'forced' : '');
        const suffix = isForced ? '·必' : '';
        return `<span class="ev-chip ${cls}">${escapeHtml(EVIDENCE_MAP[evId].short)}${suffix}</span>`;
      }).join('') + (g.fakeEvidence ? `<span class="ev-chip fake ${state.evidenceStates[g.fakeEvidence] === 1 ? 'hit' : ''}">伪·灵球</span>` : '');

      const isEarlyHunt = g.sanityBand === 'early';
      const manualStruck = state.manualExcluded.has(g.id);

      const compactSanity = g.huntSanityLabel
        .replace(/（.*?）/g, '')
        .split('/')[0]
        .trim();
      const compactSpeed = g.speedLabel.replace(/（.*?）/g, '').trim();

      el.innerHTML = `
        <div class="ghost-top">
          <div class="ghost-names">
            <span class="ghost-zh">${escapeHtml(g.zh)}</span>
            <span class="ghost-en">${escapeHtml(g.en)}</span>
          </div>
          <div class="ghost-actions">
            ${g.isNew ? '<span class="mini-stamp new">新鬼</span>' : ''}
            ${g.id === 'mimic' ? '<span class="mini-stamp mimic">伪证</span>' : ''}
            <button class="ghost-mini-btn btn-dossier" title="在右侧展开完整卷宗">卷宗</button>
            <button class="ghost-mini-btn strike btn-strike" title="${manualStruck ? '恢复候选' : '手动排除此鬼（右键也可）'}">${manualStruck ? '复' : '×'}</button>
          </div>
        </div>
        <div class="ghost-ev-row">${evChips}</div>
        <div class="ghost-stats mono">
          <span class="${isEarlyHunt ? 'ghost-stat-danger' : ''}">理智 ${escapeHtml(compactSanity)}</span>
          <span>·</span>
          <span>${escapeHtml(compactSpeed)}</span>
        </div>
        <div class="ghost-summary">${escapeHtml(g.summary)}</div>
      `;

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        handlers.onToggleGhostBloom(node.id);
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        handlers.onToggleManualExclude(g.id);
      });
      el.querySelector('.btn-dossier').addEventListener('click', (e) => {
        e.stopPropagation();
        handlers.onOpenDossier(g.id);
      });
      el.querySelector('.btn-strike').addEventListener('click', (e) => {
        e.stopPropagation();
        handlers.onToggleManualExclude(g.id);
      });
    } else if (node.type === 'detail') {
      el.className = `t-node t-node-detail kind-${node.kind}`;
      if (node.list) {
        el.innerHTML = `
          <div class="detail-kicker">${escapeHtml(node.kicker)}</div>
          <ul class="detail-list">${node.list.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
        `;
      } else {
        el.innerHTML = `
          <div class="detail-kicker">${escapeHtml(node.kicker)}</div>
          <div class="detail-text">${escapeHtml(node.text).replace(/\n/g, '<br/>')}</div>
        `;
      }
      el.addEventListener('mousedown', (e) => e.stopPropagation());
    } else if (node.type === 'empty') {
      el.className = 't-node t-node-root';
      el.style.borderLeftColor = 'var(--crimson)';
      el.innerHTML = `
        <div class="root-kicker" style="color:var(--crimson)">NOTICE</div>
        <div class="root-title">${escapeHtml(node.title)}</div>
        <div class="detail-text" style="color:var(--ink-secondary)">${escapeHtml(node.sub)}</div>
      `;
    }

    frag.appendChild(el);
  }

  nodesEl.innerHTML = '';
  nodesEl.appendChild(frag);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
