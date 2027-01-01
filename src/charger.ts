import {
  BufferGeometry, Color, ExtrudeGeometry, Float32BufferAttribute, Group, LatheGeometry, MathUtils, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, Path, PlaneGeometry, Quaternion, Shape, SphereGeometry, Vector2, Vector3,
} from 'three'
import { PLUG, SIZE } from './robot.ts'
import type { Port } from './robot.ts'
import { signedDistance } from './surface.ts'
import type { Surface } from './surface.ts'

const Y = new Vector3(0, 1, 0)

/** La placa: medidas, redondeo, altura de su centro y lo que se tumba hacia el cielo. */
const PANEL = { width: 0.72, height: 0.52, depth: 0.05, round: 0.11, lift: 0.4, tilt: -0.72 }
/** Celdas a lo ancho y a lo alto, y el hueco entre ellas. */
const CELLS = { columns: 3, rows: 2, gap: 0.026, margin: 0.055 }
/** Mientras carga, un brillo recorre las celdas. */
const GLOW = { speed: 3.2, most: 0.55 }

/** El conector de metal, que entra en la ranura de la espalda, y el mango. */
const METAL = { length: 0.125, half: PLUG.half * SIZE, radius: PLUG.radius * SIZE * 0.82, wall: 0.008 }
const GRIP = { length: 0.15, half: 0.05, radius: 0.046 }
/** Del principio del mango a la punta del metal, y lo que entra en la espalda. */
const REACH = GRIP.length + METAL.length
const INSERTED = METAL.length

/** El cable: tramos, largo, grosor, y dónde sale de la base. */
const CABLE = { parts: 16, length: 0.92, radius: 0.017, from: new Vector3(0.1, 0.045, 0.1) }
const SIDES = 7
/** Lo que puede doblarse en cada nudo, en radianes; junto al enchufe, menos. */
const BEND = { cable: 0.45, plug: 0.25 }
const GRAVITY = 9
/** Lo que salta el enchufe al soltarse: hacia fuera y hacia arriba. */
const POP = { out: 0.35, up: 1.5 }
/** Paso fijo de la simulación, y segundos tras los que el cable ya se ha asentado y se deja de calcular. */
const STEP = 1 / 120
const SETTLED = 3

/** Panel solar al que empieza enchufado el robot. El cable cuelga y cae por simulación; no hay animaciones grabadas. */
export class Charger {
  readonly object = new Group()
  /** Lo que abulta, para el contorno del robot cuando se pone detrás. */
  readonly solids: Mesh[]

  private readonly surface: Surface
  private readonly up: Vector3
  private readonly cells = new MeshStandardMaterial({ color: '#2f6fe0', roughness: 0.18, metalness: 0.1, emissive: '#5fc4ff', emissiveIntensity: 0 })
  private readonly cable: Mesh<BufferGeometry, MeshStandardMaterial>
  private readonly plug = new Group()
  /** Nudos del cable; los dos últimos son el principio del mango y la punta del conector. */
  private readonly nodes: Vector3[]
  private readonly before: Vector3[]
  private readonly links: number[]
  /** Lo más cerca que pueden quedar los nudos alternos sin doblar el cable de más. */
  private readonly reaches: number[]
  /** Hacia dónde es ancho el enchufe. */
  private readonly wide = new Vector3(1, 0, 0)
  /** Segundos desde que se soltó; nada si está enchufado. */
  private loose: number | null = null
  private ready = false
  private pending = 0
  private time = 0

