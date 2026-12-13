// 《探灵手账 · PhasmaAtlas》v2.0 交互式双阶段思维导图 / 推理树状图引擎
// 核心突破：证据未满时走【证据分叉树】，噩梦/癫狂/0证证据满槽后自动无缝转入【残局行为排查树】！

import {
  EVIDENCES,
  EVIDENCE_MAP,
  GHOSTS,
  SPEED_BANDS,
  SANITY_BANDS,
  BEHAVIOR_CLUE_MAP
} from '../data/ghosts.js';

const GAP_X = 62;
const GAP_Y_LEAF = 12;
const GAP_Y_BRANCH = 18;

const NODE_SIZES = {
  root: { w: 238, h: 112 },
  spine: { w: 162, h: 56 },
  clueSpine: { w: 168, h: 54 },
  branch: { w: 256, h: 58 },
  ghost: { w: 270, h: 124 },
  empty: { w: 290, h: 98 },
  detail: { w: 332, h: 78 }
};

const BEHAVIOR_GROUPS = [
  {
    id: 'speed',
    label: '移速与脚步测速辨鬼',
    sub: '用底部 BPM 点拍或观察视野加速/变速规律',
    tone: 'danger'
  },
  {
    id: 'env',
    label: '环境与道具实测（盐/闸/灯/火）',
    sub: '盐堆、电闸开关、三蜡烛与换房测试',
    tone: 'accent'
  },
  {
    id: 'visual',
    label: '猎杀视觉、听觉与目标行为',
    sub: '闪烁频率、变身、拍照隐身、轻脚步、聋盲特征',
    tone: 'neutral'
  },
  {
    id: 'smudge',
    label: '圣木封猎与冷却计时测试',
    sub: '底部开启圣木计时：60s 恶魔 / 90s 常规 / 180s 魂灵',
    tone: 'safe'
  }
];

function estimateDetailHeight(linesCount, charCount) {
  const estLines = Math.max(linesCount, Math.ceil(charCount / 24));
  return Math.max(60, 34 + estLines * 18);
}

function makeGhostDetailChildren(ghost, state, deduction) {
  const evText = ghost.evidences.map(id => {
    const name = EVIDENCE_MAP[id].name;
    if (ghost.forcedEvidence === id) return `${name}（噩梦/癫狂必出）`;
    return name;
  }).join(' · ') + (ghost.fakeEvidence ? ` + ${EVIDENCE_MAP[ghost.fakeEvidence].name}（恒定伪证）` : '');

  const limitedNote = deduction.cap < 3
    ? `【${deduction.diff.short}破局要点】${ghost.limitedEvTip}`
    : ghost.quickTest;

  return [
    {
      id: `${ghost.id}::ev`,
      type: 'detail',
      kind: 'ev',
      kicker: deduction.cap < 3 ? '证据与必出规则' : '证据档案',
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
      kicker: deduction.cap < 3 ? '限证 / 0证定鬼实测' : '实战快速验证',
      text: limitedNote,
      w: NODE_SIZES.detail.w,
      h: estimateDetailHeight(2, limitedNote.length),
      edgeKind: 'detail',
      children: []
    }
  ];
}

function makeGhostNode(ghost, state, deduction, edgeKind = 'default', edgeLabel = '', autoBloom = false, branchKey = 'root') {
  const evalRes = deduction.results.get(ghost.id);
  const nodeId = `ghost::${branchKey}::${ghost.id}`;
  const bloomed = autoBloom || state.expandedGhosts.has(nodeId);
  const children = bloomed ? makeGhostDetailChildren(ghost, state, deduction) : [];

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
      g.zh, g.alias, g.en, g.summary, g.quickTest, g.limitedEvTip,
      g.huntSanityLabel, g.speedLabel, g.los,
      ...g.traits,
      ...g.evidences.map(id => EVIDENCE_MAP[id].name)
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });
}

/**
 * 构建主推理树（支持证据阶段 → 残局行为排查阶段自动切换）
 */
