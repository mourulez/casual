import { Vector3 } from 'three'
import type { BeamSetup } from './beam.ts'
import { RingBelt } from './belt.ts'
import type { Belt } from './belt.ts'
import { figures11to25 } from './figures-11-25.ts'
import { figures26to50 } from './figures-26-50.ts'
import { PLATFORM_SIZE, summit } from './platform.ts'
import type { PlatformRoute } from './platform.ts'
import { Egg, Gourd, Horseshoe, Moebius, Pebble, RoundedBox, stairs, Torus, TunnelDrop } from './surface.ts'
import type { Surface } from './surface.ts'
import type { Water } from './water.ts'

export interface Level {
  surface: Surface
  start: Vector3
  /** Dónde está la bandera. */
  goal: Vector3
  /** Estrellas opcionales. Pueden flotar lejos de la superficie: entonces solo se alcanzan desde la plataforma. */
  stars: Vector3[]
  /** Distancia que el robot puede caminar con la batería llena. */
  battery: number
  /** Zonas de muerte: positivo en los puntos de la superficie que matan al robot y negativo fuera. */
  hazard?: (point: Vector3) => number
  /** Plataforma que se desliza por el aire entre dos puntos de la forma. */
  platform?: PlatformRoute
  /** Agua gelatinosa: el robot se sumerge en ella, avanza más despacio y gasta más batería. */
  water?: Water
  /** Rayo que se enciende y se apaga entre dos terminales y destruye al robot si lo toca. */
  beam?: BeamSetup
  /** Cinta transportadora: suma su velocidad a la del robot, también cuando está parado. */
  belt?: Belt
  /** Giro inicial de la forma (inclinación y rumbo). */
  view: [number, number]
}

const on = (surface: Surface, x: number, y: number, z: number) => surface.project(new Vector3(x, y, z)).point

const cube = new RoundedBox(new Vector3(1.5, 1.5, 1.5), 0.5)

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

// El hueco entre los brazos deja sitio a la plataforma en cada lado y al robot de pie en el fondo.
const horseshoe = new Horseshoe(1.7, 0.47, 0.75, 0.3, 0.28)

/** Radio de la cara interior, contando la rendija que queda entre la pared y la plataforma. */
const inner = 1.7 - 0.47 - 0.03

const dock = (side: number) => {
  const edge = horseshoe.top(side, -0.15)
  return { center: new Vector3(side * (inner - PLATFORM_SIZE / 2), edge.y, 0), edge }
}
const bridge: PlatformRoute = {
  docks: [dock(-1), dock(1)],
  rise: 1,
  // La cara interior de la herradura: brazo recto y medio aro.
  wall: { straight: 0.3, radius: inner },
}

const level5: Level = {
  surface: horseshoe,
  start: on(horseshoe, -1.4, -0.8, 0.9),
  goal: on(horseshoe, 1.5, -1.5, 0),
  stars: [
    // Flota en lo más alto del viaje: se recoge al pasar.
    summit(bridge).add(new Vector3(0, 0.3, 0)),
    // Detrás del brazo del que sale el robot: hay que buscarla antes de subirse.
    on(horseshoe, -1.5, -0.7, -0.9),
    on(horseshoe, 2.1, -0.79, 0.1),
  ],
  // La mejor ruta con las tres estrellas mide 7,5; subirse lo primero, que es lo que pide el cuerpo, pasa de 12.
  battery: 9.6,
  platform: bridge,
  view: [0.35, -0.35],
}

// Un cubo macizo con un bloque de gelatina pegado a una cara, bastante grueso para que el robot se hunda entero.
const jellied = new RoundedBox(new Vector3(1.4, 1.4, 1.4), 0.5)

const level6: Level = {
  surface: jellied,
  start: on(jellied, 0.7, 1.4, 0),
  goal: on(jellied, 0.7, -1.4, 0.5),
  // Al empezar se ven la del agua y la de la derecha; la buena para ir primero está escondida a la izquierda.
  stars: [on(jellied, -0.4, 0.3, 1.4), on(jellied, 1.4, -0.7, 0), on(jellied, -1.4, 0.7, 0.5)],
  // La mejor ruta con las tres estrellas cruza el agua de izquierda a derecha y gasta 11,4; las otras, más de
  // 13,4 aunque se apure cada recogida.
  battery: 13.1,
  // La parte de atrás queda enterrada en el cubo.
  water: { shape: new RoundedBox(new Vector3(1.33, 1.33, 0.8), 0.4), center: new Vector3(0, 0, 1.6) },
  view: [0.45, -0.65],
}

// Una losa de pie: la cara de delante es casi toda gelatina, con un borde seco por el que se puede rodear.
const pebble = new Pebble(new Vector3(1.5, 2.1, 0.65), 0.6)

