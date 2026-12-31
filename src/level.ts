import { Box3, Quaternion, Vector3 } from 'three'
import type { BeamSetup } from './beam.ts'
import { Frosting, RingBelt } from './belt.ts'
import type { Belt } from './belt.ts'
import { figures11to25 } from './figures-11-25.ts'
import { figures26to50 } from './figures-26-50.ts'
import { ball, blend, block, common, either, egg as oval, filled, invert, rod, place, rounded, Sculpture, slab } from './sculpt.ts'
import type { Field } from './sculpt.ts'
import { MAGMA_SWELL } from './magma.ts'
import { PLATFORM_SIZE, summit } from './platform.ts'
import type { PlatformRoute } from './platform.ts'
import type { Rind } from './rind.ts'
import { Egg, Floor, Gourd, Horseshoe, Moebius, Pebble, RoundedBox, stairs, Torus, TunnelDrop } from './surface.ts'
import type { Surface } from './surface.ts'
import { depthAt } from './water.ts'
import type { Volume } from './water.ts'

/** Hueco con techo, para que la cámara sepa por dónde se ve al robot cuando está dentro. */
export interface Nook {
  /** Cómo está girado respecto a uno puesto en lo alto del planeta. */
  turn: Quaternion
  /** Lo que ocupa, en sus ejes; `y` es la altura sobre el planeta. */
  room: Box3
  /** Desde dónde se ve bien, también en sus ejes, y cuántos radianes puede apartarse la cámara de ahí. */
  open: Vector3[]
  slack: number
}

/** Bloque suelto que se dibuja aparte de la forma, con su color y sus aristas limpias. `surface` tiene que incluirlo. */
export interface Piece {
  at: Vector3
  half: Vector3
  turn: Quaternion
  color: string
}
/** Radio de los cantos de las piezas. */
export const PIECE_EDGE = 0.09

export interface Grip {
  /** Por dónde va el cuerpo: lo mismo que se pisa, pero con las esquinas en curva, para doblarlas sin tirones. */
  path?: Surface
  /** Si la hay, el robot no sale de esta caja y la forma no gira con él: solo se inclina. */
  bounds?: Box3
  nooks?: Nook[]
}

