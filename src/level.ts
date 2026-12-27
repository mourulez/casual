import { Vector3 } from 'three'
import { RoundedCube, stairs } from './surface.ts'
import type { Surface } from './surface.ts'

export interface Level {
  surface: Surface
  start: Vector3
  goal: Vector3
  lights: Vector3[]
  /** Distancia que el robot puede caminar con la batería llena. */
  battery: number
  /** Giro inicial de la forma (inclinación y rumbo). */
  view: [number, number]
}

const on = (surface: Surface, x: number, y: number, z: number) => surface.project(new Vector3(x, y, z)).point

const cube = new RoundedCube(1.5, 0.5)

const level1: Level = {
  surface: cube,
  start: on(cube, 0.2, 1.5, 0.4),
  goal: on(cube, -0.3, -1.5, 0.3),
  lights: [on(cube, 1.5, 0.3, -0.5), on(cube, -0.6, 0.5, -1.5), on(cube, -1.5, -0.4, 0.5)],
  // La mejor ruta con las tres luces mide 10,3; la siguiente, 12,6.
  battery: 12,
  view: [0.62, -0.5],
}

// Los rincones en curva y el tamaño de los peldaños dejan sitio al cuerpo del robot.
const staircase = stairs(3, 1.15, 0.9, 2.6)

const level2: Level = {
  surface: staircase,
  start: on(staircase, -0.3, -0.45, 1.2),
  goal: on(staircase, 0.2, 1.35, -1.15),
  lights: [on(staircase, 0.7, -0.9, 1.7), on(staircase, 0.5, -1.35, -1), on(staircase, -1.3, 0.6, -1.1)],
  // La mejor ruta con las tres luces mide 9,9; la siguiente, 12,8.
  battery: 11.5,
  view: [0.5, -0.55],
}

export const levels = [level1, level2]
