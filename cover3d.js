// Lightweight zero-dependency 3D Canvas Cover Engine for AI Pulse Daily
// Inspired by kinetic editorial covers: perspective 3D geodesic core + orbital nodes + pointer/scroll reactivity

export function initCover3D(canvasEl, stageEl) {
  if (!(canvasEl instanceof HTMLCanvasElement)) return () => {};
  const ctx = canvasEl.getContext("2d");
  if (!ctx) return () => {};

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  // Build geodesic icosahedron-like vertices & edges
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]
  ];
  const baseVerts = rawVerts.map(([x, y, z]) => {
    const len = Math.hypot(x, y, z);
    return [x / len, y / len, z / len];
  });

  const edges = [];
  for (let i = 0; i < baseVerts.length; i++) {
    for (let j = i + 1; j < baseVerts.length; j++) {
      const d = Math.hypot(
        baseVerts[i][0] - baseVerts[j][0],
        baseVerts[i][1] - baseVerts[j][1],
        baseVerts[i][2] - baseVerts[j][2]
      );
      if (d < 1.15) edges.push([i, j]);
    }
  }

  // Outer orbital nodes (representing AI sources & models)
  const orbitals = Array.from({ length: 28 }, (_, idx) => {
    const theta = (idx / 28) * Math.PI * 2;
    const phiAng = Math.acos(1 - (2 * (idx + 0.5)) / 28);
    const r = 1.48 + (idx % 3) * 0.22;
    return {
      x: r * Math.sin(phiAng) * Math.cos(theta),
      y: r * Math.sin(phiAng) * Math.sin(theta),
      z: r * Math.cos(phiAng),
      color: idx % 5 === 0 ? "#d2ff00" : idx % 3 === 0 ? "#ff4f28" : "#38bdf8",
      size: idx % 4 === 0 ? 3.2 : 2.1
    };
  });

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rotX = 0.35;
  let rotY = 0.45;
  let targetTiltX = 0;
  let targetTiltY = 0;
  let curTiltX = 0;
  let curTiltY = 0;
  let pulsePower = 0;
  let isVisible = true;
  let rafId = 0;

  function resize() {
    const rect = canvasEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvasEl.width = Math.round(width * dpr);
    canvasEl.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function rotatePoint(p, ax, ay) {
    const cosY = Math.cos(ay);
    const sinY = Math.sin(ay);
    const x1 = p[0] * cosY - p[2] * sinY;
    const z1 = p[0] * sinY + p[2] * cosY;

    const cosX = Math.cos(ax);
    const sinX = Math.sin(ax);
    const y2 = p[1] * cosX - z1 * sinX;
    const z2 = p[1] * sinX + z1 * cosX;
    return [x1, y2, z2];
  }

  function project(p, cx, cy, scale) {
    const fov = 3.4;
    const zDepth = fov + p[2];
    const k = fov / Math.max(0.8, zDepth);
    return {
      sx: cx + p[0] * scale * k,
      sy: cy + p[1] * scale * k,
      z: p[2],
      k
    };
  }

  function renderFrame(timeMs) {
    if (!width || !height) resize();
    if (!width || !height) return;

    ctx.clearRect(0, 0, width, height);

    const scrollFactor = Math.min(1, window.scrollY / 600);
    curTiltX += (targetTiltX - curTiltX) * 0.08;
    curTiltY += (targetTiltY - curTiltY) * 0.08;
    pulsePower *= 0.92;

    const t = timeMs * 0.00055;
    const ax = rotX + curTiltY * 0.45 + scrollFactor * 0.6;
    const ay = rotY + (reducedMotion ? 0 : t) + curTiltX * 0.65;

    const isCompact = width < 520;
    const cx = isCompact ? width * 0.5 : width * 0.72;
    const cy = isCompact ? height * 0.52 : height * 0.5;
    const scale = Math.min(width, height) * (isCompact ? 0.28 : 0.31) * (1 + pulsePower * 0.14);

    // Soft ambient radial glow behind 3D prism
    const grad = ctx.createRadialGradient(cx, cy, scale * 0.15, cx, cy, scale * 2.1);
    grad.addColorStop(0, "rgba(255, 79, 40, 0.24)");
    grad.addColorStop(0.55, "rgba(210, 255, 0, 0.08)");
    grad.addColorStop(1, "rgba(11, 13, 18, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle tilted equatorial orbit ring
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.26 + curTiltX * 0.12);
    ctx.beginPath();
    ctx.ellipse(0, 0, scale * 1.62, scale * 0.46, 0, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(210, 255, 0, 0.22)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();

    // Project core vertices
    const projVerts = baseVerts.map((v) => {
      const r = rotatePoint(v, ax, ay);
      return project(r, cx, cy, scale);
    });

    // Draw icosahedron wireframe edges with depth shading
    for (const [i, j] of edges) {
      const a = projVerts[i];
      const b = projVerts[j];
      const depthAlpha = Math.max(0.14, Math.min(0.88, 0.52 - (a.z + b.z) * 0.22));
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.strokeStyle = a.z + b.z < 0
        ? `rgba(255, 118, 82, ${depthAlpha})`
        : `rgba(148, 163, 184, ${depthAlpha * 0.6})`;
      ctx.lineWidth = a.z + b.z < 0 ? 1.5 : 0.9;
      ctx.stroke();
    }

    // Draw core vertices
    for (const p of projVerts) {
      const r = Math.max(1.8, 3.2 * p.k);
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
      ctx.fillStyle = p.z < 0 ? "#d2ff00" : "rgba(255, 255, 255, 0.45)";
      ctx.fill();
    }

    // Project & depth-sort orbital nodes
    const projOrbitals = orbitals
      .map((o) => {
        const r = rotatePoint([o.x, o.y, o.z], -ax * 0.55, ay * 1.35);
        const p = project(r, cx, cy, scale);
        return { ...o, ...p };
      })
      .sort((a, b) => b.z - a.z);

    for (const node of projOrbitals) {
      const alpha = Math.max(0.2, Math.min(0.95, 0.6 - node.z * 0.25));
      // Connect near-pointer or energized nodes to core center
      if (pulsePower > 0.08 && node.z < 0) {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(node.sx, node.sy);
        ctx.strokeStyle = `rgba(210, 255, 0, ${pulsePower * 0.35})`;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(node.sx, node.sy, node.size * node.k, 0, Math.PI * 2);
      ctx.fillStyle = node.color;
      ctx.globalAlpha = alpha;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Shockwave ring on click/tap
    if (pulsePower > 0.02) {
      ctx.beginPath();
      ctx.arc(cx, cy, scale * (1.2 + (1 - pulsePower) * 1.1), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(210, 255, 0, ${pulsePower * 0.65})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  function loop(ts) {
    if (!isVisible || document.hidden) {
      rafId = 0;
      return;
    }
    renderFrame(ts);
    if (!reducedMotion) {
      rafId = requestAnimationFrame(loop);
    }
  }

  function startLoop() {
    if (reducedMotion) {
      renderFrame(0);
      return;
    }
    if (!rafId && isVisible && !document.hidden) {
      rafId = requestAnimationFrame(loop);
    }
  }

  const pointerTarget = stageEl || canvasEl;
  const onPointerMove = (e) => {
    const rect = pointerTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    targetTiltX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    targetTiltY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    if (stageEl) {
      stageEl.style.setProperty("--mx", `${(50 + targetTiltX * 18).toFixed(1)}%`);
      stageEl.style.setProperty("--my", `${(50 + targetTiltY * 18).toFixed(1)}%`);
    }
  };
  const onPointerLeave = () => {
    targetTiltX = 0;
    targetTiltY = 0;
  };
  const onPulse = () => {
    pulsePower = 1;
    rotY += 0.35;
    if (reducedMotion) renderFrame(0);
  };

  pointerTarget.addEventListener("pointermove", onPointerMove, { passive: true });
  pointerTarget.addEventListener("pointerleave", onPointerLeave, { passive: true });
  pointerTarget.addEventListener("click", onPulse);

  const onVis = () => {
    if (!document.hidden) startLoop();
  };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("resize", resize, { passive: true });

  let io = null;
  if ("IntersectionObserver" in window) {
    io = new IntersectionObserver(
      (entries) => {
        isVisible = Boolean(entries[0]?.isIntersecting);
        if (isVisible) startLoop();
      },
      { threshold: 0.02 }
    );
    io.observe(canvasEl);
  }

  resize();
  startLoop();

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    io?.disconnect();
    pointerTarget.removeEventListener("pointermove", onPointerMove);
    pointerTarget.removeEventListener("pointerleave", onPointerLeave);
    pointerTarget.removeEventListener("click", onPulse);
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("resize", resize);
  };
}
