/**
 * Modela las piezas del robot, las aligera y las guarda en src/robot-mesh.ts. En el móvil tardaría demasiado,
 * así que solo hay que ejecutarlo al cambiar su forma: `npm run robot`.
 * Medidas a escala 1; el tamaño final lo pone src/robot.ts.
 */
import { writeFileSync } from 'node:fs'
import { MeshoptSimplifier } from 'meshoptimizer'
import {
  BufferGeometry, CapsuleGeometry, CylinderGeometry, Euler, Float32BufferAttribute, LatheGeometry, MathUtils, Matrix4, Quaternion,
  SphereGeometry, Vector2, Vector3,
} from 'three'
import { BODY_FLATNESS, BODY_RADIUS, BONE, FACE_TILT, FOOT_RADIUS, HIP_DISTANCE, hipDirection, KNEE_RADIUS, PAINT } from '../src/robot.ts'

const { lerp, smoothstep, clamp } = MathUtils
type Paint = keyof typeof PAINT
/** Una pieza lisa de un solo color. */
interface Part { shape: BufferGeometry; paint: Paint }

/** Máximo suave: redondea el canto entre dos volúmenes. */
function smoothMax(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.max(a, b) + (h * h * k) / 4
}

function build(positions: number[], index: number[], normals?: number[]): BufferGeometry {
  const shape = new BufferGeometry()
  shape.setAttribute('position', new Float32BufferAttribute(positions, 3))
  shape.setIndex(index)
  if (normals) shape.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  else shape.computeVertexNormals()
  return shape
}

/** Triángulos de una malla de filas cerradas de `columns` puntos. */
function rings(rows: number, columns: number, flip = false): number[] {
  const index: number[] = []
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < columns; i++) {
      const [p, q] = [j * columns + i, j * columns + ((i + 1) % columns)]
      if (flip) index.push(p, p + columns, q, q, p + columns, q + columns)
      else index.push(p, q, p + columns, q, q + columns, p + columns)
    }
  }
  return index
}

/** Distancia del centro a la superficie del cuerpo, un poco achatado, en una dirección. */
const bodyReach = (d: Vector3) => BODY_RADIUS / Math.hypot(d.x, d.y / BODY_FLATNESS, d.z)
const tilt = new Euler(FACE_TILT, 0, 0)

// ── Cristal y carcasa ────────────────────────────────────────────────────────────────────────────────────────

/** Canto redondeado de todo lo que se hunde en la carcasa. */
const FILLET = 0.012
/** Contorno del cristal, en radianes desde el centro de la cara. */
const GLASS = { up: 0.02, center: -0.05, width: 0.86, height: 0.55, taper: -0.15, round: 0.22, arch: 0.16, gap: 0.045, dome: 0.018 }
const GLASS_COLUMNS = 336

/** Trapecio de lados abombados, más ancho abajo: negativo por dentro. */
function glassOutline(x: number, y: number) {
  const slope = GLASS.taper / GLASS.height
  const side = (Math.abs(x) - (GLASS.width + slope * y)) / Math.hypot(1, slope)
  const cap = Math.abs(y) + GLASS.arch * lerp(0.4, 1, smoothstep(y, -0.1, 0.1)) * x * x - GLASS.height
  return smoothMax(side + 0.12 * y * y, cap, GLASS.round * 2)
}

/** Radianes desde el centro del cristal hasta su borde, en la dirección (x, y). */
function glassEdge(x: number, y: number) {
  let [low, high] = [0, 1.6]
  for (let k = 0; k < 24; k++) {
    const middle = (low + high) / 2
    if (glassOutline(x * middle, GLASS.center + y * middle) > 0) high = middle
    else low = middle
  }
  return low
}

/**
 * Ángulo de cada columna alrededor del cristal, desde el centro de abajo. Van algo más juntas donde el contorno gira más,
 * y así las esquinas no hacen picos. El cristal, la carcasa y la junta comparten columnas para encajar sin ondas.
 */
const columnAngles = (() => {
  const FINE = 7200
  const angle = (i: number) => -Math.PI / 2 + (i / FINE) * Math.PI * 2
  const spots = Array.from({ length: FINE + 2 }, (_, i) => {
    const [x, y] = [Math.cos(angle(i)), Math.sin(angle(i))]
    return new Vector2(x, y).multiplyScalar(glassEdge(x, y))
  })
  const total = [0]
  for (let i = 0; i < FINE; i++) {
    // Se mide el giro en un tramo largo para no recoger el ruido del cálculo.
    const at = (k: number) => spots[(i + k + FINE) % FINE]
    const [before, after] = [at(0).clone().sub(at(-60)), at(60).clone().sub(at(0))]
    const turn = Math.abs(Math.atan2(before.cross(after), before.dot(after))) / 60
    total.push(total[i] + spots[i].distanceTo(spots[i + 1]) + 0.35 * turn + (0.8 * Math.PI * 2) / FINE)
  }
  let i = 0
  return Array.from({ length: GLASS_COLUMNS }, (_, column) => {
    const goal = (total[FINE] * column) / GLASS_COLUMNS
    while (total[i + 1] < goal) i++
    return angle(i + (goal - total[i]) / (total[i + 1] - total[i]))
  })
})()

