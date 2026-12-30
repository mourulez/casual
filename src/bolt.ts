import {
  BackSide, BufferAttribute, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, LatheGeometry, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, SphereGeometry, Vector2, Vector3,
} from 'three'
import type { Beam, BeamSetup } from './beam.ts'
import { pathLength, pointAlong } from './path.ts'
import type { Surface } from './surface.ts'

const VIOLET = '#6a45ff'
const PALE = '#fffbe2'
const Y = new Vector3(0, 1, 0)
const SEGMENTS = 34
const SIDES = 6
/** Cada cuánto cambia el dibujo del rayo. */
const FLICKER = 0.05
const WOBBLE = 0.1
/** Media anchura de la franja del suelo: lo que hay que dejar libre cuando salta. */
const STRIP = 0.4

/** Un hilo del rayo: un tubo que se vuelve a trazar en cada parpadeo. */
interface Strand {
  /** Puntos del recorrido y direcciones en las que puede desviarse. */
  spine: Vector3[]
  sideways: Vector3[]
  outward: Vector3[]
  tube: Mesh<BufferGeometry, MeshBasicMaterial>
  halo: Mesh<BufferGeometry, MeshBasicMaterial>
  thickness: number
  /** Parte del rayo a la que pertenece. */
  part: number
}

/** Dibujo de los terminales y del rayo que salta entre ellos. */
export class Bolt {
  readonly object = new Group()
  private readonly strands: Strand[] = []
  private readonly bulbs = new MeshStandardMaterial({ color: '#cfc4ff', emissive: VIOLET, emissiveIntensity: 0, roughness: 0.3 })
  /** Franja del suelo de cada parte. */
  private readonly glows: MeshBasicMaterial[] = []
  private sinceFlicker = Infinity

  constructor(setup: BeamSetup, surface: Surface) {
    const skirt = new MeshStandardMaterial({ color: '#2b3350', roughness: 0.35 })
    const collar = new MeshStandardMaterial({ color: '#fff6ea', roughness: 0.4 })
    const ends = [...setup.arcs, ...(setup.others ?? [])].flatMap((arc) => [arc[0], arc[arc.length - 1]])
    setup.posts.forEach((at) => {
      const { point, normal } = surface.project(at)
      const height = Math.min(...ends.map((end) => end.distanceTo(point)))
      const post = new Group()
      // La base se abre al llegar a la forma, como si creciera de ella.
      const foot = [[0.23, -0.05], [0.17, 0], [0.12, 0.04], [0.09, 0.1], [0.08, height - 0.05], [0, height - 0.05]]
      const ring = new Mesh(new SphereGeometry(0.105, 32, 12), collar)
      ring.scale.y = 0.4
      ring.position.y = height - 0.09
      const bulb = new Mesh(new SphereGeometry(0.1, 32, 20), this.bulbs)
      bulb.position.y = height
      post.add(new Mesh(new LatheGeometry(foot.map(([x, y]) => new Vector2(x, y)), 32), skirt), ring, bulb)
      post.children.forEach((child) => (child.castShadow = true))
      post.position.copy(point)
      post.quaternion.setFromUnitVectors(Y, normal)
      this.object.add(post)
    })
    const parts = setup.others ? [setup.arcs, setup.others] : [setup.arcs]
    parts.forEach((arcs, part) => {
      const glow = new MeshBasicMaterial({ color: VIOLET, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide })
      this.glows.push(glow)
      for (const arc of arcs) {
        this.object.add(new Mesh(stripGeometry(arc, surface), glow))
        for (const thickness of [0.026, 0.013]) this.strands.push(this.strand(arc, surface, thickness, part))
      }
    })
  }

  update(dt: number, beam: Beam) {
    const states = this.glows.map((_, part) => beam.state(part))
    this.bulbs.emissiveIntensity = Math.max(...states.map(({ on, charging }) => (on ? 1.5 : 0.1 + charging * 1.2)))
    // Pierde fuerza al acabarse, para que se vea venir la calma.
    states.forEach(({ on, power, charging }, part) => {
      this.glows[part].opacity = on ? 0.35 + 0.4 * Math.min(1, power * 3) : 0.1 + charging * 0.25
    })
    this.sinceFlicker += dt
    if (this.sinceFlicker < FLICKER) return
    this.sinceFlicker = 0
    for (const strand of this.strands) {
      const { on, power, charging } = states[strand.part]
      const visible = on || charging > 0
      strand.tube.visible = strand.halo.visible = visible
      if (visible) this.trace(strand, on ? 0.55 + 0.45 * Math.min(1, power * 3) : 0.6, on ? 0.5 : 0.04 + charging * 0.13)
    }
  }

