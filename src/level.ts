import { Vector3 } from 'three'
import type { BeamSetup } from './beam.ts'
import { Frosting, RingBelt } from './belt.ts'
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
  goal: on(cube, -0.5, -1.5, 0.2),
  stars: [on(cube, 1.5, 0.8, -0.8), on(cube, -0.6, 0.5, -1.5), on(cube, -1.5, -0.7, -0.1)],
  // La mejor ruta con las tres estrellas mide 8,3; la siguiente, 11,5.
  view: [0.62, -0.5],
}

// Una losa alargada de pie, como la pantalla del móvil, con un lago de gelatina pegado a la derecha: la orilla seca de la
// izquierda, la bandera y las tres estrellas se ven desde el principio, para poder comparar los dos caminos.
const slab = new Pebble(new Vector3(1.75, 2.55, 0.55), 0.5)
/** Punto de la cara de delante. */
const onSlab = (x: number, y: number) => on(slab, x, y, 0.55)

const level2: Level = {
  surface: slab,
  start: onSlab(0.41, -2.2),
  goal: onSlab(0.95, 1.88),
  // La primera obliga a mojarse; desde ella, la tercera queda justo al otro lado del agua: es el cebo. La segunda está en la orilla.
  stars: [onSlab(0.24, -1.1), onSlab(-1.2, 0.11), onSlab(-0.12, 2.1)],
  // De la primera a la tercera se gasta menos por la orilla, recogiendo la segunda, que en línea recta. La ruta buena
  // gasta 7,8; cualquier otro orden, más de 10,5 aunque se apure cada recogida.
  water: { shape: new Pebble(new Vector3(1.3, 1.65, 0.75), 0.5), center: new Vector3(0.58, 0, 0.75) },
  view: [-0.25, 0.22],
}

// Los rincones en curva y el tamaño de los peldaños dejan sitio al cuerpo del robot.
const staircase = stairs(3, 1.15, 0.9, 2.6)