const onFace = (x: number, y: number) => new Vector3(Math.sin(x) * Math.cos(y), Math.sin(y), Math.cos(x) * Math.cos(y))

/** Cristal algo abombado. `screen` dice qué punto de la pantalla es cada vértice y `rim`, lo cerca que está del borde. */
function glass(): BufferGeometry {
  const ROWS = 40
  const positions: number[] = []
  const screen: number[] = []
  const rim: number[] = []
  const put = (x: number, y: number, t: number) => {
    const d = onFace(x, y + GLASS.up)
    // Nace hundido en el hueco y sube hacia el centro.
    const rise = -0.016 + 0.019 * Math.sqrt(Math.max(0, 1 - t ** 9)) + GLASS.dome * (1 - t * t)
    positions.push(...d.multiplyScalar(bodyReach(d.clone().applyEuler(tilt)) + rise))
    screen.push(x, y)
    rim.push(t)
  }
  put(0, GLASS.center, 0)
  for (let j = 1; j <= ROWS; j++) {
    for (let i = 0; i < GLASS_COLUMNS; i++) {
      const a = columnAngles[i]
      const t = 1 - (1 - j / ROWS) ** 1.8
      const reach = glassEdge(Math.cos(a), Math.sin(a)) * t
      put(Math.cos(a) * reach, GLASS.center + Math.sin(a) * reach, t)
    }
  }
  const index = rings(ROWS, GLASS_COLUMNS, true).map((i) => i + 1)
  for (let i = 0; i < GLASS_COLUMNS; i++) index.push(0, 1 + i, 1 + ((i + 1) % GLASS_COLUMNS))
  const shape = build(positions, index)
  shape.setAttribute('screen', new Float32BufferAttribute(screen, 2))
  shape.setAttribute('rim', new Float32BufferAttribute(rim, 1))
  return shape
}

/** Banda alrededor del cristal, en ejes del cuerpo. Cada fila da [radianes desde el contorno, altura sobre el cuerpo]; `phi` va del centro al contorno. */
function around(rows: ((phi: number) => [number, number])[], flip: boolean): BufferGeometry {
  const center = onFace(0, GLASS.center + GLASS.up)
  const positions: number[] = []
  for (const row of rows) {
    for (const a of columnAngles) {
      const reach = glassEdge(Math.cos(a), Math.sin(a))
      const edge = onFace(Math.cos(a) * reach, GLASS.center + Math.sin(a) * reach + GLASS.up)
      const phi = edge.angleTo(center)
      const side = edge.addScaledVector(center, -edge.dot(center)).normalize()
      const [off, up] = row(phi)
      const d = center.clone().multiplyScalar(Math.cos(phi + off)).addScaledVector(side, Math.sin(phi + off)).applyEuler(tilt)
      positions.push(...d.multiplyScalar(bodyReach(d) + up))
    }
  }
  return build(positions, rings(rows.length, GLASS_COLUMNS, flip))
}

/** Carcasa blanca con el hueco del cristal. */
function carcass(): BufferGeometry {
  const BACK = 50
  const rows: ((phi: number) => [number, number])[] = [() => [GLASS.gap, -0.03], () => [GLASS.gap, -0.02]]
  for (let k = 0; k <= 10; k++) {
    const a = (k / 10) * (Math.PI / 2)
    rows.push(() => [GLASS.gap + (FILLET * (1 - Math.cos(a))) / BODY_RADIUS, FILLET * (Math.sin(a) - 1)])
  }
  const last = GLASS.gap + FILLET / BODY_RADIUS
  for (let k = 1; k <= BACK; k++) rows.push((phi) => [last + (Math.PI - phi - last) * (k / BACK), 0])
  return around(rows, true)
}

/** Fondo oscuro de la junta: sigue el contorno, para que su encuentro con la carcasa sea una línea limpia. */
const seam = () => around([() => [-0.12, -0.022], () => [GLASS.gap + 0.01, -0.022]], true)

// ── Caderas y enchufe, hundidos en la carcasa ────────────────────────────────────────────────────────────────

