import { MathUtils, Vector3 } from 'three'
import type { Raft } from './raft.ts'
import type { Surface, SurfacePoint } from './surface.ts'
import { ROOT, Trunk } from './trunk.ts'

/** Altura de la tierra sobre el agua al acabar la playa; más adentro hay lomas suaves. */
const BANK = 0.17
/** Altura de las plataformas: poco más que la playa, para subir de un paso. */
export const DECK = 0.11
const HILLS = 0.13
/** Lo más hondo del mar. */
const DEPTH = 0.5
/** Lo que se puede pasar el robot del borde antes de caer al agua: las patas de atrás aún lo sostienen. */
const OVERHANG = 0.12
/** Lo mismo desde la orilla: ahí hace pie, y puede mojarse las patas sin electrocutarse. */
export const WADE = 0.45
/** Los pies no pisan más cerca del borde que esto, y lo que se apartan como mucho para encontrarlo. */
const TOEHOLD = 0.12
const STRETCH = 0.6
/** Mitad del ancho de los caminos, que es el del robot con las patas puestas, lo que serpentean y lo que se funden donde se juntan. */
const PATH = 0.53
const WANDER = 0.26
const JUNCTION = 0.5
/** Lo mismo donde un camino sale a la playa: la hierba acaba ahí en una esquina redonda. */
const CORNER = 0.8
/** Lo que la hierba queda por encima de los caminos, y lo que ocupa el bordillo. */
const TURF = 0.075
const KERB = 0.15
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
  /** Una palmera a la que se sube por el tronco. */
  palm?: Palm
}

/** Dónde está y hacia dónde se inclina, como direcciones desde el centro, y lo que mide. */
export interface Palm {
  at: Vector3
  toward: Vector3
  height: number
}

export interface Path {
  from: Vector3
  /** Dirección unitaria, pasada la orilla: el camino llega hasta el borde. */
  to: Vector3
}

/**
 * Lo que se pisa de un planeta con agua. Todo es una altura por cada dirección desde el centro, así que se proyecta en
 * línea recta, salvo junto al tronco de la palmera. El agua también cuenta como suelo: se cae en ella, y las reglas deciden qué pasa.
 */
export class Relief implements Surface {
  readonly half: Vector3
  readonly planet: Planet
  /** Los caminos, con sus ejes ya calculados: `ahead`, hacia dónde va, y `side`, a un lado. */
  private readonly trails: { from: Vector3; side: Vector3; ahead: Vector3; angle: number }[]
  private readonly spot = new Vector3()
  readonly trunk?: Trunk

  constructor(planet: Planet) {
    this.planet = planet
    this.half = new Vector3().setScalar(planet.sea + BANK + HILLS + TURF + 0.05)
    this.trails = planet.paths.map(({ from, to }) => {
      const side = from.clone().cross(to).normalize()
      return { from, side, ahead: side.clone().cross(from), angle: from.angleTo(to) }
    })
    const { palm } = planet
    if (palm) this.trunk = new Trunk(palm.at.clone().multiplyScalar(planet.sea + this.top(palm.at)), palm.toward, palm.height)
  }

  /** Lo que hay hasta la orilla, medido por el suelo: positivo en tierra y negativo en el agua. `d`: dirección unitaria. */
  shore(d: Vector3): number {
    const { sea, coast, islands } = this.planet
    const bays = 0.2 * Math.sin(2.3 * d.x + 0.6) + 0.16 * Math.sin(3.4 * d.z - 0.9 + d.x) + 0.1 * Math.sin(6.1 * d.x - 4.3 * d.z)
    let shore = sea * (coast - Math.acos(MathUtils.clamp(d.y, -1, 1))) + bays
    for (const { center, radius } of islands) shore = Math.max(shore, radius - sea * center.angleTo(d) + bays * 0.15)
    return shore
  }

  /** Lo que hay hasta donde ya no se hace pie, contando también lo que flota. */
  footing(d: Vector3): number {
    return this.shore(d) + WADE - OVERHANG
  }

  /** Altura de la tierra sobre el agua, con la hierba algo más alta que los caminos y la playa. */
  top(d: Vector3, shore = this.shore(d)): number {
    return this.soil(d, shore) + TURF * MathUtils.smoothstep(this.grass(d, shore), -KERB / 2, KERB / 2)
  }