  constructor(surface: Surface, at: Vector3) {
    const { point, normal } = surface.project(at)
    this.surface = surface
    this.up = normal
    const stand = new Group()
    stand.position.copy(point)
    stand.quaternion.setFromUnitVectors(Y, normal)
    const shell = new MeshStandardMaterial({ color: '#fff6ea', roughness: 0.35 })
    const dark = new MeshStandardMaterial({ color: '#2b3350', roughness: 0.3 })
    const coral = new MeshStandardMaterial({ color: '#ff8f70', roughness: 0.4 })
    const metal = new MeshStandardMaterial({ color: '#e3e9f2', roughness: 0.22, metalness: 0.35 })

    const base = new Mesh(lathe([[0, 0.1], [0.06, 0.096], [0.12, 0.078], [0.165, 0.045], [0.175, 0.02]]), shell)
    const sole = new Mesh(lathe([[0.172, 0.03], [0.188, 0.022], [0.19, 0.005], [0.18, -0.03]]), coral)
    const neck = new Mesh(lathe([[0, 0.36], [0.03, 0.35], [0.034, 0.3], [0.034, 0.12], [0.05, 0.09]]), dark)
    const joint = new Mesh(new SphereGeometry(0.06, 20, 14).translate(0, PANEL.lift - 0.055, -0.045), dark)
    const head = new Group()
    head.position.y = PANEL.lift
    head.rotation.x = PANEL.tilt
    const frame = new Mesh(slab(PANEL.width, PANEL.height, PANEL.round, PANEL.depth, 0.026), shell)
    const [inner, tall] = [PANEL.width - 2 * CELLS.margin, PANEL.height - 2 * CELLS.margin]
    const back = new Mesh(slab(inner + 0.02, tall + 0.02, PANEL.round - 0.035, 0.004, 0.004).translate(0, 0, PANEL.depth / 2 + 0.024), dark)
    head.add(frame, back, new Mesh(this.cellGeometry(inner, tall), this.cells))
    stand.add(base, sole, neck, joint, head)
    this.solids = [frame, base]

    this.cable = new Mesh(cableGeometry(), coral)
    this.cable.frustumCulled = false
    const grip = new Mesh(gripGeometry(), coral)
    const collar = new Mesh(stadium(GRIP.half * 0.8, GRIP.radius * 0.72, 0.012, 0.004).translate(0, 0, GRIP.length + 0.002), shell)
    const shellOfMetal = new Mesh(tube(), metal)
    const inside = new Mesh(stadium(METAL.half - 0.004, METAL.radius - 0.005, METAL.length - 0.035, 0).translate(0, 0, GRIP.length), dark)
    this.plug.add(grip, collar, shellOfMetal, inside)
    this.object.add(stand, this.cable, this.plug, groundShade(surface, point, normal))

    const from = CABLE.from.clone().applyMatrix4(stand.matrix.compose(stand.position, stand.quaternion, stand.scale))
    this.nodes = Array.from({ length: CABLE.parts + 2 }, () => from.clone())
    this.before = this.nodes.map((node) => node.clone())
    this.links = this.nodes.slice(1).map((_, i) => (i < CABLE.parts ? CABLE.length / CABLE.parts : REACH))
    this.reaches = this.links.slice(1).map((next, i) => {
      const link = this.links[i]
      return Math.sqrt(link ** 2 + next ** 2 + 2 * link * next * Math.cos(i === CABLE.parts - 1 ? BEND.plug : BEND.cable))
    })
  }

  /** `port`: dónde está enchufado, o nada si se ha soltado. */
  update(dt: number, port: Port | null) {
    this.time += dt
    const glow = port ? GLOW.most * (0.5 + 0.5 * Math.sin(this.time * GLOW.speed)) : 0
    this.cells.emissiveIntensity += (glow - this.cells.emissiveIntensity) * (1 - Math.exp(-6 * dt))
    if (port) {
      // Ha vuelto a empezar: el cable se coloca solo antes de que se vea.
      const fresh = !this.ready || this.loose !== null
      this.loose = null
      this.hold(port)
      if (fresh) this.settle()
      this.ready = true
    } else if (this.loose === null) {
      this.loose = 0
      this.pop()
    } else if (this.loose > SETTLED) return
    else this.loose += dt
    for (this.pending = Math.min(0.05, this.pending + dt); this.pending >= STEP; this.pending -= STEP) this.step(port !== null)
    this.pose()
  }

  /** El enchufe, metido en la espalda. */
  private hold({ at, out, wide }: Port) {
    const { nodes, before } = this
    nodes[nodes.length - 1].copy(at).addScaledVector(out, -INSERTED)
    nodes[nodes.length - 2].copy(nodes[nodes.length - 1]).addScaledVector(out, REACH)
    for (const i of [nodes.length - 1, nodes.length - 2]) before[i].copy(nodes[i])
    this.wide.copy(wide)
  }

  /** Lo tiende en línea recta y deja que caiga. */
  private settle() {
    const { nodes, before } = this
    const [from, to] = [nodes[0], nodes[CABLE.parts]]
    for (let i = 1; i < CABLE.parts; i++) {
      nodes[i].lerpVectors(from, to, i / CABLE.parts).addScaledVector(this.up, 0.05)
      before[i].copy(nodes[i])
    }
    for (let i = 0; i < 240; i++) this.step(true)
  }

  /** Salta de la espalda. */
  private pop() {
    const { nodes, before } = this
    const [tail, tip] = nodes.slice(-2)
    const speed = tail.clone().sub(tip).projectOnPlane(this.up).setLength(POP.out).addScaledVector(this.up, POP.up)
    before[nodes.length - 2].copy(tail).addScaledVector(speed, -STEP)
    before[nodes.length - 1].copy(tip).addScaledVector(speed, -STEP * 1.25)
  }

