import { Line3, Vector3 } from 'three'

/** Dos terminales y el rayo que salta de uno a otro. */
export interface BeamSetup {
  /** Puntos de la forma donde se clavan los terminales. El robot los rodea. */
  posts: [Vector3, Vector3]
  /** Recorridos del rayo por el aire, de terminal a terminal. */
  arcs: Vector3[][]
}

export const BEAM_ON = 1.6
export const BEAM_OFF = 2.4
/** Últimos segundos de calma en los que los terminales avisan de que va a saltar. */
export const BEAM_WARNING = 0.7

/** Rayo que se enciende y se apaga a ritmo fijo. */
export class Beam {
  readonly setup: BeamSetup
  private time = 0
  private readonly closest = new Vector3()
  private readonly segment = new Line3()

  constructor(setup: BeamSetup) {
    this.setup = setup
  }

  get on(): boolean {
    return this.time < BEAM_ON
  }

  /** Parte del encendido que queda, de 1 a 0; apagado es 0. */
  get power(): number {
    return Math.max(0, 1 - this.time / BEAM_ON)
  }

  /** Aviso de que va a encenderse, de 0 a 1. */
  get charging(): number {
    return Math.max(0, 1 - (BEAM_ON + BEAM_OFF - this.time) / BEAM_WARNING)
  }

  /** Empieza encendido: así se ve lo que hace antes de acercarse. */
  reset() {
    this.time = 0
  }

  /** Lo apaga ya, con toda la calma por delante. */
  rest() {
    this.time = BEAM_ON
  }

  update(dt: number) {
    this.time = (this.time + dt) % (BEAM_ON + BEAM_OFF)
  }

  /** Si, encendido o no, el rayo pasa a menos de `distance` de un punto. */
  touches(p: Vector3, distance: number): boolean {
    return this.setup.arcs.some((arc) => arc.some((to, i) => {
      if (!i) return false
      this.segment.set(arc[i - 1], to).closestPointToPoint(p, true, this.closest)
      return this.closest.distanceTo(p) < distance
    }))
  }
}