const HIP_BALL = 0.046
const HIP_HOLE = 0.051
const hips = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, z]) => hipDirection(new Vector3(x, 0, z)))
const HIP_REACH = bodyReach(hips[0])

/** El cuerpo se curva y cae hacia dentro alrededor de la rótula. */
function hipLip(direction: Vector3): BufferGeometry {
  const on = (radius: number, up: number) => new Vector2(radius, Math.sqrt(HIP_REACH ** 2 - radius ** 2) + up)
  const profile = [on(HIP_HOLE, -0.034)]
  for (let k = 0; k <= 12; k++) {
    const a = (k / 12) * (Math.PI / 2)
    profile.push(on(HIP_HOLE + FILLET * (1 - Math.cos(a)), FILLET * (Math.sin(a) - 1)))
  }
  for (const width of [0.002, 0.004]) profile.push(on(HIP_HOLE + FILLET + width, 0.0001))
  const shape = new LatheGeometry(profile.reverse(), 64).applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction))
  // Se adapta al cuerpo achatado, para que asiente igual por todo el borde.
  const { position } = shape.attributes
  const p = new Vector3()
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i)
    const length = p.length()
    p.divideScalar(length)
    p.multiplyScalar(length - HIP_REACH + bodyReach(p))
    position.setXYZ(i, p.x, p.y, p.z)
  }
  shape.computeVertexNormals()
  return shape
}

/** Ranura tumbada, como la de un móvil, en la espalda. `half` y `radius`: medio largo y redondeo. */
const PLUG = { lift: 0.5, half: 0.03, radius: 0.021 }
const plugOut = new Vector3(0, Math.sin(PLUG.lift), -Math.cos(PLUG.lift))
const plugWide = new Vector3(-1, 0, 0)
const plugDown = plugOut.clone().cross(plugWide).normalize()
const PLUG_REACH = bodyReach(plugOut)

/** Tira cerrada que sigue el contorno de la ranura según un perfil [distancia al borde, altura]. */
function plugSweep(profile: [number, number][]): BufferGeometry {
  const COLUMNS = 64
  const positions: number[] = []
  for (const [off, up] of profile) {
    for (let i = 0; i < COLUMNS; i++) {
      const a = ((i + 0.5) / COLUMNS) * Math.PI * 2
      const r = Math.max(0, PLUG.radius + off)
      const [u, w] = [Math.sign(Math.cos(a)) * PLUG.half + Math.cos(a) * r, Math.sin(a) * r]
      const d = plugOut.clone().multiplyScalar(Math.sqrt(PLUG_REACH ** 2 - u * u - w * w)).addScaledVector(plugWide, u).addScaledVector(plugDown, w).normalize()
      positions.push(...d.multiplyScalar(bodyReach(d) + up))
    }
  }
  return build(positions, rings(profile.length, COLUMNS))
}

function plug(): Part[] {
  const lip: [number, number][] = [[FILLET + 0.004, 0.0001], [FILLET + 0.002, 0.0001]]
  for (let k = 0; k <= 10; k++) {
    const a = (k / 10) * (Math.PI / 2)
    lip.push([FILLET * (1 - Math.sin(a)), FILLET * (Math.cos(a) - 1)])
  }
  const tongue = new CapsuleGeometry(0.0068, 0.05, 6, 16).rotateZ(Math.PI / 2).translate(0, -0.0135, 0)
    .applyMatrix4(new Matrix4().makeBasis(plugWide, plugOut, plugDown.clone().negate()).setPosition(plugOut.clone().multiplyScalar(PLUG_REACH)))
  return [
    { shape: plugSweep([...lip, [0, -0.021]]), paint: 'shell' },
    { shape: plugSweep([[0, -0.0205], [-PLUG.radius, -0.0205]]), paint: 'gasket' },
    { shape: tongue, paint: 'accent' },
  ]
}

/** Negativo donde la carcasa se quita para dejar sitio a una cadera o al enchufe. Los bordes quedan bajo sus cantos. */
function hole(p: Vector3): number {
  const d = p.clone().normalize()
  const hip = Math.min(...hips.map((h) => HIP_REACH * Math.sin(Math.min(Math.PI / 2, d.angleTo(h)))))
  const [u, w] = [d.dot(plugWide) * PLUG_REACH, d.dot(plugDown) * PLUG_REACH]
  const slot = d.dot(plugOut) > 0 ? Math.hypot(u - clamp(u, -PLUG.half, PLUG.half), w) : 1
  return Math.min(hip - HIP_HOLE, slot - PLUG.radius) - FILLET - 0.0028
}

