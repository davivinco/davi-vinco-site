/* ============================================================
   DAVI VINCO: the stage (Three.js)
   The page's ground is a wall of real 3D tiles, fixed to the screen.
   - Hero: tiles rise and fall, requests travel as light through the
     channels between them, and a click sends a wave across the wall.
   - Between chapters: each tile turns over to the next colour.
   - Elsewhere: flat colour, so the text has a quiet ground.
   The camera always faces the wall; pointer parallax uses an off-axis
   projection, so the grid itself never leans.
   Without WebGL, or with reduced motion, the chapters keep their
   flat CSS backgrounds.
   ============================================================ */

import * as THREE from "three";

const MAX = 6;       // chapters on screen at once
const PACKETS = 6;   // requests travelling in the hero
const SEGS = PACKETS * 3;
const SHOCKS = 4;
const THICK = 0.16;  // tile thickness, in cells
const COLORS = { dark: "#1c1d21", blue: "#2254f4", paper: "#f0f0ec" };
const GRID = { dark: 1, blue: 0, paper: 0 };

const canvas = document.getElementById("stage");
const chapters = [...document.querySelectorAll(".chapter[data-ground]")];
const hero = document.getElementById("top");
const heroLine = document.querySelector(".hero-line");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

const GRAIN = `
  uniform float uTime;
  float noise(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec3 grain(vec3 c) { return c + (noise(gl_FragCoord.xy * 0.73 + fract(uTime) * 91.0) - 0.5) * 0.028; }`;

/* the plane behind the tiles: chapter colours, darker in the channels, plus the light trails */
const BACK_FRAG = `
  precision highp float;
  uniform vec2 uRes;
  uniform float uDpr, uCell, uTrail;
  uniform vec3 uCol[${MAX}];
  uniform float uEdge[${MAX}];
  uniform float uGrid[${MAX}];
  uniform float uLive;            // where the hero ends, in css px
  uniform vec4 uQuiet;            // the hero line, l t r b: the light dims behind it
  uniform vec4 uSeg[${SEGS}];     // x1 y1 x2 y2, head first
  uniform float uOff[${SEGS}];    // distance from the head to the start of the segment
  ${GRAIN}
  void main() {
    vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
    float cy = (floor(px.y / uCell) + 0.5) * uCell;
    vec3 col = uCol[${MAX - 1}]; float grid = uGrid[${MAX - 1}];
    float near = 1e6; bool have = false;
    for (int i = 0; i < ${MAX}; i++) {
      if (!have && px.y < uEdge[i]) { col = uCol[i]; grid = uGrid[i]; have = true; }
      near = min(near, abs(cy - uEdge[i]));
    }
    float show = max(grid, 1.0 - smoothstep(uCell * 0.8, uCell * 1.6, near));
    col = mix(col, col * 0.72, show);
    float live = 1.0 - smoothstep(uLive - uCell * 2.0, uLive - uCell, px.y);
    vec2 away = max(max(uQuiet.xy - px, px - uQuiet.zw), 0.0);
    live *= mix(0.12, 1.0, smoothstep(0.0, uCell * 0.6, length(away)));
    if (live > 0.0) {
      float glow = 0.0, core = 0.0;
      for (int i = 0; i < ${SEGS}; i++) {
        vec2 a = uSeg[i].xy, ab = uSeg[i].zw - a;
        float len = length(ab);
        float t = len > 0.0 ? clamp(dot(px - a, ab) / (len * len), 0.0, 1.0) : 0.0;
        float d = distance(px, a + ab * t);
        float k = clamp(1.0 - (uOff[i] + t * len) / uTrail, 0.0, 1.0);
        glow = max(glow, k * k * exp(-d / (uCell * 0.10)));
        core = max(core, k * k * exp(-d * d / 3.0));
      }
      col += live * (vec3(0.13, 0.33, 0.96) * glow * 0.9 + vec3(0.56, 0.70, 1.0) * core * 0.8);
    }
    gl_FragColor = vec4(grain(col), 1.0);
  }`;

