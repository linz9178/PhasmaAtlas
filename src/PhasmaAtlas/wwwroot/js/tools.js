// 《探灵手账 · PhasmaAtlas》外勤仪表模块：圣木计时器 & 猎杀脚步声 BPM 测速器

export function initSmudgeTimer({ btnToggle, btnReset, clockEl, fillEl }) {
  let running = false;
  let startTs = 0;
  let elapsedMs = 0;
  let rafId = null;

  function formatTime(ms) {
    const totalSec = ms / 1000;
    const min = Math.floor(totalSec / 60);
    const sec = Math.floor(totalSec % 60);
    const tenth = Math.floor((ms % 1000) / 100);
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenth}`;
  }

  function render(ms) {
    clockEl.textContent = formatTime(ms);
    const sec = ms / 1000;
    const pct = Math.min(100, (sec / 180) * 100);
    fillEl.style.width = `${pct}%`;

    fillEl.classList.remove('zone-normal', 'zone-spirit');
    if (sec >= 90) {
      fillEl.classList.add('zone-spirit');
    } else if (sec >= 60) {
      fillEl.classList.add('zone-normal');
    }
  }

  function tick() {
    if (!running) return;
    const now = performance.now();
    render(elapsedMs + (now - startTs));
    rafId = requestAnimationFrame(tick);
  }

  function toggle() {
    if (!running) {
      running = true;
      startTs = performance.now();
      btnToggle.textContent = '暂停';
      btnToggle.classList.add('running');
      rafId = requestAnimationFrame(tick);
    } else {
      running = false;
      elapsedMs += performance.now() - startTs;
      if (rafId) cancelAnimationFrame(rafId);
      btnToggle.textContent = '继续';
      btnToggle.classList.remove('running');
      render(elapsedMs);
    }
  }

  function reset() {
    running = false;
    elapsedMs = 0;
    if (rafId) cancelAnimationFrame(rafId);
    btnToggle.textContent = '开始';
    btnToggle.classList.remove('running');
    render(0);
  }

  btnToggle.addEventListener('click', toggle);
  btnReset.addEventListener('click', reset);
  render(0);

  return { toggle, reset };
}

/**
 * 猎杀脚步声节奏测速器
 * 恐鬼症标准校准：正常鬼 1.70 m/s 约对应 115 BPM（步距约 0.887 m/步）
 */
export function initBpmTapper({ btnTap, btnClear, readoutEl, btnHighlight, onSpeedChange }) {
  let taps = [];
  let currentSpeed = null;

  function calc() {
    if (taps.length < 2) {
      readoutEl.textContent = taps.length === 1 ? '继续按节奏点…' : '-- m/s';
      currentSpeed = null;
      btnHighlight.disabled = true;
      onSpeedChange(null);
      return;
    }

    const intervals = [];
    for (let i = 1; i < taps.length; i++) {
      intervals.push(taps[i] - taps[i - 1]);
    }
    const avgMs = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    const bpm = Math.round(60000 / avgMs);
    // 115 BPM ≈ 1.70 m/s
    const speed = Math.max(0.35, Math.min(3.8, (bpm / 115) * 1.7));
    currentSpeed = Number(speed.toFixed(2));

    let tag = '常规';
    if (currentSpeed < 1.52) tag = '偏慢';
    else if (currentSpeed > 2.15) tag = '极快';
    else if (currentSpeed > 1.82) tag = '偏快';

    readoutEl.textContent = `${bpm} BPM · ${currentSpeed.toFixed(2)} m/s (${tag})`;
    btnHighlight.disabled = false;
    onSpeedChange(currentSpeed);
  }

  function tap() {
    const now = performance.now();
    // 超过 2.5 秒未点拍，自动开启新一轮采样
    if (taps.length > 0 && now - taps[taps.length - 1] > 2500) {
      taps = [];
    }
    taps.push(now);
    if (taps.length > 8) taps.shift();
    calc();
  }

  function clear() {
    taps = [];
    currentSpeed = null;
    calc();
  }

  btnTap.addEventListener('click', tap);
  btnClear.addEventListener('click', clear);

  return { tap, clear, getSpeed: () => currentSpeed };
}
