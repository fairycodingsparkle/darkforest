// Sets the scene for sky.wgsl: real star populations, a real telescope aperture, and a stack of exposures that keeps getting cleaner.
const PC = 1.84;                                  // parsecs in a light-turn, if a turn is six years
const rand = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const planck = (nm, T) => 1 / (nm ** 5 * (Math.exp(1.4388e7 / (nm * T)) - 1));
const BAND = [650, 550, 440], SUN = BAND.map(b => planck(b, 5772));

// Light in R, V and B from luminosity and temperature, white-balanced on a Sun-like star. V flux 1 is magnitude 0.
function shine(L, T, parsecs) {
  const area = L / (T / 5772) ** 4, v = area * planck(550, T) / SUN[1];
  const mag = 4.83 - 2.5 * Math.log10(v) + 5 * Math.log10(parsecs / 10);
  return { flux: 10 ** (-0.4 * mag), color: BAND.map((b, i) => (planck(b, T) / SUN[i]) / (planck(550, T) / SUN[1])) };
}
const MASS = [[.08, 5e-4, 2500], [.2, .005, 3150], [.4, .025, 3500], [.6, .09, 4100], [.8, .3, 5000], [1, 1, 5772], [1.4, 4.2, 6600], [2, 18, 8600], [3, 90, 11500], [5, 700, 15500], [10, 7e3, 23500], [20, 6e4, 33000], [40, 3e5, 41000]];
function dwarf(m) {
  let i = MASS.findIndex(r => r[0] > m); if (i < 1) i = i < 0 ? MASS.length - 1 : 1;
  const [a, b] = [MASS[i - 1], MASS[i]], k = Math.log(m / a[0]) / Math.log(b[0] / a[0]);
  return [a[1] * (b[1] / a[1]) ** k, a[2] * (b[2] / a[2]) ** k];
}
function kroupa(r, lo, hi) {                      // how many stars of each mass nature makes
  const f = (a, b, p) => (b ** (1 - p) - a ** (1 - p)) / (1 - p), split = Math.max(lo, .5);
  const low = lo < .5 ? f(lo, .5, 1.3) : 0, high = .5 * f(split, hi, 2.3), u = r() * (low + high);
  return u < low ? (lo ** -.3 - .3 * u) ** (1 / -.3) : (split ** -1.3 - 1.3 * (u - low) / .5) ** (1 / -1.3);
}

// Everything the telescope would catch: the disc's own star counts in front of and behind the cloud, and the young cluster inside it.
export function population(seed, P) {
  const r = rand(seed), out = [], g = () => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(6.2831853 * r());
  const D = P.eye[2], [ty, tx] = [P.tanv * 1.15, P.tanv * 2.5], DEEP = 7000 / PC, C = P.src;
  const add = (p, L, T, far, dustPc) => {
    const s = shine(L, T, far * PC), av = .75 * dustPc / 1000;           // dust between the stars: about 0.75 magnitudes a kiloparsec
    [.75, 1, 1.32].forEach((k, i) => s.color[i] *= 10 ** (-0.4 * av * (k - 1))); s.flux *= 10 ** (-0.4 * av);
    if (s.flux > 10 ** (-0.4 * P.limit)) out.push({ p, ...s });
  };
  const pc3 = 4 * tx * ty / 3 * 7000 ** 3, count = Math.min(6e6, Math.round(pc3 * .10));       // 0.1 stars a cubic parsec, as near the Sun
  for (let i = 0; i < count; i++) {
    const far = DEEP * Math.cbrt(r()); let m = kroupa(r, .1, 1), L, T;
    if (m < .45 && far * PC > 900) { r(); continue; }                     // red dwarfs this far off are lost anyway
    const k = r();
    if (k < .005) { T = 3700 + 1400 * r(); L = 10 ** (1.1 + 1.6 * r() ** 1.6); }              // red giants
    else { if (k < .05) m = Math.min(5, r() ** (-1 / 3.5));   // massive stars die young, so the old disc has few
      [L, T] = dwarf(m); L *= .8 + .5 * r(); }
    add([P.eye[0] + (r() * 2 - 1) * tx * far, P.eye[1] + (r() * 2 - 1) * ty * far, D - far], L, T, far, far * PC);
  }
  const near = (d, a, b, c) => { const n = Math.hypot(a, b, c); return [C[0] + a / n * d, C[1] + b / n * d, C[2] + c / n * d]; };
  for (let i = 0; i < 5200; i++) {                // the cluster: dense heart, wide skirts
    const d = .55 * Math.sqrt(r() ** -.95 - 1) * (.5 + r()); if (d > 9) { continue; }
    const [L, T] = dwarf(kroupa(r, .25, 22)); add(near(d, g(), g(), g()), L * (.8 + .5 * r()), T, D - C[2], D * PC * .5);
  }
  SUNS.forEach(([x, y, z, , L, T]) => add([C[0] + x, C[1] + y, C[2] + z], L, T, D - C[2], D * PC * .5));
  add(P.blue, 9000, 21000, D - P.blue[2], D * PC * .5);
  return out.sort((a, b) => b.flux - a.flux);
}
const SUNS = [[0, 0, 0, .38, 5.2e5, 42500], [.42, .27, .3, .22, 2.6e5, 39000], [-.38, .36, -.3, .18, 1.9e5, 37500], [.16, -.5, .4, .13, 1.2e5, 35000], [-.72, -.24, -.2, .09, 7e4, 33000]];

