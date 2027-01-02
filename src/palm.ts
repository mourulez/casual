import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, Quaternion, Vector3,
} from 'three'
import type { Relief } from './relief.ts'
import { paintShade } from './shade.ts'
import type { Shade } from './shade.ts'
import { BRIM } from './trunk.ts'
import type { Trunk } from './trunk.ts'

const Y = new Vector3(0, 1, 0)
/** Anillos del tronco, lo que sobresale cada uno por arriba, y los cuadros alrededor. */
const RINGS = 15
const LIP = 0.022
const SIDES = 28
/** Más apartada que esto del tronco, la curva del pie ya es suelo. */
export const SKIRT = 0.1
/** Una hoja: largo, medio ancho, ondas por lado y lo hondas que son, lo que se dobla al final y por dónde sale del tronco. */
const LEAF = { length: 1.2, half: 0.25, lobes: 3, notch: 0.32, droop: 1.75, from: 0.985 }
/** Cada hoja: rumbo, en vueltas; lo que sale hacia arriba, en radianes; y tamaño. Sin orden exacto, como las de verdad. */
const LEAVES = [
  [0.02, 0.5, 1], [0.15, 0.3, 0.92], [0.27, 0.55, 1.04], [0.4, 0.25, 0.95],
  [0.52, 0.5, 1], [0.65, 0.35, 0.9], [0.77, 0.55, 1.02], [0.9, 0.3, 0.96],
]
/** El aire las mece, y se apartan del robot para no taparlo ni atravesarlo. Son solo un dibujo: no se pisan ni lo frenan. */
const SWAY = { speed: 1.3, most: 0.035 }
const PART = { near: 0.4, far: 1, most: 0.85, ease: 7 }

/** La palmera: un tronco por el que se sube y unas hojas que solo adornan. */
export class PalmTree {
  readonly object = new Group()
  /** Lo que puede tapar al robot. */
  readonly solids: Mesh[]
  private readonly leaves: { mesh: Mesh; turn: Quaternion; rise: number; out: Vector3; root: Vector3; bent: number }[]
  private readonly up: Vector3
  private time = 0

  constructor(relief: Relief, shade: Shade) {
    const trunk = relief.trunk!
    this.up = trunk.along(1)
    const bark = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })
    bark.onBeforeCompile = (shader) => paintShade(shader, shade)
    const wood = new Mesh(trunkGeometry(relief, trunk), bark)
    const green = new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: DoubleSide })
    const geometry = leafGeometry()
    const upright = new Quaternion().setFromUnitVectors(Y, this.up)
    const from = trunk.axis(LEAF.from)
    const girth = trunk.girth(LEAF.from)
    this.leaves = LEAVES.map(([course, rise, size]) => {
      const mesh = new Mesh(geometry, green)
      const turn = upright.clone().multiply(new Quaternion().setFromAxisAngle(Y, course * Math.PI * 2))
      const out = new Vector3(0, 0, 1).applyQuaternion(turn)
      const root = from.clone().addScaledVector(out, girth * 0.8)
      mesh.position.copy(root)
      mesh.scale.setScalar(size)
      return { mesh, turn, rise, out, root, bent: 0 }
    })
    this.solids = [wood, ...this.leaves.map(({ mesh }) => mesh)]
    this.object.add(...this.solids, groundShade(relief, trunk))
    this.update(0, new Vector3())
  }

  /** `body`: el centro del cuerpo del robot. */
  update(dt: number, body: Vector3) {
    this.time += dt
    this.leaves.forEach((leaf, i) => {
      const { mesh, turn, rise, out, root } = leaf
      // Lo cerca que pasa el robot de la media hoja de dentro, y si va por encima o por debajo.
      const away = body.clone().sub(root)
      const spot = away.clone().addScaledVector(out, -MathUtils.clamp(away.dot(out), 0, 0.6))
      const over = MathUtils.clamp(spot.dot(this.up) / 0.25 - 0.3, -1, 1)
      const wanted = -over * PART.most * (1 - MathUtils.smoothstep(spot.length(), PART.near, PART.far))
      leaf.bent += (wanted - leaf.bent) * (1 - Math.exp(-PART.ease * dt))
      const sway = SWAY.most * Math.sin(this.time * SWAY.speed + i * 2.4)
      mesh.quaternion.copy(turn).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -(rise + leaf.bent + sway)))
    })
  }
}

