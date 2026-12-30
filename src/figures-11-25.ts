import { CatmullRomCurve3 } from 'three'
import type { Vector3 } from 'three'
import { figure, v } from './figure.ts'
import type { Spot } from './figure.ts'
import { around, ball, blend, block, carve, common, either, everyCorner, lathe, limb, prism, ring, rod, shell, slab, star, tube, weld } from './sculpt.ts'
import type { Field } from './sculpt.ts'

const TURN = Math.PI * 2

/** Un cubo como el del primer nivel, vaciado de lado a lado: quedan barras de caras planas y grosor constante. */
const hollowCube = (half: number, window: number, edge = 0.38) =>
  carve(0.12, block(v(half, half, half), edge),
    ...[v(Infinity, window, window), v(window, Infinity, window), v(window, window, Infinity)].map((hole) => block(hole, 0.35)))
const frame = figure(
  [2.2, 2.2, 2.2],
  hollowCube(1.85, 1),
  [0.2, 1.8, 1.4], [-1.26, -1.84, -1.05], [[-0.93, -1.14, 0.93], [-1, 0, 1.4], [-1.01, 1.47, -0.42]], [0.5, -0.6],
)

/** Nudo de trébol con las hebras lo más separadas posible, para que el robot quepa entre ellas. */
const trefoil = figure(
  [3, 3, 1.5],
  tube((t, out) => {
    const reach = 1.76 + 0.81 * Math.cos(3 * t) - 0.02 * Math.cos(6 * t)
    const angle = 2 * t + 0.162 * Math.sin(3 * t) - 0.038 * Math.sin(6 * t)
    out.set(Math.cos(angle) * reach, Math.sin(angle) * reach, 1.03 * Math.sin(3 * t) + 0.12 * Math.sin(9 * t))
  }, 0.38, 0, TURN, true),
  [-2.1, 0.43, 0.52], [0.49, -1.76, 0.71], [[-1.05, 1.97, -0.34], [0.85, -0.2, 1.03], [1.04, 1.05, -0.56]], [0.3, 1.33],
)

/** Muelle de pie, con dos vueltas y media. */
const COIL = 2.5 * TURN
const spring = figure(
  [1.9, 2.5, 1.9],
  tube((t, out) => out.set(Math.sin(t) * 1.4, (t / COIL - 0.5) * 4, Math.cos(t) * 1.4), 0.42, 0, COIL, false),
  [-1.8, -0.75, 0.5], [0.7, 1.51, 0.7], [[0, -0.31, 0.99], [-1.03, 0.51, -0.2], [-0.43, 0.96, 0.9]], [0.3, 1.44],
)

const moon = figure(
  [2.2, 2.2, 2.2],
  carve(0.1, ball(v(0, 0, 0), 1.95),
    ...([[0.5, 0.35, 1, 0.8], [-0.9, 0.2, 0.55, 0.6], [0.1, -1, 0.5, 0.85], [0.9, -0.3, -0.3, 0.75], [-0.35, 0.95, -0.1, 0.75], [-0.4, -0.2, -1, 0.95], [0.6, 0.7, -0.75, 0.55]] as const)
      .map(([x, y, z, radius]) => ball(v(x, y, z).setLength(1.95 + radius * 0.35), radius))),
  [-0.3, -0.2, 2], [0.6, 0.7, -0.75], [[0.61, 0.63, 1.18], [0.21, -1.15, 1.05], [-0.23, 1.67, -0.62]], [0.2, 0],
)

/** Como las estrellas que recoge el robot (`starGeometry` en src/star.ts), catorce veces más grande. */
const bigStar = figure(
  [2.6, 2.6, 0.7],
  star(2.1, 1.12, 0.62, 0.37, 0.1),
  [0, 0, 1], [0.21, 0, -0.62], [[0.42, 1.47, 0.61], [-1.37, -0.84, 0.53], [2, 0.65, -0.7]], [-0.35, -0.45],
)

