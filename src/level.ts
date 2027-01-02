import { MathUtils, Vector3 } from 'three'
import type { Patrol } from './cactus.ts'
import { RAFT_HALF } from './raft.ts'
import type { Route } from './raft.ts'
import { Relief } from './relief.ts'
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
  /** Dónde está el panel solar al que empieza enchufado, si lo hay. */
  charger?: Vector3
  /** Dónde está la bandera. */
  goal: Vector3
  /** Estrellas opcionales. */
  stars: Vector3[]
  /** El mismo `surface`, si es un planeta con agua. Tocarla electrocuta. */
  relief?: Relief
  /** Plataformas que flotan en ella. */
  rafts?: Route[]
  /** Cactus robot que van y vienen. */
  cacti?: Patrol[]
}

const planet = new Sphere(2.6)

/** Punto de una esfera: grados desde lo más alto y rumbo, también en grados, desde el frente hacia la derecha. */
const at = (down: number, heading: number, radius = planet.radius) =>
  new Vector3().setFromSphericalCoords(radius, MathUtils.degToRad(down), MathUtils.degToRad(heading))

/** Rumbo del panel solar visto desde el inicio: a un lado y algo atrás, para que se vea el cable. */
const CHARGER = 245

/** Una esfera sin nada más. La bandera está en la otra punta y las estrellas bajan en espiral hacia ella. */
const sphere: Level = {
  surface: planet,
  start: at(0, 0),
  charger: at(23, CHARGER),
  goal: at(180, 0),
  stars: [at(50, 40), at(95, 160), at(135, 280)],
}

/** Radio del agua del nivel 1, y el hueco que dejan las plataformas al arrimarse a tierra. */
const SEA = 3.05
const GAP = 0.06
/** Dónde está la palmera, en la hierba, y hacia qué rumbo se inclina. */
const PALM: [number, number] = [50, 250]
const PALM_LEAN = 200

/**
 * Nivel 1: arriba, una tierra grande; debajo, un océano que electrocuta, y la bandera en una isla en la otra punta. Se
 * cruza en plataformas: una baja desde la costa y otra llega a la isla. Otras dos van a mar abierto, cerca de las estrellas
 * que flotan allí; la tercera está en lo alto de una palmera. Los caminos de tierra llevan al muelle de cada una. También se puede cruzar volando, pero gasta mucha más batería.
 */
function ocean(): Level {
  const toward = (down: number, heading: number) => at(down, heading, 1)
  const island = toward(180, 0)
  /** Rumbos de los tres muelles de la tierra, y del de la isla. */
  const [front, back, side, last] = [12, 165, 322, 62]
  const paths = [
    ...[front, back, side].map((heading) => ({ from: toward(0, 0), to: toward(100, heading) })),
    { from: island, to: toward(165, last) },
  ]
  const relief = new Relief({ sea: SEA, coast: MathUtils.degToRad(77), islands: [{ center: island, radius: 0.66 }], paths, palm: { at: toward(...PALM), toward: toward(90, PALM_LEAN), height: 1.75 } })
  const on = (down: number, heading: number) => relief.project(toward(down, heading)).point
  /** Lo más cerca de tierra que cabe una plataforma viniendo de mar abierto por ese rumbo. */
  const dock = (heading: number, from: number, to: number, gap = GAP) => {
    const room = (down: number) => -relief.shore(toward(down, heading)) - RAFT_HALF - gap
    for (let i = 0; i < 40; i++) {
      const middle = (from + to) / 2
      if (room(middle) > 0) from = middle
      else to = middle
    }
    return toward(from, heading)
  }
  return {
    surface: relief,
    core: new Sphere(SEA),
    relief,
    rafts: [
      { from: dock(front, 120, 60), to: toward(124, front) },
      { from: toward(126, 47), to: dock(last, 130, 180, 0.11), ahead: 4 },
      { from: dock(back, 120, 60), to: toward(124, 176), ahead: 2 },
      { from: dock(side, 120, 60, 0.18), to: toward(122, 272), ahead: 3 },
    ],
    // Dos cruzan los caminos de las plataformas y otro ronda la estrella de tierra.
    cacti: [
      { from: toward(45, 352), to: toward(45, 40) },
      { from: toward(46, 190), to: toward(50, 226), ahead: 2 },
      { from: toward(50, 284), to: toward(50, 326), ahead: 4 },
    ],
    start: on(0, 0),
    charger: on(18.5, CHARGER),
    goal: on(180, 0),
    stars: [relief.summit, on(126, 195), on(113, 288)],
  }
}

/** El progreso se guarda por número de nivel. Si cambia el orden no se convierte: se borra con `#reset`. */
export const levels: Level[] = Array.from({ length: TOTAL_LEVELS }, (_, i) => (i === 0 ? ocean() : sphere))
