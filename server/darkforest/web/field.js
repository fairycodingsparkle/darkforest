// Drives field.wgsl and keeps its GPU time inside a budget by changing the particle count.
const HEAD = 28, STAR = 8, MAX_STARS = 512;     // sizes in 32-bit words, matching Scene and Star
export const ROW = 262144, MAX_ROWS = 128;

export async function createField(canvas, onLost) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) return null;
  const timed = adapter.features.has("timestamp-query");
  const device = await adapter.requestDevice({
    requiredFeatures: timed ? ["timestamp-query"] : [],
    requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize },
  });
  const ctx = canvas.getContext("webgpu"), format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: "opaque" });
  const module = device.createShaderModule({ code: await (await fetch(new URL("field.wgsl", import.meta.url))).text() });
  const bad = (await module.getCompilationInfo()).messages.filter(m => m.type === "error");
  if (bad.length) throw new Error(bad.map(m => `field.wgsl:${m.lineNum} ${m.message}`).join("\n"));

  const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT, C = GPUShaderStage.COMPUTE;
  const layout = entries => device.createBindGroupLayout({ entries });
  const splatLayout = layout([{ binding: 0, visibility: C, buffer: { type: "uniform" } }, { binding: 1, visibility: C, buffer: { type: "storage" } }]);
  const showLayout = layout([{ binding: 0, visibility: V | F, buffer: { type: "uniform" } }, { binding: 2, visibility: F, buffer: { type: "read-only-storage" } }]);
  const pipe = l => device.createPipelineLayout({ bindGroupLayouts: [l] });
  const over = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
  const [splat, develop, core] = await Promise.all([
    device.createComputePipelineAsync({ layout: pipe(splatLayout), compute: { module, entryPoint: "splat" } }),
    device.createRenderPipelineAsync({ layout: pipe(showLayout), vertex: { module, entryPoint: "screen" }, fragment: { module, entryPoint: "develop", targets: [{ format }] } }),
    device.createRenderPipelineAsync({
      layout: pipe(showLayout), vertex: { module, entryPoint: "core" }, primitive: { topology: "triangle-strip" },
      fragment: { module, entryPoint: "shine", targets: [{ format, blend: { color: over, alpha: over } }] },
    }),
  ]);

  const words = new ArrayBuffer(4 * (HEAD + STAR * MAX_STARS)), f32 = new Float32Array(words), u32 = new Uint32Array(words);
  const scene = device.createBuffer({ size: words.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let sum, splatGroup, showGroup;
  const resize = () => {
    sum?.destroy();
    sum = device.createBuffer({ size: canvas.width * canvas.height * 12, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const entry = (binding, buffer) => ({ binding, resource: { buffer } });
    splatGroup = device.createBindGroup({ layout: splatLayout, entries: [entry(0, scene), entry(1, sum)] });
    showGroup = device.createBindGroup({ layout: showLayout, entries: [entry(0, scene), entry(2, sum)] });
  };

  // Timestamps 0-1 cover the splats, 2-3 the render pass.
  const queries = timed && device.createQuerySet({ type: "timestamp", count: 4 });
  const resolved = timed && device.createBuffer({ size: 32, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const readback = timed && device.createBuffer({ size: 32, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  let reading = false;
  const stamps = i => timed ? { timestampWrites: { querySet: queries, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1 } } : {};

  const field = {
    timed, rows: 4, budget: 4, auto: true, splatMs: 0, showMs: 0, lost: false, onSample: null,
    get particles() { return field.rows * ROW; },
    resize,
    draw({ vp, time, side, stars, owned, negative, wave, scale }) {
      if (field.lost || !sum) return;
      stars = stars.slice(0, MAX_STARS);
      f32.set(vp, 0);
      f32.set([canvas.width, canvas.height, time, side], 16);
      u32.set([stars.length, owned, field.rows], 20);
      f32.set([negative, 1.7 * (side * scale * canvas.height) ** 2, wave], 23);
      stars.forEach((s, i) => f32.set([s.x, s.y, s.spread, s.glow, ...s.color, s.dead], HEAD + i * STAR));
      device.queue.writeBuffer(scene, 0, words);
      const enc = device.createCommandEncoder();
      enc.clearBuffer(sum);
      const compute = enc.beginComputePass(stamps(0));
      compute.setPipeline(splat); compute.setBindGroup(0, splatGroup); compute.dispatchWorkgroups(1024, field.rows); compute.end();
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" }], ...stamps(2) });
      pass.setBindGroup(0, showGroup); pass.setPipeline(develop); pass.draw(3);
      if (stars.length) { pass.setPipeline(core); pass.draw(4, stars.length); }
      pass.end();
      const sample = timed && !reading;
      if (sample) { enc.resolveQuerySet(queries, 0, 4, resolved, 0); enc.copyBufferToBuffer(resolved, 0, readback, 0, 32); }
      device.queue.submit([enc.finish()]);
      if (sample) measure(field.rows);
    },
  };
  async function measure(rows) {
    reading = true;
    try {
      await readback.mapAsync(GPUMapMode.READ);
      const t = new BigInt64Array(readback.getMappedRange().slice(0));
      readback.unmap();
      const splatMs = Number(t[1] - t[0]) / 1e6, showMs = Number(t[3] - t[2]) / 1e6;
      if (splatMs < 0 || showMs < 0 || rows !== field.rows) return;     // clocks can reset, and old counts say nothing
      field.splatMs = field.splatMs ? field.splatMs + (splatMs - field.splatMs) * 0.2 : splatMs;
      field.showMs = field.showMs ? field.showMs + (showMs - field.showMs) * 0.2 : showMs;
      field.onSample?.(splatMs, showMs);
      // Browsers round these clocks, so a small count can read as zero. That means there is room to grow.
      if (field.auto && (field.splatMs > field.budget * 1.15 || field.splatMs < field.budget * 0.75)) {
        const step = Math.min(1.5, Math.max(0.5, field.budget / field.splatMs));
        const next = Math.min(MAX_ROWS, Math.max(1, step > 1 ? Math.ceil(rows * step) : Math.floor(rows * step)));
        if (next !== rows) { field.splatMs *= next / rows; field.rows = next; }
      }
    } catch { /* the device went away */ } finally { reading = false; }
  }
  device.lost.then(() => { field.lost = true; onLost?.(); });
  resize();
  return field;
}