/** Recorta la parte de la malla donde `field` es negativo. */
function cut(shape: BufferGeometry, field: (p: Vector3) => number): BufferGeometry {
  const { position, normal } = shape.attributes
  const positions = [...position.array]
  const normals = [...normal.array]
  const point = (i: number) => new Vector3().fromArray(positions, i * 3)
  const values = Array.from({ length: position.count }, (_, i) => field(point(i)))
  const borders = new Map<string, number>()
  const border = (a: number, b: number) => {
    const [out, inside] = values[a] >= 0 ? [a, b] : [b, a]
    const key = `${out}/${inside}`
    if (borders.has(key)) return borders.get(key)!
    let [low, high] = [0, 1]
    for (let k = 0; k < 20; k++) {
      const middle = (low + high) / 2
      if (field(point(out).lerp(point(inside), middle)) >= 0) low = middle
      else high = middle
    }
    const at = positions.length / 3
    positions.push(...point(out).lerp(point(inside), low))
    normals.push(...new Vector3().fromArray(normals, out * 3).lerp(new Vector3().fromArray(normals, inside * 3), low).normalize())
    borders.set(key, at)
    return at
  }
  const index: number[] = []
  for (let i = 0; i < shape.index!.count; i += 3) {
    const corners = [0, 1, 2].map((k) => shape.index!.getX(i + k))
    const polygon: number[] = []
    corners.forEach((a, k) => {
      const b = corners[(k + 1) % 3]
      if (values[a] >= 0) polygon.push(a)
      if (values[a] >= 0 !== values[b] >= 0) polygon.push(border(a, b))
    })
    for (let k = 1; k < polygon.length - 1; k++) index.push(polygon[0], polygon[k], polygon[k + 1])
  }
  return build(positions, index, normals)
}

// ── Patas ────────────────────────────────────────────────────────────────────────────────────────────────────

const LEG_COLUMNS = 72
const legPoint = (i: number) => (i / LEG_COLUMNS) * Math.PI * 2
/** Los huesos miden 1 de largo, centrados: src/robot.ts los estira hasta donde haga falta. */
const asBone = (shape: BufferGeometry) => shape.scale(1, 1 / BONE, 1).translate(0, -0.5, 0)

const THIGH = { start: 0.054, inner: 0.0455, outer: 0.053, slot: 0.085, wide: 0.5 }

function thighRadius(y: number) {
  if (y > BONE) return Math.sqrt(Math.max(0, THIGH.outer ** 2 - (y - BONE) ** 2))
  const body = lerp(0.024, THIGH.outer, smoothstep(y, THIGH.start - 0.01, BONE - 0.03))
  // Arranque redondeado.
  const k = clamp((y - THIGH.start) / 0.014, 0, 1)
  return body * Math.sqrt(1 - (1 - k) ** 2)
}

/** Nace fino en la cadera y abraza la rodilla con dos mejillas, abierto por donde se dobla (+z). */
function thigh(): BufferGeometry {
  const [OUTSIDE, LIP, CUP] = [44, 8, 12]
  const rows = OUTSIDE + LIP + CUP
  const positions: number[] = []
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < LEG_COLUMNS; i++) {
      const [x, z] = [Math.sin(legPoint(i)), Math.cos(legPoint(i))]
      const end = BONE + 0.01 - (z > 0 ? THIGH.slot * smoothstep(z, 0, THIGH.wide) : 0.026 * z * z)
      const dip = 0.007 * smoothstep(z, 0, THIGH.wide)
      const outer = thighRadius(end) - dip
      const cup = (y: number) => Math.sqrt(Math.max(0, THIGH.inner ** 2 - (y - BONE) ** 2))
      const inner = Math.max(outer - 0.012, cup(end))
      let r: number
      let y: number
      if (j < OUTSIDE) {
        const t = j / (OUTSIDE - 1)
        y = THIGH.start + (end - THIGH.start) * t * (0.35 + 0.65 * t)
        r = thighRadius(y) - dip * t ** 4
      } else if (j < OUTSIDE + LIP) {
        const a = ((j - OUTSIDE + 1) / (LIP + 1)) * Math.PI
        r = (outer + inner) / 2 + ((outer - inner) / 2) * Math.cos(a)
        y = end + ((outer - inner) / 2) * Math.sin(a)
      } else {
        const t = (j - OUTSIDE - LIP) / (CUP - 1)
        y = lerp(end, Math.min(end, BONE - 0.0448), t)
        r = end - BONE > -0.032 ? cup(y) : inner * (1 - t)
      }
      positions.push(r * x, y, r * z)
    }
  }
  return asBone(build(positions, rings(rows, LEG_COLUMNS)))
}

const ANKLE = { ball: 0.032, height: 0.064, hole: 0.036 }
const SHIN = { cupIn: 0.0455, cupOut: 0.0515, inner: 0.0342, outer: 0.0395, edge: 0.0285, relief: 0.022, side: 0.024, crook: 0.016 }

