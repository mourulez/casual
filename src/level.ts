import { Vector3 } from 'three'
import { Moebius, RoundedCube, stairs, TunnelDrop } from './surface.ts'
import type { Surface } from './surface.ts'

export interface Level {
  surface: Surface
  start: Vector3
  /** Dónde está la bandera. */
  goal: Vector3
  /** Estrellas opcionales. */
  stars: Vector3[]
  /** Distancia que el robot puede caminar con la batería llena. */
  battery: number
  /** Zonas de muerte: positivo en los puntos de la superficie que matan al robot y negativo fuera. */
  hazard?: (point: Vector3) => number
  /** Giro inicial de la forma (inclinación y rumbo). */
  view: [number, number]
}

const on = (surface: Surface, x: number, y: number, z: number) => surface.project(new Vector3(x, y, z)).point

const cube = new RoundedCube(1.5, 0.5)

const level1: Level = {
  surface: cube,
  start: on(cube, 0.2, 1.5, 0.4),
  goal: on(cube, -0.3, -1.5, 0.3),
  stars: [on(cube, 1.5, 0.3, -0.5), on(cube, -0.6, 0.5, -1.5), on(cube, -1.5, -0.4, 0.5)],
  // La mejor ruta con las tres estrellas mide 10,3; la siguiente, 12,6.
  battery: 12,
  view: [0.62, -0.5],
}

// Los rincones en curva y el tamaño de los peldaños dejan sitio al cuerpo del robot.
const staircase = stairs(3, 1.15, 0.9, 2.6)

const level2: Level = {
  surface: staircase,
  start: on(staircase, -0.3, -0.45, 1.2),
  goal: on(staircase, 0.2, 1.35, -1.15),
  stars: [on(staircase, 0.7, -0.9, 1.7), on(staircase, 0.5, -1.35, -1), on(staircase, 0, 0, -1.8)],
  // La mejor ruta con las tres estrellas mide 12,6; la siguiente, 14,9.
  battery: 14.4,
  // La espalda mata, salvo un pasillo que sube desde abajo hasta la estrella: hay que entrar y volver por él.
  hazard: ({ x, y, z }) => {
    const outsidePath = y < 0 ? Math.abs(x) - 0.42 : Infinity
    const outsideEnd = Math.hypot(x, y) - 0.6
    return Math.min(-1.6 - z, outsidePath, outsideEnd)
  },
  view: [0.5, -0.55],
}

// Ancha para que el robot pase holgado y gruesa para que los pies de un lado no toquen el otro.
const ribbon = new Moebius(1.75, 0.95, 0.32, 0.14)

const level3: Level = {
  surface: ribbon,
  start: ribbon.at(0),
  // Justo debajo del inicio, al otro lado de la cinta: hay que dar una vuelta entera.
  goal: ribbon.at(1),
  stars: [ribbon.at(-0.14, 0.3), ribbon.at(0.36, -0.35), ribbon.at(0.74, 0.35)],
  battery: 16.5,
  // Los laterales matan: no se puede atajar de un lado al otro.
  hazard: (p) => ribbon.offCenter(p) - 0.8,
  view: [0.2, -0.45],
}

// El túnel sube de izquierda a derecha y deja sitio para que el robot quepa de pie.
const drop = new TunnelDrop(1.7, 0.36, 2.1, 0.6, 0.35, 0.35)

const level4: Level = {
  surface: drop,
  start: on(drop, -0.44, -0.09, 1.62),
  goal: on(drop, 0, 1.1, -0.98),
  // La primera es un cebo: está a la vista y al lado, pero hay que dejarla para el final.
  stars: [on(drop, 0.84, 1.15, 0.41), drop.inside(0.36, -1.8), on(drop, -0.21, -2.05, 0.21)],
  // La mejor ruta con las tres estrellas baja, vuelve por el túnel y mide 9,1; las otras cinco pasan de 11,3.
  battery: 10.4,
  // De frente no se ve ninguna boca: el túnel se descubre al girar la gota.
  view: [0.2, 0],
}

export const levels = [level1, level2, level3, level4]
