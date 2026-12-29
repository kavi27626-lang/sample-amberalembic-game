(() => {
  "use strict";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  // Logical coordinate system (matches CSS aspect-ratio 960/580)
  const W = 960;
  const H = 580;

  // Responsive HiDPI canvas sizing
  let viewScaleX = 1;
  let viewScaleY = 1;
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayW = Math.max(1, Math.round(rect.width));
    const displayH = Math.max(1, Math.round(rect.height));
    const targetW = Math.round(displayW * dpr);
    const targetH = Math.round(displayH * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    viewScaleX = targetW / W;
    viewScaleY = targetH / H;
  }

  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(resizeCanvas).observe(canvas);
  }

  // UI elements
  const levelVal = document.getElementById("levelVal");
  const scoreVal = document.getElementById("scoreVal");
  const purityVal = document.getElementById("purityVal");
  const vialVal = document.getElementById("vialVal");
  const apertureVal = document.getElementById("apertureVal");
  const rayVal = document.getElementById("rayVal");
  const livesVal = document.getElementById("livesVal");
  const bestVal = document.getElementById("bestVal");
  const heatBar = document.getElementById("heatBar");
  const distillBar = document.getElementById("distillBar");
  const sporeBar = document.getElementById("sporeBar");
  const sporeTimerVal = document.getElementById("sporeTimerVal");
  const nodeChargeList = document.getElementById("nodeChargeList");
  const alignmentMsg = document.getElementById("alignmentMsg");
  const startOverlay = document.getElementById("startOverlay");
  const levelCompleteOverlay = document.getElementById("levelCompleteOverlay");
  const levelCompleteTitle = document.getElementById("levelCompleteTitle");
  const levelCompleteStats = document.getElementById("levelCompleteStats");
  const continueBtn = document.getElementById("continueBtn");
  const gameOverOverlay = document.getElementById("gameOverOverlay");
  const finalStats = document.getElementById("finalStats");
  const startBtn = document.getElementById("startBtn");
  const restartBtn = document.getElementById("restartBtn");

  // Audio (lightweight procedural Web Audio chimes)
  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
  }

  function playTone(freq, duration, type = "sine", gainPeak = 0.08, endFreq = null) {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  // Persistent best score
  const BEST_KEY = "amber_resin_alembic_best";
  let bestScore = Number(localStorage.getItem(BEST_KEY) || 0);
  bestVal.textContent = bestScore;

  // Input state
  const keys = new Set();
  let pointerX = null;
  let draggingNodeId = null;

  function toCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H,
    };
  }

  function recordAction(action) {
    state.playerActions.lastAction = action;
    state.playerActions.lastActionTime = state.time;
    state.playerActions.movesCount += 1;
  }

  function getSelectedNode() {
    if (!state.playerActions.selectedNodeId) return null;
    return state.collimatorNodes.find((n) => n.id === state.playerActions.selectedNodeId) || null;
  }

  // Parallel brass rails for the pressed-flora collimator mechanism
  const RAIL_START_X = 130;
  const RAIL_END_X = W - 150;
  const RAILS = [
    { id: "rail-upper", y: 168, label: "U", allowed: [CHARGE_TYPES.AMBER, CHARGE_TYPES.GOLD, CHARGE_TYPES.NEUTRAL] },
    { id: "rail-center", y: 248, label: "C", allowed: [CHARGE_TYPES.AMBER, CHARGE_TYPES.GOLD, CHARGE_TYPES.NEUTRAL, CHARGE_TYPES.INVERTED] },
    { id: "rail-lower", y: 328, label: "L", allowed: [CHARGE_TYPES.AMBER, CHARGE_TYPES.NEUTRAL, CHARGE_TYPES.INVERTED] },
  ];

  let lastRestrictionWarnTime = 0;

  const NODE_MIN_DIST = 46; // Minimum center-to-center distance between nodes on the same rail

  function nearestRail(y) {
    let best = RAILS[0];
    let bestDist = Math.abs(y - best.y);
    for (let i = 1; i < RAILS.length; i++) {
      const d = Math.abs(y - RAILS[i].y);
      if (d < bestDist) {
        best = RAILS[i];
        bestDist = d;
      }
    }
    return best;
  }

  function syncRailAssignments() {
    const assignments = {
      "rail-upper": [],
      "rail-center": [],
      "rail-lower": [],
    };
    for (const node of state.collimatorNodes) {
      const rail = nearestRail(node.y);
      node.railId = rail.id;
      assignments[rail.id].push(node.id);
    }
    state.railAssignments = assignments;
  }

  function getRailConflict(node, rail) {
    const charge = state.nodeChargeTypes[node.id] || CHARGE_TYPES.NEUTRAL;
    if (!rail.allowed.includes(charge)) {
      return `RESTRICTED: ${charge.toUpperCase()}`;
    }
    const sameChargeOnRail = state.collimatorNodes.some(
      (other) =>
        other.id !== node.id &&
        other.railId === rail.id &&
        (state.nodeChargeTypes[other.id] || CHARGE_TYPES.NEUTRAL) === charge
    );
    if (sameChargeOnRail) {
      return `SAME CHARGE: ${charge.toUpperCase()}`;
    }
    return null;
  }

  function resolveSameRailCollision(node) {
    for (const other of state.collimatorNodes) {
      if (other.id === node.id || other.railId !== node.railId) continue;
      const dx = node.x - other.x;
      const dist = Math.abs(dx);
      if (dist < NODE_MIN_DIST) {
        const dir = dx >= 0 ? 1 : -1;
        node.x = other.x + dir * NODE_MIN_DIST;
        node.x = Math.max(RAIL_START_X, Math.min(RAIL_END_X, node.x));
      }
    }
  }

  function clampNode(node) {
    node.x = Math.max(RAIL_START_X, Math.min(RAIL_END_X, node.x));
    const targetRail = nearestRail(node.y);
    const currentRail = RAILS.find((r) => r.id === node.railId) || targetRail;
    const conflict = getRailConflict(node, targetRail);

    if (!conflict) {
      node.y = targetRail.y;
      node.railId = targetRail.id;
      state.playerActions.activeRail = targetRail.id;
    } else {
      // Keep node on its current valid rail
      node.y = currentRail.y;
      node.railId = currentRail.id;
      if (state.time - lastRestrictionWarnTime > 0.65) {
        lastRestrictionWarnTime = state.time;
        addPopup(node.x, node.y - 34, conflict, "#fca5a5");
        playTone(170, 0.14, "square", 0.05, 130);
      }
    }

    // Prevent overlapping/touching other nodes on the same rail
    resolveSameRailCollision(node);
    syncRailAssignments();
  }

  window.addEventListener("keydown", (e) => {
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    keys.add(e.code);

    // Select collimator nodes with 1, 2, 3
    if (e.code === "Digit1" || e.code === "Digit2" || e.code === "Digit3") {
      const idx = Number(e.code.replace("Digit", "")) - 1;
      const node = state.collimatorNodes[idx];
      if (node) {
        state.playerActions.selectedNodeId = node.id;
        recordAction(`select-${node.id}`);
        playTone(420 + idx * 60, 0.08, "triangle", 0.05);
      }
      return;
    }

    if (e.code === "Escape") {
      state.playerActions.selectedNodeId = null;
      draggingNodeId = null;
      recordAction("deselect-node");
      return;
    }

    // Reset selected node angle with R
    if (e.code === "KeyR") {
      const node = getSelectedNode();
      if (node) {
        node.angle = 0;
        recordAction(`reset-angle-${node.id}`);
        playTone(460, 0.08, "sine", 0.05);
      }
      return;
    }

    // Cycle charge type on selected node with C
    if (e.code === "KeyC") {
      if (state.sporeContamination.isDriftSurge) {
        addPopup(W / 2, 118, "SPORE SURGE: LOCKED", "#d9f99d");
        playTone(160, 0.12, "square", 0.05, 110);
        return;
      }
      const node = getSelectedNode();
      if (node) {
        const order = [CHARGE_TYPES.AMBER, CHARGE_TYPES.GOLD, CHARGE_TYPES.NEUTRAL, CHARGE_TYPES.INVERTED];
        const current = state.nodeChargeTypes[node.id] || CHARGE_TYPES.NEUTRAL;
        const next = order[(order.indexOf(current) + 1) % order.length];
        state.nodeChargeTypes[node.id] = next;
        recordAction(`charge-${node.id}-${next}`);
        playTone(540, 0.09, "triangle", 0.06, 620);
      }
      return;
    }

    if (e.code === "Space" && state.mode !== "playing") {
      startGame();
    }
  });

  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
  });

  canvas.addEventListener("pointerdown", (e) => {
    ensureAudio();
    const pos = toCanvasCoords(e);
    const hit = state.collimatorNodes.find((n) => Math.hypot(pos.x - n.x, pos.y - n.y) <= 28);
    if (hit) {
      state.playerActions.selectedNodeId = hit.id;
      draggingNodeId = hit.id;
      recordAction(`select-${hit.id}`);
      playTone(500, 0.08, "sine", 0.06);
      canvas.setPointerCapture?.(e.pointerId);
    } else {
      state.playerActions.selectedNodeId = null;
      draggingNodeId = null;
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const pos = toCanvasCoords(e);
    if (draggingNodeId) {
      const node = state.collimatorNodes.find((n) => n.id === draggingNodeId);
      if (node) {
        node.x = pos.x;
        node.y = pos.y;
        clampNode(node);
        recordAction(`move-${node.id}`);
      }
      return;
    }
    pointerX = pos.x;
  });

  canvas.addEventListener("pointerup", () => {
    draggingNodeId = null;
  });

  canvas.addEventListener("pointerleave", () => {
    pointerX = null;
    draggingNodeId = null;
  });

  startBtn.addEventListener("click", startGame);
  restartBtn.addEventListener("click", startGame);
  continueBtn.addEventListener("click", advanceLevel);

  function advanceLevel() {
    ensureAudio();
    if (state.currentLevel >= state.maxLevels) {
      startGame();
      return;
    }
    state.currentLevel += 1;
    state.targetAperture.chargeProgress = 0;
    state.targetAperture.status = APERTURE_STATUS.LOCKED;
    state.winLoseConditions.outcome = OUTCOME.NONE;
    state.winLoseConditions.hasWon = false;
    state.winLoseConditions.reason = "";
    // Slightly tilt nodes for the next level so the player has a fresh alignment puzzle
    state.collimatorNodes.forEach((n, i) => {
      const sign = i % 2 === 0 ? 1 : -1;
      n.angle = sign * Math.min(0.42, 0.16 + state.currentLevel * 0.05);
    });
    state.mode = "playing";
    levelCompleteOverlay.classList.add("hidden");
    updateHUD();
    playTone(440, 0.18, "triangle", 0.08, 660);
  }

  // Enumerations for collimator optics & win/lose conditions
  const CHARGE_TYPES = {
    AMBER: "amber",
    GOLD: "gold",
    NEUTRAL: "neutral",
    INVERTED: "inverted",
  };

  const APERTURE_STATUS = {
    LOCKED: "locked",
    CHARGING: "charging",
    ALIGNED: "aligned",
    OPEN: "open",
  };

  const OUTCOME = {
    NONE: "none",
    WIN: "win",
    LOSE: "lose",
  };

  // Game state
  const state = {
    mode: "menu", // menu | playing | gameover

    // --- Custom Amber Resin Alembic optical & progression state ---
    currentLevel: 1,
    maxLevels: 5,
    playerActions: {
      moveLeft: false,
      moveRight: false,
      stoking: false,
      selectedNodeId: null,
      activeRail: null,
      movesCount: 0,
      lastAction: null,
      lastActionTime: 0,
    },
    collimatorNodes: [
      { id: "node-1", x: 240, y: 180, angle: 0 },
      { id: "node-2", x: 480, y: 220, angle: 0 },
      { id: "node-3", x: 720, y: 180, angle: 0 },
    ],
    nodeChargeTypes: {
      "node-1": CHARGE_TYPES.AMBER,
      "node-2": CHARGE_TYPES.NEUTRAL,
      "node-3": CHARGE_TYPES.GOLD,
    },
    railAssignments: {
      "rail-upper": ["node-1", "node-3"],
      "rail-center": ["node-2"],
      "rail-lower": [],
    },
    rayAlignment: {
      angleDeg: 0,
      targetAngleDeg: 0,
      toleranceDeg: 6,
      isAligned: false,
      accuracy: 0, // 0..1
      pathPoints: [],
    },
    targetAperture: {
      status: APERTURE_STATUS.LOCKED, // locked | charging | aligned | open
      x: W - 72,
      y: H - 100,
      radius: 26,
      chargeProgress: 0, // 0..100
      requiredCharge: 100,
    },
    sporeContamination: {
      level: 0, // 0..100
      threshold: 100,
      ratePerSec: 0,
      activeSpores: [],
      isContaminated: false,
    },
    winLoseConditions: {
      outcome: OUTCOME.NONE, // none | win | lose
      reason: "",
      targetVials: 3,
      maxSporeLevel: 100,
      minIntegrity: 1,
      hasWon: false,
      hasLost: false,
    },

    // --- Core distillation metrics ---
    score: 0,
    vials: 0,
    purity: 100,
    lives: 3,
    heat: 22,       // 0..100 (stoking raises heat; >95 overheats)
    rawResin: 0,    // 0..100 inside the flask
    distillate: 0,  // 0..100 distilled into current vial
    time: 0,
    spawnTimer: 0,
    shake: 0,
    flask: {
      x: W / 2,
      y: H - 92,
      vx: 0,
      radius: 44,
      mouthW: 66,
    },
    drops: [],
    particles: [],
    popups: [],
    bubbles: [],
    tubeDrops: [],
  };

  function resetState() {
    state.currentLevel = 1;
    state.playerActions = {
      moveLeft: false,
      moveRight: false,
      stoking: false,
      selectedNodeId: null,
      activeRail: null,
      movesCount: 0,
      lastAction: null,
      lastActionTime: 0,
    };
    state.collimatorNodes = [
      { id: "node-1", x: 240, y: 168, angle: 0, railId: "rail-upper" },
      { id: "node-2", x: 480, y: 248, angle: 0.22, railId: "rail-center" },
      { id: "node-3", x: 700, y: 328, angle: 0, railId: "rail-lower" },
    ];
    state.nodeChargeTypes = {
      "node-1": CHARGE_TYPES.AMBER,
      "node-2": CHARGE_TYPES.NEUTRAL,
      "node-3": CHARGE_TYPES.GOLD,
    };
    state.railAssignments = {
      "rail-upper": ["node-1", "node-3"],
      "rail-center": ["node-2"],
      "rail-lower": [],
    };
    state.rayAlignment = {
      angleDeg: 0,
      targetAngleDeg: 0,
      toleranceDeg: 6,
      isAligned: false,
      accuracy: 0,
      pathPoints: [],
    };
    state.targetAperture = {
      status: APERTURE_STATUS.LOCKED,
      x: W - 72,
      y: H - 100,
      radius: 26,
      chargeProgress: 0,
      requiredCharge: 100,
    };
    state.sporeContamination = {
      level: 0,
      threshold: 100,
      ratePerSec: 0,
      activeSpores: [],
      isContaminated: false,
    };
    state.winLoseConditions = {
      outcome: OUTCOME.NONE,
      reason: "",
      targetVials: 3,
      maxSporeLevel: 100,
      minIntegrity: 1,
      hasWon: false,
      hasLost: false,
    };

    state.score = 0;
    state.vials = 0;
    state.purity = 100;
    state.lives = 3;
    state.heat = 24;
    state.rawResin = 22;
    state.distillate = 0;
    state.time = 0;
    state.spawnTimer = 0.6;
    state.shake = 0;
    state.flask.x = W / 2;
    state.flask.vx = 0;
    state.drops = [];
    state.particles = [];
    state.popups = [];
    state.bubbles = [];
    state.tubeDrops = [];
    updateHUD();
  }

  function startGame() {
    ensureAudio();
    resetState();
    state.mode = "playing";
    startOverlay.classList.add("hidden");
    levelCompleteOverlay.classList.add("hidden");
    gameOverOverlay.classList.add("hidden");
    playTone(320, 0.25, "triangle", 0.09, 540);
  }

  function endGame() {
    state.mode = "gameover";
    if (state.score > bestScore) {
      bestScore = state.score;
      localStorage.setItem(BEST_KEY, String(bestScore));
      bestVal.textContent = bestScore;
    }
    finalStats.textContent = `Amber: ${state.score} • Vials: ${state.vials} • Best: ${bestScore}`;
    gameOverOverlay.classList.remove("hidden");
    playTone(180, 0.45, "sawtooth", 0.1, 65);
  }

  function updateHUD() {
    levelVal.textContent = `${state.currentLevel}/${state.maxLevels}`;
    scoreVal.textContent = state.score;
    purityVal.textContent = `${Math.round(state.purity)}%`;
    vialVal.textContent = state.vials;
    apertureVal.textContent = state.targetAperture.status.toUpperCase();
    apertureVal.classList.toggle("aligned", state.targetAperture.status === APERTURE_STATUS.ALIGNED);
    apertureVal.classList.toggle("open", state.targetAperture.status === APERTURE_STATUS.OPEN);
    rayVal.textContent = `${Math.round(state.rayAlignment.accuracy * 100)}%`;
    livesVal.textContent = state.lives;
    heatBar.style.width = `${Math.max(0, Math.min(100, state.heat))}%`;
    distillBar.style.width = `${Math.max(0, Math.min(100, state.distillate))}%`;
    sporeBar.style.width = `${Math.max(0, Math.min(100, state.sporeContamination.level))}%`;
    const totalSec = Math.max(0, Math.floor(state.time));
    const mm = String(Math.floor(totalSec / 60)).padStart(2, "0");
    const ss = String(totalSec % 60).padStart(2, "0");
    sporeTimerVal.textContent = `${mm}:${ss}`;
    if (nodeChargeList) {
      nodeChargeList.innerHTML = state.collimatorNodes
        .map((node, idx) => {
          const charge = state.nodeChargeTypes[node.id] || CHARGE_TYPES.NEUTRAL;
          return `<span class="node-chip ${charge}">N${idx + 1}: ${charge.toUpperCase()}</span>`;
        })
        .join("");
    }
    if (alignmentMsg) {
      const results = state.rayAlignment.pathPoints || [];
      const validCount = results.filter((r) => r.isValid).length;
      const hasMisaligned = results.some((r) => r.reason === "misaligned-angle" || r.reason === "duplicate-charge");

      alignmentMsg.classList.remove("aligned", "misaligned");
      if (state.targetAperture.status === APERTURE_STATUS.OPEN) {
        alignmentMsg.textContent = "Aperture Open — Pure Alignment!";
        alignmentMsg.classList.add("aligned");
      } else if (state.rayAlignment.isAligned) {
        alignmentMsg.textContent = `All Rays Aligned (${Math.round(state.targetAperture.chargeProgress)}%)`;
        alignmentMsg.classList.add("aligned");
      } else if (hasMisaligned) {
        alignmentMsg.textContent = `Misaligned (${validCount}/${RAILS.length}) — Adjust Angle (Q/E)`;
        alignmentMsg.classList.add("misaligned");
      } else {
        alignmentMsg.textContent = `Aligning Rays (${validCount}/${RAILS.length})`;
      }
    }
  }

  // Spawners
  function spawnDrop() {
    const difficulty = 1 + state.time / 45;
    const roll = Math.random();
    let kind = "amber";
    if (roll < 0.24 + Math.min(0.18, state.time / 240)) {
      kind = "soot";
    } else if (roll < 0.4) {
      kind = "gold";
    }

    const x = 90 + Math.random() * (W - 180);
    const speed = (130 + Math.random() * 55) * difficulty * (kind === "gold" ? 1.15 : 1);
    const radius = kind === "gold" ? 11 : kind === "soot" ? 14 : 13;

    state.drops.push({
      x,
      y: 44,
      vy: speed,
      vx: (Math.random() - 0.5) * 20,
      radius,
      kind,
      wobble: Math.random() * Math.PI * 2,
    });
  }

  function emitParticles(x, y, color, count = 10, speed = 120) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 25 + Math.random() * speed;
      state.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 20,
        life: 0.4 + Math.random() * 0.45,
        maxLife: 0.85,
        size: 2 + Math.random() * 3.5,
        color,
      });
    }
  }

  function addPopup(x, y, text, color) {
    state.popups.push({ x, y, text, color, life: 0.9, maxLife: 0.9 });
  }

  function damageFlask(reason, popupX, popupY) {
    state.lives = Math.max(0, state.lives - 1);
    state.purity = Math.max(10, state.purity - 12);
    state.shake = 12;
    addPopup(popupX, popupY, reason, "#ff7b72");
    emitParticles(popupX, popupY, "#ff5c52", 16, 160);
    playTone(130, 0.22, "square", 0.08, 70);
    if (state.lives <= 0) {
      endGame();
    }
  }

  function validateRayAlignment(dt) {
    const LANE_REQUIREMENTS = [
      { railId: "rail-upper", label: "Lane 1 (A1)", requiredCharges: [CHARGE_TYPES.AMBER, CHARGE_TYPES.GOLD] },
      { railId: "rail-lower", label: "Lane 2 (A2)", requiredCharges: [CHARGE_TYPES.GOLD, CHARGE_TYPES.NEUTRAL, CHARGE_TYPES.INVERTED] },
    ];
    const results = [];
    let validCount = 0;

    for (const lane of LANE_REQUIREMENTS) {
      const rail = RAILS.find((r) => r.id === lane.railId);
      if (!rail) continue;
      const y = rail.y;
      const nodesOnRail = state.collimatorNodes
        .filter((n) => n.railId === rail.id)
        .sort((a, b) => a.x - b.x);

      const lastNode = nodesOnRail[nodesOnRail.length - 1];
      const outAngle = lastNode ? (lastNode.angle || 0) : 0;
      const segStart = lastNode ? lastNode.x : RAIL_START_X - 18;
      const endX = RAIL_END_X + 18;
      const endY = y + Math.tan(outAngle) * (endX - segStart);

      // Check for duplicate charges and lane-specific charge requirement
      const charges = nodesOnRail.map((n) => state.nodeChargeTypes[n.id] || CHARGE_TYPES.NEUTRAL);
      const hasDuplicateCharge = new Set(charges).size !== charges.length;
      const meetsLaneCharge = charges.some((c) => lane.requiredCharges.includes(c));

      let isValid = false;
      let reason = "aligned";
      if (nodesOnRail.length === 0) {
        reason = "no-node";
      } else if (hasDuplicateCharge) {
        reason = "duplicate-charge";
      } else if (!meetsLaneCharge) {
        reason = "wrong-charge";
      } else if (Math.abs(endY - y) > 18) {
        reason = "misaligned-angle";
      } else {
        isValid = true;
        validCount += 1;
      }

      results.push({
        railId: rail.id,
        label: lane.label,
        startX: RAIL_START_X - 18,
        endX,
        y,
        endY,
        isValid,
        reason,
      });
    }

    const accuracy = validCount / LANE_REQUIREMENTS.length;
    state.rayAlignment.accuracy = accuracy;
    state.rayAlignment.isAligned = validCount === LANE_REQUIREMENTS.length;
    state.rayAlignment.pathPoints = results;

    if (state.rayAlignment.isAligned) {
      state.targetAperture.chargeProgress = Math.min(
        state.targetAperture.requiredCharge,
        state.targetAperture.chargeProgress + 35 * dt
      );
      if (state.targetAperture.chargeProgress >= state.targetAperture.requiredCharge) {
        if (state.targetAperture.status !== APERTURE_STATUS.OPEN) {
          state.targetAperture.status = APERTURE_STATUS.OPEN;
          state.winLoseConditions.outcome = OUTCOME.WIN;
          state.winLoseConditions.hasWon = true;
          state.winLoseConditions.reason =
            "All parallel rays aligned into the target apertures with no same-charge rail collisions!";
          addPopup(W / 2, 118, "OBJECTIVE COMPLETE!", "#86efac");
          emitParticles(RAIL_END_X + 26, RAILS[1].y, "#86efac", 22, 150);
          playTone(523.25, 0.16, "sine", 0.09, 659.25);
          setTimeout(() => playTone(783.99, 0.24, "sine", 0.08), 90);
          if (state.mode === "playing") {
            state.mode = "levelcomplete";
            const isFinal = state.currentLevel >= state.maxLevels;
            levelCompleteTitle.textContent = isFinal ? "Conservatory Mastered!" : `Level ${state.currentLevel} Complete`;
            levelCompleteStats.textContent = `${state.winLoseConditions.reason} Amber: ${state.score}`;
            continueBtn.textContent = isFinal ? "Play Again" : "Continue";
            levelCompleteOverlay.classList.remove("hidden");
          }
        }
      } else {
        state.targetAperture.status = APERTURE_STATUS.ALIGNED;
      }
    } else {
      state.targetAperture.chargeProgress = Math.max(
        0,
        state.targetAperture.chargeProgress - 20 * dt
      );
      state.targetAperture.status =
        validCount > 0 ? APERTURE_STATUS.CHARGING : APERTURE_STATUS.LOCKED;
    }
  }

  // Update loop
  function update(dt) {
    state.time += dt;
    state.shake = Math.max(0, state.shake - dt * 28);
    validateRayAlignment(dt);

    // Passive bubbles inside the flask
    if (Math.random() < (state.heat / 100) * 14 * dt && state.rawResin > 8) {
      state.bubbles.push({
        x: state.flask.x + (Math.random() - 0.5) * 46,
        y: state.flask.y + 18,
        vy: 30 + (state.heat / 100) * 55,
        r: 2 + Math.random() * 3.5,
        life: 0.55 + Math.random() * 0.4,
      });
    }

    if (state.mode !== "playing") {
      // Gentle idle animation
      for (let i = state.bubbles.length - 1; i >= 0; i--) {
        const b = state.bubbles[i];
        b.y -= b.vy * dt;
        b.life -= dt;
        if (b.life <= 0) state.bubbles.splice(i, 1);
      }
      return;
    }

    // Move selected collimator node with keyboard (when a node is selected)
    const selectedNode = getSelectedNode();
    const moveLeft = keys.has("ArrowLeft") || keys.has("KeyA");
    const moveRight = keys.has("ArrowRight") || keys.has("KeyD");
    const moveUp = keys.has("ArrowUp") || keys.has("KeyW");
    const moveDown = keys.has("ArrowDown") || keys.has("KeyS");
    const stoking = keys.has("Space") || (!selectedNode && (keys.has("ArrowUp") || keys.has("KeyW")));

    state.playerActions.moveLeft = moveLeft;
    state.playerActions.moveRight = moveRight;
    state.playerActions.stoking = stoking;

    if (selectedNode) {
      const nodeSpeed = 240;
      let moved = false;
      if (moveLeft) { selectedNode.x -= nodeSpeed * dt; moved = true; }
      if (moveRight) { selectedNode.x += nodeSpeed * dt; moved = true; }
      if (moveUp) { selectedNode.y -= nodeSpeed * dt; moved = true; }
      if (moveDown) { selectedNode.y += nodeSpeed * dt; moved = true; }
      if (keys.has("KeyQ")) {
        if (!state.sporeContamination.isDriftSurge) {
          selectedNode.angle = Math.max(-0.85, selectedNode.angle - 1.6 * dt);
          recordAction(`rotate-${selectedNode.id}`);
        } else if (state.time - lastRestrictionWarnTime > 0.7) {
          lastRestrictionWarnTime = state.time;
          addPopup(selectedNode.x, selectedNode.y - 34, "SURGE: WAIT", "#d9f99d");
        }
      }
      if (keys.has("KeyE")) {
        if (!state.sporeContamination.isDriftSurge) {
          selectedNode.angle = Math.min(0.85, selectedNode.angle + 1.6 * dt);
          recordAction(`rotate-${selectedNode.id}`);
        } else if (state.time - lastRestrictionWarnTime > 0.7) {
          lastRestrictionWarnTime = state.time;
          addPopup(selectedNode.x, selectedNode.y - 34, "SURGE: WAIT", "#d9f99d");
        }
      }
      if (moved) {
        clampNode(selectedNode);
        recordAction(`move-${selectedNode.id}`);
      }
      state.flask.vx *= Math.pow(0.001, dt);
    } else {
      const accel = 1800;
      if (moveLeft) {
        state.flask.vx -= accel * dt;
        pointerX = null;
      } else if (moveRight) {
        state.flask.vx += accel * dt;
        pointerX = null;
      } else if (pointerX !== null) {
        const dx = pointerX - state.flask.x;
        state.flask.vx = dx * 9;
      } else {
        state.flask.vx *= Math.pow(0.001, dt);
      }
    }

    state.flask.vx = Math.max(-520, Math.min(520, state.flask.vx));
    state.flask.x += state.flask.vx * dt;
    state.flask.x = Math.max(92, Math.min(W - 92, state.flask.x));

    // Heat & distillation dynamics
    if (stoking) {
      state.heat += 36 * dt;
    } else {
      state.heat -= 18 * dt;
    }
    state.heat = Math.max(10, Math.min(100, state.heat));

    if (state.heat >= 99.5) {
      state.heat = 62;
      damageFlask("OVERHEAT!", state.flask.x, state.flask.y - 54);
    }

    // Distill raw resin into vials when heat is in the sweet spot (> 38%)
    if (state.rawResin > 0 && state.heat > 38) {
      const heatFactor = (state.heat - 30) / 70;
      const rate = 22 * heatFactor * dt;
      const converted = Math.min(state.rawResin, rate);
      state.rawResin -= converted;
      state.distillate += converted * 1.45;

      if (Math.random() < 0.25) {
        state.tubeDrops.push({ t: 0, speed: 0.9 + heatFactor * 0.6 });
      }
    }

    // Completed vial!
    if (state.distillate >= 100) {
      state.distillate -= 100;
      state.vials += 1;
      const bonus = Math.round(100 * (state.purity / 100));
      state.score += bonus;
      state.purity = Math.min(100, state.purity + 4);
      addPopup(W - 72, H - 150, `VIAL +${bonus}`, "#fde047");
      emitParticles(W - 72, H - 120, "#fbbf24", 18, 130);
      playTone(523.25, 0.16, "sine", 0.09, 659.25);
      setTimeout(() => playTone(783.99, 0.22, "sine", 0.08), 80);
    }

    // Spore contamination timer & moving spore particles
    if (state.mode === "playing") {
      const rate = 2.4 + state.currentLevel * 0.55;
      state.sporeContamination.ratePerSec = rate;
      state.sporeContamination.level = Math.min(
        state.sporeContamination.threshold,
        state.sporeContamination.level + rate * dt
      );
      state.sporeContamination.isContaminated = state.sporeContamination.level >= 60;
      const cyclePhase = state.time % 10;
      state.sporeContamination.isDriftSurge = cyclePhase >= 7;

      // Spawn drifting spore particles across the conservatory
      if (state.sporeContamination.activeSpores.length < 18 && Math.random() < 2.5 * dt) {
        state.sporeContamination.activeSpores.push({
          x: -16,
          y: 90 + Math.random() * (H - 180),
          vx: 38 + Math.random() * 44,
          vy: (Math.random() - 0.5) * 18,
          r: 2.5 + Math.random() * 3.5,
          phase: Math.random() * Math.PI * 2,
        });
      }
      for (let i = state.sporeContamination.activeSpores.length - 1; i >= 0; i--) {
        const sp = state.sporeContamination.activeSpores[i];
        sp.phase += dt * 3;
        sp.x += sp.vx * dt;
        sp.y += (sp.vy + Math.sin(sp.phase) * 16) * dt;
        if (sp.x > W + 24) state.sporeContamination.activeSpores.splice(i, 1);
      }

      if (state.sporeContamination.level >= state.sporeContamination.threshold) {
        state.winLoseConditions.outcome = OUTCOME.LOSE;
        state.winLoseConditions.hasLost = true;
        state.winLoseConditions.reason = "Spore contamination overwhelmed the conservatory!";
        endGame();
      }
    }

    // Spawn falling drops
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnDrop();
      const baseInterval = Math.max(0.42, 1.05 - state.time / 120);
      state.spawnTimer = baseInterval + Math.random() * 0.35;
    }

    // Update drops
    const catchY = state.flask.y - 34;
    for (let i = state.drops.length - 1; i >= 0; i--) {
      const d = state.drops[i];
      d.wobble += dt * 4.5;
      d.y += d.vy * dt;
      d.x += Math.sin(d.wobble) * 14 * dt + d.vx * dt;

      // Catch check against flask mouth
      const dx = Math.abs(d.x - state.flask.x);
      const dy = Math.abs(d.y - catchY);
      if (dy < 20 && dx < state.flask.mouthW * 0.55 + d.radius * 0.5) {
        state.drops.splice(i, 1);
        if (d.kind === "soot") {
          damageFlask("SOOT!", d.x, d.y);
        } else {
          const isGold = d.kind === "gold";
          const pts = isGold ? 45 : 20;
          state.score += pts;
          state.rawResin = Math.min(100, state.rawResin + (isGold ? 24 : 14));
          state.purity = Math.min(100, state.purity + (isGold ? 2 : 0.5));
          emitParticles(d.x, d.y, isGold ? "#fef08a" : "#f59e0b", isGold ? 14 : 9, 100);
          addPopup(d.x, d.y - 10, `+${pts}`, isGold ? "#fef08a" : "#fbbf24");
          playTone(isGold ? 660 : 440, 0.12, "sine", 0.06, isGold ? 880 : 520);
        }
        continue;
      }

      // Remove offscreen drops
      if (d.y > H + 30) {
        state.drops.splice(i, 1);
      }
    }

    // Update tube drops
    for (let i = state.tubeDrops.length - 1; i >= 0; i--) {
      state.tubeDrops[i].t += state.tubeDrops[i].speed * dt;
      if (state.tubeDrops[i].t >= 1) state.tubeDrops.splice(i, 1);
    }

    // Update bubbles
    for (let i = state.bubbles.length - 1; i >= 0; i--) {
      const b = state.bubbles[i];
      b.y -= b.vy * dt;
      b.life -= dt;
      if (b.life <= 0) state.bubbles.splice(i, 1);
    }

    // Update particles
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 180 * dt;
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

    // Update popups
    for (let i = state.popups.length - 1; i >= 0; i--) {
      const pop = state.popups[i];
      pop.y -= 42 * dt;
      pop.life -= dt;
      if (pop.life <= 0) state.popups.splice(i, 1);
    }

    updateHUD();
  }

  // Rendering helpers
  function drawLeaf(x, y, length, width, angle, color, veinColor = "rgba(255,255,255,0.18)") {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(length * 0.45, -width, length, 0);
    ctx.quadraticCurveTo(length * 0.45, width, 0, 0);
    ctx.fill();
    ctx.strokeStyle = veinColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(2, 0);
    ctx.lineTo(length * 0.85, 0);
    ctx.stroke();
    ctx.restore();
  }

  function drawFern(x, y, scale, tilt, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(scale, scale);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(8, -42, 22, -78);
    ctx.stroke();
    for (let i = 1; i <= 7; i++) {
      const t = i / 8;
      const fx = 22 * t * t + 8 * t * (1 - t);
      const fy = -78 * t * t - 42 * t * (1 - t);
      const size = (1 - t * 0.55) * 18;
      drawLeaf(fx, fy, size, size * 0.34, -0.45, color);
      drawLeaf(fx, fy, size, size * 0.34, Math.PI + 0.55, color);
    }
    ctx.restore();
  }

  function drawPressedFlowerFrame(x, y, w, h, petalColor, centerColor, stemAngle = 0.08) {
    ctx.save();
    ctx.translate(x, y);

    // Subtle shadow behind frame
    ctx.fillStyle = "rgba(18, 28, 20, 0.25)";
    ctx.fillRect(-w / 2 + 4, -h / 2 + 5, w, h);

    // Aged parchment matting
    ctx.fillStyle = "rgba(244, 236, 214, 0.88)";
    ctx.fillRect(-w / 2, -h / 2, w, h);

    // Brass / wood frame border
    ctx.strokeStyle = "#b08446";
    ctx.lineWidth = 3;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = "rgba(92, 68, 36, 0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10);

    // Pressed stem & tiny leaves
    ctx.save();
    ctx.rotate(stemAngle);
    ctx.strokeStyle = "#4d6b43";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.32);
    ctx.quadraticCurveTo(-4, 4, 0, -h * 0.14);
    ctx.stroke();
    drawLeaf(-1, h * 0.1, 13, 4.5, -0.5, "#5c7d4f");
    drawLeaf(1, h * 0.16, 12, 4, Math.PI + 0.5, "#5c7d4f");

    // Pressed flower petals
    const py = -h * 0.14;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      drawLeaf(Math.cos(a) * 2, py + Math.sin(a) * 2, 11, 4.5, a, petalColor);
    }
    ctx.fillStyle = centerColor;
    ctx.beginPath();
    ctx.arc(0, py, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  function drawPottedPlant(x, y, potW, potH, variant) {
    ctx.save();
    ctx.translate(x, y);

    // Leaves rising from the pot
    if (variant === "fern") {
      drawFern(-6, -potH + 4, 0.78, -0.35, "#3f6f46");
      drawFern(0, -potH + 4, 0.92, 0.04, "#4e8755");
      drawFern(6, -potH + 4, 0.75, 0.38, "#355e3b");
    } else {
      drawLeaf(-4, -potH + 2, 34, 13, -2.25, "#3e7045");
      drawLeaf(2, -potH + 2, 40, 15, -1.65, "#4d8a55");
      drawLeaf(5, -potH + 2, 35, 13, -1.05, "#35613b");
      drawLeaf(-10, -potH + 4, 24, 10, -2.6, "#55945d");
      drawLeaf(10, -potH + 4, 24, 10, -0.55, "#4a8251");
    }

    // Terracotta pot body
    const potGrad = ctx.createLinearGradient(-potW / 2, 0, potW / 2, 0);
    potGrad.addColorStop(0, "#7c4028");
    potGrad.addColorStop(0.5, "#b36544");
    potGrad.addColorStop(1, "#6b3621");
    ctx.fillStyle = potGrad;
    ctx.beginPath();
    ctx.moveTo(-potW * 0.44, -potH);
    ctx.lineTo(potW * 0.44, -potH);
    ctx.lineTo(potW * 0.32, 0);
    ctx.lineTo(-potW * 0.32, 0);
    ctx.closePath();
    ctx.fill();

    // Terracotta rim
    ctx.fillStyle = "#c0704c";
    ctx.fillRect(-potW * 0.5, -potH - 6, potW, 8);
    ctx.restore();
  }

  function drawHangingVine(startX, startY, length, swayPhase) {
    ctx.save();
    const sway = Math.sin(state.time * 0.9 + swayPhase) * 6;
    ctx.strokeStyle = "#365e3b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.quadraticCurveTo(startX + sway * 0.5, startY + length * 0.5, startX + sway, startY + length);
    ctx.stroke();

    const count = Math.floor(length / 24);
    for (let i = 1; i <= count; i++) {
      const t = i / (count + 0.5);
      const vx = startX + sway * t * t;
      const vy = startY + length * t;
      const dir = i % 2 === 0 ? 0.45 : Math.PI - 0.45;
      drawLeaf(vx, vy, 13 + (1 - t) * 5, 5.5, dir, i % 3 === 0 ? "#5a915e" : "#3f7045");
    }
    ctx.restore();
  }

  function drawBackground() {
    // Soft sunlit conservatory sky / frosted glass wash
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, "#d8e6d5");
    skyGrad.addColorStop(0.32, "#8fb097");
    skyGrad.addColorStop(0.68, "#3e5c4a");
    skyGrad.addColorStop(1, "#223429");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle sunlit upper dome glow
    const sunGlow = ctx.createRadialGradient(W * 0.24, 40, 20, W * 0.24, 40, 460);
    sunGlow.addColorStop(0, "rgba(255, 248, 214, 0.72)");
    sunGlow.addColorStop(0.45, "rgba(255, 244, 196, 0.22)");
    sunGlow.addColorStop(1, "rgba(255, 244, 196, 0)");
    ctx.fillStyle = sunGlow;
    ctx.fillRect(0, 0, W, H);

    // Arched Victorian glass walls & iron mullions
    ctx.strokeStyle = "rgba(42, 61, 49, 0.55)";
    ctx.lineWidth = 4;
    for (let x = 120; x < W; x += 120) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H - 36);
      ctx.stroke();
    }
    // Horizontal glazing bars
    ctx.lineWidth = 3;
    for (const y of [130, 270, 410]) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    // Grand conservatory arches along the upper glass wall
    ctx.strokeStyle = "rgba(42, 61, 49, 0.65)";
    ctx.lineWidth = 5;
    for (let cx = 180; cx <= W - 180; cx += 300) {
      ctx.beginPath();
      ctx.arc(cx, 150, 148, Math.PI, 0);
      ctx.stroke();
    }

    // Soft distant foliage silhouettes outside the glass
    ctx.fillStyle = "rgba(52, 84, 62, 0.22)";
    ctx.beginPath();
    ctx.arc(110, 320, 120, 0, Math.PI * 2);
    ctx.arc(240, 360, 95, 0, Math.PI * 2);
    ctx.arc(760, 330, 130, 0, Math.PI * 2);
    ctx.arc(890, 365, 100, 0, Math.PI * 2);
    ctx.fill();

    // Diagonal soft natural sunbeams drifting across the glass
    ctx.save();
    ctx.fillStyle = "rgba(255, 250, 224, 0.09)";
    const beamOffsets = [0, 220, 490];
    for (let i = 0; i < beamOffsets.length; i++) {
      const bx = beamOffsets[i] + Math.sin(state.time * 0.25 + i) * 8;
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx + 110, 0);
      ctx.lineTo(bx + 360, H - 36);
      ctx.lineTo(bx + 210, H - 36);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Framed pressed flowers mounted on the glass wall mullions
    drawPressedFlowerFrame(120, 200, 56, 74, "#d97a7a", "#f2c86b", -0.06);
    drawPressedFlowerFrame(240, 335, 52, 68, "#e6b85c", "#7a4e26", 0.08);
    drawPressedFlowerFrame(720, 205, 56, 74, "#9d8bc4", "#f5d77f", 0.05);
    drawPressedFlowerFrame(840, 338, 50, 66, "#e09f7d", "#6e472b", -0.09);

    // Additional pressed-flora decorations & split-lane architecture in Level 2+
    if (state.currentLevel >= 2) {
      drawPressedFlowerFrame(360, 120, 44, 58, "#e88da8", "#f9e07f", -0.04);
      drawPressedFlowerFrame(600, 120, 44, 58, "#7eb89c", "#f7e8a4", 0.06);
      drawPressedFlowerFrame(480, 415, 48, 62, "#c89fe0", "#f2c86b", -0.05);

      // Subtle vertical brass split-lane divider behind the rails
      ctx.save();
      ctx.strokeStyle = "rgba(218, 165, 82, 0.35)";
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(W / 2, RAILS[0].y - 26);
      ctx.lineTo(W / 2, RAILS[2].y + 26);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Floating sunlit dust motes / pollen specks
    ctx.fillStyle = "rgba(255, 249, 214, 0.45)";
    for (let i = 0; i < 16; i++) {
      const mx = ((i * 137 + state.time * (8 + (i % 4) * 3)) % W);
      const my = 70 + ((i * 89 + Math.sin(state.time * 0.6 + i) * 18) % (H - 140));
      const mr = 1.2 + (i % 3) * 0.6;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Lush hanging vines from the overhead ironwork
    drawHangingVine(78, 36, 175, 0.2);
    drawHangingVine(156, 36, 118, 1.4);
    drawHangingVine(342, 36, 92, 2.3);
    drawHangingVine(624, 36, 98, 0.8);
    drawHangingVine(804, 36, 128, 1.9);
    drawHangingVine(886, 36, 182, 3.1);

    // Overhead brass condenser pipe
    const pipeGrad = ctx.createLinearGradient(0, 16, 0, 42);
    pipeGrad.addColorStop(0, "#5c3b18");
    pipeGrad.addColorStop(0.5, "#d8a34a");
    pipeGrad.addColorStop(1, "#4d2f12");
    ctx.fillStyle = pipeGrad;
    ctx.fillRect(50, 22, W - 100, 16);

    // Drip spigots along the pipe
    for (let x = 140; x <= W - 140; x += 170) {
      ctx.fillStyle = "#b9802f";
      ctx.fillRect(x - 6, 36, 12, 14);
      ctx.fillStyle = "rgba(251, 191, 36, 0.65)";
      ctx.beginPath();
      ctx.arc(x, 52, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Botanical bench decorations: potted plants on the left & right edges
    drawPottedPlant(56, H - 36, 52, 42, "fern");
    drawPottedPlant(124, H - 36, 42, 34, "broad");
    drawPottedPlant(802, H - 36, 40, 32, "fern");

    // Wooden conservatory workbench surface
    const benchGrad = ctx.createLinearGradient(0, H - 36, 0, H);
    benchGrad.addColorStop(0, "#5a3c24");
    benchGrad.addColorStop(1, "#2a190e");
    ctx.fillStyle = benchGrad;
    ctx.fillRect(0, H - 36, W, 36);
    ctx.fillStyle = "rgba(242, 200, 107, 0.35)";
    ctx.fillRect(0, H - 36, W, 2);

    // Subtle dark vignette at edges to keep focus on the alembic & falling resin
    const vig = ctx.createRadialGradient(W / 2, H * 0.5, W * 0.3, W / 2, H * 0.5, W * 0.62);
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(18, 26, 20, 0.42)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  }

  function drawReceiverVial() {
    const vx = W - 72;
    const vy = H - 100;
    const vw = 44;
    const vh = 68;

    // Vial glow
    if (state.distillate > 20) {
      const glow = ctx.createRadialGradient(vx, vy + 10, 6, vx, vy + 10, 64);
      glow.addColorStop(0, `rgba(251, 191, 36, ${(state.distillate / 100) * 0.35})`);
      glow.addColorStop(1, "rgba(251, 191, 36, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(vx, vy + 10, 64, 0, Math.PI * 2);
      ctx.fill();
    }

    // Liquid inside vial
    const fillH = Math.max(0, (state.distillate / 100) * (vh - 8));
    if (fillH > 0) {
      const liqGrad = ctx.createLinearGradient(vx, vy + vh - fillH, vx, vy + vh);
      liqGrad.addColorStop(0, "#fef08a");
      liqGrad.addColorStop(1, "#d97706");
      ctx.fillStyle = liqGrad;
      ctx.fillRect(vx - vw / 2 + 4, vy + vh - 4 - fillH, vw - 8, fillH);
    }

    // Glass outline
    ctx.strokeStyle = "rgba(245, 222, 179, 0.6)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(vx - vw / 2, vy, vw, vh, 8);
    ctx.stroke();

    // Brass cap
    ctx.fillStyle = "#c9923d";
    ctx.fillRect(vx - 14, vy - 10, 28, 10);
  }

  function drawSwanTube() {
    const startX = state.flask.x + 28;
    const startY = state.flask.y - 28;
    const endX = W - 72;
    const endY = H - 110;
    const ctrlX = (startX + endX) / 2 + 40;
    const ctrlY = Math.min(startY, endY) - 120;

    ctx.save();
    ctx.strokeStyle = "rgba(245, 222, 179, 0.25)";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
    ctx.stroke();

    // Glowing distillate droplets moving along quadratic curve
    for (const td of state.tubeDrops) {
      const t = td.t;
      const omt = 1 - t;
      const x = omt * omt * startX + 2 * omt * t * ctrlX + t * t * endX;
      const y = omt * omt * startY + 2 * omt * t * ctrlY + t * t * endY;
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawFlask() {
    const { x, y, radius } = state.flask;

    // Burner flame under the flask
    const flameH = 10 + (state.heat / 100) * 32 + Math.sin(state.time * 28) * 4;
    const flameGrad = ctx.createRadialGradient(x, H - 36, 2, x, H - 36 - flameH * 0.4, flameH * 1.1);
    flameGrad.addColorStop(0, "#fff7d1");
    flameGrad.addColorStop(0.45, "#f59e0b");
    flameGrad.addColorStop(1, "rgba(239, 68, 68, 0)");
    ctx.fillStyle = flameGrad;
    ctx.beginPath();
    ctx.ellipse(x, H - 36 - flameH * 0.35, 18 + (state.heat / 100) * 10, flameH, 0, 0, Math.PI * 2);
    ctx.fill();

    // Clipped molten resin inside flask
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y + 6, radius - 3, 0, Math.PI * 2);
    ctx.clip();

    const fillRatio = Math.max(0, Math.min(1, state.rawResin / 100));
    const liquidTop = y + radius - fillRatio * (radius * 1.6);
    const liqGrad = ctx.createLinearGradient(x, liquidTop, x, y + radius);
    liqGrad.addColorStop(0, "#fcd34d");
    liqGrad.addColorStop(0.5, "#f59e0b");
    liqGrad.addColorStop(1, "#92400e");
    ctx.fillStyle = liqGrad;
    ctx.fillRect(x - radius, liquidTop, radius * 2, radius * 2);

    // Rising bubbles
    ctx.fillStyle = "rgba(255, 250, 210, 0.65)";
    for (const b of state.bubbles) {
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Glass alembic bulb
    ctx.strokeStyle = state.heat > 80 ? "#fca5a5" : "rgba(249, 235, 210, 0.78)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y + 6, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Glass highlight arc
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y + 6, radius - 8, Math.PI * 1.08, Math.PI * 1.5);
    ctx.stroke();

    // Brass catch funnel / neck
    const mouthGrad = ctx.createLinearGradient(x - 32, y - 40, x + 32, y - 40);
    mouthGrad.addColorStop(0, "#8f5d1e");
    mouthGrad.addColorStop(0.5, "#f2c86b");
    mouthGrad.addColorStop(1, "#7c4f17");
    ctx.fillStyle = mouthGrad;
    ctx.beginPath();
    ctx.moveTo(x - 18, y - 30);
    ctx.lineTo(x + 18, y - 30);
    ctx.lineTo(x + 34, y - 44);
    ctx.lineTo(x - 34, y - 44);
    ctx.closePath();
    ctx.fill();

    // Brass tripod legs
    ctx.strokeStyle = "#b9802f";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(x - 32, y + 36);
    ctx.lineTo(x - 42, H - 36);
    ctx.moveTo(x + 32, y + 36);
    ctx.lineTo(x + 42, H - 36);
    ctx.stroke();
  }

  function drawDrops() {
    for (const d of state.drops) {
      ctx.save();
      ctx.translate(d.x, d.y);

      if (d.kind === "soot") {
        ctx.fillStyle = "#2b2525";
        ctx.strokeStyle = "#991b1b";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, d.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Ember crack
        ctx.fillStyle = "#ef4444";
        ctx.beginPath();
        ctx.arc(-3, -2, 3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const isGold = d.kind === "gold";
        const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, d.radius * 2.2);
        glow.addColorStop(0, isGold ? "rgba(254, 240, 138, 0.7)" : "rgba(245, 158, 11, 0.55)");
        glow.addColorStop(1, "rgba(245, 158, 11, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, d.radius * 2.2, 0, Math.PI * 2);
        ctx.fill();

        // Teardrop resin shape
        ctx.fillStyle = isGold ? "#fef08a" : "#f59e0b";
        ctx.beginPath();
        ctx.moveTo(0, -d.radius * 1.35);
        ctx.quadraticCurveTo(d.radius * 1.15, 0, 0, d.radius);
        ctx.quadraticCurveTo(-d.radius * 1.15, 0, 0, -d.radius * 1.35);
        ctx.fill();

        ctx.fillStyle = "rgba(255,255,255,0.65)";
        ctx.beginPath();
        ctx.arc(-d.radius * 0.28, d.radius * 0.08, d.radius * 0.22, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawParticlesAndPopups() {
    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.font = "bold 18px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    for (const pop of state.popups) {
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.globalAlpha = 1;
  }

  function drawCollimatorRails() {
    ctx.save();

    // Left & right brass vertical frame stanchions holding the parallel rails
    const stanchionGrad = ctx.createLinearGradient(RAIL_START_X - 24, 0, RAIL_START_X - 8, 0);
    stanchionGrad.addColorStop(0, "#6b4417");
    stanchionGrad.addColorStop(0.5, "#e0b059");
    stanchionGrad.addColorStop(1, "#5c3912");
    ctx.fillStyle = stanchionGrad;
    ctx.fillRect(RAIL_START_X - 22, RAILS[0].y - 24, 14, RAILS[2].y - RAILS[0].y + 48);
    ctx.fillRect(RAIL_END_X + 8, RAILS[0].y - 24, 14, RAILS[2].y - RAILS[0].y + 48);

    // Parallel brass rails with recessed groove & calibration ticks
    for (const rail of RAILS) {
      const y = rail.y;
      const railGrad = ctx.createLinearGradient(0, y - 6, 0, y + 6);
      railGrad.addColorStop(0, "#754c1c");
      railGrad.addColorStop(0.4, "#f0c86d");
      railGrad.addColorStop(1, "#543310");
      ctx.fillStyle = railGrad;
      ctx.fillRect(RAIL_START_X - 10, y - 5, RAIL_END_X - RAIL_START_X + 20, 10);

      // Recessed inner slider channel
      ctx.fillStyle = "rgba(22, 14, 9, 0.65)";
      ctx.fillRect(RAIL_START_X - 2, y - 2, RAIL_END_X - RAIL_START_X + 4, 4);

      // Fine graduation tick marks along each rail
      ctx.strokeStyle = "rgba(242, 200, 107, 0.38)";
      ctx.lineWidth = 1;
      for (let tx = RAIL_START_X; tx <= RAIL_END_X; tx += 36) {
        ctx.beginPath();
        ctx.moveTo(tx, y - 9);
        ctx.lineTo(tx, y - 5);
        ctx.stroke();
      }

      // Riveted brass end caps
      ctx.fillStyle = "#c9923d";
      ctx.beginPath();
      ctx.arc(RAIL_START_X - 15, y, 4, 0, Math.PI * 2);
      ctx.arc(RAIL_END_X + 15, y, 4, 0, Math.PI * 2);
      ctx.fill();

      // Allowed charge symbols on the left side of each rail
      const symMap = { amber: "◆", gold: "✦", neutral: "○", inverted: "▾" };
      const colMap = { amber: "#fcd34d", gold: "#fef08a", neutral: "#e7d8c5", inverted: "#e9d5ff" };
      ctx.font = "bold 11px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      let sx = RAIL_START_X - 28;
      for (const ch of rail.allowed) {
        ctx.fillStyle = colMap[ch];
        ctx.fillText(symMap[ch], sx, y);
        sx -= 14;
      }
    }

    // Subtle lane header labels for the dual-lane collimator network
    ctx.font = "bold 10px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(252, 211, 77, 0.78)";
    ctx.fillText("LANE 1 · WARM (◆ / ✦) → A1", RAIL_START_X, RAILS[0].y - 18);
    ctx.fillStyle = "rgba(233, 213, 255, 0.78)";
    ctx.fillText("LANE 2 · PRISM (✦ / ○ / ▾) → A2", RAIL_START_X, RAILS[2].y + 22);

    ctx.restore();
  }

  function drawParallelLightRays() {
    const chargeRayColors = {
      amber: { outer: "rgba(245, 158, 11, 0.28)", core: "rgba(252, 211, 77, 0.85)" },
      gold: { outer: "rgba(254, 240, 138, 0.34)", core: "rgba(255, 251, 200, 0.95)" },
      neutral: { outer: "rgba(244, 236, 214, 0.2)", core: "rgba(255, 250, 235, 0.65)" },
      inverted: { outer: "rgba(192, 132, 252, 0.28)", core: "rgba(233, 213, 255, 0.85)" },
    };

    const pulse = 0.85 + Math.sin(state.time * 4.5) * 0.15;
    let alignedRails = 0;

    ctx.save();
    for (const rail of RAILS) {
      const y = rail.y;
      const nodesOnRail = state.collimatorNodes
        .filter((n) => n.railId === rail.id)
        .sort((a, b) => a.x - b.x);

      let segStart = RAIL_START_X - 18;
      let currentCharge = "neutral";

      for (const node of nodesOnRail) {
        const pal = chargeRayColors[currentCharge] || chargeRayColors.neutral;
        ctx.strokeStyle = pal.outer;
        ctx.lineWidth = 10 * pulse;
        ctx.beginPath();
        ctx.moveTo(segStart, y);
        ctx.lineTo(node.x, y);
        ctx.stroke();

        ctx.strokeStyle = pal.core;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(segStart, y);
        ctx.lineTo(node.x, y);
        ctx.stroke();

        segStart = node.x;
        currentCharge = state.nodeChargeTypes[node.id] || CHARGE_TYPES.NEUTRAL;
      }

      // Final segment exiting the last node (bent by its angle) toward the right collector
      const lastNode = nodesOnRail[nodesOnRail.length - 1];
      const outAngle = lastNode ? (lastNode.angle || 0) : 0;
      const dx = RAIL_END_X + 18 - segStart;
      const endX = RAIL_END_X + 18;
      const endY = y + Math.tan(outAngle) * dx;
      const endPal = chargeRayColors[currentCharge] || chargeRayColors.neutral;
      ctx.strokeStyle = endPal.outer;
      ctx.lineWidth = (nodesOnRail.length > 0 ? 12 : 6) * pulse;
      ctx.beginPath();
      ctx.moveTo(segStart, y);
      ctx.lineTo(endX, endY);
      ctx.stroke();

      ctx.strokeStyle = endPal.core;
      ctx.lineWidth = nodesOnRail.length > 0 ? 2.8 : 1.6;
      ctx.beginPath();
      ctx.moveTo(segStart, y);
      ctx.lineTo(endX, endY);
      ctx.stroke();

      // Left emitter glow dot
      ctx.fillStyle = "#fef08a";
      ctx.beginPath();
      ctx.arc(RAIL_START_X - 18, y, 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Only mount target apertures on the two target rails (A1: upper, A2: lower)
      const isTargetRail = rail.id === "rail-upper" || rail.id === "rail-lower";
      if (!isTargetRail) {
        continue;
      }

      const apertureX = RAIL_END_X + 26;
      const hitAligned = nodesOnRail.length > 0 && Math.abs(endY - y) <= 18;
      if (hitAligned) {
        alignedRails += 1;
      }

      // Aperture glow when receiving a correctly aligned ray
      if (hitAligned) {
        const aGlow = ctx.createRadialGradient(apertureX, y, 3, apertureX, y, 24);
        aGlow.addColorStop(0, "rgba(134, 239, 172, 0.7)");
        aGlow.addColorStop(1, "rgba(134, 239, 172, 0)");
        ctx.fillStyle = aGlow;
        ctx.beginPath();
        ctx.arc(apertureX, y, 24, 0, Math.PI * 2);
        ctx.fill();
      }

      // Brass aperture bezel
      ctx.fillStyle = hitAligned ? "rgba(34, 197, 94, 0.35)" : "rgba(20, 14, 10, 0.75)";
      ctx.strokeStyle = hitAligned ? "#86efac" : "#c9923d";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(apertureX, y, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner aperture iris dot
      ctx.fillStyle = hitAligned ? "#bbf7d0" : "rgba(242, 200, 107, 0.28)";
      ctx.beginPath();
      ctx.arc(apertureX, y, hitAligned ? 5.5 : 3.5, 0, Math.PI * 2);
      ctx.fill();

      // Aperture label (A1, A2)
      ctx.fillStyle = hitAligned ? "#bbf7d0" : "rgba(242, 200, 107, 0.72)";
      ctx.font = "bold 10px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const apLabel = rail.id === "rail-upper" ? "A1" : "A2";
      ctx.fillText(apLabel, apertureX + 18, y);
    }
    ctx.restore();

    // Update live ray alignment accuracy for the HUD
    const accuracy = alignedRails / RAILS.length;
    state.rayAlignment.accuracy = accuracy;
    state.rayAlignment.isAligned = accuracy >= 1;
    state.targetAperture.status =
      accuracy >= 1
        ? APERTURE_STATUS.ALIGNED
        : accuracy > 0
          ? APERTURE_STATUS.CHARGING
          : APERTURE_STATUS.LOCKED;
  }

  function drawCollimatorNodes() {
    drawCollimatorRails();
    drawParallelLightRays();
    const nodes = state.collimatorNodes;
    if (!nodes.length) return;

    // Draw subtle optical ray path connecting nodes toward the target aperture
    ctx.save();
    ctx.strokeStyle = "rgba(254, 240, 138, 0.38)";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(nodes[0].x, nodes[0].y);
    for (let i = 1; i < nodes.length; i++) {
      ctx.lineTo(nodes[i].x, nodes[i].y);
    }
    ctx.lineTo(state.targetAperture.x, state.targetAperture.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    const chargeColors = {
      amber: { fill: "rgba(245, 158, 11, 0.9)", glow: "rgba(245, 158, 11, 0.5)", stroke: "#fcd34d", symbol: "◆", label: "AMBER" },
      gold: { fill: "rgba(254, 240, 138, 0.92)", glow: "rgba(254, 240, 138, 0.55)", stroke: "#fef08a", symbol: "✦", label: "GOLD" },
      neutral: { fill: "rgba(184, 152, 114, 0.78)", glow: "rgba(184, 152, 114, 0.28)", stroke: "#e7d8c5", symbol: "○", label: "NEUTRAL" },
      inverted: { fill: "rgba(192, 132, 252, 0.88)", glow: "rgba(192, 132, 252, 0.5)", stroke: "#e9d5ff", symbol: "▾", label: "INVERT" },
    };

    nodes.forEach((node, idx) => {
      const charge = state.nodeChargeTypes[node.id] || CHARGE_TYPES.NEUTRAL;
      const palette = chargeColors[charge] || chargeColors.neutral;
      const isSelected = state.playerActions.selectedNodeId === node.id;

      ctx.save();
      ctx.translate(node.x, node.y);

      // Soft outer glow
      const glowR = isSelected ? 40 : 28;
      const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, glowR);
      glow.addColorStop(0, palette.glow);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Selection ring
      if (isSelected) {
        ctx.strokeStyle = "#fef08a";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, 27 + Math.sin(state.time * 6) * 1.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Brass outer bezel
      ctx.strokeStyle = "#c9923d";
      ctx.lineWidth = 3.5;
      ctx.fillStyle = "rgba(28, 18, 12, 0.82)";
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner charged lens
      ctx.fillStyle = palette.fill;
      ctx.strokeStyle = palette.stroke;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Distinct charge symbol inside lens
      ctx.fillStyle = "#1c1006";
      ctx.font = "bold 13px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(palette.symbol, 0, 0.5);

      // Directional lens pointer showing node angle
      ctx.save();
      ctx.rotate(node.angle || 0);
      ctx.fillStyle = palette.stroke;
      ctx.beginPath();
      ctx.moveTo(22, 0);
      ctx.lineTo(16, -4);
      ctx.lineTo(16, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Node id & charge badge pill below node for high readability
      const badgeText = `N${idx + 1} · ${palette.label}`;
      ctx.font = "bold 10px system-ui, -apple-system, sans-serif";
      const tw = ctx.measureText(badgeText).width;
      const pw = tw + 12;
      const ph = 15;
      ctx.fillStyle = "rgba(18, 12, 8, 0.82)";
      ctx.strokeStyle = palette.stroke;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-pw / 2, 24, pw, ph, 7);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = palette.stroke;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeText, 0, 24 + ph / 2 + 0.5);

      ctx.restore();
    });
  }

  function drawTutorialBanner() {
    if (state.currentLevel !== 1 || state.mode !== "playing") return;
    ctx.save();
    const bx = W / 2;
    const by = 74;
    const bw = 620;
    const bh = 32;
    ctx.fillStyle = "rgba(22, 30, 24, 0.72)";
    ctx.strokeStyle = "rgba(242, 200, 107, 0.45)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx - bw / 2, by - bh / 2, bw, bh, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f9ebd2";
    ctx.font = "600 12.5px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const text = state.rayAlignment.isAligned
      ? "Tutorial Complete! All conservatory rays are aligned with the target apertures."
      : "Tutorial Room: Click N2 (or press 2), then press Q / R to straighten its ray into the aperture.";
    ctx.fillText(text, bx, by + 0.5);
    ctx.restore();
  }

  function render() {
    ctx.setTransform(viewScaleX, 0, 0, viewScaleY, 0, 0);
    ctx.save();
    if (state.shake > 0.2) {
      ctx.translate(
        (Math.random() - 0.5) * state.shake,
        (Math.random() - 0.5) * state.shake
      );
    }

    drawBackground();
    drawSwanTube();
    drawReceiverVial();
    drawCollimatorNodes();
    drawDrops();
    drawFlask();
    if (state.sporeContamination.activeSpores.length > 0) {
      ctx.save();
      for (const sp of state.sporeContamination.activeSpores) {
        const sg = ctx.createRadialGradient(sp.x, sp.y, 1, sp.x, sp.y, sp.r * 2.8);
        sg.addColorStop(0, "rgba(190, 242, 100, 0.85)");
        sg.addColorStop(0.5, "rgba(132, 204, 22, 0.35)");
        sg.addColorStop(1, "rgba(192, 132, 252, 0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.r * 2.8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#d9f99d";
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.r * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Visible warning indicator when spore contamination is high (>= 60%) or during a drift surge
    if ((state.sporeContamination.isContaminated || state.sporeContamination.isDriftSurge) && state.mode === "playing") {
      const pulse = 0.14 + Math.sin(state.time * 7) * 0.08;
      ctx.save();
      ctx.strokeStyle = `rgba(163, 230, 53, ${pulse + 0.35})`;
      ctx.lineWidth = 8;
      ctx.strokeRect(4, 4, W - 8, H - 8);

      ctx.fillStyle = "rgba(30, 20, 36, 0.82)";
      ctx.strokeStyle = "#bef264";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(W / 2 - 160, 14, 320, 26, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#d9f99d";
      ctx.font = "bold 11.5px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const warnText = state.sporeContamination.isDriftSurge
        ? "SPORE SURGE: ALIGNMENT LOCKED (WAIT)"
        : `SPORE WARNING: ${Math.round(state.sporeContamination.level)}% CONTAMINATED`;
      ctx.fillText(warnText, W / 2, 27.5);
      ctx.restore();
    }

    drawParticlesAndPopups();
    drawTutorialBanner();

    ctx.restore();
  }

  // Main animation loop (smooth delta-time with tab-visibility guard)
  let lastTs = performance.now();
  let rafId = 0;
  function loop(ts) {
    const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    update(dt);
    render();
    rafId = requestAnimationFrame(loop);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      lastTs = performance.now();
    }
  });

  resetState();
  render();
  rafId = requestAnimationFrame(loop);
})();