/** Ancha en la rodilla, recogida en el tobillo y rebajada por la corva (`crook` = 1) para poder plegarse. */
function shinRadius(y: number, crook = 0) {
  const end = BONE - SHIN.edge
  const tip = Math.sqrt(SHIN.outer ** 2 - SHIN.edge ** 2)
  // Cono tangente a la esfera de la rodilla: un solo volumen, sin escalón.
  const slope = (SHIN.cupOut - tip) / end
  const tangent = SHIN.cupOut * slope
  const waist = 0.004 * Math.sin(Math.PI * Math.min(1, (y - tangent) / (end - tangent))) ** 2
  const outer = y < tangent ? Math.sqrt(SHIN.cupOut ** 2 - y * y) : SHIN.cupOut - slope * (y - tangent) - waist
  return outer - SHIN.relief * smoothstep(crook, -0.1, 0.9) * smoothstep(y, 0, 0.03) * (1 - smoothstep(y, 0.08, end))
}

/** Abraza la rodilla por arriba y el tobillo por abajo. */
function shin(): BufferGeometry {
  const [CUP, LIP, OUTSIDE] = [12, 9, 48]
  const end = BONE - SHIN.edge
  const cup = (y: number) => Math.sqrt(Math.max(0, SHIN.cupIn ** 2 - y * y))
  const edge = (c: number) => (c > 0 ? SHIN.side + SHIN.crook * smoothstep(c, 0, 0.75) : SHIN.side - (SHIN.side + 0.002) * c * c)
  /** Cada fila da [radio, altura] según lo que mire a la corva. */
  const rows: ((crook: number) => [number, number])[] = []
  for (let i = 0; i < CUP; i++) {
    rows.push((c) => {
      const y = lerp(0.0452, edge(c), i / (CUP - 1))
      return [cup(y), y]
    })
  }
  for (let i = 1; i < LIP; i++) {
    rows.push((c) => {
      const [y, a] = [edge(c), (i / LIP) * Math.PI]
      const [inner, outer] = [cup(y), shinRadius(y, c)]
      return [(outer + inner) / 2 - ((outer - inner) / 2) * Math.cos(a), y - ((outer - inner) / 2) * Math.sin(a)]
    })
  }
  for (let i = 0; i <= OUTSIDE; i++) {
    rows.push((c) => {
      const t = i / OUTSIDE
      const y = edge(c) + (end - edge(c)) * t * (0.5 + 0.5 * t)
      return [shinRadius(y, c), y]
    })
  }
  const [outer, inner] = [shinRadius(end), Math.sqrt(SHIN.inner ** 2 - SHIN.edge ** 2)]
  for (let i = 1; i < LIP; i++) {
    const a = (i / LIP) * Math.PI
    rows.push(() => [(outer + inner) / 2 + ((outer - inner) / 2) * Math.cos(a), end + ((outer - inner) / 2) * Math.sin(a)])
  }
  for (let i = 0; i <= 6; i++) {
    const y = lerp(end, BONE - SHIN.inner, i / 6)
    rows.push(() => [Math.sqrt(Math.max(0, SHIN.inner ** 2 - (y - BONE) ** 2)), y])
  }
  const positions = rows.flatMap((row) => Array.from({ length: LEG_COLUMNS }, (_, i) => {
    const [r, y] = row(Math.cos(legPoint(i)))
    return [r * Math.sin(legPoint(i)), y, r * Math.cos(legPoint(i))]
  }).flat())
  return asBone(build(positions, rings(rows.length, LEG_COLUMNS)))
}

const TOES = 3
/** Altura a la que acaba la suela y empieza el dedo. */
const SOLE = 0.021
type Volume = (x: number, y: number, z: number) => number

/** Un dedo: gajo de la media esfera centrado en +z, con todos los cantos redondeados. */
const toe: Volume = (x, y, z) => {
  const half = Math.PI / TOES
  const gap = 0.0022 + 0.0035 * Math.max(0, 1 - y / FOOT_RADIUS)
  const ball = smoothMax(Math.hypot(x, y, z) - FOOT_RADIUS, ANKLE.hole - Math.hypot(x, y - ANKLE.height, z), 0.012)
  return smoothMax(ball, Math.abs(x) * Math.cos(half) - z * Math.sin(half) + gap, 0.016)
}