export interface Level {
  /** Por donde se puede caminar. */
  surface: Surface
  /** Lo que se dibuja como forma, si es solo una parte de `surface`: la lava maciza va aparte. */
  body?: Surface
  pieces?: Piece[]
  start: Vector3
  /** Dónde está la bandera. */
  goal: Vector3
  /** Estrellas opcionales. Pueden flotar lejos de la superficie: entonces solo se alcanzan desde la plataforma. */
  stars: Vector3[]
  /** Zonas de muerte: positivo en los puntos de la superficie que matan al robot y negativo fuera. */
  hazard?: (point: Vector3) => number
  /** Lava con volumen propio. `surface` tiene que incluirla, para que los caminos la crucen por encima, y `hazard`, marcarla. Sin ella, la lava es una capa sobre la forma. */
  magma?: Volume
  /** Pinta la forma, que tiene que ser una herradura de estas medidas, como corteza de sandía. */
  rind?: Rind
  /** Plataforma que se desliza por el aire entre dos puntos de la forma. */
  platform?: PlatformRoute
  /** Agua gelatinosa: el robot se sumerge en ella, avanza más despacio y gasta más batería. */
  water?: Volume
  /** Dónde empieza una pelota de playa que flota en el agua. Es solo un adorno: las reglas no la tienen en cuenta. */
  ball?: Vector3
  /** Rayo que se enciende y se apaga entre dos terminales y destruye al robot si lo toca. */
  beam?: BeamSetup
  /** Cinta transportadora: suma su velocidad a la del robot, también cuando está parado. */
  belt?: Belt
  /** No se toca para caminar: girar la forma mueve al robot, andando o por el aire, y dejar pulsado lo hace despegar. La batería se recupera al pisar suelo. */
  flight?: {
    /** El planeta sin lo que tenga encima: hacia él tira la gravedad en el aire. */
    core: Surface
    /** Lo que flota sobre él y da sombra al suelo. */
    floats?: Surface
    /** Cuántas veces más lejos se pone la cámara, para que quepa un mapa más grande. */
    zoom?: number
    /** Los pies se agarran a paredes y techos: anda por ellos, y dejando pulsado salta desde la pared o se suelta del techo; volando se agarra a las paredes. */
    grip?: Grip
  }
  /** Lo fina que es la malla de la forma; si no se dice, la de siempre. */
  cell?: number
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

/** Medio grosor de la losa de la piscina. */
const DECK = 0.8
const basin = new Vector3(0, -0.1, DECK)

// Un planetoide ancho y aplanado con una piscina excavada en medio: vaso de paredes y fondo en curva, y la misma orilla a cada lado.
const pool = new Sculpture(new Vector3(2.1, 2.9, 0.85), rounded(
  0.22,
  filled(new Pebble(new Vector3(2.05, 2.85, DECK), 0.45)),
  invert(filled(new Pebble(new Vector3(0.84, 1.74, 0.59), 0.5), basin)),
))
/** El agua llena el vaso hasta el borde y se abomba en el centro, como un flan: así tapa al robot aunque el vaso no sea hondo. */
const jellyPool = new Sculpture(new Vector3(1.1, 2, 0.75), common(
  0.02,
  filled(new Pebble(new Vector3(1.04, 1.94, 0.72), 0.1)),
  oval(new Vector3(0, 0, -0.5), new Vector3(1.9, 3.8, 1.2)),
))
/** Punto de la cara de delante; con `depth`, bajo el agua. */
const inPool = (x: number, y: number, depth = 0) => on(pool, x, y, DECK - depth)

const level2: Level = {
  surface: pool,
  start: inPool(0, -2.26),
  goal: inPool(0, 2.29),
  // La primera obliga a mojarse. Desde ella, las otras dos quedan al fondo, a los lados de la bandera: el cuerpo pide seguir
  // recto por el agua y nada señala la orilla.
  stars: [inPool(0, -1.61, 0.59), inPool(-0.72, 1.72), inPool(0.72, 1.72)],
  // Salir a la orilla por el lado y rodear gasta 8,8. Seguir por el agua pasa de 10 aunque se apure cada recogida.
  // Sobresale del vaso por los lados, pero ahí queda enterrada: solo se ve la superficie, de borde a borde.
  water: { shape: jellyPool, center: basin.clone().setZ(DECK - 0.6) },
  // En el eje: quien cruza por el agua se la lleva por delante.
  ball: new Vector3(0, -0.4, DECK + 0.1),
  view: [-0.3, 0],
}

// Gruesa para que los pies de un lado no toquen el otro. El aro es pequeño para que la vuelta entera quepa en la batería, y
// la cinta, no muy ancha, para que el hueco deje ver la bandera.
const ribbon = new Moebius(1.25, 0.75, 0.3, 0.14)

const level3: Level = {
  surface: ribbon,
  start: ribbon.at(0),
  // Justo debajo del inicio, al otro lado de la cinta: está a un paso, pero en medio hay lava. Se llega dando la vuelta.
  goal: ribbon.at(1),
  // La primera queda hacia atrás: quien no empieza por ella tiene que dar media vuelta y no llega con las tres.
  stars: [ribbon.at(-0.08, 0.2), ribbon.at(0.36, -0.2), ribbon.at(0.72, 0.2)],
  // La mejor ruta con las tres estrellas mide 8,9; dejar la primera para después pasa de 13. Atajar por la lava serían 2.
  // Los laterales matan: no se puede atajar de un lado al otro.
  hazard: (p) => ribbon.offCenter(p) - 0.62,
  // De frente se ve todo de golpe: el robot arriba, la bandera colgando en el hueco y la lava entre los dos.
  view: [0.05, 0.12],
}

// Un gajo de sandía: la herradura es la corteza y la lava, la pulpa. El hueco entre los brazos deja sitio a la plataforma en cada lado y al robot de pie en el fondo.
const RIND: Rind = { radius: 1.7, halfThickness: 0.47 }
const horseshoe = new Horseshoe(RIND.radius, RIND.halfThickness, 0.75, 0.3, 0.28)

/** Altura de la lava: por debajo de las cimas, para que el robot suba a la plataforma sin tocarla. */
const PULP_TOP = 0.08

/** Radio de la cara interior, contando la rendija que queda entre la pared y la plataforma. */
const inner = RIND.radius - RIND.halfThickness - 0.03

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

/**
 * La pulpa llena el hueco hasta casi las cimas y queda a ras de los lados. Se mete un poco en la corteza para no dejar rendija.
 */
const pulp = new Sculpture(new Vector3(1.5, 1.5, 0.78), rounded(
  0.14,
  common(0.02, rod(new Vector3(0, 0, 1), RIND.radius - RIND.halfThickness + 0.2), slab(new Vector3(0, PULP_TOP - 5, 0), new Vector3(0, 1, 0), 5)),
  slab(new Vector3(), new Vector3(0, 0, 1), 0.72),
))
const magma: Volume = { shape: pulp, center: new Vector3() }
/** Corteza y pulpa de una pieza. */
const watermelon = new Sculpture(horseshoe.half.clone().addScalar(0.05), blend(0.02, filled(horseshoe), filled(pulp)))

const level4: Level = {
  surface: watermelon,
  body: horseshoe,
  // En la piel y no junto a la pulpa: quien empiece tocando la lava tiene tiempo de arrepentirse.
  start: on(horseshoe, -2.2, -0.35, 0.3),
  goal: on(horseshoe, 1.5, -1.5, 0),
  stars: [
    // Flota en lo más alto del viaje: se recoge al pasar.
    summit(bridge).add(new Vector3(0, 0.3, 0)),
    // Detrás del brazo del que sale el robot: hay que buscarla antes de subirse.
    on(horseshoe, -1.5, -0.7, -0.9),
    on(horseshoe, 2.1, -0.79, 0.1),
  ],
  // La mejor ruta con las tres estrellas mide 7,1; subirse lo primero, que es lo que pide el cuerpo, no llega.
  // El camino recto a la bandera cruza la lava: hay que dar la vuelta por debajo.
  platform: bridge,
  // La plataforma sale de la lava, cruza por encima y se vuelve a hundir al otro lado.
  magma,
  hazard: (p) => depthAt(magma, p) + MAGMA_SWELL,
  rind: RIND,
  view: [0.35, 0.5],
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

// Los rincones en curva y el tamaño de los peldaños dejan sitio al cuerpo del robot.
const staircase = stairs(3, 1.15, 0.9, 2.6)

const level6: Level = {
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

// Un planeta con lomas suaves, partido en dos por un mar de lava que ondula: solo se cruza volando.
const PLANET = 1.6
const hill = (x: number, y: number, z: number, reach: number, radius: number) => ball(new Vector3(x, y, z).setLength(reach), radius)
const planet = new Sculpture(new Vector3(2.05, 2.05, 2.05), blend(
  0.12,
  ball(new Vector3(), PLANET),
  hill(-0.8, 1, -0.5, 1.1, 0.72),
  hill(0.9, 0.8, -0.6, 1.15, 0.6),
  hill(0.9, -0.9, 0.5, 1.15, 0.65),
  hill(-0.6, -1, -0.7, 1.1, 0.7),
))

/** Sin estrellas ni enemigos, para probar el despegue y el planeo. */
export const flightTest: Level = {
  surface: planet,
  start: on(planet, 0, 1.45, 0.8),
  goal: on(planet, -0.35, -1.5, 0.5),
  stars: [],
  hazard: (p) => {
    const heading = Math.atan2(p.x, p.z)
    const latitude = Math.asin(p.y / p.length())
    const shore = 0.36 + 0.07 * Math.sin(3 * heading + 0.6)
    return (shore - Math.abs(latitude + 0.12 - 0.12 * Math.sin(2 * heading))) * PLANET
  },
  // Redondo del todo: sobre las hondonadas del planeta, volar siguiéndolo lo dejaría atascado.
  flight: { core: new RoundedBox(new Vector3(PLANET, PLANET, PLANET), PLANET) },
  view: [0.45, 0],
}

/** Medio lado del cubo de los escalones, y radio de la esfera con la que se compara: abultan lo mismo. */
const SIDE = 2.1
const BALL = 2.6

/** Une volúmenes con los rincones en media caña de radio `edge`, sin engordar nada más. */
const joined = (edge: number, ...fields: Field[]) => fields.reduce((all, field) => invert(rounded(edge, invert(all), invert(field))))

/** Obstáculo sobre una cara: `x` y `z`, su centro en ella; `half`, su medio ancho y medio fondo; `rise`, lo que sobresale; `shift`, lo que se aparta del centro hacia el fondo. */
type Riser = (x: number, z: number, half: [number, number], rise: number, shift?: number) => Field

/** Un planeta donde montar los obstáculos. */
interface Ground {
  core: Surface
  riser: Riser
  /** Sitio a cierta altura sobre un punto de la cara de arriba, y cómo se gira lo que se pone en él. */
  over(x: number, z: number, height: number): { at: Vector3; turn?: Quaternion }
}

const cubeGround: Ground = {
  core: new RoundedBox(new Vector3(SIDE, SIDE, SIDE), 0.3),
  riser: (x, z, half, rise, shift = 0) => {
    // Se hunde en el cubo: solo asoma lo de arriba.
    const body = place(new Vector3(x, SIDE + rise / 2 - 0.2, z + shift), block(new Vector3(half[0], rise / 2 + 0.2, half[1]), 0.08))
    // Desde las demás caras no se nota: no hace falta ni mirarlo.
    return (p, gradient) => (p.y < SIDE - 0.4 ? Infinity : body(p, gradient))
  },
  over: (x, z, height) => ({ at: new Vector3(x, SIDE + height, z) }),
}

/** Las caras del cubo, infladas: cada cosa queda en la misma dirección desde el centro, de pie sobre la esfera. */
const outward = (x: number, z: number) => new Vector3(x, SIDE, z).normalize()
const upright = (out: Vector3) => new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), out)
const ballGround: Ground = {
  core: new RoundedBox(new Vector3(BALL, BALL, BALL), BALL),
  riser: (x, z, half, rise, shift = 0) => {
    const out = outward(x, z)
    // Lo de arriba sigue la curva de la esfera: sobresale lo mismo por todas partes.
    const walls = place(out.clone().multiplyScalar(BALL), place(new Vector3(0, 0, shift), block(new Vector3(half[0], 1, half[1]), 0.08)), upright(out))
    const body = rounded(0.08, ball(new Vector3(), BALL + rise), walls)
    return (p, gradient) => (p.dot(out) < BALL - 0.8 ? Infinity : body(p, gradient))
  },
  over: (x, z, height) => {
    // Con la altura las cosas se separan: se juntan para que volar de una a otra sea tan largo como en el cubo.
    const closer = SIDE / (BALL + height)
    const out = outward(x * closer, z * closer)
    return { at: out.clone().multiplyScalar(BALL + height), turn: upright(out) }
  },
}

const quarter = (axis: Vector3, turns: number) => new Quaternion().setFromAxisAngle(axis, (turns * Math.PI) / 2)
const onSide = (axis: Vector3, turns: number, ...fields: Field[]) => fields.map((field) => place(new Vector3(), field, quarter(axis, turns)))
const [xAxis, zAxis] = [new Vector3(1, 0, 0), new Vector3(0, 0, 1)]

/**
 * Losas que flotan sobre la cara de arriba, con la altura a la que quedan. A la primera se llega volando desde el
 * suelo; a la segunda, solo despegando desde la primera: ni desde lo alto de la escalera alcanza.
 */
const FLOATS = [
  { x: 0.9, z: -0.85, half: 0.62, top: 1.6 },
  { x: -1, z: 0.95, half: 0.5, top: 3.5 },
]
const FLOAT_THICKNESS = 0.3

/** Escalones de todo tipo, para ver cómo apoya los pies el robot, y dos plataformas a las que hay que volar. */
function course({ core, riser, over }: Ground): Level {
  const floats = FLOATS.map(({ x, z, half, top }) => {
    const { at, turn } = over(x, z, top - FLOAT_THICKNESS / 2)
    return place(at, block(new Vector3(half, FLOAT_THICKNESS / 2, half), 0.13), turn)
  })
  const reach = core.half.y
  const surface = new Sculpture(new Vector3(reach + 0.6, reach + 3.65, reach + 0.6), either(
    joined(
      0.09,
      filled(core),
      // Arriba, una escalera de tres peldaños: 0,18 cada uno.
      riser(-1, -0.93, [0.42, 0.72], 0.18, 0.23),
      riser(-1, -0.93, [0.42, 0.49], 0.36),
      riser(-1, -0.93, [0.42, 0.26], 0.54, -0.23),
      // Delante, listones bajos que cruzan de lado a lado.
      ...onSide(xAxis, 1, riser(0, -1.1, [1.5, 0.1], 0.09), riser(0, -0.15, [1.5, 0.1], 0.14), riser(0, 0.8, [1.5, 0.1], 0.2)),
      // A la derecha, bloques sueltos de alturas distintas.
      ...onSide(zAxis, -1, riser(-0.95, 0.9, [0.27, 0.27], 0.15), riser(0.35, 0.95, [0.27, 0.27], 0.22), riser(-0.35, -0.2, [0.27, 0.27], 0.18), riser(0.95, -0.35, [0.27, 0.27], 0.28), riser(-0.2, -1.3, [0.4, 0.18], 0.1)),
      // A la izquierda, una pirámide de dos pisos.
      ...onSide(zAxis, 1, riser(0, 0, [0.85, 0.85], 0.2), riser(0, 0, [0.45, 0.45], 0.42)),
      // Detrás, un solo escalón que ocupa media cara.
      ...onSide(xAxis, -1, riser(0, 0.75, [1.5, 0.75], 0.28)),
    ),
    ...floats,
  ))
  return {
    surface,
    start: surface.project(over(0.35, 1.1, 0).at).point,
    goal: on(surface, 0, -reach, 0),
    stars: FLOATS.map(({ x, z, top }) => over(x, z, top).at),
    flight: { core, floats: new Sculpture(surface.half, either(...floats)), zoom: 1.6 },
    // Para que los cantos de los escalones salgan limpios.
    cell: 0.058,
    view: [0.45, 0],
  }
}

/** El mismo recorrido sobre un cubo y sobre una esfera, para comparar solo la forma. */
export const stepsTest = course(cubeGround)
export const ballTest = course(ballGround)

/**
 * Una C de lado sobre un suelo: se sube andando por la pared y se acaba boca abajo en el techo.
 */
const GROUND = -1.5
const ROOM = { wall: -1.3, height: 2.35, corner: 0.55 }
const hook = rounded(
  0.36,
  place(new Vector3(-0.25, -0.1, 0), block(new Vector3(1.75, 1.8, 1.15), 0.36)),
  invert(place(new Vector3(ROOM.wall + 3, GROUND + ROOM.height - 2, 0), block(new Vector3(3, 2, 9), ROOM.corner))),
)
const cave = new Sculpture(new Vector3(3, 2.5, 1.9), joined(ROOM.corner, hook, place(new Vector3(0, GROUND - 0.35, 0), block(new Vector3(2.8, 0.35, 1.7), 0.3))))
export const ceilingTest: Level = {
  surface: cave,
  start: on(cave, 1.1, GROUND, 0.3),
  goal: on(cave, -0.9, 1.7, 0),
  stars: [on(cave, 0.3, GROUND + ROOM.height, 0.1), on(cave, -2, 0.2, 0)],
  flight: { core: new Floor(GROUND), floats: new Sculpture(cave.half, hook), grip: { bounds: new Box3(new Vector3(-2.45, -9, -0.75), new Vector3(2.45, 9, 0.8)) } },
  view: [0, 0],
}

/** Un planetoide entero por el que andar, con dos construcciones de piezas sueltas: una C en lo alto y, lejos, una caja a la que le falta un lado. */
const WORLD = 3
const roundWorld = new RoundedBox(new Vector3(WORLD, WORLD, WORLD), WORLD)
/** Donde el techo se apoya en las paredes, y lo que mide de grueso, desde el centro del planeta. */
const EAVES = 4.75
const SLAB = 0.9
/** Lo hondo que se clavan las paredes, para que no asomen por debajo aunque el suelo se curve. */
const BURIED = 1.7
const wall = (x: number, z: number, halfX: number, halfZ: number, turn: Quaternion, color: string): Piece => ({
  at: new Vector3(x, (EAVES + BURIED) / 2, z).applyQuaternion(turn),
  half: new Vector3(halfX, (EAVES - BURIED) / 2, halfZ),
  turn,
  color,
})
const roof = (x: number, z: number, halfX: number, halfZ: number, turn: Quaternion, color: string): Piece =>
  ({ at: new Vector3(x, EAVES + SLAB / 2, z).applyQuaternion(turn), half: new Vector3(halfX, SLAB / 2, halfZ), turn, color })
const hookTurn = new Quaternion()
const boxTurn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(0.3, -0.55, 0.8).normalize())
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI))
const pieces: Piece[] = [
  wall(-1.2, 0, 0.3, 1.05, hookTurn, '#ffd27a'),
  roof(-0.05, 0, 1.6, 1.15, hookTurn, '#6fa8e8'),
  wall(-1.45, -0.05, 0.28, 1.3, boxTurn, '#9fdcc0'),
  wall(1.45, -0.05, 0.28, 1.3, boxTurn, '#9fdcc0'),
  wall(0, -1.03, 1.3, 0.24, boxTurn, '#ffd27a'),
  roof(0, -0.05, 1.85, 1.42, boxTurn, '#ff9d7e'),
]
/** Las piezas con los cantos a este radio. */
const built = (edge: number) => pieces.map(({ at, half, turn }) => place(at, block(half, edge), turn))
const reach = new Vector3(4, 6.1, 6.1)
const blocksWorld = new Sculpture(reach, either(filled(roundWorld), ...built(PIECE_EDGE)))
const ontoBox = (x: number, y: number, z: number) => on(blocksWorld, ...new Vector3(x, y, z).applyQuaternion(boxTurn).toArray())
export const planetoidTest: Level = {
  surface: blocksWorld,
  body: roundWorld,
  pieces,
  start: on(blocksWorld, 2.75, 1.2, 0),
  goal: ontoBox(0, EAVES + SLAB, 0),
  stars: [on(blocksWorld, 0.4, EAVES, 0), ontoBox(0, EAVES, 0.3), on(blocksWorld, -2.4, -0.6, -2)],
  flight: {
    core: roundWorld,
    floats: new Sculpture(reach, either(...built(PIECE_EDGE))),
    zoom: 1.6,
    grip: {
      path: new Sculpture(reach, joined(0.35, filled(roundWorld), ...built(0.22))),
      nooks: [
        { turn: hookTurn, room: new Box3(new Vector3(-0.9, 0, -1.05), new Vector3(1.55, EAVES - WORLD, 1.05)), open: [new Vector3(0, 0, 1), new Vector3(0, 0, -1)], slack: 0.8 },
        { turn: boxTurn, room: new Box3(new Vector3(-1.17, 0, -0.79), new Vector3(1.17, EAVES - WORLD, 1.35)), open: [new Vector3(0, 0, 1)], slack: 0.6 },
      ],
    },
  },
  cell: 0.06,
  view: [0.6, -Math.PI / 2],
}

/** Niveles de prueba, fuera del listado: se abren con su nombre en la dirección, como `#cubo`. */
export const trials: Record<string, Level> = { planetoide: planetoidTest, techo: ceilingTest, cubo: stepsTest, esfera: ballTest, vuelo: flightTest }

/** El progreso se guarda por número de nivel. Si cambia el orden no se convierte: se borra con `#reset`. */
export const levels: Level[] = [
  level1, level2, level3, level4, level5, level6, level7, level8, level9, level10, ...figures11to25, ...figures26to50,
]
