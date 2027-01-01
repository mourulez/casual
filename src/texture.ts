import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three'

/** Píxeles por lado de cada textura, y lo que mide sobre el suelo. */
const SIZE = 512
export const TILE = 2
const DOT = TILE / SIZE

/** Un dibujo que se repite sin costuras: la altura de cada punto, de 0 a 1, y un tono aparte. */
interface Drawing {
  height: Float32Array
  tone: Float32Array
}

/** Azar repetible: el suelo es siempre el mismo. */
function dice(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

const wrap = (x: number) => ((x % SIZE) + SIZE) % SIZE

/** Recorre los puntos a menos de `reach` píxeles de un centro, dando la vuelta por los bordes. */
function around(x: number, y: number, reach: number, each: (dx: number, dy: number, at: number) => void) {
  for (let j = Math.floor(y - reach); j <= y + reach; j++) {
    for (let i = Math.floor(x - reach); i <= x + reach; i++) each(i - x, j - y, wrap(j) * SIZE + wrap(i))
  }
}

/** Hojas anchas y cortas, unas encima de otras y cada una hacia un lado. El tono cambia de hoja en hoja. */
export function leaves(): Drawing {
  const random = dice(7)
  const height = new Float32Array(SIZE * SIZE)
  const tone = new Float32Array(SIZE * SIZE).fill(0.5)
  for (let n = 0; n < 1700; n++) {
    const [x, y, turn] = [random() * SIZE, random() * SIZE, random() * Math.PI * 2]
    const long = (0.085 + 0.045 * random()) / DOT
    const wide = long * (0.46 + 0.14 * random())
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
    const [base, shade] = [0.45 * random(), random()]
    around(x, y, long, (dx, dy, at) => {
      const along = (dx * cos + dy * sin) / long
      if (Math.abs(along) >= 1) return
      // Redonda por detrás y algo afilada en la punta.
      const edge = wide * Math.sqrt(1 - along * along) * (1 - 0.35 * along)
      const across = Math.abs(dy * cos - dx * sin) / edge
      if (across >= 1) return
      const high = base + 0.2 * (along + 1) + 0.15 * (1 - across * across)
      if (high <= height[at]) return
      height[at] = high
      tone[at] = shade
    })
  }
  return { height, tone }
}

/** Tierra apisonada con piedrecitas medio enterradas. El tono es 1 en las piedras y 0 en la tierra. */
export function dirt(): Drawing {
  const random = dice(23)
  const height = new Float32Array(SIZE * SIZE)
  const tone = new Float32Array(SIZE * SIZE)
  for (const [cells, much] of [[8, 0.22], [19, 0.16], [47, 0.14], [110, 0.1]]) {
    const knots = Float32Array.from({ length: cells * cells }, random)
    const ease = (t: number) => t * t * (3 - 2 * t)
    for (let at = 0; at < height.length; at++) {
      const [x, y] = [((at % SIZE) / SIZE) * cells, (Math.floor(at / SIZE) / SIZE) * cells]
      const [i, j] = [Math.floor(x), Math.floor(y)]
      const [u, v] = [ease(x - i), ease(y - j)]
      const knot = (a: number, b: number) => knots[(b % cells) * cells + (a % cells)]
      height[at] += much * ((knot(i, j) * (1 - u) + knot(i + 1, j) * u) * (1 - v) + (knot(i, j + 1) * (1 - u) + knot(i + 1, j + 1) * u) * v)
    }
  }
  for (let n = 0; n < 120; n++) {
    const [x, y, turn] = [random() * SIZE, random() * SIZE, random() * Math.PI * 2]
    // Muchas pequeñas y pocas grandes.
    const radius = (0.014 + 0.045 * random() ** 3) / DOT
    const flat = 0.65 + 0.3 * random()
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
    around(x, y, radius * 1.5, (dx, dy, at) => {
      const off = Math.hypot(dx * cos + dy * sin, (dy * cos - dx * sin) / flat) / radius
      if (off < 1) {
        height[at] = Math.max(height[at], 0.5 + 0.45 * Math.sqrt(1 - off * off))
        tone[at] = Math.max(tone[at], Math.min(1, (1 - off) * 5))
      } else if (off < 1.5) height[at] -= 0.12 * (1.5 - off)
    })
  }
  return { height, tone }
}

/** Lo que lee el sombreador: la pendiente en rojo y verde, la altura en azul y el tono en alfa. */
export function texture({ height, tone }: Drawing): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4)
  const slope = (ahead: number, behind: number) => 127.5 + 127.5 * Math.max(-1, Math.min(1, (ahead - behind) * 2))
  for (let at = 0; at < height.length; at++) {
    const [i, j] = [at % SIZE, Math.floor(at / SIZE)]
    data[at * 4] = slope(height[j * SIZE + wrap(i + 1)], height[j * SIZE + wrap(i - 1)])
    data[at * 4 + 1] = slope(height[wrap(j + 1) * SIZE + i], height[wrap(j - 1) * SIZE + i])
    data[at * 4 + 2] = 255 * Math.max(0, Math.min(1, height[at]))
    data[at * 4 + 3] = 255 * tone[at]
  }
  const made = new DataTexture(data, SIZE, SIZE)
  made.wrapS = made.wrapT = RepeatWrapping
  made.magFilter = LinearFilter
  made.minFilter = LinearMipmapLinearFilter
  made.generateMipmaps = true
  made.anisotropy = 4
  made.needsUpdate = true
  return made
}
