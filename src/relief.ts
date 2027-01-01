import { MathUtils, Vector3 } from 'three'
import type { Raft } from './raft.ts'
import type { Surface, SurfacePoint } from './surface.ts'

/** Lo que asoma la tierra sobre el agua en la orilla; tierra adentro hay lomas suaves. */
export const BANK = 0.17
const HILLS = 0.13
/** Lo que se puede pasar el robot del borde antes de caer al agua: las patas de atrás aún lo sostienen. */
const OVERHANG = 0.12
/** Los pies no pisan más cerca del borde que esto, y lo que se apartan como mucho para encontrarlo. */
const TOEHOLD = 0.12
const STRETCH = 0.6
/** Mitad del ancho de los caminos, lo que se ensanchan en el muelle y lo que serpentean. */
const PATH = 0.17
const APRON = 0.24
const WANDER = 0.3
/** Separación con la que se miden las pendientes. */
const PROBE = 0.02

export interface Island {
  /** Hacia dónde queda desde el centro. */
  center: Vector3
  radius: number
}

/** Un planeta con una tierra que cubre lo de arriba, un océano y las islas que haya en él. */
export interface Planet {
  /** Radio del agua. */
  sea: number
  /** Lo que baja la tierra desde lo más alto, en radianes. Su costa es ondulada. */
  coast: number
  islands: Island[]
  /** Caminos de tierra entre la hierba: cada uno lleva a un muelle, donde atraca una plataforma. */
  paths: Path[]
}

export interface Path {
  from: Vector3
  /** Dirección unitaria, pasada la orilla: el camino llega hasta el borde. */
  to: Vector3
}

/**
 * Lo que se pisa de un planeta con agua. Todo es una altura por cada dirección desde el centro, así que se proyecta en
 * línea recta. El agua también cuenta como suelo: se cae en ella, y las reglas deciden qué pasa.
 */
export class Relief implements Surface {
  readonly half: Vector3
  readonly planet: Planet

  constructor(planet: Planet) {
    this.planet = planet
    this.half = new Vector3().setScalar(planet.sea + BANK + HILLS + 0.05)
  }

  /** Lo que hay hasta la orilla, medido por el suelo: positivo en tierra y negativo en el agua. `d`: dirección unitaria. */
  shore(d: Vector3): number {
    const { sea, coast, islands } = this.planet
    const bays = 0.2 * Math.sin(2.3 * d.x + 0.6) + 0.16 * Math.sin(3.4 * d.z - 0.9 + d.x) + 0.1 * Math.sin(6.1 * d.x - 4.3 * d.z)
    let shore = sea * (coast - Math.acos(MathUtils.clamp(d.y, -1, 1))) + bays
    for (const { center, radius } of islands) shore = Math.max(shore, radius - sea * center.angleTo(d) + bays * 0.15)
    return shore
  }

  /** Lo mismo, contando también lo que flota. */
  footing(d: Vector3): number {
    return this.shore(d)
  }

  /** Altura de la tierra sobre el agua, como si no hubiera orilla. */
  top(d: Vector3, shore = this.shore(d)): number {
    const inland = MathUtils.smoothstep(shore, 0.3, 1.3)
    if (inland === 0) return BANK
    const hills = 0.5 + 0.28 * Math.sin(4.1 * d.x + 1.2) * Math.cos(3.7 * d.z + 0.4) + 0.22 * Math.sin(5.3 * d.z - 2.9 * d.x)
    return BANK + HILLS * inland * hills
  }

  /** Lo que hay hasta el camino más cercano, medido por el suelo; negativo dentro. */
  private trail(d: Vector3, shore: number): number {
    const { sea, paths } = this.planet
    // Serpentean un poco, y se ensanchan en el muelle.
    const wander = Math.sin(4.2 * d.x + 2.1 * d.y) * Math.cos(3.6 * d.z - 1.3 * d.y + 0.7)
    const width = PATH * (1 + 0.14 * Math.sin(9 * d.x + 7 * d.z)) + APRON * (1 - MathUtils.smoothstep(shore, 0.15, 0.75))
    let least = Infinity
    for (const { from, to } of paths) {
      const angle = from.angleTo(to)
      const side = from.clone().cross(to).normalize()
      const along = Math.atan2(side.clone().cross(from).dot(d), from.dot(d))
      const t = MathUtils.clamp(along / angle, 0, 1)
      const bend = WANDER * wander * Math.sin(t * Math.PI)
      const nearest = from.clone().applyAxisAngle(side, t * angle)
      const off = sea * nearest.angleTo(d)
      least = Math.min(least, t > 0 && t < 1 ? Math.abs(sea * Math.asin(side.dot(d)) - bend) : off)
    }
    return least - width
  }