/** Malla de un volumen que se ve entero desde el punto (0, y, z). */
function star(volume: Volume, cy: number, cz: number): BufferGeometry {
  const [COLUMNS, ROWS, STEP, H] = [96, 64, 0.0015, 0.0006]
  const positions: number[] = []
  const normals: number[] = []
  for (let j = 0; j <= ROWS; j++) {
    for (let i = 0; i < COLUMNS; i++) {
      const [e, a] = [(j / ROWS - 0.5) * Math.PI, (i / COLUMNS) * Math.PI * 2]
      const d = new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
      const at = (r: number) => volume(d.x * r, cy + d.y * r, cz + d.z * r)
      let high = STEP
      while (at(high) <= 0) high += STEP
      let low = high - STEP
      for (let k = 0; k < 14; k++) {
        const middle = (low + high) / 2
        if (at(middle) > 0) high = middle
        else low = middle
      }
      const [x, y, z] = [d.x * low, cy + d.y * low, cz + d.z * low]
      positions.push(x, y, z)
      // La normal sale de la forma exacta y no de los triángulos: con pocos se sigue viendo lisa.
      normals.push(...new Vector3(
        volume(x + H, y, z) - volume(x - H, y, z), volume(x, y + H, z) - volume(x, y - H, z), volume(x, y, z + H) - volume(x, y, z - H),
      ).normalize())
    }
  }
  return build(positions, rings(ROWS + 1, COLUMNS), normals)
}

function foot(): Part[] {
  const upper = star((x, y, z) => smoothMax(toe(x, y, z), SOLE + 0.0012 - y, 0.006), 0.036, 0.054)
  const sole = star((x, y, z) => smoothMax(smoothMax(toe(x, y, z), y - SOLE + 0.0012, 0.006), -y, 0.003), 0.0105, 0.05)
  // Núcleo oscuro que se ve por las separaciones.
  const core = star((x, y, z) => smoothMax(
    smoothMax(Math.hypot(x, y, z) - FOOT_RADIUS + 0.013, ANKLE.hole - 0.001 - Math.hypot(x, y - ANKLE.height, z), 0.004), 0.004 - y, 0.004,
  ), 0.018, 0)
  const parts: Part[] = [{ shape: core, paint: 'dark' }, { shape: new SphereGeometry(ANKLE.ball, 32, 24).translate(0, ANKLE.height, 0), paint: 'dark' }]
  for (let i = 0; i < TOES; i++) {
    const turn = (i / TOES) * Math.PI * 2
    parts.push({ shape: upper.clone().rotateY(turn), paint: 'shell' }, { shape: sole.clone().rotateY(turn), paint: 'accent' })
  }
  return parts
}

// ── Aligerar ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Junta varias piezas en una malla; `paint` es el color de cada vértice. */
function fuse(parts: Part[]): BufferGeometry {
  const [positions, normals, paint, index]: number[][] = [[], [], [], []]
  for (const part of parts) {
    const { position, normal } = part.shape.attributes
    const from = positions.length / 3
    for (const value of position.array) positions.push(value)
    for (const value of normal.array) normals.push(value)
    for (let i = 0; i < position.count; i++) paint.push(Object.keys(PAINT).indexOf(part.paint))
    for (const i of part.shape.index!.array) index.push(from + i)
  }
  const shape = build(positions, index, normals)
  shape.setAttribute('paint', new Float32BufferAttribute(paint, 1))
  return shape
}

/** Deja solo los triángulos que se ven desde fuera, mirando la pieza desde muchas direcciones. */
function visible(shape: BufferGeometry): BufferGeometry {
  const [VIEWS, SIZE] = [160, 640]
  const { position } = shape.attributes
  const index = shape.index!.array
  shape.computeBoundingSphere()
  const { center, radius } = shape.boundingSphere!
  const scale = SIZE / 2 / radius
  const near = new Uint8Array(position.count)
  const depth = new Float32Array(SIZE * SIZE)
  const owner = new Int32Array(SIZE * SIZE)
  const flat = new Float32Array(position.count * 3)
  const p = new Vector3()
  for (let view = 0; view < VIEWS; view++) {
    const y = 1 - (2 * (view + 0.5)) / VIEWS
    const [a, r] = [view * 2.39996, Math.sqrt(1 - y * y)]
    const out = new Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
    const right = new Vector3(0, 1, 0).cross(out).normalize()
    const up = out.clone().cross(right)
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).sub(center)
      flat.set([p.dot(right) * scale + SIZE / 2, p.dot(up) * scale + SIZE / 2, p.dot(out)], i * 3)
    }
    depth.fill(-Infinity)
    owner.fill(-1)
    for (let t = 0; t < index.length; t += 3) {
      const [i, j, k] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3]
      const [ax, ay, bx, by, cx, cy] = [flat[i], flat[i + 1], flat[j], flat[j + 1], flat[k], flat[k + 1]]
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
      if (Math.abs(area) < 1e-9) continue
      for (let v = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)); v < Math.min(SIZE, Math.max(ay, by, cy) - 0.5); v++) {
        for (let u = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)); u < Math.min(SIZE, Math.max(ax, bx, cx) - 0.5); u++) {
          const w1 = ((u + 0.5 - ax) * (cy - ay) - (v + 0.5 - ay) * (cx - ax)) / area
          const w2 = ((bx - ax) * (v + 0.5 - ay) - (by - ay) * (u + 0.5 - ax)) / area
          if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue
          const z = flat[i + 2] + (flat[j + 2] - flat[i + 2]) * w1 + (flat[k + 2] - flat[i + 2]) * w2
          if (z <= depth[v * SIZE + u]) continue
          depth[v * SIZE + u] = z
          owner[v * SIZE + u] = t
        }
      }
    }
    for (const t of owner) if (t >= 0) near[index[t]] = near[index[t + 1]] = near[index[t + 2]] = 1
  }
  // Un triángulo de margen alrededor de lo visto.
  const keep: number[] = []
  for (let t = 0; t < index.length; t += 3) {
    if (near[index[t]] || near[index[t + 1]] || near[index[t + 2]]) keep.push(index[t], index[t + 1], index[t + 2])
  }
  const result = shape.clone()
  result.setIndex(keep)
  return result
}

