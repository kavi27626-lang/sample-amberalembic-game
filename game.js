(() => {
  "use strict";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  // Logical coordinate system (matches CSS aspect-ratio 960/580)
  const W = 960;
  const H = 580;

  // UI elements
  const scoreVal = document.getElementById("scoreVal");
  const purityVal = document.getElementById("purityVal");
  const vialVal = document.getElementById("vialVal");
  const livesVal = document.getElementById("livesVal");
  const bestVal = document.getElementById("bestVal");
  const heatBar = document.getElementById("heatBar");
  const distillBar = document.getElementById("distillBar");
  const startOverlay = document.getElementById("startOverlay");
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

  window.addEventListener("keydown", (e) => {
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    keys.add(e.code);
    if (e.code === "Space" && state.mode !== "playing") {
      startGame();
    }
  });

  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
  });

  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    pointerX = ((e.clientX - rect.left) / rect.width) * W;
  });

  canvas.addEventListener("pointerleave", () => {
    pointerX = null;
  });

  startBtn.addEventListener("click", startGame);
  restartBtn.addEventListener("click", startGame);

  // Game state
  const state = {
    mode: "menu", // menu | playing | gameover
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
    scoreVal.textContent = state.score;
    purityVal.textContent = `${Math.round(state.purity)}%`;
    vialVal.textContent = state.vials;
    livesVal.textContent = state.lives;
    heatBar.style.width = `${Math.max(0, Math.min(100, state.heat))}%`;
    distillBar.style.width = `${Math.max(0, Math.min(100, state.distillate))}%`;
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

  // Update loop
  function update(dt) {
    state.time += dt;
    state.shake = Math.max(0, state.shake - dt * 28);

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

    // Move flask
    const moveLeft = keys.has("ArrowLeft") || keys.has("KeyA");
    const moveRight = keys.has("ArrowRight") || keys.has("KeyD");
    const stoking = keys.has("Space") || keys.has("ArrowUp") || keys.has("KeyW");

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
  function drawBackground() {
    const grad = ctx.createRadialGradient(W / 2, H * 0.42, 40, W / 2, H * 0.42, W * 0.65);
    grad.addColorStop(0, "#2f1b0f");
    grad.addColorStop(0.55, "#190f0a");
    grad.addColorStop(1, "#0d0704");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle arched workshop shelf silhouette
    ctx.strokeStyle = "rgba(201, 146, 61, 0.14)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(W / 2, H + 40, 420, Math.PI, 0);
    ctx.stroke();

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
      ctx.fillStyle = "rgba(251, 191, 36, 0.45)";
      ctx.beginPath();
      ctx.arc(x, 52, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Workbench surface
    const benchGrad = ctx.createLinearGradient(0, H - 36, 0, H);
    benchGrad.addColorStop(0, "#3a2212");
    benchGrad.addColorStop(1, "#1b0e07");
    ctx.fillStyle = benchGrad;
    ctx.fillRect(0, H - 36, W, 36);
    ctx.fillStyle = "rgba(242, 200, 107, 0.25)";
    ctx.fillRect(0, H - 36, W, 2);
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

  function render() {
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
    drawDrops();
    drawFlask();
    drawParticlesAndPopups();

    ctx.restore();
  }

  // Main animation loop
  let lastTs = performance.now();
  function loop(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  resetState();
  requestAnimationFrame(loop);
})();
