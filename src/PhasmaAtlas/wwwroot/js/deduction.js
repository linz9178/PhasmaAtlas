// 《探灵手账 · PhasmaAtlas》v2.0 多难度 + 实战行为复合推理引擎
// 完整支持：业余/中级/专业(3证)、噩梦(2证)、癫狂(1证)、0证据盲猜、必出证据、拟魂伪灵球、22项实战行为线索

import { EVIDENCES, GHOSTS, DIFFICULTY_MAP, BEHAVIOR_CLUES, BEHAVIOR_CLUE_MAP } from '../data/ghosts.js';

export function getDifficultyObj(difficultyId) {
  return DIFFICULTY_MAP[difficultyId] || DIFFICULTY_MAP.professional;
}

/**
 * 评估单只鬼魂在当前【证据 + 难度 + 实战行为线索】下的存活状态
 */
export function evaluateGhost(ghost, state) {
  const diff = getDifficultyObj(state.difficultyId);
  const cap = diff.evidenceCap;
  const { evidenceStates, manualExcluded, activeClues, speedFilter } = state;

  if (manualExcluded.has(ghost.id)) {
    return { possible: false, reason: '手动排除', usesMimicOrb: false, speedMatch: false };
  }

  const confirmed = [];
  const excluded = [];
  for (const ev of EVIDENCES) {
    const s = evidenceStates[ev.id] || 0;
    if (s === 1) confirmed.push(ev.id);
    else if (s === -1) excluded.push(ev.id);
  }

  const isMimic = ghost.id === 'mimic';
  const visibleEvidences = isMimic ? [...ghost.evidences, 'orbs'] : ghost.evidences;

  // 1. 已确认证据必须全部命中
  for (const evId of confirmed) {
    if (!visibleEvidences.includes(evId)) {
      return { possible: false, reason: '缺少已确认证据', usesMimicOrb: false, speedMatch: false };
    }
  }

  // 2. 证据数量上限校验（拟魂的伪灵球不占真实证据槽）
  const realConfirmedCount = isMimic
    ? confirmed.filter(id => id !== 'orbs').length
    : confirmed.length;

  if (realConfirmedCount > cap) {
    return {
      possible: false,
      reason: `超出${diff.short}（${cap}证）上限`,
      usesMimicOrb: false,
      speedMatch: false
    };
  }

  // 3. 已排除证据规则（区分 3证 / 2证噩梦 / 1证癫狂 / 0证）
  if (cap === 3) {
    for (const evId of excluded) {
      if (visibleEvidences.includes(evId)) {
        return { possible: false, reason: '含已排除证据', usesMimicOrb: false, speedMatch: false };
      }
    }
  } else if (cap === 0) {
    // 0 证据模式：仅拟魂保留恒定伪灵球
    if (isMimic && excluded.includes('orbs')) {
      return { possible: false, reason: '0证局拟魂仍必出伪灵球', usesMimicOrb: false, speedMatch: false };
    }
  } else {
    // 噩梦(2证) / 癫狂(1证)
    if (isMimic && excluded.includes('orbs')) {
      return { possible: false, reason: '拟魂恒定出伪灵球', usesMimicOrb: false, speedMatch: false };
    }
    if (ghost.forcedEvidence && excluded.includes(ghost.forcedEvidence)) {
      return { possible: false, reason: '已排除该鬼必出证据', usesMimicOrb: false, speedMatch: false };
    }
    const remainingReal = ghost.evidences.filter(id => !excluded.includes(id));
    if (remainingReal.length < cap) {
      return { possible: false, reason: `未排除证据不足${cap}项`, usesMimicOrb: false, speedMatch: false };
    }
    // 真实证据槽已满但尚未出现该鬼的必出证据 -> 必淘汰！
    if (ghost.forcedEvidence && realConfirmedCount === cap && !confirmed.includes(ghost.forcedEvidence)) {
      return { possible: false, reason: '满证未出必出证据', usesMimicOrb: false, speedMatch: false };
    }
  }

  // 4. 实战行为排查线索（全难度通用，噩梦/癫狂/0证核心定鬼利器）
  if (activeClues && activeClues.size > 0) {
    for (const clueId of activeClues) {
      const clue = BEHAVIOR_CLUE_MAP[clueId];
      if (!clue) continue;
      if (clue.kind === 'exclude' && clue.targets.includes(ghost.id)) {
        return { possible: false, reason: `行为排除：${clue.label}`, usesMimicOrb: false, speedMatch: false };
      }
      if (clue.kind === 'keep' && !clue.targets.includes(ghost.id)) {
        return { possible: false, reason: `不符：${clue.label}`, usesMimicOrb: false, speedMatch: false };
      }
    }
  }

  // 5. 脚步测速软匹配（speedFilter 已换算为 100% 基准移速）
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
 * 全局复合推理：输出存活名单、当前所处调查阶段（证据阶段 vs 残局行为推演阶段）、证据增益与行为测试增益
 */
export function runDeduction(state) {
  const diff = getDifficultyObj(state.difficultyId);
  const cap = diff.evidenceCap;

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

  // 判断“真实证据槽”是否已满（注意拟魂在满槽后仍可能额外查出伪灵球）
  const mimicSurvives = possibleGhosts.some(g => g.id === 'mimic');
  const orbConfirmed = confirmedIds.includes('orbs');
  const orbExcluded = excludedIds.includes('orbs');
  const nonOrbConfirmedCount = confirmedIds.filter(id => id !== 'orbs').length;

  // 对普通鬼而言，已确认 >= cap 即满证据槽
  const normalSlotsFull = cap === 0 || confirmedIds.length >= cap;
  // 拟魂是否还能额外检查伪灵球（没确认也没排除灵球，且拟魂存活）
  const canCheckMimicOrb = mimicSurvives && !orbConfirmed && !orbExcluded;

  // 当前调查阶段判断
  let stage = 'evidence';
  if (possibleGhosts.length === 0) stage = 'contradiction';
  else if (possibleGhosts.length === 1) stage = 'locked';
  else if (normalSlotsFull) stage = 'behavior';

  // 计算每项证据的存活计数
  const evidenceStats = {};
  for (const ev of EVIDENCES) {
    const matchingGhosts = possibleGhosts.filter(g => {
      const vis = g.id === 'mimic' ? [...g.evidences, 'orbs'] : g.evidences;
      return vis.includes(ev.id);
    });
    const st = state.evidenceStates[ev.id] || 0;
    // 在 0 证据模式下，只有灵球（拟魂伪证）可能出现；其余 6 项在 0 证局不会出现
    const impossibleInZero = cap === 0 && ev.id !== 'orbs';
    const slotsFullForNonOrb = normalSlotsFull && !(ev.id === 'orbs' && canCheckMimicOrb) && !(mimicSurvives && orbConfirmed && nonOrbConfirmedCount < cap);
    const isImpossibleToFind = st === 0 && possibleGhosts.length > 0 && (
      matchingGhosts.length === 0 || impossibleInZero || slotsFullForNonOrb
    );

    evidenceStats[ev.id] = {
      count: matchingGhosts.length,
      ghosts: matchingGhosts,
      impossible: isImpossibleToFind,
      isMimicOrbOnly: normalSlotsFull && ev.id === 'orbs' && canCheckMimicOrb
    };
  }

  // 计算每项实战行为线索对“当前剩余候选鬼”的区分度
  const clueStats = {};
  for (const clue of BEHAVIOR_CLUES) {
    const isActive = state.activeClues.has(clue.id);
    let eliminatedIfClicked = 0;
    let remainingIfClicked = 0;
    let nonMimicHits = 0;
    for (const g of possibleGhosts) {
      const hit = clue.targets.includes(g.id);
      if (hit && g.id !== 'mimic') nonMimicHits++;
      const survives = clue.kind === 'exclude' ? !hit : hit;
      if (survives) remainingIfClicked++;
      else eliminatedIfClicked++;
    }
    // 只有当点选它能实际淘汰 >=1 只、不会全灭、且（若是锁定类线索）至少命中一只非拟魂真身时，才算真正值得测试的线索！
    const meaningfulTarget = clue.kind === 'exclude' ? eliminatedIfClicked > 0 : nonMimicHits > 0;
    const useful = !isActive && possibleGhosts.length > 1 && eliminatedIfClicked > 0 && remainingIfClicked > 0 && meaningfulTarget;
    clueStats[clue.id] = {
      active: isActive,
      eliminatedIfClicked,
      remainingIfClicked,
      useful
    };
  }

  // 推荐下一步查证证据（仅证据未满时）
  let recommendedEvidence = null;
  if (stage === 'evidence' && possibleGhosts.length > 1) {
    let bestScore = Infinity;
    for (const ev of EVIDENCES) {
      if ((state.evidenceStates[ev.id] || 0) !== 0) continue;
      if (evidenceStats[ev.id].impossible) continue;
      const c = evidenceStats[ev.id].count;
      if (c === 0 || c === possibleGhosts.length) continue;
      const balance = Math.abs(c - possibleGhosts.length / 2);
      if (balance < bestScore) {
        bestScore = balance;
        recommendedEvidence = { id: ev.id, count: c, total: possibleGhosts.length };
      }
    }
  }

  // 推荐下一步实战行为测试（按能把剩余鬼魂区分得最干净的程度排序）
  const recommendedClues = [];
  if (possibleGhosts.length > 1) {
    for (const clue of BEHAVIOR_CLUES) {
      const st = clueStats[clue.id];
      if (!st.useful) continue;
      // 优先推荐信息增益高的（能直接锁定或切分比例高的）
      const splitBalance = Math.abs(st.remainingIfClicked - possibleGhosts.length / 2);
      const directLockBonus = st.remainingIfClicked <= 2 ? -2 : 0;
      recommendedClues.push({
        clue,
        eliminates: st.eliminatedIfClicked,
        remains: st.remainingIfClicked,
        score: splitBalance + directLockBonus
      });
    }
    recommendedClues.sort((a, b) => a.score - b.score || b.eliminates - a.eliminates);
  }

  return {
    diff,
    cap,
    stage,
    normalSlotsFull,
    canCheckMimicOrb,
    results,
    possibleGhosts,
    ruledOutGhosts,
    confirmedIds,
    excludedIds,
    evidenceStats,
    clueStats,
    recommendedEvidence,
    recommendedClues: recommendedClues.slice(0, 4)
  };
}