/** Quita los vértices que no usa ningún triángulo. */
function compact(shape: BufferGeometry, index: Uint32Array): BufferGeometry {
  const [remap, count] = MeshoptSimplifier.compactMesh(index)
  const result = new BufferGeometry()
  for (const [name, { array, itemSize }] of Object.entries(shape.attributes)) {
    const data = new Float32Array(count * itemSize)
    remap.forEach((to, from) => {
      if (to !== 0xffffffff) for (let c = 0; c < itemSize; c++) data[to * itemSize + c] = array[from * itemSize + c]
    })
    result.setAttribute(name, new Float32BufferAttribute(data, itemSize))
  }
  result.setIndex([...index])
  return result
}

/** Quita triángulos sin alejarse de la forma más de `error`. Cada vértice conserva su normal. */
function simplify(shape: BufferGeometry, error: number): BufferGeometry {
  const { position, normal } = shape.attributes
  const [index] = MeshoptSimplifier.simplifyWithAttributes(
    new Uint32Array(shape.index!.array), new Float32Array(position.array), 3, new Float32Array(normal.array), 3, [0.1, 0.1, 0.1], null, 0, error, ['ErrorAbsolute'],
  )
  return compact(shape, index)
}

/**
 * Aligera una malla de filas y columnas sin romper su dibujo: quita columnas por igual y solo las filas que no hacen falta.
 * Los triángulos siguen la forma, así que la luz fluye a lo largo de la pieza en vez de hacer vetas.
 * `first`: vértices sueltos antes de la primera fila, para el centro del cristal.
 */
function thin(shape: BufferGeometry, { columns, step, tolerance, bend, first = 0, flip = false }: {
  columns: number; step: number; tolerance: number; bend: number; first?: number; flip?: boolean
}): BufferGeometry {
  const { position, normal } = shape.attributes
  const rows = (position.count - first) / columns
  const at = (row: number, column: number) => first + row * columns + column
  const get = (from: typeof position, i: number) => new Vector3().fromBufferAttribute(from, i)
  const fits = (from: number, to: number) => {
    for (let i = 0; i < columns; i += step * 2) {
      const [a, b] = [get(position, at(from, i)), get(position, at(to, i))]
      const [na, nb] = [get(normal, at(from, i)), get(normal, at(to, i))]
      if (na.dot(nb) < (bend > 0.99 ? 0.8 : 0.6)) return false
      const length = a.distanceTo(b)
      for (let j = from + 1; j < to; j++) {
        const c = get(position, at(j, i))
        const t = length ? Math.min(1, a.distanceTo(c) / length) : 0
        if (c.distanceTo(a.clone().lerp(b, t)) > tolerance) return false
        if (get(normal, at(j, i)).dot(na.clone().lerp(nb, t).normalize()) < bend) return false
      }
    }
    return true
  }
  const keep = [0]
  while (keep[keep.length - 1] < rows - 1) {
    const from = keep[keep.length - 1]
    let to = from + 1
    while (to + 1 < rows && fits(from, to + 1)) to++
    keep.push(to)
  }
  const pick = Array.from({ length: first }, (_, i) => i)
  for (const j of keep) for (let i = 0; i < columns; i += step) pick.push(at(j, i))
  const result = new BufferGeometry()
  for (const [name, { array, itemSize }] of Object.entries(shape.attributes)) {
    result.setAttribute(name, new Float32BufferAttribute(pick.flatMap((v) => [...array.slice(v * itemSize, (v + 1) * itemSize)]), itemSize))
  }
  const left = columns / step
  const index = rings(keep.length, left, flip).map((i) => i + first)
  if (first) for (let i = 0; i < left; i++) index.push(0, first + i, first + ((i + 1) % left))
  result.setIndex(index)
  return result
}