  /** Dónde crece la hierba (positivo) y dónde está la tierra desnuda. */
  grass(d: Vector3, shore = this.shore(d)): number {
    return 2 * Math.min(this.trail(d, shore), shore - 0.17)
  }

  /** Ahí solo hay agua. */
  wet(p: Vector3): boolean {
    return this.footing(p.clone().normalize()) < -OVERHANG
  }

  /** El sitio seco más cercano, para no meter un pie en el agua. Lejos de la orilla no hay ninguno. */
  dry(p: Vector3): Vector3 {
    const length = p.length()
    const d = p.clone().divideScalar(length || 1)
    for (let i = 0; i < 3; i++) {
      const gap = TOEHOLD - this.footing(d)
      if (gap < 1e-3) break
      if (gap > STRETCH + TOEHOLD) return p.clone()
      const uphill = this.slope(d, (at) => this.footing(at))
      d.addScaledVector(uphill, gap / Math.max(0.3, uphill.lengthSq()) / this.planet.sea).normalize()
    }
    return d.multiplyScalar(length)
  }

  project(p: Vector3): SurfacePoint {
    const d = p.lengthSq() < 1e-12 ? new Vector3(0, 1, 0) : p.clone().normalize()
    const radius = this.radiusAt(d)
    const point = d.clone().multiplyScalar(radius)
    if (radius <= this.planet.sea) return { point, normal: d }
    // La orilla no cuenta como pared: la pendiente es solo la de las lomas.
    return { point, normal: d.clone().sub(this.slope(d, (at) => this.top(at))).normalize() }
  }

  distance(p: Vector3): number {
    const length = p.length()
    return length < 1e-6 ? -this.planet.sea : length - this.radiusAt(p.clone().divideScalar(length))
  }

  protected radiusAt(d: Vector3): number {
    const shore = this.shore(d)
    return this.planet.sea + (shore > -OVERHANG ? this.top(d, shore) : 0)
  }

  /** Hacia dónde crece un valor sobre el suelo, y cuánto por unidad de distancia. */
  private slope(d: Vector3, value: (d: Vector3) => number): Vector3 {
    const side = new Vector3(Math.abs(d.y) < 0.9 ? 0 : 1, Math.abs(d.y) < 0.9 ? 1 : 0, 0).cross(d).normalize()
    const sum = new Vector3()
    const step = PROBE / this.planet.sea
    for (const axis of [side, side.clone().cross(d)]) {
      const ahead = value(d.clone().addScaledVector(axis, step).normalize())
      const behind = value(d.clone().addScaledVector(axis, -step).normalize())
      sum.addScaledVector(axis, (ahead - behind) / (2 * PROBE))
    }
    return sum
  }
}

/** El mismo planeta con sus plataformas, allí donde estén en cada momento. */
export class Afloat extends Relief {
  private readonly rafts: Raft[]

  constructor({ planet }: Relief, rafts: Raft[]) {
    super(planet)
    this.rafts = rafts
  }

  override footing(d: Vector3): number {
    return this.rafts.reduce((most, raft) => Math.max(most, raft.reach(d)), this.shore(d))
  }

  /** La plataforma que hay debajo de un punto, si la hay. */
  raftAt(p: Vector3): Raft | undefined {
    const d = p.clone().normalize()
    return this.rafts.find((raft) => raft.reach(d) > Math.max(-OVERHANG, this.shore(d)))
  }

  protected override radiusAt(d: Vector3): number {
    const raft = this.raftAt(d)
    return raft ? this.planet.sea + raft.top : super.radiusAt(d)
  }

  override project(p: Vector3): SurfacePoint {
    const raft = this.raftAt(p)
    if (!raft) return super.project(p)
    const normal = p.clone().normalize()
    return { point: normal.clone().multiplyScalar(this.planet.sea + raft.top), normal }
  }
}