// Fraunhofer diffraction: the image of a point is the Fourier transform of the aperture. Hubble's: a 2.4 m mirror, a central hole and four vanes.
function fft(re, im, n, stride, start) {
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const a = start + i * stride, c = start + j * stride; [re[a], re[c]] = [re[c], re[a]]; [im[a], im[c]] = [im[c], im[a]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, half = len >> 1;
    for (let k = 0; k < half; k++) {
      const cr = Math.cos(ang * k), ci = Math.sin(ang * k);
      for (let i = k; i < n; i += len) { const a = start + i * stride, b = a + half * stride, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; }
    }
  }
}
export function telescope() {
  const N = 2048, D = 1000, n = 1024, turn = .32; let re = new Float32Array(N * N), im = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + .5 - N / 2) / (D / 2), v = (y + .5 - N / 2) / (D / 2), rr = u * u + v * v; if (rr > 1 || rr < .109) continue;
    const s = u * Math.cos(turn) + v * Math.sin(turn), t = v * Math.cos(turn) - u * Math.sin(turn);
    if (Math.abs(s) > .020 && Math.abs(t) > .020) re[y * N + x] = (x + y) & 1 ? -1 : 1;
  }
  const flip = a => { const o = new Float32Array(N * N), K = 32; for (let y = 0; y < N; y += K) for (let x = 0; x < N; x += K) for (let j = y; j < y + K; j++) for (let i = x; i < x + K; i++) o[i * N + j] = a[j * N + i]; return o; };
  const half = (N - D) / 2 - 2;                   // rows outside the mirror are empty
  for (let y = half; y < N - half; y++) fft(re, im, N, 1, y * N);
  re = flip(re); im = flip(im); for (let y = 0; y < N; y++) fft(re, im, N, 1, y * N);
  let total = 0; for (let i = 0; i < re.length; i++) total += re[i] = re[i] * re[i] + im[i] * im[i];
  const get = (x, y) => { const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i > N - 2 || j > N - 2) return 0; const f = x - i, g = y - j, k = j * N + i; return (re[k] * (1 - f) + re[k + 1] * f) * (1 - g) + (re[k + N] * (1 - f) + re[k + N + 1] * f) * g; };
  const out = new Float32Array(n * n * 4), waves = [[590, 700], [500, 590], [400, 500]], M = 15;
  for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const dx = (y - n / 2) * 2, dy = (x - n / 2) * 2, far = dx * dx + dy * dy, wide = far > 6400; let v = 0;
      for (let k = 0; k < M; k++) {               // two samples a pixel, and the charge spreads a little in the detector
        const z = 400 / (waves[c][0] + (waves[c][1] - waves[c][0]) * (k + .5) / M), X = N / 2 + dx * z, Y = N / 2 + dy * z;
        v += (wide ? get(X, Y) : .20 * get(X, Y) + .12 * (get(X + z, Y) + get(X - z, Y) + get(X, Y + z) + get(X, Y - z)) + .08 * (get(X + z, Y + z) + get(X - z, Y + z) + get(X + z, Y - z) + get(X - z, Y - z))) * z * z;
      }
      const q = v / M / total * 4 + .06 / (1 + far / 18) ** 2 / 14 + .010 / (1 + far / 60) ** 1.22 / 100;                      // dust on the mirror scatters a little light widely
      out[(y * n + x) * 4 + c] = q; sum += q;
    }
    for (let i = c; i < out.length; i += 4) out[i] /= sum;
  }
  return out;
}

