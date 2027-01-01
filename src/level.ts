import { MathUtils, Vector3 } from 'three'
import { TOTAL_LEVELS } from './progress.ts'
import { Sphere } from './surface.ts'
import type { Surface } from './surface.ts'

export interface Level {
  /** Lo que se pisa y se dibuja. */
  surface: Surface
  /** El planeta sin lo que tenga encima: hacia él tira la gravedad. Hace falta si hay paredes o techos; si no, es `surface`. */
  core?: Surface
  /** Lo mismo que `surface` con las esquinas en curva, para que el cuerpo las doble sin tirones. Solo hace falta si las tiene rectas. */
  path?: Surface
  start: Vector3
  /** Dónde está la bandera. */
  goal: Vector3
  /** Estrellas opcionales. */
  stars: Vector3[]
}

const planet = new Sphere(2.6)

/** Punto del planeta: grados desde lo más alto y rumbo, también en grados, desde el frente hacia la derecha. */
const at = (down: number, heading: number) =>
  new Vector3().setFromSphericalCoords(planet.radius, MathUtils.degToRad(down), MathUtils.degToRad(heading))

/** Una esfera sin nada más. La bandera está en la otra punta y las estrellas bajan en espiral hacia ella. */
const sphere: Level = {
  surface: planet,
  start: at(0, 0),
  goal: at(180, 0),
  stars: [at(50, 40), at(95, 160), at(135, 280)],
}

/** El progreso se guarda por número de nivel. Si cambia el orden no se convierte: se borra con `#reset`. */
export const levels: Level[] = Array.from({ length: TOTAL_LEVELS }, () => sphere)