  /** La misma altura sin contar la hierba: la playa sube despacio desde la orilla. Pasada la orilla se queda a ras de agua. */
  private soil(d: Vector3, shore = this.shore(d)): number {
    const dry = Math.max(0, shore)
    const beach = BANK * (1 - Math.exp(-(0.9 * dry + 2 * dry * dry)))
    const inland = MathUtils.smoothstep(shore, 0.4, 1.4)
    if (inland === 0) return beach
    const hills = 0.5 + 0.28 * Math.sin(4.1 * d.x + 1.2) * Math.cos(3.7 * d.z + 0.4) + 0.22 * Math.sin(5.3 * d.z - 2.9 * d.x)
    return beach + HILLS * inland * hills
  }

  /** Ancho de la playa, que cambia a lo largo de la costa. */
  beach(d: Vector3): number {
    return 0.8 + 0.16 * Math.sin(5.1 * d.x - 3.7 * d.z + 1) + 0.07 * Math.sin(11 * d.z + 6 * d.x)
  }

  /** Hondura del fondo del mar, que se aleja de la orilla bajando poco a poco. */
  depth(d: Vector3, shore = this.shore(d)): number {
    const out = Math.max(0, -shore)
    return DEPTH * (1 - Math.exp(-(0.22 * out + 0.55 * out * out)))
  }

  /** Lo que hay hasta el camino más cercano, medido por el suelo; negativo dentro. */
  private trail(d: Vector3): number {
    const { sea } = this.planet
    // El borde no va recto: entra y sale un poco, en curvas largas.
    const rough = 0.04 * Math.sin(7 * d.x + 4 * d.z) + 0.025 * Math.sin(9 * d.z - 6 * d.y + 3 * d.x)
    let least = Infinity
    for (let i = 0; i < this.trails.length; i++) {
      const { from, side, ahead, angle } = this.trails[i]
      const t = MathUtils.clamp(Math.atan2(ahead.dot(d), from.dot(d)) / angle, 0, 1)
      // Cada uno serpentea a su manera, y a ratos se estrecha.
      const gone = t * angle * sea
      const bend = WANDER * Math.sin(t * Math.PI) * (Math.sin(gone * 1.5 + i * 2.1) + 0.3 * Math.sin(gone * 3.3 + i * 4.7))
      const on = this.spot.copy(from).multiplyScalar(Math.cos(t * angle)).addScaledVector(ahead, Math.sin(t * angle)).addScaledVector(side, bend / sea)
      const off = sea * on.normalize().distanceTo(d) - PATH * (1 + 0.1 * Math.sin(gone * 2.6 + i * 1.3))
      // Donde se juntan, el rincón se redondea.
      least = blend(off, least, JUNCTION)
    }
    return least + rough
  }

  /** Dónde crece la hierba (positivo) y dónde está la tierra desnuda. */
  grass(d: Vector3, shore = this.shore(d)): number {
    return blend(this.trail(d), shore - this.beach(d), CORNER)
  }

  /** Ahí solo hay agua. */
  wet(p: Vector3): boolean {
    return this.footing(p.clone().normalize()) < -OVERHANG
  }