/** Brazo de grosor constante: sale recto del tronco a la altura `y`, dobla en un cuarto de vuelta y sube recto hasta `top`. */
function arm(side: number, y: number, top: number): Field {
  // Empieza dentro del tronco, pero no en su centro, para que no asome por el otro lado.
  const [from, out, bend] = [0.35, 1.95, 0.88]
  const flat = out - bend - from
  const curve = (Math.PI / 2) * bend
  return tube((t, at) => {
    const angle = Math.max(0, Math.min(1, (t - flat) / curve)) * (Math.PI / 2)
    const x = from + Math.min(t, flat) + Math.sin(angle) * bend
    at.set(side * x, y + (1 - Math.cos(angle)) * bend + Math.max(0, t - flat - curve), 0)
  }, 0.42, 0, flat + curve + top - y - bend, false)
}

/** Cactus de dibujos animados: tronco y brazos rectos, codos redondos y puntas en cúpula. */
const cactus = figure(
  [2.6, 2.6, 0.8],
  blend(0.15, limb(v(0, -1.8, 0), v(0, 1.8, 0), 0.62, 0.62), arm(-1, -1, 0.6), arm(1, -0.35, 1.25)),
  [0, -1.4, 1], [0, 2.6, 0], [[-1.57, -0.27, -0.22], [-0.21, 0.21, 0.59], [-0.13, -2.22, -0.44]], [0.2, -0.4],
)

/** Molécula de bolas que se tocan, sin palitos que las unan. */
const atoms = [v(1, 1, 1), v(-1, -1, 1), v(-1, 1, -1), v(1, -1, -1)].map((at) => at.setLength(1.65))
const molecule = figure(
  [2.3, 2.3, 2.3],
  blend(0.16, ball(v(0, 0, 0), 1.15), ...atoms.map((at) => ball(at, 0.95))),
  [0, 0, 1.2], [1.6, -1.6, -1.6], [[0.39, 1.5, 1.5], [-0.58, -1.03, -0.17], [-1.17, 0.11, 0.11]], [0.3, -0.3],
)

/** Esfera hueca con una ventana redonda hacia cada lado: se puede caminar por dentro. */
const lantern = figure(
  [2.4, 2.4, 2.4],
  carve(0.18, shell(1.95, 0.36), ...[v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)].map((axis) => rod(axis, 0.76))),
  [1.26, 1.26, 1.47], [-1.06, -1.06, -0.64], [[-0.41, -0.79, 1.47], [0.79, -0.41, 1.47], [1.97, 1.08, -0.42]], [0.35, -0.35],
)

/** Cuña de queso con túneles que se encuentran dentro: se entra por arriba, por abajo, por los lados o por detrás. */
const cheese = figure(
  [2.6, 1.2, 2.2],
  carve(0.1, prism([[-2, 0], [1.6, -1.55], [1.6, 1.55]], 1.1, 0.45),
    limb(v(0.75, -3, 0), v(0.75, 3, 0), 0.62, 0.62), limb(v(0.75, 0, -3), v(0.75, 0, 3), 0.62, 0.62), limb(v(0.75, 0, 0), v(4, 0, 0), 0.62, 0.62),
    ball(v(-0.85, 1.45, 0), 0.6), ball(v(-1, -0.1, 1.3), 0.68), ball(v(-0.9, -1.45, 0), 0.6)),
  [-1.89, 1.08, -0.18], [2, -0.85, 1.26], [[-1.06, 0.74, 0.88], [1.91, 0.31, 0.57], [1.26, 1.1, -1.47]], [0.6, -0.5],
)

/** Saturno: el robot camina por el anillo, inclinado, y el planeta queda en medio, fuera de su alcance. */
const tilt = v(-0.3, 1, 0.1).normalize()
const saturn = figure(
  [3.1, 1.4, 3.1],
  either(ball(v(0, 0, 0), 1.1), ring(tilt, 2.48, 0.5, 0.3, 0.27)),
  [0.31, 0.18, 2.2], [-1.58, -0.61, -1.81], [[1.79, 0.06, 1.57], [-0.99, -0.52, 1.63], [-1.96, -0.33, -0.5]], [0.5, -0.2],
)

