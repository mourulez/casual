import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import { DECK } from './relief.ts'

/** Plataforma que va y viene en línea recta sobre el agua, esperando un momento en cada punta. */
export interface Route {
  from: Vector3
  to: Vector3
  /** Segundos de ventaja con los que empieza. */
  ahead?: number
}

/** Del centro al lado. Es un cuadrado de esquinas muy redondas. */
export const RAFT_HALF = 0.6
/** Lo que espera en cada punta: el momento para subir o bajar. */
const WAIT = 1.8
/** Velocidad media del viaje. */
const SPEED = 0.62
/** Se hunde un poco al caerle el robot encima, y cabecea. */
const SPRING = { stiffness: 70, damping: 4, weight: 0.018, bob: 0.012 }

/** Una plataforma flotante. Sigue la curva del agua. */
export class Raft {
  /** Giro que la lleva desde lo más alto del planeta hasta su sitio. */
  readonly place = new Quaternion()
  /** Lo que ha girado alrededor del planeta en el último fotograma. */
  readonly moved = new Quaternion()
  /** Altura de su cara de arriba sobre el agua. */
  top = DECK

  private readonly sea: number
  private readonly start = new Quaternion()
  private readonly axis: Vector3
  private readonly angle: number
  private readonly travel: number
  private readonly ahead: number
  private time = 0
  private sunk = 0
  private sinking = 0
  private loaded = false

  constructor({ from, to, ahead = 0 }: Route, sea: number) {
    this.sea = sea
    const up = from.clone().normalize()
    this.axis = from.clone().cross(to).normalize()
    this.angle = from.angleTo(to)
    this.start.setFromRotationMatrix(new Matrix4().makeBasis(this.axis, up, this.axis.clone().cross(up)))
    this.travel = (this.angle * sea) / SPEED
    this.ahead = ahead
    this.reset()
  }

  reset() {
    this.time = this.ahead
    this.sunk = this.sinking = 0
    this.loaded = false
    this.top = DECK
    this.place.copy(this.at(this.time))
    this.moved.identity()
  }

  /** Lo que falta hasta su borde desde una dirección: positivo encima de ella. */
  reach(d: Vector3): number {
    const own = d.clone().applyQuaternion(this.place.clone().invert())
    return own.y < 0 ? -this.sea : reachOf(own.x * this.sea, own.z * this.sea)
  }

  /** `loaded`: lleva al robot encima. */
  update(dt: number, loaded: boolean) {
    this.time += dt
    const before = this.place.clone().invert()
    this.place.copy(this.at(this.time))
    this.moved.copy(this.place).multiply(before)
    if (loaded && !this.loaded) this.sinking -= 0.35
    this.loaded = loaded
    // Pasos cortos para que el muelle no se dispare si el móvil va lento.
    const steps = Math.ceil(dt / 0.01)
    for (let i = 0; i < steps; i++) {
      const h = dt / steps
      const rest = loaded ? -SPRING.weight : 0
      this.sinking = (this.sinking + (rest - this.sunk) * SPRING.stiffness * h) * Math.exp(-SPRING.damping * h)
      this.sunk += this.sinking * h
    }
    this.top = DECK + this.sunk + SPRING.bob * Math.sin(this.time * 1.7)
  }

  private at(time: number): Quaternion {
    const leg = WAIT + this.travel
    const t = time % (2 * leg)
    const gone = MathUtils.smootherstep(t % leg, WAIT, leg)
    return new Quaternion().setFromAxisAngle(this.axis, this.angle * (t < leg ? gone : 1 - gone)).multiply(this.start)
  }
}

/** Distancia al borde desde un punto de su cara, en sus ejes. */
export const reachOf = (x: number, z: number) => RAFT_HALF - (x ** 4 + z ** 4) ** 0.25
