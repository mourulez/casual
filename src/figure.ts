import { Vector3 } from 'three'
import type { Level } from './level.ts'
import { Sculpture } from './sculpt.ts'
import type { Field } from './sculpt.ts'

export const v = (x: number, y: number, z: number) => new Vector3(x, y, z)

export type Spot = [number, number, number]

/**
 * Nivel sin mecánicas: una figura con el robot, la bandera y tres estrellas en los puntos de la superficie más
 * cercanos a los indicados. `battery` es lo que mide la mejor ruta con las tres estrellas y un 16 % más, o 1,6 si es
 * mayor; las pruebas avisan si al mover algo deja de cuadrar.
 */
export function figure(
  half: Spot, field: Field, start: Spot, goal: Spot, stars: Spot[], view: [number, number], battery: number,
): Level {
  const surface = new Sculpture(v(...half), field)
  const on = (spot: Spot) => surface.project(v(...spot)).point
  return { surface, start: on(start), goal: on(goal), stars: stars.map(on), battery, view }
}