  private step(plugged: boolean) {
    const { nodes, before, links } = this
    const free = plugged ? CABLE.parts : nodes.length
    for (let i = 1; i < free; i++) {
      const node = nodes[i]
      const speed = node.clone().sub(before[i]).multiplyScalar(0.985)
      before[i].copy(node)
      node.add(speed).addScaledVector(this.up, -GRAVITY * STEP * STEP)
    }
    for (let k = 0; k < 10; k++) {
      for (let i = 0; i < links.length; i++) {
        const [a, b] = [nodes[i], nodes[i + 1]]
        const way = b.clone().sub(a)
        const length = way.length() || 1e-6
        const [canA, canB] = [Number(i > 0 && i < free), Number(i + 1 < free)]
        if (!canA && !canB) continue
        way.multiplyScalar((length - links[i]) / length / (canA + canB))
        if (canA) a.add(way)
        if (canB) b.sub(way)
      }
      // No se dobla en seco: los nudos alternos no se acercan demasiado.
      for (let i = 0; i < CABLE.parts; i++) {
        const [a, b] = [nodes[i], nodes[i + 2]]
        const least = this.reaches[i]
        const way = b.clone().sub(a)
        const length = way.length() || 1e-6
        if (length >= least) continue
        const [canA, canB] = [Number(i > 0 && i < free), Number(i + 2 < free)]
        if (!canA && !canB) continue
        way.multiplyScalar(((length - least) / length / (canA + canB)) * 0.6)
        if (canA) a.add(way)
        if (canB) b.sub(way)
      }
    }
    for (let i = 1; i < free; i++) {
      const radius = i < CABLE.parts ? CABLE.radius : GRIP.radius
      const gap = signedDistance(this.surface, nodes[i]) - radius
      if (gap >= 0) continue
      nodes[i].addScaledVector(this.surface.project(nodes[i]).normal, -gap)
      // Roza con el suelo.
      before[i].lerp(nodes[i], 0.35)
    }
  }

  private pose() {
    const { nodes, plug, wide } = this
    const [tail, tip] = nodes.slice(-2)
    const ahead = tip.clone().sub(tail).normalize()
    if (this.loose !== null) {
      // Al caer se tumba sobre su lado plano.
      const flat = this.up.clone().cross(ahead)
      if (flat.lengthSq() > 0.05) wide.lerp(flat.multiplyScalar(Math.sign(flat.dot(wide)) || 1).normalize(), 0.15)
    }
    wide.projectOnPlane(ahead).normalize()
    plug.position.copy(tail)
    plug.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(wide, ahead.clone().cross(wide), ahead))
    this.poseCable(ahead)
  }

  private poseCable(ahead: Vector3) {
    const { position, normal } = this.cable.geometry.attributes
    const nodes = this.nodes.slice(0, CABLE.parts + 1)
    let side = this.up.clone().cross(nodes[1].clone().sub(nodes[0])).normalize()
    if (side.lengthSq() < 0.5) side = new Vector3(1, 0, 0)
    nodes.forEach((node, i) => {
      const along = i === CABLE.parts ? ahead : nodes[i + 1].clone().sub(nodes[Math.max(0, i - 1)]).normalize()
      side.projectOnPlane(along).normalize()
      const across = along.clone().cross(side)
      for (let k = 0; k <= SIDES; k++) {
        const turn = (k / SIDES) * Math.PI * 2
        const out = side.clone().multiplyScalar(Math.cos(turn)).addScaledVector(across, Math.sin(turn))
        normal.setXYZ(i * (SIDES + 1) + k, out.x, out.y, out.z)
        out.multiplyScalar(CABLE.radius).add(node)
        position.setXYZ(i * (SIDES + 1) + k, out.x, out.y, out.z)
      }
    })
    position.needsUpdate = normal.needsUpdate = true
  }

  /** Celdas algo abombadas; las de las esquinas siguen el redondeo del marco. */
  private cellGeometry(width: number, height: number): BufferGeometry {
    const { columns, rows, gap } = CELLS
    const [w, h] = [(width - gap * (columns - 1)) / columns, (height - gap * (rows - 1)) / rows]
    const cells = Array.from({ length: columns * rows }, (_, i) => {
      const [x, y] = [i % columns, Math.floor(i / columns)]
      return slab(w, h, 0.032, 0.006, 0.01).translate((x - (columns - 1) / 2) * (w + gap), (y - (rows - 1) / 2) * (h + gap), PANEL.depth / 2 + 0.036)
    })
    return join(cells)
  }
}