// ── Guardar ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Por pieza: posiciones, normales y triángulos en 16 bits, y lo que lleve de más. Lo deshace `load` en src/robot.ts. */
function pack(shape: BufferGeometry) {
  shape.computeBoundingBox()
  const { min, max } = shape.boundingBox!
  const reach = Math.max(...min.toArray().map(Math.abs), ...max.toArray().map(Math.abs))
  const { position, normal, paint, screen, rim } = shape.attributes
  if (position.count > 0xffff) throw new Error('Demasiados vértices')
  const shorts = (values: ArrayLike<number>, scale = 1) => Buffer.from(Int16Array.from(values, (value) => Math.round((value / scale) * 32767)).buffer)
  const data = Buffer.concat([
    shorts(position.array, reach), shorts(normal.array), Buffer.from(Uint16Array.from(shape.index!.array).buffer),
    // La pantalla mide menos de dos radianes a cada lado.
    ...(screen ? [shorts(screen.array, 2), shorts(rim.array)] : [Buffer.from(Uint8Array.from(paint.array))]),
  ])
  return { vertices: position.count, indices: shape.index!.count, reach, data: data.toString('base64') }
}

await MeshoptSimplifier.ready
const bones = { columns: LEG_COLUMNS, step: 2, tolerance: 0.0009, bend: 0.985 }
const face = { columns: GLASS_COLUMNS, step: 3, tolerance: 0.0005, bend: 0.997, flip: true }
const inside = fuse([
  // Relleno oscuro, por debajo de todo lo que se hunde en la carcasa.
  { shape: new SphereGeometry(BODY_RADIUS * 0.85, 16, 10).scale(1, BODY_FLATNESS, 1), paint: 'gasket' },
  ...hips.flatMap((direction): Part[] => [
    { shape: hipLip(direction), paint: 'shell' },
    { shape: new SphereGeometry(HIP_BALL, 32, 24).translate(...direction.clone().multiplyScalar(HIP_DISTANCE).toArray()), paint: 'dark' },
  ]),
  ...plug(),
])
const body = simplify(visible(inside), 0.0006)
const paintOf = (shape: BufferGeometry, paint: Paint) => fuse([{ shape, paint }])
const shell = fuse([{ shape: cut(thin(carcass(), face), hole), paint: 'shell' }, { shape: thin(seam(), face), paint: 'gasket' }])
/** Junta mallas ya pintadas. */
function join(a: BufferGeometry, b: BufferGeometry): BufferGeometry {
  const result = new BufferGeometry()
  for (const name of ['position', 'normal', 'paint']) {
    result.setAttribute(name, new Float32BufferAttribute([...a.attributes[name].array, ...b.attributes[name].array], a.attributes[name].itemSize))
  }
  result.setIndex([...a.index!.array, ...[...b.index!.array].map((i) => i + a.attributes.position.count)])
  return compact(result, new Uint32Array(result.index!.array))
}
const neck = asBone(new CylinderGeometry(0.02, 0.02, 0.05, 20).translate(0, 0.045, 0))
const onlySeen = (shape: BufferGeometry) => {
  const seen = visible(shape)
  return compact(seen, new Uint32Array(seen.index!.array))
}
const shapes: Record<string, BufferGeometry> = {
  body: join(body, shell),
  glass: thin(glass(), { ...face, first: 1 }),
  thigh: onlySeen(fuse([{ shape: thin(thigh(), bones), paint: 'shell' }, { shape: neck, paint: 'dark' }])),
  knee: simplify(paintOf(new SphereGeometry(KNEE_RADIUS, 32, 24), 'dark'), 0.0007),
  shin: onlySeen(paintOf(thin(shin(), bones), 'shell')),
  foot: simplify(visible(fuse(foot())), 0.00075),
}
const packed = Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, pack(shape)]))
const file = new URL('../src/robot-mesh.ts', import.meta.url)
writeFileSync(file, `// Generado por tools/robot.ts con \`npm run robot\`: no se edita a mano.\nexport const meshes = ${JSON.stringify(packed, null, 2)}\n`)
const count = (name: string) => shapes[name].index!.count / 3
const total = count('body') + count('glass') + 4 * (count('thigh') + count('knee') + count('shin') + count('foot'))
console.log(Object.fromEntries(Object.keys(shapes).map((name) => [name, count(name)])), `${total} triángulos en total`)