export async function createSky(canvas, report = () => {}, opts = {}) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) return null;
  const device = await adapter.requestDevice({ requiredFeatures: adapter.features.has("timestamp-query") ? ["timestamp-query"] : [], requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize } });
  const ctx = canvas.getContext("webgpu"), format = navigator.gpu.getPreferredCanvasFormat(); ctx.configure({ device, format, alphaMode: "opaque" });
  const module = device.createShaderModule({ code: await (await fetch(new URL("sky.wgsl", import.meta.url), { cache: "no-store" })).text() });
  const bad = (await module.getCompilationInfo()).messages.filter(m => m.type === "error"); if (bad.length) throw new Error(bad.map(m => `sky.wgsl:${m.lineNum}:${m.linePos} ${m.message}`).join("\n"));
  device.onuncapturederror = e => { console.error(e.error.message); report("error", e.error.message); };
  const C = GPUShaderStage.COMPUTE, V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT, B = GPUBufferUsage, T = GPUTextureUsage;
  const kinds = { u: { buffer: { type: "uniform" } }, s: { sampler: {} }, v: { texture: { viewDimension: "3d" } }, w: { storageTexture: { format: "rgba16float", viewDimension: "3d" } }, rw: { buffer: { type: "storage" } }, r: { buffer: { type: "read-only-storage" } }, t: { texture: { sampleType: "unfilterable-float" } } };
  const layout = (vis, spec) => device.createBindGroupLayout({ entries: Object.entries(spec).map(([b, k]) => ({ binding: +b, visibility: vis, ...kinds[k] })) });
  const L = { bake: layout(C, { 0: "u", 1: "s", 2: "v", 3: "w" }), expose: layout(C, { 0: "u", 1: "s", 4: "v", 5: "v", 6: "rw", 7: "rw" }), redden: layout(C, { 0: "u", 1: "s", 4: "v", 5: "v", 8: "rw" }), star: layout(V | F, { 0: "u", 9: "r", 10: "r" }), show: layout(V | F, { 0: "u", 11: "r", 12: "r", 13: "t" }) };
  const pl = l => device.createPipelineLayout({ bindGroupLayouts: [l] }), comp = (l, e) => device.createComputePipelineAsync({ layout: pl(l), compute: { module, entryPoint: e } }), add = { srcFactor: "one", dstFactor: "one" };
  const [gather, erode, flow, ionise, expose, redden, star, show] = await Promise.all([comp(L.bake, "gather"), comp(L.bake, "erode"), comp(L.bake, "flow"), comp(L.bake, "ionise"), comp(L.expose, "expose"), comp(L.redden, "redden"),
    device.createRenderPipelineAsync({ layout: pl(L.star), vertex: { module, entryPoint: "point" }, primitive: { topology: "triangle-strip" }, fragment: { module, entryPoint: "shine", targets: [{ format: "rgba16float", blend: { color: add, alpha: add } }] } }),
    device.createRenderPipelineAsync({ layout: pl(L.show), vertex: { module, entryPoint: "screen" }, fragment: { module, entryPoint: "develop", targets: [{ format }] } })]);
  const samp = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const grid = opts.grid ?? [640, 400, 240], volume = () => device.createTexture({ size: grid, dimension: "3d", format: "rgba16float", usage: T.STORAGE_BINDING | T.TEXTURE_BINDING });
  const [v0, v1, v2] = [volume(), volume(), volume()], small = device.createTexture({ size: [1, 1, 1], dimension: "3d", format: "rgba16float", usage: T.TEXTURE_BINDING });
  const u = device.createBuffer({ size: 368, usage: B.UNIFORM | B.COPY_DST }), words = new Float32Array(92);
  const group = (l, e) => device.createBindGroup({ layout: l, entries: Object.entries(e).map(([b, x]) => ({ binding: +b, resource: x instanceof GPUBuffer ? { buffer: x } : x instanceof GPUTexture ? x.createView() : x })) });

  const P = { eye: [0, 0, 1090], look: [0, 0, 0], tanv: 9.6 / 1090, seed: 3, mode: 1, gain: .034, Q: 300, stretch: 18, grain: .006, kappa: 1.2, detail: 1.4, starGain: 9e5, rest: 2, budget: 3, black: .003, limit: 21.5,
    src: [2.2, 2.6, .4], blue: [-7.6, -5.2, 3.4], blueL: 14, tilt: [-.09, -.15, -.18], rough: 2.1, erode: .012, floor: .4, squeeze: .04, passes: 40, web: .5, rim: 2.5, oxygen: 2.2, ambient: 3, lift: .3, knots: .68, calm: 1.6, boil: .6, hard: [-4.4, 1.4], punch: .7, sharp: 2.2, chroma: 1.35, dusty: .42, hydrogen: [.33, .25, .10], oxy: [-.07, .72, .95], sulphur: [1.75, .46, .13] };
  let frame = 0, stars = 0, starBuf, lines, glow, plate, groups = {}, slab = 0, pass = 0, row = 0, gas = v0;
  const psf = device.createBuffer({ size: 1024 * 1024 * 16, usage: B.STORAGE | B.COPY_DST }); device.queue.writeBuffer(psf, 0, telescope());
  const norm = a => { const n = Math.hypot(...a); return a.map(x => x / n); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function uniforms() {
    const f = norm(P.look.map((v, i) => v - P.eye[i])), r = norm(cross(f, [0, 1, 0])), up = cross(r, f), a = canvas.width / canvas.height;
    words.set([...P.eye, P.tanv, ...r, a, ...up, frame, ...f, P.seed, canvas.width, canvas.height, P.mode, P.gain, ...P.src, P.Q, ...P.blue, P.blueL, P.stretch, P.grain, P.kappa, slab, stars, P.detail, P.starGain, P.black, ...SUNS.flatMap(([x, y, z, w]) => [P.src[0] + x, P.src[1] + y, P.src[2] + z, w]), ...P.tilt, pass, P.rough, P.erode, P.floor, P.squeeze, P.web, P.rim, P.oxygen, P.ambient, P.lift, P.knots, P.calm, P.boil, row, 0, ...P.hard, P.punch, P.sharp, P.chroma, P.dusty, ...P.hydrogen, 0, ...P.oxy, 0, ...P.sulphur, 0]);
    device.queue.writeBuffer(u, 0, words);
  }
  const compute = (pipe, g, ...n) => { const e = device.createCommandEncoder(), c = e.beginComputePass(); c.setPipeline(pipe); c.setBindGroup(0, g); c.dispatchWorkgroups(...n); c.end(); device.queue.submit([e.finish()]); };
  async function bake() {
    const t0 = performance.now(), all = (a, b) => group(L.bake, { 0: u, 1: samp, 2: a, 3: b }), slabs = 8; let busy = 0;
    const run = async (pipe, g) => {              // a few slabs at a time, resting as long as each batch took
      for (slab = 0; slab < grid[2];) {
        for (let k = 0; k < 5 && slab < grid[2]; k++, slab += slabs) { uniforms(); compute(pipe, g, Math.ceil(grid[0] / 8), Math.ceil(grid[1] / 8), slabs / 4); }
        const t = performance.now(); await device.queue.onSubmittedWorkDone(); const took = performance.now() - t; busy += took; if (P.rest) await new Promise(r => setTimeout(r, took * P.rest));
      }
    };
    let [a, b] = [v0, v1]; const next = async pipe => { await run(pipe, all(a, b)); [a, b] = [b, a]; };
    await run(gather, all(small, a));
    for (pass = 0; pass < P.passes; pass++) { await next(erode); report("bake", `Starlight carving the cloud, ${pass + 1} of ${P.passes}`); }
    for (pass = 0; pass < 3; pass++) await next(flow);
    await run(ionise, all(a, v2)); gas = a; slab = 0; regroup(); field.bakeMs = performance.now() - t0; field.busyMs = busy; dirty = true;
  }
  function restock() {
    const list = population(P.seed + 40, P); stars = list.length; const d = new Float32Array(stars * 8);
    list.forEach((s, i) => d.set([...s.p, s.flux, ...s.color, 0], i * 8)); starBuf?.destroy();
    starBuf = device.createBuffer({ size: d.byteLength, usage: B.STORAGE | B.COPY_DST }); device.queue.writeBuffer(starBuf, 0, d); regroup();
  }
  function resize() {
    lines?.destroy(); glow?.destroy(); plate?.destroy(); const n = canvas.width * canvas.height * 16;
    lines = device.createBuffer({ size: n, usage: B.STORAGE | B.COPY_DST }); glow = device.createBuffer({ size: n, usage: B.STORAGE | B.COPY_DST });
    plate = device.createTexture({ size: [canvas.width, canvas.height], format: "rgba16float", usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING }); regroup(); dirty = true;
  }
  function regroup() {
    if (!lines || !starBuf) return;
    groups = { expose: group(L.expose, { 0: u, 1: samp, 4: gas, 5: v2, 6: lines, 7: glow }), redden: group(L.redden, { 0: u, 1: samp, 4: gas, 5: v2, 8: starBuf }), star: group(L.star, { 0: u, 9: starBuf, 10: psf }), show: group(L.show, { 0: u, 11: lines, 12: glow, 13: plate }) };
  }
  let dirty = true, stockKey = '';
  // The GPU budget: each displayed frame exposes only as many rows as fit in P.budget milliseconds, and a finished picture costs nothing.
  const timer = device.features.has("timestamp-query") ? { set: device.createQuerySet({ type: "timestamp", count: 2 }), raw: device.createBuffer({ size: 16, usage: B.QUERY_RESOLVE | B.COPY_SRC }), out: device.createBuffer({ size: 16, usage: B.COPY_DST | B.MAP_READ }), free: true } : null;
  let rate = 2;                       // bands of 8 rows a millisecond, learned as it goes
  const field = {
    P, bakeMs: 0, busyMs: 0, gpuMs: 0, get frame() { return dirty ? 0 : frame; }, get stars() { return stars; }, get rate() { return rate; }, get rows() { return Math.ceil(canvas.height / 8); }, device, grid,
    /** Point the telescope: (x, y) light-turns from the middle of the cloud. */
    aim(x, y) { P.eye = [x, y, P.eye[2]]; P.look = [x, y, 0]; },
    async rebuild() { if (stockKey !== (stockKey = JSON.stringify([P.seed, P.src, P.blue, P.eye, P.tanv, P.limit]))) restock(); await bake(); frame = 0; }, resize, touch() { dirty = true; },
    draw(more = true) {
      const e = device.createCommandEncoder(), H8 = Math.ceil(canvas.height / 8); let rows = 0;
      if (dirty) { frame = 0; row = 0; e.clearBuffer(lines); e.clearBuffer(glow); }
      uniforms();
      if (dirty) {
        const c = e.beginComputePass(); c.setPipeline(redden); c.setBindGroup(0, groups.redden); c.dispatchWorkgroups(Math.ceil(stars / 64)); c.end();
        const p = e.beginRenderPass({ colorAttachments: [{ view: plate.createView(), loadOp: "clear", storeOp: "store" }] }); p.setPipeline(star); p.setBindGroup(0, groups.star); p.draw(4, stars); p.end();
      }
      const timed = timer?.free && (more || dirty);
      if (more || dirty) {
        rows = Math.min(H8 - row, Math.max(1, Math.round(rate * P.budget)));
        const c = e.beginComputePass(timed ? { timestampWrites: { querySet: timer.set, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {}); c.setPipeline(expose); c.setBindGroup(0, groups.expose); c.dispatchWorkgroups(Math.ceil(canvas.width / 8), rows); c.end();
      }
      const p = e.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" }] }); p.setPipeline(show); p.setBindGroup(0, groups.show); p.draw(3); p.end();
      if (timed) { e.resolveQuerySet(timer.set, 0, 2, timer.raw, 0); e.copyBufferToBuffer(timer.raw, 0, timer.out, 0, 16); }
      const t0 = performance.now(); device.queue.submit([e.finish()]);
      const learn = ms => { field.gpuMs = ms; if (ms > .05) rate = Math.min(400, Math.max(.1, rate * .8 + .2 * rows / ms)); };
      if (timed) { timer.free = false; timer.out.mapAsync(GPUMapMode.READ).then(() => { const [a, b] = new BigUint64Array(timer.out.getMappedRange()); timer.out.unmap(); timer.free = true; learn(Number(b - a) / 1e6); }, () => {}); }
      else if (!timer && rows) device.queue.onSubmittedWorkDone().then(() => learn(performance.now() - t0));
      dirty = false; row += rows; if (row >= H8) { row = 0; frame++; }
    },
  };
  return field;
}
