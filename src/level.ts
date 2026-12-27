import { Vector3 } from 'three'
import { RoundedCube } from './surface.ts'
import type { Surface } from './surface.ts'

export interface Level {
  surface: Surface
  start: Vector3
  goal: Vector3
  lights: Vector3[]
  /** Distancia que el robot puede caminar con la batería llena. */
  battery: number
}

const cube = new RoundedCube(1.5, 0.5)
const on = (x: number, y: number, z: number) => cube.project(new Vector3(x, y, z)).point

export const level1: Level = {
  surface: cube,
  start: on(0.2, 1.5, 0.4),
  goal: on(-0.3, -1.5, 0.3),
  lights: [on(1.5, 0.3, -0.5), on(-0.6, 0.5, -1.5), on(-1.5, -0.4, 0.5)],
  // La mejor ruta con las tres luces mide 10,3; la siguiente, 12,6.
  battery: 12,
}
