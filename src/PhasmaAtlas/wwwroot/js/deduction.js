// 《探灵手账 · PhasmaAtlas》核心推理引擎
// 严格遵循《恐鬼症》规则：支持 3/2/1/0 证据上限、必出证据（Forced Evidence）、拟魂恒定伪灵球、手动排除与移速筛选

import { EVIDENCES, GHOSTS } from '../data/ghosts.js';

/**
 * 判断单只鬼魂在当前调查状态下是否仍可能存活
 * @param {object} ghost
 * @param {object} state { difficulty: 3|2|1|0, evidenceStates: Record<id, 0|1|-1>, manualExcluded: Set<string>, speedFilter: number|null }
 * @returns {{ possible: boolean, reason: string, usesMimicOrb: boolean }}
 */
export function evaluateGhost(ghost, state) {
  const { difficulty, evidenceStates, manualExcluded, speedFilter } = state;

  if (manualExcluded.has(ghost.id)) {
    return { possible: false, reason: '手动排除', usesMimicOrb: false };
  }

  const confirmed = [];
  const excluded = [];
  for (const ev of EVIDENCES) {
    const s = evidenceStates[ev.id] || 0;
    if (s === 1) confirmed.push(ev.id);
    else if (s === -1) excluded.push(ev.id);
  }

  const isMimic = ghost.id === 'mimic';
  // 拟魂有效可见证据 = 3 项真实证据 + 恒定伪灵球
  const visibleEvidences = isMimic ? [...ghost.evidences, 'orbs'] : ghost.evidences;

  // 1. 所有【已确认】证据必须在该鬼可见证据内
  for (const evId of confirmed) {
    if (!visibleEvidences.includes(evId)) {
      return { possible: false, reason: `不具备已确认证据`, usesMimicOrb: false };
    }
  }

  // 2. 难度上限（噩梦 2 证据 / 癫狂 1 证据 / 0 证据）
  const realConfirmedCount = isMimic
    ? confirmed.filter(id => id !== 'orbs').length
    : confirmed.length;

  if (realConfirmedCount > difficulty) {
    return {
      possible: false,
      reason: `超出当前 ${difficulty} 证据上限`,
      usesMimicOrb: false
    };
  }

  // 3. 处理【已排除】证据规则
  if (difficulty === 3) {
    // 标准 3 证据：任何一项自身证据（含拟魂伪灵球）被排除，则直接淘汰
    for (const evId of excluded) {
      if (visibleEvidences.includes(evId)) {
        return { possible: false, reason: '具备已排除证据', usesMimicOrb: false };
      }
    }
  } else if (difficulty === 0) {
    // 0 证据模式：只有拟魂恒定出伪灵球；若排除了灵球，则淘汰拟魂
    if (isMimic && excluded.includes('orbs')) {
      return { possible: false, reason: '拟魂在 0 证据局仍必出伪灵球', usesMimicOrb: false };
    }
  } else {
    // 2 证据（噩梦）或 1 证据（癫狂）
    // a) 拟魂的伪灵球是被动特征，绝不会被隐藏 -> 排除灵球即淘汰拟魂
    if (isMimic && excluded.includes('orbs')) {
      return { possible: false, reason: '拟魂恒定出现伪灵球', usesMimicOrb: false };
    }

    // b) 必出证据（Forced Evidence）绝不会被隐藏 -> 排除必出证据即淘汰该鬼
    if (ghost.forcedEvidence && excluded.includes(ghost.forcedEvidence)) {
      return { possible: false, reason: '已排除该鬼必出证据', usesMimicOrb: false };
    }

    // c) 剩余未排除的真实证据数量必须 >= difficulty（否则凑不出本局应有证据数）
    const remainingReal = ghost.evidences.filter(id => !excluded.includes(id));
    if (remainingReal.length < difficulty) {
      return { possible: false, reason: '剩余未排除证据不足', usesMimicOrb: false };
    }

    // d) 如果已找齐本局全部真实证据槽（realConfirmedCount === difficulty），但还没出现该鬼的必出证据 -> 淘汰！
    if (ghost.forcedEvidence && realConfirmedCount === difficulty && !confirmed.includes(ghost.forcedEvidence)) {
      return { possible: false, reason: '已满证据槽但未出现必出证据', usesMimicOrb: false };
    }
  }

  // 4. 可选：脚步测速软匹配（仅标记是否匹配测速，或按开关筛选）
  let speedMatch = true;
  if (typeof speedFilter === 'number' && !Number.isNaN(speedFilter)) {
    const tol = 0.22;
    speedMatch = speedFilter >= (ghost.speedMin - tol) && speedFilter <= (ghost.speedMax + tol);
  }

  return {
    possible: true,
    reason: '',
    usesMimicOrb: isMimic && confirmed.includes('orbs'),
    speedMatch
  };
}

/**
 * 批量推理：返回所有鬼魂评估结果、存活名单、以及每项未选证据的“下一步信息增益”
 */
export function runDeduction(state) {
  const results = new Map();
  const possibleGhosts = [];
  const ruledOutGhosts = [];

  for (const ghost of GHOSTS) {
    const res = evaluateGhost(ghost, state);
    results.set(ghost.id, res);
    if (res.possible) possibleGhosts.push(ghost);
    else ruledOutGhosts.push(ghost);
  }

  const confirmedIds = EVIDENCES.filter(e => state.evidenceStates[e.id] === 1).map(e => e.id);
  const excludedIds = EVIDENCES.filter(e => state.evidenceStates[e.id] === -1).map(e => e.id);

  // 计算每项证据在当前剩余鬼魂中的出现情况（哪些证据还值得继续查、哪些已被彻底排光）
  const evidenceStats = {};
  for (const ev of EVIDENCES) {
    const matchingGhosts = possibleGhosts.filter(g => {
      const vis = g.id === 'mimic' ? [...g.evidences, 'orbs'] : g.evidences;
      return vis.includes(ev.id);
    });
    const st = state.evidenceStates[ev.id] || 0;
    const isImpossibleToFind = st === 0 && matchingGhosts.length === 0 && possibleGhosts.length > 0;
    evidenceStats[ev.id] = {
      count: matchingGhosts.length,
      ghosts: matchingGhosts,
      impossible: isImpossibleToFind
    };
  }

  // 计算下一步最具区分度的“推荐查证”证据（最接近把剩余鬼魂对半分的未选证据）
  let recommendedNext = null;
  if (possibleGhosts.length > 1) {
    let bestScore = Infinity;
    for (const ev of EVIDENCES) {
      if ((state.evidenceStates[ev.id] || 0) !== 0) continue;
      const c = evidenceStats[ev.id].count;
      if (c === 0 || c === possibleGhosts.length) continue;
      const balance = Math.abs(c - possibleGhosts.length / 2);
      if (balance < bestScore) {
        bestScore = balance;
        recommendedNext = { id: ev.id, count: c, total: possibleGhosts.length };
      }
    }
  }

  return {
    results,
    possibleGhosts,
    ruledOutGhosts,
    confirmedIds,
    excludedIds,
    evidenceStats,
    recommendedNext
  };
}