const TILE_VERT = `
  attribute vec3 aPos;    // centre in css px from the top left, height in cells
  attribute vec4 aState;  // turn, scale, thickness factor, how much the grid shows
  attribute vec3 aFront, aBack;
  uniform vec2 uView, uEye;
  uniform float uCell, uDist;
  varying vec3 vN, vP, vCol;
  varying float vShow;
  void main() {
    float c = cos(aState.x), s = sin(aState.x);
    mat3 turn = mat3(1.0, 0.0, 0.0,  0.0, c, s,  0.0, -s, c);
    vec3 p = turn * (position * vec3(aState.y, aState.y, aState.y * aState.z));
    vN = turn * normalize(normal * vec3(1.0, 1.0, 1.0 / aState.z));
    p = p * uCell + vec3(aPos.x - uView.x * 0.5, uView.y * 0.5 - aPos.y, aPos.z * uCell);
    vP = p;
    vShow = aState.w;
    vCol = normal.z < -0.5 ? aBack : normal.z > 0.5 ? aFront : mix(aFront, aBack, smoothstep(0.35, 0.65, aState.x / 3.14159));
    float w = (uDist - p.z) / uDist;
    // a tile turning over is seen straight on, so it folds without leaning sideways
    vec2 mid = vec2(aPos.x - uView.x * 0.5, uView.y * 0.5 - aPos.y);
    vec2 eye = mix(uEye, mid, smoothstep(0.0, 0.35, s));
    vec2 q = eye + (p.xy - eye) / w;
    gl_Position = vec4(q / (uView * 0.5) * w, -p.z / uDist * w, w);
  }`;

const TILE_FRAG = `
  precision highp float;
  uniform vec2 uView;
  uniform float uCell, uLive;
  uniform vec3 uHeads[${PACKETS}]; // x, y, strength
  uniform vec3 uLamp;              // pointer light: x, y, strength
  varying vec3 vN, vP, vCol;
  varying float vShow;
  ${GRAIN}
  void main() {
    vec3 n = normalize(vN);
    // a tile lying flat keeps its exact colour, so it can sit flush with the chapter
    float key = 0.42 + 0.58 * max(n.z, 0.0) + 0.42 * max(n.y, 0.0) - 0.12 * max(n.x, 0.0);
    vec3 col = vCol * mix(1.0, key, vShow);

    vec3 toLamp = vec3(uLamp.xy, uCell * 1.3) - vP;
    float fall = 1.0 / (1.0 + dot(toLamp, toLamp) / (uCell * uCell * 2.4));
    col += vec3(0.30) * fall * fall * max(dot(n, normalize(toLamp)), 0.0) * uLamp.z * vShow;

    float live = 1.0 - smoothstep(uLive - uCell * 2.0, uLive - uCell, uView.y * 0.5 - vP.y);
    if (live > 0.0) {
      for (int i = 0; i < ${PACKETS}; i++) {
        vec3 l = vec3(uHeads[i].xy, uCell * 0.05) - vP;
        float r2 = dot(l, l) / (uCell * uCell);
        float side = max(dot(n, normalize(l)), 0.0) + 0.05;
        col += live * uHeads[i].z * vec3(0.13, 0.33, 0.96) * side * 1.3 / (1.0 + r2 * 7.0);
      }
    }
    gl_FragColor = vec4(grain(col), 1.0);
  }`;

function tileGeometry() {
  const bevel = 0.016, half = 0.465 - bevel, r = 0.085;
  const s = new THREE.Shape();
  s.moveTo(-half + r, -half);
  s.lineTo(half - r, -half); s.absarc(half - r, -half + r, r, -Math.PI / 2, 0);
  s.lineTo(half, half - r); s.absarc(half - r, half - r, r, 0, Math.PI / 2);
  s.lineTo(-half + r, half); s.absarc(-half + r, half - r, r, Math.PI / 2, Math.PI);
  s.lineTo(-half, -half + r); s.absarc(-half + r, -half + r, r, Math.PI, Math.PI * 1.5);
  const depth = THICK - bevel * 2;
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 5 });
  g.translate(0, 0, -depth / 2);
  return g;
}

