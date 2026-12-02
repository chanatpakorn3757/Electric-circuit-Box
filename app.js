document.addEventListener('DOMContentLoaded', () => {
  // ==========================================
  // 1. ระบบเปลี่ยน THEME (เชื่อมกับ SEIKO Portal)
  // ==========================================
  const themes = [
    { id: 'abyssal',  label: 'ABYSSAL' },
    { id: 'phosphor', label: 'PHOSPHOR' },
    { id: 'amber',    label: 'AMBER CRT' },
    { id: 'titanium', label: 'TITANIUM' }
  ];

  let currentThemeIdx = 0;
  const savedThemeId = localStorage.getItem('seiko_labs_theme');
  if (savedThemeId) {
    const idx = themes.findIndex(t => t.id === savedThemeId);
    if (idx !== -1) currentThemeIdx = idx;
  }

  function getVarColor(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#38bdf8';
  }

  function applyTheme(idx) {
    const t = themes[idx];
    document.documentElement.setAttribute('data-theme', t.id);
    document.getElementById('themeLabel').textContent = t.label;
    localStorage.setItem('seiko_labs_theme', t.id);
  }

  document.getElementById('themeBtn').addEventListener('click', () => {
    currentThemeIdx = (currentThemeIdx + 1) % themes.length;
    applyTheme(currentThemeIdx);
  });
  applyTheme(currentThemeIdx);

  // ==========================================
  // 2. ข้อมูลอุปกรณ์ไฟฟ้า & ตัวแปรกระดาน
  // ==========================================
  const catalog = [
    { type: 'battery',  icon: '[+ | -]', name: 'แบตเตอรี่',   defaultVal: 9,  unit: 'V', min: 1.5, max: 24, step: 1.5 },
    { type: 'bulb',     icon: '( 💡 )',  name: 'หลอดไฟ',      defaultVal: 10, unit: 'Ω', min: 5,   max: 50, step: 5 },
    { type: 'resistor', icon: '-/\\/\\-', name: 'ตัวต้านทาน', defaultVal: 20, unit: 'Ω', min: 5,   max: 100, step: 5 },
    { type: 'switch',   icon: '-/ -',    name: 'สวิตช์',      defaultVal: 0,  unit: '',  min: 0,   max: 1,  step: 1 },
    { type: 'ammeter',  icon: '( A )',   name: 'แอมมิเตอร์',  defaultVal: 0,  unit: 'A', min: 0,   max: 0,  step: 0 }
  ];

  const workspace = document.getElementById('circuitWorkspace');
  const wireCanvas = document.getElementById('wireCanvas');
  const ctx = wireCanvas.getContext('2d');
  const statusPill = document.getElementById('circuitStatusPill');
  const wireModeBtn = document.getElementById('wireModeBtn');
  const hintOverlay = document.getElementById('hintOverlay');

  let components = []; // { id, type, x, y, val, isClosed, current, el }
  let wires = [];      // { id, fromComp, fromSide, toComp, toSide }
  let nextCompId = 1;
  let nextWireId = 1;

  let isWireMode = false;
  let selectedTerminal = null; // { compId, side, el }
  let draggingComp = null;
  let lastTapId = null;
  let lastTapTime = 0;
  let electronPhase = 0;

  function resizeCanvas() {
    if (!workspace.clientWidth) return;
    wireCanvas.width = workspace.clientWidth;
    wireCanvas.height = workspace.clientHeight;
  }
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  wireModeBtn.addEventListener('click', () => {
    isWireMode = !isWireMode;
    clearSelectedTerminal();
    wireModeBtn.classList.toggle('active', isWireMode);
    updateStatusText();
  });

  function clearSelectedTerminal() {
    if (selectedTerminal && selectedTerminal.el) {
      selectedTerminal.el.classList.remove('selected-term');
    }
    selectedTerminal = null;
  }

  // ==========================================
  // 3. สร้างและจัดการอุปกรณ์บนกระดาน
  // ==========================================
  function spawnComponent(type, x, y, customVal = null) {
    if (hintOverlay) hintOverlay.style.display = 'none';
    const spec = catalog.find(c => c.type === type);
    const val = customVal !== null ? customVal : spec.defaultVal;

    const el = document.createElement('div');
    el.className = 'circuit-node';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;

    const isBattery = type === 'battery';
    el.innerHTML = `
      <div class="terminal left ${isBattery ? 'pos' : ''}" data-side="left" title="${isBattery ? 'ขั้วบวก (+)' : 'ขั้วต่อซ้าย'}"></div>
      <div class="comp-icon">${spec.icon}</div>
      <div class="comp-title">${spec.name}</div>
      <div class="comp-val"></div>
      <div class="terminal right ${isBattery ? 'neg' : ''}" data-side="right" title="${isBattery ? 'ขั้วลบ (-)' : 'ขั้วต่อขวา'}"></div>
    `;

    const compObj = {
      id: nextCompId++,
      type,
      x,
      y,
      val,
      isClosed: type === 'switch' ? false : true,
      current: 0,
      el
    };

    components.push(compObj);
    workspace.appendChild(el);
    refreshComponentCard(compObj);

    // กดที่ขั้วต่อเพื่อเชื่อมสายไฟ
    el.querySelectorAll('.terminal').forEach(termEl => {
      termEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        const side = termEl.dataset.side;
        handleTerminalClick(compObj.id, side, termEl);
      });
    });

    // กดที่ตัวอุปกรณ์
    el.addEventListener('pointerdown', (e) => {
      if (e.target.classList.contains('terminal')) return;
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);

      // ดับเบิลคลิกเพื่อลบอุปกรณ์
      const now = Date.now();
      if (lastTapId === compObj.id && now - lastTapTime < 280) {
        removeComponent(compObj.id);
        lastTapId = null;
        return;
      }
      lastTapId = compObj.id;
      lastTapTime = now;

      draggingComp = { comp: compObj, startX: e.clientX, startY: e.clientY, moved: false };
      el.classList.add('dragging');
    });

    el.addEventListener('pointermove', (e) => {
      if (!draggingComp || draggingComp.comp.id !== compObj.id) return;
      if (Math.hypot(e.clientX - draggingComp.startX, e.clientY - draggingComp.startY) > 5) {
        draggingComp.moved = true;
      }
      const rect = workspace.getBoundingClientRect();
      compObj.x = Math.max(62, Math.min(rect.width - 62, e.clientX - rect.left));
      compObj.y = Math.max(40, Math.min(rect.height - 40, e.clientY - rect.top));
      el.style.left = `${compObj.x}px`;
      el.style.top = `${compObj.y}px`;
    });

    const endDrag = () => {
      if (!draggingComp || draggingComp.comp.id !== compObj.id) return;
      el.classList.remove('dragging');
      const wasMoved = draggingComp.moved;
      draggingComp = null;

      // หากแตะเฉยๆ ไม่ได้ลาก -> สลับสวิตช์ หรือเปิดหน้าปรับค่า
      if (!wasMoved) {
        if (compObj.type === 'switch') {
          compObj.isClosed = !compObj.isClosed;
          refreshComponentCard(compObj);
          solveCircuit();
        } else if (['battery', 'bulb', 'resistor'].includes(compObj.type)) {
          openEditModal(compObj);
        }
      }
    };

    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);

    solveCircuit();
    return compObj;
  }

  function removeComponent(id) {
    const idx = components.findIndex(c => c.id === id);
    if (idx !== -1) {
      components[idx].el.remove();
      components.splice(idx, 1);
    }
    wires = wires.filter(w => w.fromComp !== id && w.toComp !== id);
    clearSelectedTerminal();
    solveCircuit();
  }

  function refreshComponentCard(comp) {
    const iconEl = comp.el.querySelector('.comp-icon');
    const valEl = comp.el.querySelector('.comp-val');

    if (comp.type === 'switch') {
      iconEl.textContent = comp.isClosed ? '——●——' : '—/  —';
      valEl.textContent = comp.isClosed ? 'ปิดวงจร (ON)' : 'เปิดวงจร (OFF)';
    } else if (comp.type === 'ammeter') {
      valEl.textContent = `${comp.current.toFixed(2)} A`;
    } else if (comp.type === 'bulb') {
      valEl.textContent = `${comp.val} Ω • ${comp.current.toFixed(2)} A`;
    } else if (comp.type === 'battery') {
      valEl.textContent = `+ ${comp.val} V -`;
    } else {
      valEl.textContent = `${comp.val} Ω`;
    }
  }

  function handleTerminalClick(compId, side, termEl) {
    if (!selectedTerminal) {
      selectedTerminal = { compId, side, el: termEl };
      termEl.classList.add('selected-term');
      statusPill.innerHTML = `เลือกขั้วต่อแล้ว — <strong>แตะขั้วของอุปกรณ์อีกตัว</strong> เพื่อเชื่อมสายไฟ`;
      return;
    }

    if (selectedTerminal.compId === compId && selectedTerminal.side === side) {
      clearSelectedTerminal();
      updateStatusText();
      return;
    }

    // ตรวจสอบว่ามีสายซ้ำหรือไม่
    const exists = wires.some(w =>
      (w.fromComp === selectedTerminal.compId && w.fromSide === selectedTerminal.side && w.toComp === compId && w.toSide === side) ||
      (w.toComp === selectedTerminal.compId && w.toSide === selectedTerminal.side && w.fromComp === compId && w.fromSide === side)
    );

    if (!exists) {
      wires.push({
        id: nextWireId++,
        fromComp: selectedTerminal.compId,
        fromSide: selectedTerminal.side,
        toComp: compId,
        toSide: side,
        current: 0
      });
    }

    clearSelectedTerminal();
    updateStatusText();
    solveCircuit();
  }

  // แตะเส้นสายไฟบน Canvas เพื่อลบสายนั้น
  wireCanvas.addEventListener('pointerdown', (e) => {
    const rect = wireCanvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    for (let i = 0; i < wires.length; i++) {
      const w = wires[i];
      const p1 = getTerminalPos(w.fromComp, w.fromSide);
      const p2 = getTerminalPos(w.toComp, w.toSide);
      if (!p1 || !p2) continue;

      if (pointToSegmentDist(px, py, p1.x, p1.y, p2.x, p2.y) < 14) {
        wires.splice(i, 1);
        solveCircuit();
        return;
      }
    }
  });

  function pointToSegmentDist(px, py, x1, y1, x2, y2) {
    const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
  }

  function getTerminalPos(compId, side) {
    const c = components.find(item => item.id === compId);
    if (!c) return null;
    return {
      x: side === 'left' ? c.x - 56 : c.x + 56,
      y: c.y
    };
  }

  // ==========================================
  // 4. ตัวคำนวณวงจรไฟฟ้า (Nodal Analysis Solver)
  // ==========================================
  function solveCircuit() {
    components.forEach(c => {
      c.current = 0;
      c.el.classList.remove('bulb-lit', 'short-circuit');
    });
    wires.forEach(w => { w.current = 0; });

    const readoutV = document.getElementById('readoutV');
    const readoutI = document.getElementById('readoutI');
    const readoutR = document.getElementById('readoutR');
    const readoutState = document.getElementById('readoutState');

    const batteries = components.filter(c => c.type === 'battery');
    if (batteries.length === 0 || wires.length === 0) {
      readoutV.textContent = '0.00 V';
      readoutI.textContent = '0.00 A';
      readoutR.textContent = '— Ω';
      readoutState.textContent = 'เปิด (OPEN)';
      components.forEach(refreshComponentCard);
      return;
    }

    // รวม Node ด้วย Union-Find สำหรับขั้วที่ต่อสายไฟถึงกัน
    const nodeKeys = [];
    components.forEach(c => {
      nodeKeys.push(`${c.id}_left`, `${c.id}_right`);
    });

    const parent = {};
    nodeKeys.forEach(k => parent[k] = k);
    const find = (k) => parent[k] === k ? k : (parent[k] = find(parent[k]));
    const union = (a, b) => { parent[find(a)] = find(b); };

    wires.forEach(w => {
      union(`${w.fromComp}_${w.fromSide}`, `${w.toComp}_${w.toSide}`);
    });

    // สวิตช์ที่ปิด (ON) และแอมมิเตอร์ มีความต้านทานต่ำมาก (0.001 Ω)
    const uniqueRoots = [...new Set(nodeKeys.map(find))];
    const rootIndex = {};
    uniqueRoots.forEach((r, idx) => rootIndex[r] = idx);

    const N = uniqueRoots.length;
    const M = batteries.length;
    const size = N + M;

    // สร้างเมทริกซ์ Modified Nodal Analysis (G * x = z)
    const A = Array.from({ length: size }, () => Array(size).fill(0));
    const z = Array(size).fill(0);

    // กราวด์อ้างอิงที่โหนด 0
    A[0][0] += 1e6;

    components.forEach(c => {
      if (c.type === 'battery') return;
      if (c.type === 'switch' && !c.isClosed) return; // สวิตช์เปิด = ขาดวงจร

      const rVal = (c.type === 'switch' || c.type === 'ammeter') ? 0.01 : Math.max(0.1, c.val);
      const g = 1 / rVal;
      const n1 = rootIndex[find(`${c.id}_left`)];
      const n2 = rootIndex[find(`${c.id}_right`)];

      A[n1][n1] += g;
      A[n2][n2] += g;
      A[n1][n2] -= g;
      A[n2][n1] -= g;
    });

    batteries.forEach((bat, bIdx) => {
      const nPos = rootIndex[find(`${bat.id}_left`)];
      const nNeg = rootIndex[find(`${bat.id}_right`)];
      const row = N + bIdx;

      A[nPos][row] += 1;
      A[nNeg][row] -= 1;
      A[row][nPos] += 1;
      A[row][nNeg] -= 1;
      // ความต้านทานภายในแบตเตอรี่เล็กน้อย (0.05 Ω) เพื่อป้องกัน Short Circuit หารศูนย์
      A[row][row] -= 0.05;
      z[row] = bat.val;
    });

    const sol = gaussianElimination(A, z);
    if (!sol) return;

    let totalBatV = 0;
    let totalBatI = 0;
    let isShort = false;

    batteries.forEach((bat, bIdx) => {
      const iBat = Math.abs(sol[N + bIdx]);
      bat.current = iBat;
      totalBatV += bat.val;
      totalBatI += iBat;
      if (iBat > 30) {
        isShort = true;
        bat.el.classList.add('short-circuit');
      }
    });

    components.forEach(c => {
      if (c.type === 'battery') return;
      if (c.type === 'switch' && !c.isClosed) {
        c.current = 0;
        return;
      }
      const n1 = rootIndex[find(`${c.id}_left`)];
      const n2 = rootIndex[find(`${c.id}_right`)];
      const vDiff = Math.abs(sol[n1] - sol[n2]);
      const rVal = (c.type === 'switch' || c.type === 'ammeter') ? 0.01 : Math.max(0.1, c.val);
      c.current = vDiff / rVal;

      if (c.type === 'bulb' && c.current > 0.05) {
        c.el.classList.add('bulb-lit');
      }
    });

    // อัปเดตกระแสบนเส้นสายไฟเพื่อให้เห็นจุดอิเล็กตรอนวิ่ง
    wires.forEach(w => {
      const c1 = components.find(c => c.id === w.fromComp);
      const c2 = components.find(c => c.id === w.toComp);
      w.current = Math.max(c1 ? c1.current : 0, c2 ? c2.current : 0);
    });

    components.forEach(refreshComponentCard);

    readoutV.textContent = `${totalBatV.toFixed(1)} V`;
    readoutI.textContent = `${totalBatI.toFixed(2)} A`;
    if (totalBatI > 0.005) {
      const eqR = totalBatV / totalBatI;
      readoutR.textContent = `${eqR.toFixed(2)} Ω`;
      readoutState.textContent = isShort ? 'ลัดวงจร! (SHORT)' : 'ครบวงจร (CLOSED)';
      readoutState.style.color = isShort ? 'var(--status-warn)' : 'var(--status-ok)';
    } else {
      readoutR.textContent = '∞ Ω';
      readoutState.textContent = 'เปิด (OPEN)';
      readoutState.style.color = 'var(--text-primary)';
    }
  }

  function gaussianElimination(A, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let maxRow = i;
      for (let k = i + 1; k < n; k++) {
        if (Math.abs(A[k][i]) > Math.abs(A[maxRow][i])) maxRow = k;
      }
      [A[i], A[maxRow]] = [A[maxRow], A[i]];
      [b[i], b[maxRow]] = [b[maxRow], b[i]];

      if (Math.abs(A[i][i]) < 1e-10) continue;

      for (let k = i + 1; k < n; k++) {
        const factor = A[k][i] / A[i][i];
        for (let j = i; j < n; j++) A[k][j] -= factor * A[i][j];
        b[k] -= factor * b[i];
      }
    }

    const x = Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      if (Math.abs(A[i][i]) < 1e-10) continue;
      let sum = b[i];
      for (let j = i + 1; j < n; j++) sum -= A[i][j] * x[j];
      x[i] = sum / A[i][i];
    }
    return x;
  }

  // ==========================================
  // 5. วาดสายไฟ & แอนิเมชันอิเล็กตรอนไหล
  // ==========================================
  function renderLoop() {
    if (wireCanvas.width) {
      ctx.clearRect(0, 0, wireCanvas.width, wireCanvas.height);
      const accent = getVarColor('--accent');
      const glow = getVarColor('--bulb-glow');

      wires.forEach(w => {
        const p1 = getTerminalPos(w.fromComp, w.fromSide);
        const p2 = getTerminalPos(w.toComp, w.toSide);
        if (!p1 || !p2) return;

        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.strokeStyle = w.current > 0.02 ? glow : accent;
        ctx.lineWidth = w.current > 0.02 ? 3.5 : 2.5;
        ctx.stroke();

        // วาดจุดอิเล็กตรอนเคลื่อนที่เมื่อมีกระแสไหล
        if (w.current > 0.02) {
          const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          const steps = Math.max(2, Math.floor(dist / 28));
          ctx.fillStyle = '#ffffff';
          for (let s = 0; s < steps; s++) {
            const t = ((s / steps) + (electronPhase * Math.min(w.current, 3) * 0.25)) % 1;
            const ex = p1.x + (p2.x - p1.x) * t;
            const ey = p1.y + (p2.y - p1.y) * t;
            ctx.beginPath();
            ctx.arc(ex, ey, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });
    }
    electronPhase += 0.016;
    requestAnimationFrame(renderLoop);
  }
  renderLoop();

  function updateStatusText() {
    if (isWireMode) {
      statusPill.innerHTML = `โหมดเชื่อมสายไฟ: <strong>แตะจุดวงกลมซ้าย/ขวา</strong> ของอุปกรณ์ 2 ตัวเพื่อต่อสาย`;
    } else {
      statusPill.innerHTML = `แตะอุปกรณ์เพื่อปรับค่า • แตะเส้นสายไฟเพื่อลบ • แตะ 2 ครั้งที่อุปกรณ์เพื่อลบ`;
    }
  }

  // ==========================================
  // 6. แถบคลังอุปกรณ์ & โจทย์วงจรสำเร็จรูป
  // ==========================================
  const trayEl = document.getElementById('componentTray');
  catalog.forEach(item => {
    const btn = document.createElement('div');
    btn.className = 'tray-item';
    btn.innerHTML = `
      <span class="sym">${item.icon}</span>
      <span class="lbl">${item.name}</span>
    `;
    btn.addEventListener('click', () => {
      const rect = workspace.getBoundingClientRect();
      const x = rect.width * (0.25 + Math.random() * 0.5);
      const y = rect.height * (0.25 + Math.random() * 0.5);
      spawnComponent(item.type, x, y);
    });
    trayEl.appendChild(btn);
  });

  function clearBoard() {
    components.forEach(c => c.el.remove());
    components = [];
    wires = [];
    clearSelectedTerminal();
    solveCircuit();
    if (hintOverlay) hintOverlay.style.display = 'block';
  }

  document.getElementById('clearBoardBtn').addEventListener('click', clearBoard);

  // โจทย์ตัวอย่างวงจร
  document.querySelectorAll('.preset-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      clearBoard();
      const w = workspace.clientWidth || 360;
      const h = workspace.clientHeight || 340;
      const cx = w / 2;
      const cy = h / 2;
      const p = chip.dataset.preset;

      if (p === 'simple') {
        const bat = spawnComponent('battery', cx, cy + 65, 9);
        const bulb = spawnComponent('bulb', cx, cy - 65, 10);
        wires.push({ id: nextWireId++, fromComp: bat.id, fromSide: 'left', toComp: bulb.id, toSide: 'left', current: 0 });
        wires.push({ id: nextWireId++, fromComp: bat.id, fromSide: 'right', toComp: bulb.id, toSide: 'right', current: 0 });
      } else if (p === 'series') {
        const bat = spawnComponent('battery', cx, cy + 70, 12);
        const b1 = spawnComponent('bulb', cx - 80, cy - 65, 10);
        const b2 = spawnComponent('bulb', cx + 80, cy - 65, 10);
        wires.push({ id: nextWireId++, fromComp: bat.id, fromSide: 'left', toComp: b1.id, toSide: 'left', current: 0 });
        wires.push({ id: nextWireId++, fromComp: b1.id, fromSide: 'right', toComp: b2.id, toSide: 'left', current: 0 });
        wires.push({ id: nextWireId++, fromComp: b2.id, fromSide: 'right', toComp: bat.id, toSide: 'right', current: 0 });
      } else if (p === 'parallel') {
        const bat = spawnComponent('battery', cx - 105, cy, 9);
        const b1 = spawnComponent('bulb', cx + 75, cy - 65, 10);
        const b2 = spawnComponent('bulb', cx + 75, cy + 65, 10);
        wires.push({ id: nextWireId++, fromComp: bat.id, fromSide: 'left', toComp: b1.id, toSide: 'left', current: 0 });
        wires.push({ id: nextWireId++, fromComp: bat.id, fromSide: 'left', toComp: b2.id, toSide: 'left', current: 0 });
        wires.push({ id: nextWireId++, fromComp: bat.id, fromSide: 'right', toComp: b1.id, toSide: 'right', current: 0 });
        wires.push({ id: nextWireId++, fromComp: bat.id, fromSide: 'right', toComp: b2.id, toSide: 'right', current: 0 });
      } else if (p === 'switch') {
        const bat = spawnComponent('battery', cx - 85, cy + 65, 9);
        const sw = spawnComponent('switch', cx + 85, cy + 65);
        const bulb = spawnComponent('bulb', cx, cy - 65, 10);
        wires.push({ id: nextWireId++, fromComp: bat.id, fromSide: 'left', toComp: bulb.id, toSide: 'left', current: 0 });
        wires.push({ id: nextWireId++, fromComp: bulb.id, fromSide: 'right', toComp: sw.id, toSide: 'right', current: 0 });
        wires.push({ id: nextWireId++, fromComp: sw.id, fromSide: 'left', toComp: bat.id, toSide: 'right', current: 0 });
      }
      solveCircuit();
    });
  });

  // ==========================================
  // 7. หน้าต่างปรับค่าอุปกรณ์ (Modal)
  // ==========================================
  const editModal = document.getElementById('editModal');
  const editSlider = document.getElementById('editSlider');
  const editSliderLabel = document.getElementById('editSliderLabel');
  let editingComp = null;

  function openEditModal(comp) {
    editingComp = comp;
    const spec = catalog.find(c => c.type === comp.type);
    document.getElementById('editModalTitle').textContent = `ปรับค่า: ${spec.name}`;
    editSlider.min = spec.min;
    editSlider.max = spec.max;
    editSlider.step = spec.step;
    editSlider.value = comp.val;
    editSliderLabel.textContent = `ค่าปัจจุบัน: ${comp.val} ${spec.unit}`;
    editModal.classList.add('open');
  }

  editSlider.addEventListener('input', () => {
    if (!editingComp) return;
    const spec = catalog.find(c => c.type === editingComp.type);
    editingComp.val = parseFloat(editSlider.value);
    editSliderLabel.textContent = `ค่าปัจจุบัน: ${editingComp.val} ${spec.unit}`;
    refreshComponentCard(editingComp);
    solveCircuit();
  });

  document.getElementById('deleteCompBtn').addEventListener('click', () => {
    if (editingComp) removeComponent(editingComp.id);
    editModal.classList.remove('open');
  });

  document.getElementById('saveEditBtn').addEventListener('click', () => {
    editModal.classList.remove('open');
  });

  document.getElementById('closeEditModal').addEventListener('click', () => {
    editModal.classList.remove('open');
  });
});
