import { Vector3 } from 'three'
import type { Level } from './level.ts'
import { Sculpture } from './sculpt.ts'
import type { Field } from './sculpt.ts'

/** De sobra para pasear sin pensar en ella: aquí la batería aún no cuenta. */
const ENDLESS = 1000

export const v = (x: number, y: number, z: number) => new Vector3(x, y, z)

export type Spot = [number, number, number]

/** Figura con el robot, la bandera y tres estrellas en los puntos de la superficie más cercanos a los indicados. */
export function canvas(half: Spot, field: Field, start: Spot, goal: Spot, stars: Spot[], view: [number, number]): Level {
  const surface = new Sculpture(v(...half), field)
  const on = (spot: Spot) => surface.project(v(...spot)).point
  return { surface, start: on(start), goal: on(goal), stars: stars.map(on), battery: ENDLESS, view }
}
