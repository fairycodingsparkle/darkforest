// What the shaders share.
export const LIVE = 64                                          // most worlds that light is timed from
/** Needs `star.xy`, and the uniforms that `see` fills in. */
export const FLUX = `uniform vec2 perUnit, mid; uniform float pxPerUnit, unit, dpr; uniform int count; uniform vec3 worlds[${LIVE}];
float flux(vec2 star) {                                         // seen from a civilization's worlds, a farther star is fainter
  float far = 1e3; for (int i = 0; i < count; i++) far = min(far, (distance(star, worlds[i].xy) + worlds[i].z) / unit);
  return count < 0 ? 1. : .17 + .83 / (1. + far * far / 6.);
}`
export const GLOW = `vec3 glow(float t) {                                            // the color of something this hot
  t = clamp(t, 1100., 30000.) / 100.;
  vec3 c = t < 66. ? vec3(1, .39 * log(t) - .632, t < 19. ? 0. : .543 * log(t - 10.) - 1.196) : vec3(1.293 * pow(t - 60., -.1332), 1.13 * pow(t - 60., -.0755), 1);
  c = clamp(c, 0., 1.); c *= c; return max(vec3(0), mix(vec3(dot(c, vec3(.3, .55, .15))), c, 1.6));   // squared: a camera's light, not a screen's
}`
// Random numbers come from a small block of them (`cloth`), because working them out here takes a browser half a minute to compile.
export const NOISE = `uniform highp sampler3D cloth;
vec3 hash3(vec3 cell) { return texelFetch(cloth, ivec3(cell) & 63, 0).rgb; }
float noise(vec3 p) { vec3 i = floor(p), f = fract(p); return textureLod(cloth, (i + f * f * (3. - 2. * f) + .5) / 64., 0.).r; }
float strand(vec3 p) { return pow(1. - abs(2. * noise(p) - 1.), 6.); }
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }`

/** Where the view is, and from which worlds. Without `worlds`, everything is seen alike. */
export interface Sight { perUnit: [number, number]; mid: [number, number]; pxPerUnit: number; unit?: number; dpr?: number; worlds?: number[][]; /** Seconds, for a star's surface. */ time?: number; /** Turns, for a planet's orbit. */ clock?: number; belt?: number }

const SIDE = 64                                                 // how wide the block of random numbers is
export const CLOTH = 1                                          // the texture slot the random numbers stay in
/** Anything drawn with `NOISE` needs this first. */
export function weave(gl: WebGL2RenderingContext) {
  const hash = (x: number, y: number, z: number) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440662683); h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) & 255 }
  const wrap = (v: number) => 32736 + ((v + 32) & 63), block = new Uint8Array(SIDE ** 3 * 4)
  for (let i = 0; i < SIDE ** 3; i++) { const x = wrap(i), y = wrap(i >> 6), z = wrap(i >> 12); for (let k = 0; k < 3; k++) block[i * 4 + k] = hash(x + 71 * k, y + 71 * k, z + 71 * k) }
  gl.activeTexture(gl.TEXTURE0 + CLOTH); gl.bindTexture(gl.TEXTURE_3D, gl.createTexture())
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, SIDE, SIDE, SIDE, 0, gl.RGBA, gl.UNSIGNED_BYTE, block)
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.activeTexture(gl.TEXTURE0)
}

/**
 * Linked programs with their uniforms by name, or null when this device cannot run them. They compile in the background where the
 * browser can do that: asking whether one linked before it is `done` stops the page until it has.
 */
export async function compile(gl: WebGL2RenderingContext, sources: [vert: string, frag: string][]) {
  const later = gl.getExtension('KHR_parallel_shader_compile'), all = sources.map(([vert, frag]) => {
    const p = gl.createProgram()
    for (const [kind, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) { const s = gl.createShader(kind)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s) }
    gl.linkProgram(p); return p
  })
  while (later && !gl.isContextLost() && !all.every(p => gl.getProgramParameter(p, later.COMPLETION_STATUS_KHR))) await new Promise(r => setTimeout(r, 30))
  if (gl.isContextLost()) return null
  const linked: { p: WebGLProgram; at: Record<string, WebGLUniformLocation | null> }[] = []
  for (const p of all) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error(gl.getAttachedShaders(p)?.map(s => gl.getShaderInfoLog(s)).join('\n'), gl.getProgramInfoLog(p)); return null }
    const at: Record<string, WebGLUniformLocation | null> = {}
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const name = gl.getActiveUniform(p, i)!.name; at[name.replace('[0]', '')] = gl.getUniformLocation(p, name) }
    linked.push({ p, at })
  }
  return linked
}
export type Program = NonNullable<Awaited<ReturnType<typeof compile>>>[number]

export function see(gl: WebGL2RenderingContext, { p, at }: Program, { perUnit, mid, pxPerUnit, unit = 1, dpr = 1, worlds }: Sight) {
  gl.useProgram(p); gl.uniform2fv(at.perUnit, perUnit); gl.uniform2fv(at.mid, mid); gl.uniform1f(at.pxPerUnit, pxPerUnit); gl.uniform1f(at.unit, unit); gl.uniform1f(at.dpr, dpr); gl.uniform1i(at.cloth, CLOTH)
  gl.uniform1i(at.count, worlds ? Math.min(LIVE, worlds.length) : -1); if (worlds?.length) gl.uniform3fv(at.worlds, worlds.slice(0, LIVE).flat())
}

/** One quad per row of numbers, `sizes` saying how the numbers are shared out. */
export function rowsOf(gl: WebGL2RenderingContext, sizes: number[]) {
  const quads = gl.createVertexArray(), buffer = gl.createBuffer(), wide = sizes.reduce((a, b) => a + b, 0)
  gl.bindVertexArray(quads); gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  sizes.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, wide * 4, sizes.slice(0, i).reduce((a, b) => a + b, 0) * 4); gl.vertexAttribDivisor(i, 1) })
  let count = 0
  return {
    fill(data: Float32Array) { count = data.length / wide; gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW) },
    draw() { if (count) { gl.bindVertexArray(quads); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count) } },
  }
}
