import { MathUtils, Quaternion, Vector3 } from 'three'
import type { Surface } from './surface.ts'

/** Por dónde va y viene un cactus: de un punto a otro, parándose a dormir en cada punta. */
export interface Patrol {
  from: Vector3
  to: Vector3
  /** Segundos de ventaja con los que empieza. */
  ahead?: number
}

/** Lo que duerme, lo que tarda en sacar las patas y darse la vuelta, y lo que tarda en volver a sentarse. */
const SLEEP = 2.4
const WAKE = 0.9
const SIT = 0.45
/** Velocidad media al andar. */
const PACE = 0.75
/** Tamaño general; las medidas de sus piezas, en src/garden.ts, están a escala 1. */
export const CACTUS = 1.1
/** Lo que hace daño al tocarlo: del suelo a la punta y a los lados. */
const TALL = 0.73 * CACTUS
const WIDE = 0.2 * CACTUS

/** Energía que suelta un cactus destruido: un rayo que se recoge al tocarlo. */
export interface Bolt {
  /** De dónde sale y dónde cae, en el suelo. */
  from: Vector3
  at: Vector3
  up: Vector3
  age: number
  /** Segundos desde que se recogió; nada si sigue ahí. */
  taken: number | null
}

/** Un cactus robot. Duerme, se despierta, saca las patas, anda hasta la otra punta y se vuelve a parar. */
export class Cactus {
  /** Dónde está sobre el suelo, qué es arriba allí y hacia dónde mira. */
  readonly position = new Vector3()
  readonly up = new Vector3()
  readonly heading = new Vector3()
  /** Lo despierto que está y lo que han salido las patas, de 0 a 1. */
  awake = 0
  out = 0
  /** Lo que ha andado en total y lo deprisa que va, respecto a su velocidad media. */
  walked = 0
  speed = 0
  /** Segundos desde que lo destruyeron; nada si sigue entero. */
  broken: number | null = null

  private readonly surface: Surface
  private readonly start: Vector3
  private readonly axis: Vector3
  private readonly angle: number
  private readonly length: number
  private readonly ahead: number
  private time = 0

  constructor({ from, to, ahead = 0 }: Patrol, surface: Surface) {
    this.surface = surface
    this.start = from.clone()
    this.axis = from.clone().cross(to).normalize()
    this.angle = from.angleTo(to)
    this.length = this.angle * surface.project(from).point.length()
    this.ahead = ahead
    this.reset()
  }

  reset() {
    this.time = this.ahead
    this.broken = null
    this.pose()
  }

  update(dt: number) {
    if (this.broken !== null) {
      this.broken += dt
      return
    }
    this.time += dt
    this.pose()
  }

  /** Lo que hay desde el centro del cuerpo de alguien hasta el cactus: negativo si lo toca. */
  gap(body: Vector3): number {
    const away = body.clone().sub(this.position)
    away.addScaledVector(this.up, -MathUtils.clamp(away.dot(this.up), 0, TALL))
    return away.length() - WIDE
  }

  /** Todo sale de la hora que es: así siempre hace lo mismo y se le puede coger el ritmo. */
  private pose() {
    const walk = this.length / PACE
    const leg = SLEEP + WAKE + walk + SIT
    const trip = Math.floor(this.time / leg)
    const t = this.time - trip * leg
    const going = MathUtils.clamp((t - SLEEP - WAKE) / walk, 0, 1)
    const gone = MathUtils.smoothstep(going, 0, 1)
    this.speed = 6 * going * (1 - going)
    const sitting = MathUtils.smoothstep(t, leg - SIT, leg)
    this.awake = MathUtils.smoothstep(t, SLEEP - 0.25, SLEEP + 0.1) * (1 - sitting)
    this.out = MathUtils.smoothstep(t, SLEEP + 0.15, SLEEP + 0.45) * (1 - sitting)
    // Duerme mirando hacia donde iba, y se da la vuelta al levantarse.
    const turned = MathUtils.smoothstep(t, SLEEP + 0.4, SLEEP + WAKE)
    this.walked = (trip + gone) * this.length + (trip + turned) * 0.35

    const back = trip % 2 === 1
    const along = this.start.clone().applyAxisAngle(this.axis, this.angle * (back ? 1 - gone : gone))
    const { point, normal } = this.surface.project(along)
    this.position.copy(point)
    this.up.copy(normal)
    this.heading.copy(this.axis).cross(along).multiplyScalar(back ? 1 : -1).projectOnPlane(normal).normalize()
      .applyQuaternion(new Quaternion().setFromAxisAngle(normal, Math.PI * turned))
  }
}