/** Sigue lo que se pisa, con un anillo encima de otro. Al pie se mete en el suelo, que sube a su encuentro. */
function trunkGeometry(relief: Relief, trunk: Trunk): BufferGeometry {
  const points: number[] = []
  const colors: number[] = []
  const index: number[] = []
  const [dark, light] = [new Color('#8a5a36'), new Color('#d9a470')]
  const rows: { t: number; lip: number; tone: number }[] = []
  for (let i = 0; i < RINGS; i++) {
    for (const [part, lip, tone] of [[0, 0, 0], [0.12, 0.2, 0.55], [0.55, 0.65, 0.85], [0.88, 1, 1], [0.99, 0.75, 0.7]]) rows.push({ t: (i + part) / RINGS, lip, tone })
  }
  // Arriba es plano y verde: de ahí brotan las hojas.
  const cap = 8
  const heart = [new Color('#5f9a3c'), new Color('#a6d468')]
  for (const { t, lip, tone } of rows) {
    const along = trunk.along(t)
    const side = trunk.side.clone().projectOnPlane(along).normalize()
    const across = along.clone().cross(side)
    const center = trunk.axis(t)
    for (let k = 0; k < SIDES; k++) {
      const turn = (k / SIDES) * Math.PI * 2
      const out = side.clone().multiplyScalar(Math.cos(turn)).addScaledVector(across, Math.sin(turn))
      let radius = trunk.girth(t)
      const most = radius + SKIRT
      for (let n = 0; n < 12 && radius < most; n++) radius -= Math.min(0, relief.distance(center.clone().addScaledVector(out, radius)))
      // Un poco desiguales, para que no parezca un tornillo.
      const rough = 1 + 0.25 * Math.sin(turn * 2 + t * 40) + 0.2 * Math.sin(turn * 3 - t * 23)
      points.push(...center.clone().addScaledVector(out, Math.min(radius, most) + LIP * lip * rough).toArray())
      colors.push(...dark.clone().lerp(light, tone * (0.85 + 0.15 * Math.sin(turn * 5 + t * 60))).toArray())
    }
  }
  const [end, along] = [trunk.axis(1), trunk.along(1)]
  const side = trunk.side.clone().projectOnPlane(along).normalize()
  const across = along.clone().cross(side)
  for (let i = 0; i <= cap; i++) {
    const high = Math.min(1, i / (cap - 2)) * (Math.PI / 2)
    const flat = (trunk.girth(1) - BRIM) * (1 - Math.max(0, i - cap + 2) / 2)
    for (let k = 0; k < SIDES; k++) {
      const turn = (k / SIDES) * Math.PI * 2
      const out = side.clone().multiplyScalar(Math.cos(turn)).addScaledVector(across, Math.sin(turn)).multiplyScalar(Math.cos(high) * BRIM + flat).addScaledVector(along, Math.sin(high) * BRIM)
      points.push(...end.clone().add(out).toArray())
      colors.push(...heart[0].clone().lerp(heart[1], (i / cap) * (0.75 + 0.25 * Math.sin(turn * 8))).toArray())
    }
  }
  for (let r = 0; r < rows.length + cap; r++) {
    for (let k = 0; k < SIDES; k++) {
      const next = (k + 1) % SIDES
      const [a, b] = [r * SIDES, (r + 1) * SIDES]
      index.push(a + k, a + next, b + next, a + k, b + next, b + k)
    }
  }
  return geometryOf(points, colors, index)
}

