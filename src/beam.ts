import { Line3, Vector3 } from 'three'

/** Terminales y el rayo que salta de uno a otro. */
export interface BeamSetup {
  /** Puntos de la forma donde se clavan los terminales. El robot los rodea. */
  posts: Vector3[]
  /** Recorridos del rayo por el aire, de terminal a terminal. */
  arcs: Vector3[][]
  /** Otros recorridos, que se encienden mientras descansan los primeros: así siempre hay una parte encendida y otra no. */
  others?: Vector3[][]
}

export const BEAM_ON = 1.6
export const BEAM_OFF = 2.4
/** Últimos segundos de calma en los que los terminales avisan de que va a saltar. */
export const BEAM_WARNING = 0.7

/** Cómo está una parte del rayo. */
export interface BeamState {
  on: boolean
  /** Parte del encendido que queda, de 1 a 0; apagado es 0. */
  power: number
  /** Aviso de que va a encenderse, de 0 a 1. */
  charging: number
}

/** Rayo que se enciende y se apaga a ritmo fijo, entero o por partes que se turnan. */
export class Beam {
  readonly setup: BeamSetup
  /** Segundos desde que se encendió la primera parte; negativo, lo que falta para que vuelva a empezar. */
  private time = 0
  /** Si las partes se turnan, cada una luce lo que descansa la otra. */
  private readonly lit: number
  private readonly closest = new Vector3()
  private readonly segment = new Line3()

  constructor(setup: BeamSetup) {
    this.setup = setup
    this.lit = setup.others ? BEAM_OFF : BEAM_ON
  }

  /** Estado de la primera parte (0) o de la que se turna con ella (1). */
  state(part = 0): BeamState {
    const { lit } = this
    const cycle = lit + BEAM_OFF
    const time = this.time < 0 ? this.time - part * lit : (this.time + part * BEAM_OFF) % cycle
    const on = time >= 0 && time < lit
    const wait = time < 0 ? -time : cycle - time
    return { on, power: on ? 1 - time / lit : 0, charging: on ? 0 : Math.max(0, 1 - wait / BEAM_WARNING) }
  }

  /** Si luce la primera parte. */
  get on(): boolean {
    return this.state().on
  }

  /** Empieza encendido: así se ve lo que hace antes de acercarse. */
  reset() {
    this.time = 0
  }

  /** Lo apaga entero, con toda la calma por delante. */
  rest() {
    this.time = -BEAM_OFF
  }

  update(dt: number) {
    const time = this.time + dt
    this.time = time < 0 ? time : time % (this.lit + BEAM_OFF)
  }

  /** Si, encendido o no, el rayo pasa a menos de `distance` de un punto. */
  touches(p: Vector3, distance: number): boolean {
    return this.near([...this.setup.arcs, ...(this.setup.others ?? [])], p, distance)
  }

  /** Si lo que ahora mismo está encendido pasa a menos de `distance` de un punto. */
  strikes(p: Vector3, distance: number): boolean {
    const { arcs, others = [] } = this.setup
    return [arcs, others].some((part, i) => part.length > 0 && this.state(i).on && this.near(part, p, distance))
  }

  private near(arcs: Vector3[][], p: Vector3, distance: number): boolean {
    return arcs.some((arc) => arc.some((to, i) => {
      if (!i) return false
      this.segment.set(arc[i - 1], to).closestPointToPoint(p, true, this.closest)
      return this.closest.distanceTo(p) < distance
    }))
  }
}