  /** El sitio más cercano donde se hace pie, para no pisar en lo hondo. Lejos de la orilla no hay ninguno. */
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
    if (this.trunk?.near(p) && Math.min(this.trunk.distance(point), this.trunk.distance(p) - Math.max(0, p.length() - radius)) < ROOT) return this.climbTrunk(p)
    if (this.shore(d) <= 0) return { point, normal: d }
    // Ni la orilla ni el bordillo de la hierba lo inclinan: la pendiente es solo la de las lomas.
    return { point, normal: d.clone().sub(this.slope(d, (at) => this.soil(at))).normalize() }
  }

  distance(p: Vector3): number {
    const length = p.length()
    if (length < 1e-6) return -this.planet.sea
    const ground = length - this.radiusAt(p.clone().divideScalar(length))
    return this.trunk?.near(p) ? blend(ground, this.trunk.distance(p), ROOT) : ground
  }

  /** Lo más cercano del tronco, del suelo o de la curva que los une: baja por la pendiente de la distancia hasta llegar. */
  private climbTrunk(p: Vector3): SurfacePoint {
    const point = p.clone()
    const normal = new Vector3()
    const other = new Vector3()
    for (let i = 0; i < 30; i++) {
      const length = point.length()
      const d = point.clone().divideScalar(length)
      const ground = length - this.radiusAt(d)
      const wood = this.trunk!.distance(point, other)
      const gap = blend(ground, wood, ROOT)
      // El suelo pesa del todo lejos del tronco, y nada en lo alto.
      const mix = Math.max(0, 1 - Math.abs(ground - wood) / ROOT) / 2
      normal.copy(d).sub(this.slope(d, (at) => this.soil(at))).lerp(other, ground < wood ? mix : 1 - mix)
      if (Math.abs(gap) < 1e-7) break
      point.addScaledVector(normal, MathUtils.clamp(-gap / Math.max(0.2, normal.lengthSq()), -0.5, 0.5))
    }
    return { point, normal: normal.normalize() }
  }

  /** Lo más alto de la palmera. */
  get summit(): Vector3 {
    const top = this.trunk!.axis(1)
    return this.project(top.addScaledVector(top.clone().normalize(), 1)).point
  }

  /** Lo que sube el suelo en línea recta al pie del tronco. */
  mound(d: Vector3, most: number): number {
    const ground = this.radiusAt(d)
    if (!this.trunk?.near(d.clone().multiplyScalar(ground))) return 0
    let high = 0
    for (let i = 0; i < 40 && high < most; i++) {
      const gap = this.distance(d.clone().multiplyScalar(ground + high))
      if (gap > -1e-4) break
      high -= gap
    }
    return Math.min(high, most)
  }

  protected radiusAt(d: Vector3): number {
    return this.planet.sea + this.ground(d)
  }

  /** Altura de lo que se pisa. En la orilla es el fondo; más adentro, el agua, donde se cae. */
  protected ground(d: Vector3): number {
    const shore = this.shore(d)
    if (shore >= 0) return this.top(d, shore)
    return -this.depth(d, shore) * MathUtils.smoothstep(shore, -WADE - 0.2, -WADE)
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

/** El menor de dos valores, sin esquina allí donde se cruzan: `round` es lo que abarca la curva. */
function blend(a: number, b: number, round: number): number {
  const mix = Math.max(0, 1 - Math.abs(a - b) / round)
  return Math.min(a, b) - (mix * mix * round) / 4
}

/** El mismo planeta con sus plataformas, allí donde estén en cada momento. */
export class Afloat extends Relief {
  private readonly rafts: Raft[]

  constructor({ planet }: Relief, rafts: Raft[]) {
    super(planet)
    this.rafts = rafts
  }

  override footing(d: Vector3): number {
    return this.rafts.reduce((most, raft) => Math.max(most, raft.reach(d)), super.footing(d))
  }

  /** La plataforma cuyo borde llega a un punto, aunque también haya tierra. */
  private touching(d: Vector3): Raft | undefined {
    return this.rafts.find((raft) => raft.reach(d) > -OVERHANG)
  }

  /** La plataforma que sostiene a quien esté encima de un punto, si la hay. */
  raftAt(p: Vector3): Raft | undefined {
    const d = p.clone().normalize()
    return this.rafts.find((raft) => raft.reach(d) > Math.max(-OVERHANG, this.shore(d)))
  }

  protected override radiusAt(d: Vector3): number {
    const raft = this.touching(d)
    return raft ? this.planet.sea + this.climb(d, raft) : super.radiusAt(d)
  }

  override project(p: Vector3): SurfacePoint {
    const normal = p.clone().normalize()
    if (!this.touching(normal)) return super.project(p)
    return { point: normal.clone().multiplyScalar(this.radiusAt(normal)), normal }
  }

  /** Altura sobre una plataforma. Si está arrimada a tierra, se sube a ella de un paso y no de golpe. */
  private climb(d: Vector3, raft: Raft): number {
    const near = MathUtils.smoothstep(this.shore(d), -0.6, -0.3)
    const on = MathUtils.smoothstep(raft.reach(d), -OVERHANG, 0.08)
    return MathUtils.lerp(raft.top, this.ground(d), near * (1 - on))
  }
}