/** Media cuerda del pretzel: del cabo que se apoya abajo a la derecha, por el cruce y la vuelta izquierda, hasta abajo. */
const half: Spot[] = [
  [1.1, -1.45, 0.2], [0.76, -0.45, 0.28], [0, 0.4, 0.28], [-0.62, 1.05, 0.14], [-1.2, 1.63, 0],
  [-1.8, 1.88, 0], [-2.4, 1.6, 0], [-2.67, 0.7, 0], [-2.4, -0.8, 0], [-1.4, -1.72, 0],
]
/** El otro cabo pasa por detrás en el cruce. */
const otherHalf = half.map(([x, y, z], i): Spot => [-x, y, i === 1 ? -0.1 : i === 2 || i === 3 ? -z : z]).reverse()
const rope = new CatmullRomCurve3([...half, [0, -2.1, 0] as Spot, ...otherHalf].map((spot) => v(...spot)))
const ROPE = 0.42
/** Un trozo de la cuerda, contado en puntos de los de arriba. */
const piece = (from: number, to: number, count?: number) =>
  tube((t, out) => rope.getPoint(t / 20, out), ROPE, from, to, false, count)

/** Masa que rellena el pico entre un cabo y la vuelta: sin ella, el robot no cabría en el rincón. */
const web = (side: number) => limb(v(side * 1.05, -1.25, 0.05), v(side * 1.72, -1.27, 0), 0.36, 0.36)

const pretzel = figure(
  [3.2, 2.7, 0.9],
  // La cuerda entera y, donde se toca a sí misma, los dos trozos fundidos: como al hornearse.
  either(
    piece(0, 20),
    around(v(0, 0.4, 0), 1.5, blend(0.28, piece(0.4, 3.8, 14), piece(16.2, 19.6, 14))),
    around(v(1.3, -1.6, 0), 1.7, blend(0.22, piece(0, 1.6, 8), piece(10, 13, 12), web(1))),
    around(v(-1.3, -1.6, 0), 1.7, blend(0.22, piece(18.4, 20, 8), piece(7, 10, 12), web(-1))),
  ),
  [-0.48, -1.58, 0.36], [2.3, 1.4, -1], [[0.86, -0.09, 0.61], [-1.09, 0.95, 0.21], [1.9, -0.4, 0]], [0.15, -0.3],
)

/** Perro de globoflexia: globos alargados que solo se tocan por las puntas, con un pellizco marcado en cada nudo. */
const balloon = (from: Spot, to: Spot, radius = 0.56) => limb(v(...from), v(...to), radius, radius)
/** Dos globos pegados, con relleno en medio: en una rendija honda el cuerpo del robot no cabe, y el camino la atravesaría. */
const pair = (from: Spot, to: Spot, radius = 0.56) =>
  [1, 0, -1].map((side) => balloon([from[0], from[1], from[2] * side], [to[0], to[1], to[2] * side], side ? radius : radius * 0.5))
const dog = figure(
  [3.7, 3.5, 1.4],
  blend(0.07,
    // Hocico, orejas y cuello.
    balloon([-1.85, 1.1, 0], [-2.6, 0.95, 0]),
    ...pair([-1, 1.65, 0.5], [-0.6, 2.5, 0.52], 0.52), balloon([-1.15, 0, 0], [-1.2, 0.5, 0]),
    // Patas, cuerpo y rabo.
    ...pair([-1.15, -1.3, 0.54], [-1.25, -2.4, 0.54]), balloon([-0.4, -0.65, 0], [1, -0.65, 0]), ...pair([1.75, -1.3, 0.54], [1.85, -2.4, 0.54]),
    balloon([2.1, -0.08, 0], [2.5, 0.87, 0], 0.46),
    // Los nudos, por dentro.
    ball(v(-1.25, 1.15, 0), 0.42), ...[-1.1, 1.75].map((x) => balloon([x, -0.7, 0], [x, -1, 0], 0.46)),
  ),
  [-0.71, 0.74, 0.11], [2.6, 1.6, 0], [[-0.53, -0.36, -0.46], [-0.46, 2, 0.06], [1.08, -1.04, -0.41]], [0.3, -0.60],
)

/**
 * Medio corazón de globo, del centro de arriba a la punta: una curva pequeña, el lóbulo, una recta y otra curva pequeña.
 * Empieza y acaba de través, para que siga sin costura en la otra mitad.
 */