export function buildTreeModel(state, deduction) {
  const diff = deduction.diff;
  const hasSearch = Boolean(state.searchQuery && state.searchQuery.trim());

  const stageTag = deduction.stage === 'behavior'
    ? '残局行为排查'
    : (deduction.stage === 'locked' ? '唯一锁定' : `${diff.short} · ${diff.badge}`);

  const root = {
    id: 'root',
    type: 'root',
    kicker: `CASE · ${diff.label}`,
    title: '当前探灵推理树',
    diffMeta: `准备 ${diff.setupTime} · 宽限 ${diff.gracePeriod} · 初始理智 ${diff.startSanity}`,
    stageTag,
    possibleCount: deduction.possibleGhosts.length,
    totalCount: GHOSTS.length,
    confirmedCount: deduction.confirmedIds.length,
    clueCount: state.activeClues.size,
    excludedCount: deduction.excludedIds.length + state.manualExcluded.size,
    w: NODE_SIZES.root.w,
    h: NODE_SIZES.root.h,
    children: []
  };

  const poolBase = state.hideExcluded ? deduction.possibleGhosts : GHOSTS;
  const searchFiltered = filterBySearch(poolBase, state.searchQuery);

  if (hasSearch) {
    root.title = `检索：“${state.searchQuery.trim()}”`;
    if (searchFiltered.length === 0) {
      root.children.push({
        id: 'empty-search',
        type: 'empty',
        title: '未找到匹配灵体',
        sub: '试试搜索鬼名（如“雾影”、“Deogen”、“加鲁”）或机制词（如“踩盐”、“白气”、“6指”、“必出”）',
        edgeKind: 'faded',
        w: NODE_SIZES.empty.w,
        h: NODE_SIZES.empty.h,
        children: []
      });
      return root;
    }
    const autoBloom = searchFiltered.length === 1;
    root.children = searchFiltered.map(g => makeGhostNode(g, state, deduction, 'active', '', autoBloom, 'search'));
    return root;
  }

  // ========= 视图 1：智能推理树（证据阶段 -> 行为排查阶段无缝衔接） =========
  if (state.viewMode === 'evidence') {
    let attachTarget = root;

    // 1. 先串起已确认的主干证据链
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

    // 2. 再串起已确认的实战行为线索主干（让推理过程像真正破案路线图一样一目了然！）
    for (const clueId of state.activeClues) {
      const clue = BEHAVIOR_CLUE_MAP[clueId];
      if (!clue) continue;
      const clueNode = {
        id: `cluespine::${clueId}`,
        type: 'clueSpine',
        clueId,
        clue,
        edgeKind: 'active',
        w: NODE_SIZES.clueSpine.w,
        h: NODE_SIZES.clueSpine.h,
        children: []
      };
      attachTarget.children.push(clueNode);
      attachTarget = clueNode;
    }

    const candidates = deduction.possibleGhosts;

    // 3. 零存活：矛盾提示
    if (candidates.length === 0) {
      attachTarget.children.push({
        id: 'empty-contradiction',
        type: 'empty',
        title: '当前线索相互矛盾',
        sub: `在【${diff.short}（${diff.badge}）】下没有符合全部已选证据与行为的灵体。请检查是否误点排除、选错难度，或漏看了拟魂伪灵球。`,
        edgeKind: 'mimic',
        w: NODE_SIZES.empty.w,
        h: NODE_SIZES.empty.h,
        children: []
      });
      return root;
    }

    // 4. 唯一锁定：挂胜利灵体并自动绽放 4 条手账子分支！
    if (candidates.length === 1) {
      const winner = candidates[0];
      attachTarget.children.push(
        makeGhostNode(winner, state, deduction, 'spine', '已锁定', true, 'winner')
      );
      return root;
    }

    // 5. 【阶段二：残局行为排查树】
    // 触发条件：噩梦满 2 证 / 癫狂满 1 证 / 0 证据模式 -> 不能再靠标准证据定鬼，自动转为实战行为分叉！
    if (deduction.stage === 'behavior') {
      buildBehavioralEndgameBranches(attachTarget, candidates, state, deduction);
      return root;
    }

    // 6. 【阶段一：证据分叉推理树】（证据槽尚未满）
    const unpickedEvs = EVIDENCES.filter(e => (state.evidenceStates[e.id] || 0) === 0);
    const activeBranches = [];

    for (const ev of unpickedEvs) {
      if (deduction.evidenceStats[ev.id].impossible) continue;
      const matched = candidates.filter(g => {
        const vis = g.id === 'mimic' ? [...g.evidences, 'orbs'] : g.evidences;
        return vis.includes(ev.id);
      });
      if (matched.length > 0) {
        activeBranches.push({ ev, matched });
      }
    }

    if (activeBranches.length === 0) {
      buildBehavioralEndgameBranches(attachTarget, candidates, state, deduction);
      return root;
    }

    if (deduction.confirmedIds.length > 0) {
      activeBranches.sort((a, b) => b.matched.length - a.matched.length);
    }

    const expandAllSmart = candidates.length <= 6 || state.expandAll;
    const autoOpenRecOnly = !expandAllSmart && deduction.confirmedIds.length > 0;

    for (const { ev, matched } of activeBranches) {
      const branchId = `evbranch::${ev.id}`;
      const isRec = deduction.recommendedEvidence?.id === ev.id;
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
        w: NODE_SIZES.branch.w + 10,
        h: !isExpanded ? 72 : NODE_SIZES.branch.h,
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

  // ========= 视图 2：移速分类树 =========
  if (state.viewMode === 'speed') {
    root.title = '按猎杀移速分类';
    buildBandBranches(root, poolBase, state, deduction, 'speed');
    return root;
  }

  // ========= 视图 3：猎杀理智线树 =========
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
        ? grp.list.map(g => makeGhostNode(g, state, deduction, 'default', '', false, grp.id))
        : []
    };
    root.children.push(branchNode);
  }
  return root;
}

