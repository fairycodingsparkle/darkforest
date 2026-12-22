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
export const NOISE = `float hash(vec3 p) { uvec3 q = uvec3(ivec3(p) + 32768); uint h = q.x * 374761393u + q.y * 668265263u + q.z * 1440662683u; h = (h ^ (h >> 13u)) * 1274126177u; return float((h ^ (h >> 16u)) & 0xffffu) / 65535.; }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + 1.), f.x), f.y), f.z);
}
float strand(vec3 p) { return pow(1. - abs(2. * noise(p) - 1.), 6.); }
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }`

/** Where the view is, and from which worlds. Without `worlds`, everything is seen alike. */
export interface Sight { perUnit: [number, number]; mid: [number, number]; pxPerUnit: number; unit?: number; dpr?: number; worlds?: number[][]; /** Seconds, for a star's surface. */ time?: number; /** Turns, for a planet's orbit. */ clock?: number; belt?: number }

/** A linked program with its uniforms by name, or null when this device cannot run it. */
export function compile(gl: WebGL2RenderingContext, vert: string, frag: string) {
  const p = gl.createProgram()
  for (const [kind, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) { const s = gl.createShader(kind)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s) }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.error(gl.getAttachedShaders(p)?.map(s => gl.getShaderInfoLog(s)).join('\n'), gl.getProgramInfoLog(p)); return null }
  const at: Record<string, WebGLUniformLocation | null> = {}
  for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const name = gl.getActiveUniform(p, i)!.name; at[name.replace('[0]', '')] = gl.getUniformLocation(p, name) }
  return { p, at }
}
export type Program = NonNullable<ReturnType<typeof compile>>

export function see(gl: WebGL2RenderingContext, { p, at }: Program, { perUnit, mid, pxPerUnit, unit = 1, dpr = 1, worlds }: Sight) {
  gl.useProgram(p); gl.uniform2fv(at.perUnit, perUnit); gl.uniform2fv(at.mid, mid); gl.uniform1f(at.pxPerUnit, pxPerUnit); gl.uniform1f(at.unit, unit); gl.uniform1f(at.dpr, dpr)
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