const level7: Level = {
  surface: pebble,
  start: on(pebble, 0.2, -1.9, 0.5),
  goal: on(pebble, 0.6, -0.5, -0.65),
  // La segunda es el cebo: está justo al otro lado del agua. El borde seco de la izquierda y la bandera no se ven al empezar.
  stars: [on(pebble, -1.1, -1.2, 0.5), on(pebble, 0, 1.85, 0.5), on(pebble, 1.4, 0.2, -0.4)],
  // La mejor ruta con las tres estrellas rodea el agua por la izquierda y gasta 8,7. Cruzarla, o cambiar el orden,
  // pasa de 10,7 aunque se apure cada recogida.
  battery: 10.4,
  water: { shape: new Pebble(new Vector3(1.05, 1.5, 0.75), 0.4), center: new Vector3(0, 0, 0.9) },
  view: [0.2, -0.3],
}

// La cintura es el único paso entre las dos bolas, y su curva es amplia para que el robot no roce al cruzarla.
const gourd = new Gourd(1.25, 0.95, 2.3, 0.9)

/** Medio cinturón de rayo, de un terminal al otro. */
const halfBelt = (side: number) => Array.from({ length: 25 }, (_, i) => gourd.around((side * Math.PI * i) / 24, 0.27))

const level8: Level = {
  surface: gourd,
  start: on(gourd, 0.3, -1, 1.2),
  goal: on(gourd, 0.4, 1.2, -0.9),
  stars: [on(gourd, -0.5, 1.3, 0.85), on(gourd, -0.95, -1.5, -0.5), on(gourd, 0.38, 2.12, -0.28)],
  // La mejor ruta con las tres estrellas empieza por la de detrás, que no se ve, y gasta 8,9; subir primero
  // obliga a bajar y volver a cruzar el rayo. Las otras pasan de 10,7 aunque se apure cada recogida.
  battery: 10.6,
  // Por delante y por detrás: no hay forma de esquivarlo, hay que esperar a que se apague.
  beam: { posts: [gourd.around(0), gourd.around(Math.PI)], arcs: [halfBelt(1), halfBelt(-1)] },
  view: [0.2, -0.5],
}

// Un huevo con la cinta alrededor de la panza. Es más alto que ancho: rodearlo sale mejor que pasar por encima.
const egg = new Egg(1.3, 0.95, 1.5, 2.3)

/** Punto a cierta altura y rumbo; el rumbo se mide desde el frente, en grados, y crece a favor de la cinta. */
const onEgg = (degrees: number, y: number) => {
  const angle = (degrees * Math.PI) / 180
  return on(egg, Math.sin(angle) * 1.5, y, Math.cos(angle) * 1.5)
}

const level9: Level = {
  surface: egg,
  start: onEgg(0, 1),
  goal: onEgg(-60, -1.5),
  // Una sobre la cinta y las otras dos a un paso, una a cada lado: se llega dejándose llevar.
  stars: [onEgg(-65, egg.belly.y), onEgg(110, -1.15), onEgg(210, 1)],
  // Subirse a la cinta, esperar y bajar solo a por cada estrella gasta unos 5,6. Ir andando a todas, aun en el mejor
  // orden, pasa de 7,7 aunque se apure cada recogida.
  battery: 7.3,
  belt: new RingBelt(egg.belly.y, egg.belly.radius, 0.6, 14),
  view: [0.25, 0],
}

// Un dónut tumbado: la cinta da la vuelta por fuera y se aleja de la bandera, que está justo detrás del robot.
const donut = new Torus(1.6, 0.72)

/** Rumbo de los terminales, enfrentados: el lado de la estrella queda justo en medio de los dos. */
const POSTS = [15, 195]
/** Medio aro de rayo, de terminal a terminal, en la boca de arriba (55) o en la de abajo (-55) del agujero. */
const halfRing = (from: number, mouth: number) =>
  Array.from({ length: 33 }, (_, i) => donut.at(from + (180 * i) / 32, 180 - mouth, 0.27))

const level10: Level = {
  surface: donut,
  start: donut.at(10, 68),
  goal: donut.at(-45, 85),
  // Dos sobre la cinta, a un tercio y a dos tercios de la vuelta, más bien arriba: se cogen también yendo por ese borde.
  // La otra, en el agujero, entre los dos aros de rayo.
  stars: [donut.at(120, 14), donut.at(235, 14), donut.at(285, 180)],
  // Dejarse llevar por las dos de la cinta y bajar a la altura del agujero gasta unos 3,7. Bajarse tras la primera deja
  // al robot sin batería a un paso de la bandera, y andarlo todo pasa de 8,8. Quien se baja tarde se topa con la bandera
  // antes que con el agujero y gana sin la tercera.
  battery: 6.9,
  belt: new RingBelt(0, donut.ring + donut.tube, 0.5, 18, donut.ring),
  // Un aro en cada boca del agujero. Lucen por mitades que se turnan: primero la de la estrella y luego la de enfrente.
  beam: {
    posts: POSTS.flatMap((heading) => [donut.at(heading, 125), donut.at(heading, -125)]),
    arcs: [halfRing(195, 55), halfRing(195, -55)],
    others: [halfRing(15, 55), halfRing(15, -55)],
  },
  view: [0.75, 0],
}

/** El progreso se guarda por número de nivel: cambiar el orden descoloca lo que cada jugador ya tiene. */
export const levels: Level[] = [
  level1, level2, level3, level4, level5, level6, level7, level8, level9, level10, ...figures11to25, ...figures26to50,
]