/**
 * 残局行为排查分支（专为噩梦满2证 / 癫狂满1证 / 0证据模式打造）
 */
function buildBehavioralEndgameBranches(attachTarget, candidates, state, deduction) {
  const expandSmart = candidates.length <= 8 || state.expandAll;
  const mimicObj = candidates.find(g => g.id === 'mimic');

  // 1. 若拟魂存活且尚未确认/排除灵球：置顶一条醒目的“首要防坑：查伪灵球”分支！
  if (mimicObj && deduction.canCheckMimicOrb) {
    const branchId = 'beh::mimic_orb';
    const isExpanded = state.branchOverrides.has(branchId) ? state.branchOverrides.get(branchId) : true;
    const mimicBranch = {
      id: branchId,
      type: 'branch',
      branchKind: 'evidence',
      evidenceId: 'orbs',
      icon: EVIDENCE_MAP.orbs.icon,
      title: '首要防坑：查有无伪灵球？',
      sub: '左键确认有灵球 · 右键排除拟魂',
      preview: !isExpanded ? '拟魂（恒定多出 1 项伪灵球）' : '',
      count: '拟魂',
      tone: 'danger',
      isRecommended: true,
      expanded: isExpanded,
      edgeKind: 'mimic',
      w: NODE_SIZES.branch.w + 26,
      h: !isExpanded ? 72 : NODE_SIZES.branch.h,
      children: isExpanded
        ? [makeGhostNode(mimicObj, state, deduction, 'mimic', '伪灵球', false, branchId)]
        : []
    };
    attachTarget.children.push(mimicBranch);
  }

  // 2. 其余非拟魂（或已确认灵球后的拟魂）按“最佳行为测试维度”分组分叉
  const restGhosts = (mimicObj && deduction.canCheckMimicOrb)
    ? candidates.filter(g => g.id !== 'mimic')
    : candidates;

  for (const grp of BEHAVIOR_GROUPS) {
    const list = restGhosts.filter(g => {
      if (g.id === 'mimic') return grp.id === 'env'; // 灵球已确认且与其他鬼并存时归入环境/模仿提醒
      return g.behaviorCategory === grp.id;
    });
    if (list.length === 0) continue;

    const branchId = `beh::${grp.id}`;
    const isExpanded = state.branchOverrides.has(branchId)
      ? state.branchOverrides.get(branchId)
      : expandSmart;
    const previewNames = list.slice(0, 7).map(g => g.zh).join(' · ') + (list.length > 7 ? ' …' : '');

    const branchNode = {
      id: branchId,
      type: 'branch',
      branchKind: 'group',
      title: grp.label,
      sub: grp.sub,
      preview: !isExpanded ? previewNames : '',
      count: list.length,
      tone: grp.tone,
      expanded: isExpanded,
      edgeKind: 'active',
      w: NODE_SIZES.branch.w + 26,
      h: !isExpanded ? 72 : NODE_SIZES.branch.h,
      children: isExpanded
        ? list.map(g => makeGhostNode(g, state, deduction, g.id === 'mimic' ? 'mimic' : 'default', g.id === 'mimic' ? '模仿可能' : '', false, branchId))
        : []
    };

    attachTarget.children.push(branchNode);
  }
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
      w: NODE_SIZES.branch.w + 16,
      h: NODE_SIZES.branch.h,
      children: isExpanded
        ? list.map(g => makeGhostNode(g, state, deduction, 'default', '', false, branchId))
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
  place(root, 32, 32);

  let maxX = 0;
  let maxY = 0;
  for (const n of allNodes) {
    if (n.x + n.w > maxX) maxX = n.x + n.w;
    if (n.y + n.h > maxY) maxY = n.y + n.h;
  }

  return {
    nodes: allNodes,
    edges: allEdges,
    bounds: { width: maxX + 52, height: maxY + 52 }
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

  // 1. SVG 三次贝塞尔曲线 + 铆点 + 边标签底牌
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

  // 2. DOM 节点卡片
  const frag = document.createDocumentFragment();
  const isLimitedDiff = deduction.cap < 3;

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
        <div class="root-diff-line">${escapeHtml(node.diffMeta)}</div>
        <div class="root-meta">
          <span class="root-pill ${lockedCls}">候选 ${node.possibleCount}/${node.totalCount}</span>
          ${node.confirmedCount > 0 ? `<span class="root-pill sage">证据 ${node.confirmedCount}</span>` : ''}
          ${node.clueCount > 0 ? `<span class="root-pill brass">行为 ${node.clueCount}</span>` : ''}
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
    } else if (node.type === 'clueSpine') {
      el.className = 't-node t-node-clue-spine';
      el.title = `${node.clue.hint}\n\n左键点击取消此行为线索`;
      el.innerHTML = `
        <div class="clue-spine-kicker">${escapeHtml(node.clue.groupLabel)} · 行为线索</div>
        <div class="spine-title">${escapeHtml(node.clue.label)}</div>
      `;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        handlers.onToggleClue(node.clueId);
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
      const compactSanity = g.huntSanityLabel.replace(/（.*?）/g, '').split('/')[0].trim();
      const compactSpeed = g.speedLabel.replace(/（.*?）/g, '').trim();

      // 限证/残局模式下，卡片摘要自动优先展示“怎么用行为定鬼”，而不是泛泛介绍！
      const cardTip = !node.evalRes.possible
        ? `已排除：${node.evalRes.reason}`
        : (isLimitedDiff ? g.limitedEvTip : g.summary);

      el.innerHTML = `
        <div class="ghost-top">
          <div class="ghost-names">
            <span class="ghost-zh">${escapeHtml(g.zh)}</span>
            <span class="ghost-en">${escapeHtml(g.en)}</span>
          </div>
          <div class="ghost-actions">
            ${g.isNew ? '<span class="mini-stamp new">新鬼</span>' : ''}
            ${g.id === 'mimic' ? '<span class="mini-stamp mimic">伪证</span>' : ''}
            ${(isLimitedDiff && g.forcedEvidence) ? `<span class="mini-stamp forced">必出</span>` : ''}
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
        <div class="ghost-summary">${escapeHtml(cardTip)}</div>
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
        <div class="root-kicker" style="color:var(--crimson)">CONFLICT · 线索冲突</div>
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