function heartHalf(side: number): Field {
  const [x, y, lobe, notch, tip, bottom] = [1.22, 0.65, 1.3, 0.25, 0.3, -2]
  const quarter = Math.PI / 2
  // Ángulos, vistos desde el lóbulo, en los que empalma con la curva de arriba y con la recta.
  const join = Math.acos(-x / (lobe + notch))
  const leave = Math.atan2(y - bottom, x) - Math.acos((tip - lobe) / Math.hypot(x, y - bottom))
  const line = Math.sqrt(x ** 2 + (y - bottom) ** 2 - (lobe - tip) ** 2)
  const lengths = [(join - quarter) * notch, (join - leave) * lobe, line, (leave + quarter) * tip]
  const on = (centerX: number, centerY: number, radius: number, angle: number, out: Vector3) =>
    out.set(side * (centerX + Math.cos(angle) * radius), centerY + Math.sin(angle) * radius, 0)
  return tube((t, out) => {
    const [first, second, third] = lengths
    if (t < first) return on(0, y + Math.sin(join) * (lobe + notch), notch, -quarter + t / notch, out)
    if (t < first + second) return on(x, y, lobe, join - (t - first) / lobe, out)
    const down = t - first - second
    if (down < third) return on(x + Math.sin(leave) * down, y - Math.cos(leave) * down, lobe, leave, out)
    return on(0, bottom, tip, leave - (down - third) / tip, out)
  }, 0.52, 0, lengths.reduce((sum, length) => sum + length), false)
}
/** Corazón de globoflexia: un solo globo que se cierra en una V arriba y en otra abajo. */
const heart = figure(
  [3.2, 3, 0.7],
  weld(0.16, heartHalf(1), heartHalf(-1)),
  [-0.84, -1.68, 0.51], [1.68, 1.89, -0.52], [[-1.81, -1.18, -0.33], [0.46, -1.3, 0.22], [2.31, 0.42, -0.48]], [0.2, -0.45],
)

/** La peonza de «Origen»: púa abajo, panza ancha y un vástago que nace en curva. */
const top = figure(
  [2.2, 2.8, 2.2],
  lathe(blend(0.22,
    limb(v(0, 0, 0), v(0, 2.1, 0), 0.36, 0.36), limb(v(0, -0.2, 0), v(1.5, -0.3, 0), 0.5, 0.36),
    limb(v(1.4, -0.35, 0), v(0, -1.9, 0), 0.36, 0.36), limb(v(0, -0.6, 0), v(0, -1.6, 0), 0.6, 0.4), limb(v(0, -0.5, 0), v(0.8, -0.5, 0), 0.5, 0.4),
  )),
  [0, 0.1, 1.77], [0, 2.8, 0], [[-1.9, -0.3, -0.6], [-0.93, -1.35, 0.49], [0.4, 1.2, -0.3]], [0.3, 0],
)

/** Barra de caras planas que va por la diagonal desde un cubo del teseracto hasta la esquina del otro. */
const diagonal = common(0.08,
  slab(v(1.75, 1.75, 1.75), v(1, 1, 1).normalize(), 1.15),
  ...[v(1, -1, 0), v(0, 1, -1), v(1, 0, -1)].map((axis) => slab(v(0, 0, 0), axis.normalize(), 0.43)))
/** Teseracto: el cubo de aristas de antes dentro de otro más grande, unidos por las esquinas. */
const tesseract = figure(
  [3.3, 3.3, 3.3],
  weld(0.27, either(hollowCube(3.1, 2.25, 0.5), hollowCube(1.5, 0.7)), everyCorner(diagonal)),
  [0.2, 3.1, 2.7], [0, -1.5, 1.1], [[1.14, 1.14, 1.67], [-1.36, 0.94, 1.54], [1.52, 2.21, 2.21]], [0.5, -0.6],
)

/** Figuras de los niveles 10 a 25. */
export const figures11to25 = [frame, trefoil, spring, moon, bigStar, cactus, molecule, lantern, cheese, saturn, pretzel, dog, heart, top, tesseract]