/** Rectángulo de esquinas redondas, con el canto también redondo. */
function slab(width: number, height: number, round: number, depth: number, bevel: number): BufferGeometry {
  const [x, y, r] = [width / 2 - bevel, height / 2 - bevel, Math.max(0.001, round - bevel)]
  const shape = new Shape()
  for (const [cx, cy, turn] of [[x - r, y - r, 0], [r - x, y - r, 1], [r - x, r - y, 2], [x - r, r - y, 3]]) {
    shape.absarc(cx, cy, r, (turn * Math.PI) / 2, ((turn + 1) * Math.PI) / 2)
  }
  return new ExtrudeGeometry(shape, { depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 5, curveSegments: 8 }).translate(0, 0, -depth / 2)
}

/** Contorno de un conector: dos medias vueltas unidas por rectas. */
function outline<T extends Path>(path: T, half: number, radius: number): T {
  path.absarc(half, 0, radius, -Math.PI / 2, Math.PI / 2)
  path.absarc(-half, 0, radius, Math.PI / 2, Math.PI * 1.5)
  return path
}

/** Pieza con ese contorno, desde z = 0 hacia delante. */
function stadium(half: number, radius: number, depth: number, bevel: number): BufferGeometry {
  return new ExtrudeGeometry(outline(new Shape(), half, radius - bevel), {
    depth: depth - 2 * bevel, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 10,
  }).translate(0, 0, bevel)
}

/** El metal del conector, hueco por la punta. */
function tube(): BufferGeometry {
  const { half, radius, wall, length } = METAL
  const shape = outline(new Shape(), half, radius)
  shape.holes.push(outline(new Path(), half, radius - wall))
  return new ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, GRIP.length)
}

/** Mango gordito, que se afina hacia el cable. */
function gripGeometry(): BufferGeometry {
  const grip = stadium(GRIP.half, GRIP.radius, GRIP.length, 0.02)
  const neck = lathe([[0, 0.03], [0.045, 0.03], [0.034, -0.01], [0.027, -0.04], [0.018, -0.045]]).rotateX(Math.PI / 2)
  return join([grip, neck])
}

/** Perfil [radio, altura], de arriba abajo, girado alrededor del eje. */
function lathe(profile: [number, number][]): LatheGeometry {
  return new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)).reverse(), 32)
}

/** Une varias mallas en una. */
function join(shapes: BufferGeometry[]): BufferGeometry {
  const whole = new BufferGeometry()
  const loose = shapes.map((shape) => (shape.index ? shape.toNonIndexed() : shape))
  for (const name of ['position', 'normal']) {
    whole.setAttribute(name, new Float32BufferAttribute(loose.flatMap(({ attributes }) => [...attributes[name].array]), 3))
  }
  return whole
}

/** Tubo sin forma aún: `poseCable` coloca sus aros. */
function cableGeometry(): BufferGeometry {
  const geometry = new BufferGeometry()
  const count = (CABLE.parts + 1) * (SIDES + 1)
  for (const name of ['position', 'normal']) geometry.setAttribute(name, new Float32BufferAttribute(new Float32Array(count * 3), 3))
  const index: number[] = []
  for (let i = 0; i < CABLE.parts; i++) {
    for (let k = 0; k < SIDES; k++) {
      const [a, b] = [i * (SIDES + 1) + k, (i + 1) * (SIDES + 1) + k]
      index.push(a, a + 1, b, a + 1, b + 1, b)
    }
  }
  geometry.setIndex(index)
  return geometry
}

/** Sombra suave bajo la placa, recta hacia el suelo como todas. No cambia: se calcula una vez. */
function groundShade(surface: Surface, point: Vector3, normal: Vector3): Mesh {
  const [width, height] = [PANEL.width, PANEL.height * Math.cos(PANEL.tilt) + 0.1]
  const soft = 0.09
  const geometry = new PlaneGeometry(width + 2 * soft, height + 2 * soft, 28, 22).rotateX(-Math.PI / 2)
  const turn = new Quaternion().setFromUnitVectors(Y, normal)
  const { position } = geometry.attributes
  const tint = new Color('#1d2440')
  const colors: number[] = []
  const p = new Vector3()
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i)
    const [x, z] = [Math.max(0, Math.abs(p.x) - width / 2 + PANEL.round), Math.max(0, Math.abs(p.z) - height / 2 + PANEL.round)]
    colors.push(...tint.toArray(), 0.4 * (1 - MathUtils.smoothstep(Math.hypot(x, z) - PANEL.round, -soft, soft)))
    const on = surface.project(p.applyQuaternion(turn).add(point))
    on.point.addScaledVector(on.normal, 0.012)
    position.setXYZ(i, on.point.x, on.point.y, on.point.z)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 4))
  return new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }))
}