const level3: Level = {
  surface: staircase,
  start: on(staircase, -0.3, -0.45, 1.2),
  // En el lateral, al lado de la espalda: desde la última estrella parece que se llega cruzando la lava.
  goal: on(staircase, 1.3, -0.5, -0.7),
  stars: [on(staircase, 0.6, -1.2, 1.6), on(staircase, 0.3, -1.35, -0.6), on(staircase, 0, -0.4, -1.8)],
  // La mejor ruta con las tres estrellas mide 8,8; ir antes a la espalda que a la del frente pasa de 12.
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

const level4: Level = {
  surface: ribbon,
  start: ribbon.at(0),
  // Pasada media vuelta, donde la cinta ya se ha retorcido: el camino más corto ataja por un lateral.
  goal: ribbon.at(0.58),
  // La primera queda hacia atrás: quien la deja para el final no llega. En orden, las tres y la bandera cuestan 8,7.
  stars: [ribbon.at(-0.08, 0.28), ribbon.at(0.2, -0.28), ribbon.at(0.43, 0.28)],
  // Los laterales matan: no se puede atajar de un lado al otro.
  hazard: (p) => ribbon.offCenter(p) - 0.8,
  view: [0.2, -0.45],
}

// El túnel sube de izquierda a derecha y deja sitio para que el robot quepa de pie.
const drop = new TunnelDrop(1.7, 0.36, 2.1, 0.6, 0.35, 0.35)

const level5: Level = {
  surface: drop,
  start: on(drop, -0.44, -0.09, 1.62),
  goal: on(drop, 0, 1.1, -0.98),
  // La primera es un cebo: está a la vista y al lado, pero hay que dejarla para el final.
  stars: [on(drop, 0.84, 1.15, 0.41), on(drop, -0.3, -0.42, -0.6), on(drop, -0.21, -2.05, 0.4)],
  // La mejor ruta con las tres estrellas baja, vuelve por el túnel y mide 8,9; las otras cinco pasan de 11,4.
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

const level6: Level = {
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
  platform: bridge,
  view: [0.35, -0.35],
}

// Un cubo macizo con un bloque de gelatina pegado a una cara, bastante grueso para que el robot se hunda entero.
const jellied = new RoundedBox(new Vector3(1.4, 1.4, 1.4), 0.5)

const level7: Level = {
  surface: jellied,
  start: on(jellied, -0.5, 1.4, 0.2),
  goal: on(jellied, 1.1, -1.4, 0.7),
  // Al empezar se ven la del agua y la de la derecha; la buena para ir primero está escondida a la izquierda.
  stars: [on(jellied, -0.3, 0.3, 1.4), on(jellied, 1.4, -0.35, 0.85), on(jellied, -1.4, 0.9, 0.8)],
  // La mejor ruta con las tres estrellas cruza el agua de izquierda a derecha y gasta 8,8; las otras, más de
  // 11 aunque se apure cada recogida.
  // La parte de atrás queda enterrada en el cubo.
  water: { shape: new RoundedBox(new Vector3(1.33, 1.33, 0.8), 0.4), center: new Vector3(0, 0, 1.6) },
  view: [0.45, -0.65],
}

// La cintura es el único paso entre las dos bolas, y su curva es amplia para que el robot no roce al cruzarla.
const gourd = new Gourd(1.25, 0.95, 2.3, 0.9)

/** Medio cinturón de rayo, de un terminal al otro. */
const halfBelt = (side: number) => Array.from({ length: 25 }, (_, i) => gourd.around((side * Math.PI * i) / 24, 0.27))

const level8: Level = {
  surface: gourd,
  start: on(gourd, 0.3, -1, 1.2),
  goal: on(gourd, 0.4, 1.2, -0.9),
  stars: [on(gourd, -0.5, 1.3, 0.85), on(gourd, -0.95, -1.3, -0.3), on(gourd, 0.38, 2.12, -0.28)],
  // La mejor ruta con las tres estrellas empieza por la de detrás, que no se ve, y gasta 8,5; subir primero
  // obliga a bajar y volver a cruzar el rayo. Las otras pasan de 10,4 aunque se apure cada recogida.
  // Por delante y por detrás: no hay forma de esquivarlo, hay que esperar a que se apague.
  beam: { posts: [gourd.around(0), gourd.around(Math.PI)], arcs: [halfBelt(1), halfBelt(-1)] },
  view: [0.2, -0.5],
}

// Un huevo con la cinta alrededor de la panza. Es más alto que ancho: rodearlo sale mejor que pasar por encima.
const egg = new Egg(1.5, 1.09, 1.73, 2.65)

/** Punto a cierta altura y rumbo; el rumbo se mide desde el frente, en grados, y crece a favor de la cinta. */
const onEgg = (degrees: number, y: number) => {
  const angle = (degrees * Math.PI) / 180
  return on(egg, Math.sin(angle) * 1.7, y, Math.cos(angle) * 1.7)
}

const level9: Level = {
  surface: egg,
  start: onEgg(0, 1),
  goal: onEgg(-40, -1.7),
  // Una sobre la cinta y las otras dos a un paso, una a cada lado: se llega dejándose llevar.
  stars: [onEgg(-45, egg.belly.y), onEgg(120, -1.5), onEgg(225, 1.75)],
  // Subirse a la cinta, esperar y bajar solo a por cada estrella gasta unos 7,6. Ir andando a todas, aun en el mejor
  // orden, pasa de 10,3 aunque se apure cada recogida.
  belt: new RingBelt(egg.belly.y, egg.belly.radius, 0.6, 14),
  view: [0.25, 0],
}

// Un dónut tumbado y glaseado: la cinta cubre toda la mitad de arriba y se aleja de la bandera, que está justo detrás del robot.
const donut = new Torus(1.84, 0.83)

/** Medio aro de rayo por el fondo del agujero, de terminal a terminal. */
const halfRing = (from: number) => Array.from({ length: 33 }, (_, i) => donut.at(from + (180 * i) / 32, 180, 0.27))

const level10: Level = {
  surface: donut,
  start: donut.at(10, 45),
  goal: donut.at(-45, 85),
  // Dos en el borde de fuera del glaseado, a un tercio y a dos tercios de la vuelta: sin moverse de donde empieza, la cinta
  // pasa de largo de todo. La otra, al fondo del agujero, en la línea del rayo.
  stars: [donut.at(110, 5), donut.at(235, 5), donut.at(215, 180)],
  // Acercarse al borde, dejarse llevar por las dos y bajar al agujero gasta unos 5,6. Ir andando desde la primera pasa de
  // 10,5 y deja al robot a un paso de la bandera; andarlo todo, de 10.
  belt: new Frosting(donut, 18),
  // Un aro que pasa por la estrella del agujero, con los terminales enfrentados y ella en medio. Luce por mitades que se
  // turnan: primero la de la estrella y luego la de enfrente.
  beam: { posts: [donut.at(125, 180), donut.at(305, 180)], arcs: [halfRing(125)], others: [halfRing(305)] },
  view: [0.75, 0],
}

/** El progreso se guarda por número de nivel: cambiar el orden descoloca lo que cada jugador ya tiene. */
export const levels: Level[] = [
  level1, level2, level3, level4, level5, level6, level7, level8, level9, level10, ...figures11to25, ...figures26to50,
]