/** Una hoja que sale hacia +z y se dobla hacia abajo: una sola pieza lisa, abombada, con unas pocas ondas en el borde. */
function leafGeometry(): BufferGeometry {
  const points: number[] = []
  const colors: number[] = []
  const index: number[] = []
  const [deep, fresh, rib] = [new Color('#3c8a3a'), new Color('#86c94e'), new Color('#b9d76a')]
  const { length, half, lobes, notch, droop } = LEAF
  const ROWS = 42
  /** De un borde al otro; en el centro, el nervio. */
  const ACROSS = [-1, -0.66, -0.33, -0.07, 0, 0.07, 0.33, 0.66, 1]
  const spot = new Vector3()
  for (let row = 0; row <= ROWS; row++) {
    const t = row / ROWS
    const bend = droop * t ** 1.3
    const down = new Vector3(0, -Math.cos(bend), -Math.sin(bend))
    const ahead = new Vector3(0, -Math.sin(bend), Math.cos(bend))
    // Estrecha al salir, ancha en medio y acabada en punta redonda.
    const wide = half * (0.16 + 0.84 * MathUtils.smoothstep(t, 0, 0.4)) * Math.sqrt(1 - MathUtils.clamp((t - 0.45) / 0.55, 0, 1) ** 2)
    // Cada onda sale despacio y se recoge deprisa: apunta hacia el final de la hoja.
    const wave = (t * lobes + 0.35) % 1
    const edge = 1 - notch * MathUtils.smoothstep(t, 0.12, 0.3) * (1 - MathUtils.smoothstep(t, 0.78, 0.92)) * (1 - MathUtils.smoothstep(wave, 0, 0.7) * (1 - MathUtils.smoothstep(wave, 0.72, 1)))
    for (const x of ACROSS) {
      const out = Math.abs(x)
      const point = spot.clone().addScaledVector(down, out ** 2 * wide * 0.45)
      point.x = x * wide * (out > 0.5 ? MathUtils.lerp(1, edge, (out - 0.5) * 2) : 1)
      // Las puntas de las ondas miran hacia delante.
      point.addScaledVector(ahead, out ** 2 * wide * 0.35)
      points.push(...point.toArray())
      const tone = deep.clone().lerp(fresh, 0.25 + 0.6 * out)
      colors.push(...(out < 0.1 ? tone.lerp(rib, out === 0 ? 0.85 : 0.5) : tone).toArray())
    }
    spot.addScaledVector(ahead, length / ROWS)
  }
  const wide = ACROSS.length
  for (let row = 0; row < ROWS; row++) {
    for (let k = 0; k < wide - 1; k++) {
      const a = row * wide + k
      index.push(a, a + wide + 1, a + 1, a, a + wide, a + wide + 1)
    }
  }
  return geometryOf(points, colors, index)
}

/** Sombra de las hojas, recta hacia el suelo como todas. Se calcula una vez. */
function groundShade(relief: Relief, trunk: Trunk): Mesh {
  const reach = 1.25
  const geometry = new PlaneGeometry(2 * reach, 2 * reach, 48, 48).rotateX(-Math.PI / 2)
  const center = trunk.axis(1)
  const turn = new Quaternion().setFromUnitVectors(Y, center.clone().normalize())
  const { position } = geometry.attributes
  const tint = new Color('#1d2440')
  const colors: number[] = []
  const p = new Vector3()
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i)
    const [off, course] = [Math.hypot(p.x, p.z), Math.atan2(p.x, p.z) / (Math.PI * 2)]
    let dark = 1 - MathUtils.smoothstep(off, 0.15, 0.55)
    for (const [leaf, , size] of LEAVES) {
      const apart = Math.abs(MathUtils.euclideanModulo(course - leaf + 0.5, 1) - 0.5) * Math.PI * 2 * off
      dark = Math.max(dark, (1 - MathUtils.smoothstep(apart, 0.06, 0.24)) * (1 - MathUtils.smoothstep(off, 0.75 * size, 1.15 * size)))
    }
    colors.push(...tint.toArray(), 0.34 * dark)
    const d = p.applyQuaternion(turn).add(center).normalize()
    p.copy(d).multiplyScalar(relief.planet.sea + Math.max(0, relief.top(d)) + relief.mound(d, SKIRT) + 0.014)
    position.setXYZ(i, p.x, p.y, p.z)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 4))
  return new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }))
}

function geometryOf(points: number[], colors: number[], index: number[]): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}