  private strand(arc: Vector3[], surface: Surface, thickness: number, part: number): Strand {
    const total = pathLength(arc)
    const spine = Array.from({ length: SEGMENTS + 1 }, (_, i) => pointAlong(arc, (total * i) / SEGMENTS))
    const outward = spine.map((p) => surface.project(p).normal)
    const sideways = spine.map((_, i) => direction(spine, i).cross(outward[i]).normalize())
    const tube = new Mesh(tubeGeometry(), new MeshBasicMaterial({ color: PALE }))
    // Solo se ve su cara de atrás: así bordea el hilo sin teñirlo.
    const halo = new Mesh(tubeGeometry(), new MeshBasicMaterial({ color: VIOLET, transparent: true, opacity: 0.6, depthWrite: false, side: BackSide }))
    // Cambian de sitio en cada parpadeo: no vale la pena recalcular si se ven.
    tube.frustumCulled = halo.frustumCulled = false
    this.object.add(halo, tube)
    return { spine, outward, sideways, tube, halo, thickness, part }
  }

  /** Traza un zigzag nuevo. `reach`: parte del recorrido que cubre desde cada terminal; con 0,5 se juntan. */
  private trace({ spine, outward, sideways, tube, halo, thickness }: Strand, strength: number, reach: number) {
    const points = spine.map((p, i) => {
      const t = i / SEGMENTS
      const sway = WOBBLE * Math.min(1, Math.sin(t * Math.PI) * 4)
      return p.clone()
        .addScaledVector(sideways[i], (Math.random() * 2 - 1) * sway)
        .addScaledVector(outward[i], (Math.random() * 1.4 - 0.4) * sway)
    })
    const width = (i: number) => {
      const t = i / SEGMENTS
      return reach >= 0.5 ? strength : strength * Math.max(0, Math.min(1, (reach - Math.min(t, 1 - t)) * SEGMENTS / 3))
    }
    fillTube(tube.geometry, points, (i) => thickness * width(i))
    fillTube(halo.geometry, points, (i) => (thickness + 0.028) * width(i))
  }
}

function direction(points: Vector3[], i: number): Vector3 {
  return points[Math.min(points.length - 1, i + 1)].clone().sub(points[Math.max(0, i - 1)]).normalize()
}

function tubeGeometry(): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array((SEGMENTS + 1) * SIDES * 3), 3))
  const index: number[] = []
  for (let i = 0; i < SEGMENTS; i++) {
    for (let k = 0; k < SIDES; k++) {
      const [a, b] = [i * SIDES + k, i * SIDES + ((k + 1) % SIDES)]
      index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES)
    }
  }
  geometry.setIndex(index)
  return geometry
}

function fillTube(geometry: BufferGeometry, points: Vector3[], radius: (i: number) => number) {
  const { position } = geometry.attributes
  points.forEach((point, i) => {
    const along = direction(points, i)
    const u = new Vector3(along.z, along.x, along.y).cross(along).normalize()
    const v = along.cross(u)
    for (let k = 0; k < SIDES; k++) {
      const angle = (k / SIDES) * Math.PI * 2
      const p = point.clone().addScaledVector(u, Math.cos(angle) * radius(i)).addScaledVector(v, Math.sin(angle) * radius(i))
      position.setXYZ(i * SIDES + k, p.x, p.y, p.z)
    }
  })
  position.needsUpdate = true
}

/** Franja pegada a la forma, justo bajo el rayo, que se desvanece hacia los bordes. */
function stripGeometry(arc: Vector3[], surface: Surface): BufferGeometry {
  const columns = 12
  const positions: number[] = []
  const colors: number[] = []
  const index: number[] = []
  arc.forEach((p, i) => {
    const { point, normal } = surface.project(p)
    const across = direction(arc, i).cross(normal).normalize()
    // Se avanza a pasitos sobre la superficie para que la anchura sea la que se camina.
    const walk = (side: number) => {
      const row = [point]
      const step = across.clone().multiplyScalar((side * STRIP * 2) / columns)
      for (let k = 0; k < columns / 2; k++) {
        const next = surface.project(row[k].clone().add(step))
        step.projectOnPlane(next.normal).setLength((STRIP * 2) / columns)
        row.push(next.point)
      }
      return row
    }
    const row = [...walk(-1).slice(1).reverse(), ...walk(1)]
    row.forEach((at, k) => {
      const lifted = surface.project(at)
      positions.push(...lifted.point.addScaledVector(lifted.normal, 0.012).toArray())
      colors.push(1, 1, 1, 1 - Math.abs((k * 2) / columns - 1) ** 2)
      if (!i || !k) return
      const here = i * (columns + 1) + k
      const before = here - columns - 1
      index.push(before - 1, before, here - 1, before, here, here - 1)
    })
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 4))
  geometry.setIndex(index)
  return geometry
}