function start() {
  if (reduceMotion.matches || !canvas || !chapters.length) return;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
  } catch (_) {
    return;
  }
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(dpr);
  // Colours stay as authored: the shaders write them straight to the screen.
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const raw = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => {
    const n = parseInt(v.slice(1), 16);
    return [k, [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]];
  }));

  const U = {
    uRes: { value: new THREE.Vector2(1, 1) },
    uView: { value: new THREE.Vector2(1, 1) },
    uDpr: { value: dpr },
    uCell: { value: 100 },
    uTime: { value: 0 },
    uDist: { value: 1600 },
    uEye: { value: new THREE.Vector2() },
    uLamp: { value: new THREE.Vector3() },
    uLive: { value: -1e4 },
    uTrail: { value: 300 },
    uQuiet: { value: new THREE.Vector4(-1e4, -1e4, -1e4, -1e4) },
    uCol: { value: Array.from({ length: MAX }, () => new THREE.Vector3()) },
    uEdge: { value: new Array(MAX).fill(1e6) },
    uGrid: { value: new Array(MAX).fill(0) },
    uSeg: { value: Array.from({ length: SEGS }, () => new THREE.Vector4()) },
    uOff: { value: new Array(SEGS).fill(1e6) },
    uHeads: { value: Array.from({ length: PACKETS }, () => new THREE.Vector3()) },
  };
  const pick = (...keys) => Object.fromEntries(keys.map((k) => [k, U[k]]));

  const scene = new THREE.Scene();
  const camera = new THREE.Camera(); // unused: both shaders project by themselves
  const back = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: pick("uRes", "uDpr", "uCell", "uTime", "uCol", "uEdge", "uGrid", "uLive", "uSeg", "uOff", "uTrail", "uQuiet"),
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: BACK_FRAG,
      depthTest: false,
      depthWrite: false,
    })
  );
  back.frustumCulled = false;
  back.renderOrder = -1;
  scene.add(back);

  const base = tileGeometry();
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", base.attributes.position);
  geo.setAttribute("normal", base.attributes.normal);
  const wall = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: pick("uView", "uEye", "uCell", "uDist", "uTime", "uLive", "uHeads", "uLamp"),
    vertexShader: TILE_VERT,
    fragmentShader: TILE_FRAG,
  }));
  wall.frustumCulled = false;
  scene.add(wall);

  /* ---------- the wall ---------- */
  let W = 1, H = 1, cell = 100, cols = 0, rows = 0, attr = {};
  function resize() {
    // the canvas's own box: window sizes can differ on phones while the page settles
    W = Math.max(1, canvas.clientWidth); H = Math.max(1, canvas.clientHeight);
    renderer.setSize(W, H, false);
    cell = Math.min(120, Math.max(56, W / 12)); // the seam must stay inside the section padding
    U.uRes.value.set(W * dpr, H * dpr);
    U.uView.value.set(W, H);
    U.uCell.value = cell;
    U.uTrail.value = cell * 3.4;
    U.uDist.value = Math.max(W, H) * 1.05;
    const c = Math.ceil(W / cell), r = Math.ceil(H / cell);
    if (c !== cols || r !== rows) {
      cols = c; rows = r;
      const n = cols * rows;
      geo.dispose();
      for (const [k, size] of [["aPos", 3], ["aState", 4], ["aFront", 3], ["aBack", 3]]) {
        attr[k] = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute(k, attr[k]);
      }
      geo.instanceCount = n;
    }
  }

  /* ---------- chapters on screen ---------- */
  let bands = [];
  function readBands() {
    bands = [];
    for (const c of chapters) {
      const r = c.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= H) continue;
      if (bands.length >= MAX) break;
      const g = c.dataset.ground;
      bands.push({ edge: r.bottom, col: raw[g], grid: GRID[g] });
    }
    if (!bands.length) return;
    bands[bands.length - 1].edge = 1e6;
    for (let i = 0; i < MAX; i++) {
      const b = bands[Math.min(i, bands.length - 1)];
      U.uCol.value[i].set(...b.col);
      U.uEdge.value[i] = b.edge;
      U.uGrid.value[i] = b.grid;
    }
    U.uLive.value = hero ? hero.getBoundingClientRect().bottom : -1e4;
    if (heroLine && U.uLive.value > 0) {
      const q = heroLine.getBoundingClientRect();
      U.uQuiet.value.set(q.left, q.top, q.right, q.bottom);
    }
  }

  /* ---------- pointer ---------- */
  const mouse = { x: 0, y: 0, on: 0, sx: 0, sy: 0, s: 0 };
  const shocks = [];
  window.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    if (!mouse.on && mouse.s < 0.01) { mouse.sx = e.clientX; mouse.sy = e.clientY; }
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.on = 1;
    wake();
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => { mouse.on = 0; wake(); });
  hero?.addEventListener("click", (e) => {
    if (e.target.closest("a, button")) return;
    shocks.push({ x: e.clientX, y: e.clientY, t: now });
    if (shocks.length > SHOCKS) shocks.shift();
  });

  /* ---------- requests: they follow the channels and turn at the crossings ---------- */
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const packets = Array.from({ length: W < 768 ? 4 : PACKETS }, () => null);
  function spawn(i, delay) {
    const across = Math.random() < 0.6;
    const forward = Math.random() < 0.5;
    const c = across ? (forward ? 0 : cols) : 1 + Math.floor(Math.random() * Math.max(1, cols - 1));
    const r = across ? 1 + Math.floor(Math.random() * Math.max(1, rows - 1)) : (forward ? 0 : rows);
    packets[i] = { c, r, dir: across ? (forward ? 0 : 2) : (forward ? 1 : 3), step: 0, speed: 2.4 + Math.random() * 1.8, turns: [[c, r]], wait: delay, out: 0 };
  }
  function movePackets(dt) {
    for (let i = 0; i < packets.length; i++) {
      if (!packets[i]) spawn(i, 1.1 + i * 0.35);
      const p = packets[i];
      const head = U.uHeads.value[i];
      if (p.wait > 0) p.wait -= dt;
      else p.step += p.speed * dt;
      while (p.step >= 1) {
        p.step -= 1;
        p.c += DIRS[p.dir][0]; p.r += DIRS[p.dir][1];
        const inside = p.c > 0 && p.c < cols && p.r > 0 && p.r < rows;
        if (!inside) p.out++;
        else if (Math.random() < 0.32) {
          p.dir = (p.dir + (Math.random() < 0.5 ? 1 : 3)) % 4;
          p.turns.unshift([p.c, p.r]);
          p.turns.length = Math.min(p.turns.length, 3);
        }
      }
      const hx = p.c + DIRS[p.dir][0] * p.step, hy = p.r + DIRS[p.dir][1] * p.step;
      const on = p.wait <= 0;
      const q = U.uQuiet.value, x = hx * cell, y = hy * cell;
      const gap = Math.hypot(Math.max(q.x - x, x - q.z, 0), Math.max(q.y - y, y - q.w, 0));
      head.set(x - W / 2, H / 2 - y, on ? 0.12 + 0.88 * smooth(gap / (cell * 0.6)) : 0);
      let px = hx, py = hy, off = 0;
      for (let k = 0; k < 3; k++) {
        const t = p.turns[k], j = i * 3 + k;
        if (!on || !t) { U.uOff.value[j] = 1e6; continue; }
        U.uSeg.value[j].set(px * cell, py * cell, t[0] * cell, t[1] * cell);
        U.uOff.value[j] = off * cell;
        off += Math.abs(px - t[0]) + Math.abs(py - t[1]);
        px = t[0]; py = t[1];
      }
      if (p.out > 4) spawn(i, Math.random() * 1.2);
    }
  }

  /* ---------- pose every tile ---------- */
  let now = 0;
  const intro = window.scrollY < 40 ? 0 : -1e3; // the wall assembles only when the visit starts at the top
  function pose() {
    const { aPos, aState, aFront, aBack } = attr;
    const n = bands.length;
    if (!n) return;
    for (let r = 0, i = 0; r < rows; r++) {
      const cy = (r + 0.5) * cell;
      // nearest boundary between two chapters
      let b = 0, near = 1e6;
      for (let k = 0; k < n - 1; k++) {
        const d = Math.abs(cy - bands[k].edge);
        if (d < near) { near = d; b = k; }
      }
      const seam = n > 1;
      const A = bands[b], B = bands[seam ? b + 1 : b];
      const edgeShow = 1 - smooth((near - cell * 0.8) / (cell * 0.8));
      const live = 1 - smooth((cy - U.uLive.value + cell * 2.6) / cell);
      for (let c = 0; c < cols; c++, i++) {
        const cx = (c + 0.5) * cell;
        const h = hash(c, r);
        const turned = seam ? smooth((cy + (h - 0.5) * cell * 0.9 - A.edge) / (cell * 1.1) + 0.5) : 0;
        const grid = A.grid + (B.grid - A.grid) * turned;
        const show = Math.max(grid, edgeShow);

        const dm = Math.hypot(cx - mouse.sx, cy - mouse.sy) / cell;
        const touch = Math.exp(-dm * dm / 3.2) * mouse.s * grid;
        let lift = touch * (0.12 + 0.5 * live), flash = 0;
        if (live > 0) {
          const wave = Math.sin(c * 0.55 + now * 0.55 + h * 1.6) * Math.cos(r * 0.7 - now * 0.42 + h * 1.6);
          lift += live * Math.max(0, wave) * 0.46;
          for (const s of shocks) {
            const age = now - s.t, d = Math.hypot(cx - s.x, cy - s.y) / cell - age * 7;
            const ring = live * Math.exp(-d * d * 0.7) * Math.exp(-age * 1.1);
            lift += ring * 0.95; flash += ring;
          }
        }

        let turn = turned * Math.PI, scale = show > 0.01 ? 1 : 0;
        const born = (now - intro - 0.05 - Math.hypot(cx - W / 2, cy - H / 2) / cell * 0.075 - h * 0.12) / 0.8;
        if (born < 1) {
          const e = 1 - Math.pow(1 - clamp01(born), 3);
          scale *= e; turn += (1 - e) * Math.PI; lift += (1 - e) * 0.6;
        }

        aPos.setXYZ(i, cx, cy, lift / 2 - THICK / 2);
        aState.setXYZW(i, turn, scale, (THICK + lift) / THICK, show);
        const tint = grid * (0.016 * Math.sin(now * 0.7 + h * 6.283) + 0.012 + lift * 0.03);
        aFront.setXYZ(i, A.col[0] + tint + flash * 0.06, A.col[1] + tint + flash * 0.17, A.col[2] + tint + flash * 0.55);
        // while the wall assembles, the tiles turn over from blue
        const bk = born < 1 && !turned ? raw.blue : B.col;
        aBack.setXYZ(i, bk[0] + tint, bk[1] + tint, bk[2] + tint);
      }
    }
    for (const k in attr) attr[k].needsUpdate = true;
  }

  /* ---------- loop: full rate while something moves, a slow tick otherwise ---------- */
  let raf = 0, last = 0, lastDraw = 0, lastY = -1, busyUntil = 0;

  // Slow machine (no GPU, for example)? Fewer pixels first, then fewer frames.
  let tier = 0, frames = 0, spent = 0;
  function pace(ms) {
    if (tier >= 3) return;
    spent += ms;
    if (++frames < 24) return;
    const avg = spent / frames;
    frames = 0; spent = 0;
    if (avg < 34) return;
    tier = avg > 90 ? 3 : tier + 1;
    dpr = Math.min(dpr, tier === 1 ? 1 : 0.7);
    renderer.setPixelRatio(dpr);
    U.uDpr.value = dpr;
    resize();
  }
  function wake() { busyUntil = performance.now() + 900; }
  function draw(dt) {
    now += dt;
    U.uTime.value = now;
    const k = 1 - Math.exp(-dt * 7);
    mouse.sx += (mouse.x - mouse.sx) * k;
    mouse.sy += (mouse.y - mouse.sy) * k;
    mouse.s += (mouse.on - mouse.s) * k;
    U.uLamp.value.set(mouse.sx - W / 2, H / 2 - mouse.sy, mouse.s);
    U.uEye.value.set((mouse.sx - W / 2) * 0.3 * mouse.s, (H / 2 - mouse.sy) * 0.3 * mouse.s);
    while (shocks.length && now - shocks[0].t > 4) shocks.shift();
    readBands();
    if (U.uLive.value > 0) movePackets(dt);
    pose();
    renderer.render(scene, camera);
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    const y = window.scrollY;
    if (y !== lastY) wake();
    lastY = y;
    const lively = U.uLive.value > 0 || t < busyUntil;
    if (t - lastDraw < (lively ? (tier >= 3 ? 90 : 0) : 125)) { if (!lively) last = 0; return; }
    if (lively && last) pace(t - last);
    lastDraw = t;
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016;
    last = t;
    draw(dt);
  }
  document.addEventListener("visibilitychange", () => {
    cancelAnimationFrame(raf);
    if (!document.hidden) { last = 0; raf = requestAnimationFrame(frame); }
  });
  new ResizeObserver(() => { resize(); wake(); draw(0); }).observe(canvas);

  resize();
  draw(0);
  document.documentElement.classList.add("has-stage");
  raf = requestAnimationFrame(frame);
}

try { start(); } catch (_) { /* the chapters keep their CSS backgrounds */ }
