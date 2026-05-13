(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d", { alpha: false });

  const scoreEl = document.getElementById("score");
  const highEl = document.getElementById("highScore");

  const startBtn = document.getElementById("startBtn");
  const pauseBtn = document.getElementById("pauseBtn");
  const restartBtn = document.getElementById("restartBtn");

  const statusLine = document.getElementById("statusLine");

  const speedSelect = document.getElementById("speedSelect");
  const gridSelect = document.getElementById("gridSelect");
  const wallsToggle = document.getElementById("wallsToggle");
  const soundToggle = document.getElementById("soundToggle");

  const tapBtn = document.getElementById("tapBtn");

  const SPEED_MS = {
    slow: 140,
    normal: 105,
    fast: 78,
    insane: 55,
  };

  const LS_KEY = "snake.highScore.v1";

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const eq = (a, b) => a.x === b.x && a.y === b.y;
  const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

  let viewSize = 600; // CSS pixels (square)
  let dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));

  let grid = Number(gridSelect.value) || 20;
  let cell = Math.floor(viewSize / grid);
  let stepMs = SPEED_MS[speedSelect.value] ?? SPEED_MS.normal;

  let running = false;
  let paused = true;
  let gameOver = false;

  /** @type {{x:number,y:number}[]} */
  let snake = [];
  /** @type {{x:number,y:number}} */
  let dir = { x: 1, y: 0 };
  /** @type {{x:number,y:number}} */
  let queuedDir = { x: 1, y: 0 };
  /** @type {{x:number,y:number}} */
  let food = { x: 10, y: 10 };
  let score = 0;
  let highScore = Number(localStorage.getItem(LS_KEY) || "0") || 0;
  highEl.textContent = String(highScore);

  // Sound (tiny WebAudio beeps, no external files).
  let audioCtx = null;
  function beep(freq = 440, durMs = 65, type = "sine", gain = 0.04) {
    if (!soundToggle.checked) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.value = gain;
      osc.connect(g);
      g.connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + durMs / 1000);
    } catch {
      // Ignore audio failures.
    }
  }

  function resizeCanvasToDisplaySize() {
    const rect = canvas.getBoundingClientRect();
    const size = Math.max(280, Math.floor(Math.min(rect.width, rect.height || rect.width)));
    viewSize = size;
    dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const nextW = Math.max(1, Math.floor(viewSize * dpr));
    const nextH = Math.max(1, Math.floor(viewSize * dpr));
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function computeCell() {
    grid = Number(gridSelect.value) || 20;
    resizeCanvasToDisplaySize();
    cell = Math.floor(viewSize / grid);
  }

  function setStatus(text, tone = "neutral") {
    if (!statusLine) return;
    statusLine.textContent = text;
    if (tone === "neutral") statusLine.removeAttribute("data-tone");
    else statusLine.setAttribute("data-tone", tone);
  }

  function resetGame() {
    computeCell();
    stepMs = SPEED_MS[speedSelect.value] ?? SPEED_MS.normal;

    const mid = Math.floor(grid / 2);
    snake = [
      { x: mid - 2, y: mid },
      { x: mid - 1, y: mid },
      { x: mid, y: mid },
    ];
    dir = { x: 1, y: 0 };
    queuedDir = { x: 1, y: 0 };
    score = 0;
    scoreEl.textContent = "0";
    gameOver = false;

    spawnFood();
    draw(); // show initial state
    setStatus("Ready", "neutral");
  }

  function spawnFood() {
    const occupied = new Set(snake.map((p) => `${p.x},${p.y}`));
    let attempts = 0;
    while (attempts++ < 5000) {
      const p = { x: randInt(0, grid - 1), y: randInt(0, grid - 1) };
      if (!occupied.has(`${p.x},${p.y}`)) {
        food = p;
        return;
      }
    }
    // Fallback (should never happen)
    food = { x: 0, y: 0 };
  }

  function trySetDir(next) {
    // Prevent 180-degree turns.
    if (next.x === -dir.x && next.y === -dir.y) return;
    queuedDir = next;
  }

  function endGame(reason) {
    running = false;
    paused = true;
    gameOver = true;
    beep(160, 120, "sawtooth", 0.05);
    setStatus(`Game Over — ${reason ?? "You crashed."} Press Restart or R.`, "danger");
  }

  function togglePause() {
    if (!running) return;
    if (gameOver) return;
    paused = !paused;
    if (paused) {
      setStatus("Paused — press Space (or tap ⏯ / tap the board) to continue.", "neutral");
    } else {
      setStatus("Playing", "good");
      lastStepAt = performance.now();
      requestAnimationFrame(loop);
    }
    beep(paused ? 260 : 520, 60, "triangle", 0.03);
  }

  function start() {
    if (!running) {
      resetGame();
      running = true;
      paused = false;
      setStatus("Playing", "good");
      lastStepAt = performance.now();
      requestAnimationFrame(loop);
      beep(620, 55, "triangle", 0.03);
      return;
    }
    if (paused) togglePause();
  }

  function restart() {
    resetGame();
    running = true;
    paused = false;
    setStatus("Playing", "good");
    lastStepAt = performance.now();
    requestAnimationFrame(loop);
    beep(660, 55, "triangle", 0.03);
  }

  function wrapOrWall(pos) {
    if (wallsToggle.checked) return pos;
    return {
      x: (pos.x + grid) % grid,
      y: (pos.y + grid) % grid,
    };
  }

  function tick() {
    dir = queuedDir;
    const head = snake[snake.length - 1];
    let next = { x: head.x + dir.x, y: head.y + dir.y };

    if (wallsToggle.checked) {
      if (next.x < 0 || next.y < 0 || next.x >= grid || next.y >= grid) {
        endGame("You hit the wall.");
        return;
      }
    } else {
      next = wrapOrWall(next);
    }

    // Self collision (allow moving into the tail only if it will move away this tick).
    const willEat = eq(next, food);
    const tailIndexToIgnore = willEat ? -1 : 0;
    for (let i = 0; i < snake.length + tailIndexToIgnore; i++) {
      if (eq(snake[i], next)) {
        endGame("You ran into yourself.");
        return;
      }
    }

    snake.push(next);
    if (willEat) {
      score += 1;
      scoreEl.textContent = String(score);
      beep(880, 40, "sine", 0.04);
      if (score > highScore) {
        highScore = score;
        highEl.textContent = String(highScore);
        localStorage.setItem(LS_KEY, String(highScore));
      }
      spawnFood();
    } else {
      snake.shift();
    }
  }

  function draw() {
    // Background
    ctx.fillStyle = "#08101d";
    ctx.fillRect(0, 0, viewSize, viewSize);

    // Subtle grid
    ctx.save();
    ctx.globalAlpha = 0.17;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1;
    for (let i = 1; i < grid; i++) {
      const x = i * cell + 0.5;
      const y = i * cell + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, grid * cell);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(grid * cell, y);
      ctx.stroke();
    }
    ctx.restore();

    // Food
    const fx = food.x * cell;
    const fy = food.y * cell;
    const pad = Math.max(2, Math.floor(cell * 0.14));
    const r = Math.max(6, Math.floor((cell - pad * 2) / 2));
    ctx.save();
    const grad = ctx.createRadialGradient(
      fx + cell / 2,
      fy + cell / 2,
      2,
      fx + cell / 2,
      fy + cell / 2,
      r + 10
    );
    grad.addColorStop(0, "rgba(46, 229, 157, 0.95)");
    grad.addColorStop(1, "rgba(46, 229, 157, 0.25)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(fx + cell / 2, fy + cell / 2, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Snake
    const headIndex = snake.length - 1;
    for (let i = 0; i < snake.length; i++) {
      const p = snake[i];
      const x = p.x * cell;
      const y = p.y * cell;
      const inner = Math.max(2, Math.floor(cell * 0.12));

      const t = i / Math.max(1, snake.length - 1);
      const isHead = i === headIndex;
      const base = isHead ? "124,92,255" : "124,92,255";
      const alpha = isHead ? 0.95 : 0.72 + 0.18 * t;

      ctx.fillStyle = `rgba(${base}, ${alpha})`;
      roundRect(ctx, x + inner, y + inner, cell - inner * 2, cell - inner * 2, Math.max(6, cell * 0.22));
      ctx.fill();

      ctx.strokeStyle = "rgba(255,255,255,0.10)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Head "eyes"
    if (snake.length) {
      const h = snake[snake.length - 1];
      const hx = h.x * cell;
      const hy = h.y * cell;
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.28)";

      const ex = hx + cell / 2 + dir.x * (cell * 0.18);
      const ey = hy + cell / 2 + dir.y * (cell * 0.18);
      const perp = { x: -dir.y, y: dir.x };
      const eyeSep = cell * 0.16;
      const eyeR = Math.max(2.5, cell * 0.055);
      ctx.beginPath();
      ctx.arc(ex + perp.x * eyeSep, ey + perp.y * eyeSep, eyeR, 0, Math.PI * 2);
      ctx.arc(ex - perp.x * eyeSep, ey - perp.y * eyeSep, eyeR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Message when not started
    if (!running) {
      drawCenterText("Press Start", "or press Enter", 0.0);
    }
  }

  function drawCenterText(title, subtitle, yOffset = 0) {
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 36px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto";
    ctx.fillText(title, viewSize / 2, viewSize / 2 - 18 + yOffset);
    ctx.fillStyle = "rgba(255,255,255,0.70)";
    ctx.font = "650 16px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto";
    ctx.fillText(subtitle, viewSize / 2, viewSize / 2 + 18 + yOffset);
    ctx.restore();
  }

  function roundRect(ctx2, x, y, w, h, r) {
    const rr = clamp(r, 0, Math.min(w, h) / 2);
    ctx2.beginPath();
    ctx2.moveTo(x + rr, y);
    ctx2.arcTo(x + w, y, x + w, y + h, rr);
    ctx2.arcTo(x + w, y + h, x, y + h, rr);
    ctx2.arcTo(x, y + h, x, y, rr);
    ctx2.arcTo(x, y, x + w, y, rr);
    ctx2.closePath();
  }

  // Game loop with fixed-ish timestep (uses real time to keep consistent speed).
  let lastStepAt = 0;
  function loop(now) {
    if (!running || paused) return;
    if (gameOver) return;

    const elapsed = now - lastStepAt;
    if (elapsed >= stepMs) {
      const steps = Math.min(3, Math.floor(elapsed / stepMs)); // avoid spiral of death
      for (let i = 0; i < steps; i++) tick();
      lastStepAt = now;
    }

    draw();
    requestAnimationFrame(loop);
  }

  // Inputs: keyboard
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if (key === " " || key === "spacebar") {
      e.preventDefault();
      if (!running) start();
      else togglePause();
      return;
    }
    if (key === "enter") {
      e.preventDefault();
      start();
      return;
    }
    if (key === "r") {
      e.preventDefault();
      restart();
      return;
    }

    if (!running || paused) return;

    if (key === "arrowup" || key === "w") {
      e.preventDefault();
      trySetDir({ x: 0, y: -1 });
    } else if (key === "arrowdown" || key === "s") {
      e.preventDefault();
      trySetDir({ x: 0, y: 1 });
    } else if (key === "arrowleft" || key === "a") {
      e.preventDefault();
      trySetDir({ x: -1, y: 0 });
    } else if (key === "arrowright" || key === "d") {
      e.preventDefault();
      trySetDir({ x: 1, y: 0 });
    }
  });

  // Inputs: buttons
  startBtn.addEventListener("click", () => start());
  pauseBtn.addEventListener("click", () => {
    if (!running) start();
    else togglePause();
  });
  restartBtn.addEventListener("click", () => restart());

  // Inputs: dpad
  document.querySelectorAll("[data-dir]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = btn.getAttribute("data-dir");
      if (!running) start();
      if (paused) togglePause();
      if (d === "up") trySetDir({ x: 0, y: -1 });
      if (d === "down") trySetDir({ x: 0, y: 1 });
      if (d === "left") trySetDir({ x: -1, y: 0 });
      if (d === "right") trySetDir({ x: 1, y: 0 });
      beep(420, 30, "triangle", 0.02);
    });
  });
  tapBtn.addEventListener("click", () => {
    if (!running) start();
    else togglePause();
  });

  // Inputs: swipe on canvas
  let touchStart = null;
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      canvas.setPointerCapture?.(e.pointerId);
      touchStart = { x: e.clientX, y: e.clientY, t: performance.now() };
    },
    { passive: true }
  );
  canvas.addEventListener(
    "pointerup",
    (e) => {
      if (!touchStart) return;
      const dx = e.clientX - touchStart.x;
      const dy = e.clientY - touchStart.y;
      const dt = performance.now() - touchStart.t;
      touchStart = null;

      // Tap toggles pause/resume
      const dist = Math.hypot(dx, dy);
      if (dist < 12 && dt < 350) {
        if (!running) start();
        else togglePause();
        return;
      }

      if (!running) start();
      if (paused) togglePause();

      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (Math.max(absX, absY) < 18) return;
      if (absX > absY) {
        trySetDir({ x: dx > 0 ? 1 : -1, y: 0 });
      } else {
        trySetDir({ x: 0, y: dy > 0 ? 1 : -1 });
      }
      beep(420, 30, "triangle", 0.02);
    },
    { passive: true }
  );

  // Settings
  speedSelect.addEventListener("change", () => {
    stepMs = SPEED_MS[speedSelect.value] ?? SPEED_MS.normal;
    if (running && !paused) lastStepAt = performance.now();
  });
  gridSelect.addEventListener("change", () => {
    resetGame();
    running = false;
    paused = true;
    draw();
  });
  wallsToggle.addEventListener("change", () => {
    // no reset required
    beep(480, 35, "sine", 0.02);
  });
  soundToggle.addEventListener("change", () => {
    if (soundToggle.checked) beep(520, 40, "triangle", 0.02);
  });

  // Initialize
  resizeCanvasToDisplaySize();
  resetGame();
  running = false;
  paused = true;
  setStatus("Ready", "neutral");
  draw();

  // Keep the board crisp on resize / DPI changes.
  const ro = new ResizeObserver(() => {
    const wasPaused = paused;
    resizeCanvasToDisplaySize();
    cell = Math.floor(viewSize / grid);
    draw();
    paused = wasPaused;
  });
  ro.observe(canvas);
  window.addEventListener("resize", () => {
    resizeCanvasToDisplaySize();
    cell = Math.floor(viewSize / grid);
    draw();
  });
})();
