export function createWelcomePlanet({ welcome, stage, overlay, pause }) {
  const visual = stage.querySelector('.planet-visual');
  const mobile = matchMedia('(max-width: 800px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  let scene, canvas, framing, loading, failed = false;
  let frame = 0, lastFrame = 0, time = 18, entryMotionTime = 0, quality = 1, slowFrames = 0;
  let lastSlot = null, pointer = null, pointerDirty = false;
  let paused = false, onScreen = false, handoff;
  let modalOpen = false;
  let par = [0, 0], target = [0, 0];

  function releaseScene() {
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
    scene?.dispose();
    scene = null;
    canvas?.remove();
    canvas = null;
    framing = null;
    delete stage.dataset.rendered;
    delete visual.dataset.sceneLoading;
    delete visual.dataset.sceneReady;
    pause.hidden = true;
  }

  function fail() {
    failed = true;
    finish();
    releaseScene();
  }

  function draw() {
    if (!scene) return;
    try {
      const width = visual.clientWidth, height = visual.clientHeight;
      if (!width || !height) return;
      if (framing?.width !== width || framing?.height !== height) {
        // Render beyond the landing crop so the full belt exists before entry begins.
        const diameter = Math.min(width, height) * scene.size;
        const side = Math.ceil(diameter * 1.55);
        const x = width * scene.center[0], y = height * scene.center[1];
        framing = { width, height, diameter, side, x, y };
        Object.assign(canvas.style, {
          width: `${side}px`, height: `${side}px`,
          left: `${x - side / 2}px`, top: `${y - side / 2}px`,
        });
      }
      scene.draw({ side: framing.side, size: framing.diameter / framing.side, time, par, quality, entryMotionTime });
      stage.dataset.rendered = 'true';
    } catch {
      fail();
    }
  }

  function canAnimate() {
    return scene && !paused && !reduced.matches && !document.hidden
      && (handoff || (!modalOpen && !welcome.hidden && onScreen));
  }

  function wake() {
    if (!frame && canAnimate()) frame = requestAnimationFrame(tick);
  }

  function tick(now) {
    frame = 0;
    if (handoff && reduced.matches) {
      finish();
      releaseScene();
      return;
    }
    if (!canAnimate()) {
      lastSlot = null;
      return;
    }
    if (pointerDirty && !handoff) {
      pointerDirty = false;
      const box = pointer && visual.getBoundingClientRect();
      if (box?.width && box.height) {
        target = [Math.max(-1, Math.min(1, (pointer.x - box.left) / box.width * 2 - 1)),
          Math.max(-1, Math.min(1, 1 - (pointer.y - box.top) / box.height * 2))];
      } else target = [0, 0];
    }
    // The compositor moves the canvas while WebGL keeps the planet and belt turning.
    const steering = !handoff && Math.hypot(target[0] - par[0], target[1] - par[1]) > .015;
    if (handoff) {
      const gap = handoff.lastRefresh === null ? 0 : now - handoff.lastRefresh;
      handoff.lastRefresh = now;
      // Leave the compositor more room after missed frames; never queue catch-up draws.
      if (gap > 42) {
        handoff.fps = Math.max(12, handoff.fps - (gap > 65 ? 12 : 6));
        handoff.stableFrames = 0;
      } else if (++handoff.stableFrames >= 8) {
        handoff.fps = Math.min(30, handoff.fps + 3);
        handoff.stableFrames = 0;
      }
    }
    const interval = 1000 / (handoff ? handoff.fps : steering ? 30 : 24);
    const elapsed = lastFrame ? now - lastFrame : interval;
    if (!lastFrame || lastSlot === null || now - lastSlot >= interval - 1) {
      // Carry the fractional slot forward rather than losing it to refresh-rate rounding.
      const late = lastSlot === null ? 0 : Math.max(0, now - lastSlot - interval);
      lastSlot = now - (late % interval);
      lastFrame = now;
      const dt = Math.min(elapsed, 70) / 1000;
      time += dt * scene.speed;
      if (handoff) entryMotionTime += dt * (0.4 + Math.min(entryMotionTime * 3, 1.6));
      if (!handoff) {
        par = par.map((value, axis) => value + (target[axis] - value) * (1 - Math.exp(-2.4 * dt)));
        if (elapsed > 65) slowFrames++;
        else slowFrames = Math.max(0, slowFrames - 1);
        if (slowFrames >= 10 && quality > 0.56) {
          quality *= 0.8;
          slowFrames = 0;
        }
      }
      draw();
    }
    wake();
  }

  function canPrepare() {
    return !welcome.hidden && onScreen && !document.hidden && !reduced.matches && !modalOpen
      && ['/', '/home'].includes(location.pathname.replace(/\/+$/, '') || '/');
  }

  async function prepare() {
    if (scene || loading || failed || !canPrepare()) return;
    loading = true;
    visual.dataset.sceneLoading = 'true';
    try {
      const { createAsteroidBeltScene } = await import('./asteroid-belt-scene.js');
      if (!canPrepare()) return;
      canvas = document.createElement('canvas');
      canvas.addEventListener('webglcontextlost', () => { if (scene) fail(); });
      visual.append(canvas);
      const accent = getComputedStyle(stage).getPropertyValue('--hero-accent').trim();
      scene = createAsteroidBeltScene(canvas, { accent, compact: mobile.matches });
      draw();
      if (!scene) return;
      visual.dataset.sceneReady = 'true';
      pause.hidden = !['preview', 'development'].includes(import.meta.env.VITE_APP_ENV);
      wake();
    } catch {
      fail();
    } finally {
      loading = false;
    }
  }

  function finish() {
    if (!handoff) return;
    const { motion, fade, timeout } = handoff;
    handoff = null;
    clearTimeout(timeout);
    motion?.cancel();
    fade?.cancel();
    overlay.hidden = true;
    stage.prepend(visual);
    visual.style.cssText = '';
    if (welcome.hidden) releaseScene();
    else wake();
  }

  function enter({ initial = false } = {}) {
    if (!framing || paused || reduced.matches || document.hidden || !onScreen
      || welcome.hidden || handoff || typeof visual.animate !== 'function') return;
    const box = visual.getBoundingClientRect();
    const { x, y, diameter } = framing;
    const dx = window.innerWidth / 2 - (box.left + x);
    const dy = window.innerHeight / 2 - (box.top + y);
    const scale = Math.min(1.08, Math.min(window.innerWidth, window.innerHeight) * .83 / diameter);
    const duration = initial ? 360 : 1050;
    // Keep the existing render targets through the short handoff.
    lastSlot = null;
    lastFrame = 0;
    entryMotionTime = 0;

    // Move the live artwork out of the landing view before that view is hidden.
    Object.assign(visual.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`,
      height: `${box.height}px`, transformOrigin: `${x}px ${y}px` });
    overlay.append(visual);
    overlay.hidden = false;
    let motion, fade;
    try {
      const timing = { duration, fill: 'forwards' };
      const destination = `translate(${dx}px, ${dy}px) scale(${scale})`;
      // Open the landing crop as the planet moves so the extra debris appears gradually.
      const crop = 'inset(0px)';
      const expanded = `inset(${-framing.side}px)`;
      motion = visual.animate([
        { transform: 'translate(0, 0) scale(1)', clipPath: crop, easing: 'cubic-bezier(.36,0,.24,1)' },
        { transform: destination, clipPath: expanded, offset: 0.72 },
        { transform: destination, clipPath: expanded },
      ], timing);
      fade = overlay.animate([
        { opacity: 1 },
        { opacity: 1, offset: 0.69, easing: 'cubic-bezier(.4,0,.45,1)' },
        { opacity: 0 },
      ], timing);
      // A missing animation event must never leave an overlay covering the library.
      const entry = { motion, fade, timeout: setTimeout(finish, duration + 50),
        lastRefresh: null, stableFrames: 0, fps: 24 };
      handoff = entry;
      wake();
      fade.finished.then(() => { if (handoff === entry) finish(); }, () => {});
    } catch {
      handoff = { motion, fade };
      finish();
    }
  }

  pause.onclick = () => {
    paused = !paused;
    pause.setAttribute('aria-pressed', String(paused));
    if (paused) lastFrame = 0;
    else wake();
  };
  welcome.addEventListener('pointermove', event => {
    if (paused || reduced.matches || !finePointer.matches || mobile.matches) return;
    pointer = { x: event.clientX, y: event.clientY };
    pointerDirty = true;
  }, { passive: true });
  welcome.addEventListener('pointerleave', () => {
    pointer = null;
    pointerDirty = true;
  });

  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    lastFrame = 0;
    if (onScreen) { void prepare(); wake(); }
  }).observe(stage);
  new ResizeObserver(() => { if (!welcome.hidden && !handoff) draw(); }).observe(stage);
  const dialogs = [...document.querySelectorAll('dialog')];
  const dialogObserver = new MutationObserver(() => {
    modalOpen = dialogs.some(dialog => dialog.open);
    lastFrame = 0;
    if (!modalOpen) { void prepare(); wake(); }
  });
  for (const dialog of dialogs) dialogObserver.observe(dialog, { attributes: true, attributeFilter: ['open'] });
  new MutationObserver(() => {
    if (welcome.hidden && !handoff) releaseScene();
    if (!welcome.hidden) void prepare();
  }).observe(welcome, { attributes: true, attributeFilter: ['hidden'] });
  mobile.addEventListener('change', () => {
    finish();
    releaseScene();
    void prepare();
  });
  reduced.addEventListener('change', () => {
    finish();
    if (reduced.matches) releaseScene();
    else void prepare();
  });
  document.addEventListener('visibilitychange', () => {
    lastFrame = 0;
    if (document.hidden) finish();
    else { void prepare(); wake(); }
  });
  window.addEventListener('resize', finish);
  window.addEventListener('pagehide', finish);
  document.addEventListener('pointerdown', finish, { capture: true });
  document.addEventListener('focusin', finish);

  return { enter, finish };
}
