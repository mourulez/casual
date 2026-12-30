import { CatmullRomCurve3, Quaternion, Vector3 } from 'three'
import { figure, v } from './figure.ts'
import type { Spot } from './figure.ts'
import {
  ball, blend, block, carve, common, egg, either, everyCorner, horn, lathe, limb, measured, place, ring, rod, rounded, slab, through, tube, weld, wheel,
} from './sculpt.ts'
import type { Curve, Field } from './sculpt.ts'

const TURN = Math.PI * 2
const X = v(1, 0, 0)
const Y = v(0, 1, 0)
const Z = v(0, 0, 1)

/** Curva suave que pasa por los puntos, de 0 a 1. */
function through3(...spots: Spot[]): Curve {
  const curve = new CatmullRomCurve3(spots.map((spot) => v(...spot)))
  return (t, out) => curve.getPoint(Math.max(0, Math.min(1, t)), out)
}
/** Grosor que pasa por los valores indicados, repartidos por igual. */
const sizes = (...values: number[]) => (t: number) => {
  const at = Math.min(values.length - 1.000001, Math.max(0, t) * (values.length - 1))
  const i = Math.floor(at)
  const ease = (1 - Math.cos((at - i) * Math.PI)) / 2
  return values[i] + (values[i + 1] - values[i]) * ease
}
const both = (make: (side: number) => Field) => [make(1), make(-1)]
/** Barra de grosor constante con las puntas en media bola. */
const bar = (from: Spot, to: Spot, radius: number) => limb(v(...from), v(...to), radius, radius)
const box = (center: Spot, half: Spot, edge = 0.25) => place(v(...center), block(v(...half), edge))
/** Lo que se hace sobre el eje z queda de pie, sobre el eje y. */
const UPRIGHT = new Quaternion().setFromUnitVectors(Z, Y)

// Rosa: jardín.

const mushroom = figure(
  [2.4, 2.5, 2.4],
  blend(0.16, carve(0.14, ball(v(0, 0, 0), 2.15), ball(v(0, -2.75, 0), 2.95)),
    rounded(0.25, limb(v(0, -2, 0), v(0, 0.6, 0), 1.15, 0.64), slab(v(0, 0, 0), Y, 2.05))),
  [-0.42, 1.19, 1.74], [0, -2.05, 0], [[-1.98, 0.54, -0.64], [-0.79, -0.07, 0.4], [-0.82, -1.36, 0.65]], [0.05, -0.3],
)

const flower = figure(
  [2.9, 2.9, 0.9],
  blend(0.1, wheel(6, 0.2, egg(v(1.62, 0, 0), v(1.05, 0.92, 0.55))), egg(v(0, 0, 0), v(0.95, 0.95, 0.78))),
  [0, -1.7, 1], [0, 0, 1], [[1.16, 0.94, 0.44], [-0.53, 0.11, -0.65], [2.02, 0.55, -0.39]], [-0.25, -0.35],
)

/** Bolas apiladas como naranjas, con la pila boca abajo. */
const grapes = figure(
  [2.4, 2.8, 2.6],
  blend(0.1, ...[3, 2, 1].flatMap((side, layer) =>
    Array.from({ length: side * side }, (_, i) => [i % side, Math.floor(i / side)]).filter(([a, b]) => a + b < side).map(([a, b]) =>
      ball(v((a + b / 2 - (side - 1) / 2) * 1.35, 1 - layer * 1.1, (b - (side - 1) / 3) * 1.35 * 0.866), 0.8))),
  bar([0, 1, 0], [0, 2.1, 0], 0.4)),
  [0.3, 0.2, 1.5], [0.57, -1.26, -0.57], [[0.21, 1.54, -1.33], [1.06, 0.42, -1.26], [0, 2.6, 0]], [0.15, -0.2],
)

/** Caracola: una espiral que crece al girar, con cada vuelta pegada a la anterior, y la boca hueca. */
const [GROWTH, SPREAD, WIDTH] = [0.15, 1.85, 0.47]
const LIP = 0.1 * TURN
/** Una de las vueltas, contando desde la boca hacia dentro: la espiral crece igual en todas partes, así que basta con mirar el ángulo. */
const whorl = (turn: number): Field => (p, gradient) => {
  const angle = Math.min(LIP, LIP - turn * TURN + ((((Math.atan2(p.y, p.x) - LIP) % TURN) + TURN) % TURN))
  const reach = SPREAD * Math.exp(GROWTH * (angle - LIP))
  if (angle === LIP) {
    gradient.set(p.x - Math.cos(LIP) * reach, p.y - Math.sin(LIP) * reach, p.z)
    const distance = gradient.length()
    return gradient.divideScalar(distance), distance - reach * WIDTH
  }
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  const from = Math.max(1e-6, Math.hypot(p.x, p.y))
  const out = from - reach
  const distance = Math.max(1e-6, Math.hypot(out, p.z))
  const along = (-(out / distance + WIDTH) * GROWTH * reach) / from
  gradient.set((cos * out) / distance - sin * along, (sin * out) / distance + cos * along, p.z / distance)
  const steep = gradient.length()
  return gradient.divideScalar(steep), (distance - reach * WIDTH) / steep
}
const nautilus = figure(
  [3, 3, 1.2],
  carve(0.1, blend(0.12, weld(0.12, weld(0.12, whorl(0), whorl(1)), whorl(2)), egg(v(0, 0, 0), v(0.45, 0.45, 0.3))),
    ball(v(Math.cos(LIP) * 1.85 - 0.55, Math.sin(LIP) * 1.85 + 0.75, 0), 0.58)),
  [0, -1.5, 1], [-1.27, 0.42, 0.33], [[0, 0.42, 0.27], [1.34, 1.61, -0.39], [1, -1.4, -1]], [0.15, -0.4],
)

/** Bonsái: un tronco en curva y tres copas aplastadas. */
const bonsai = figure(
  [3.1, 3.1, 1.9],
  blend(0.2,
    horn(through3([-1, -2.1, 0], [0.25, -1.4, 0], [0.55, -0.1, 0], [-0.7, 0.9, 0], [-0.9, 1.9, 0]), sizes(0.7, 0.6, 0.52, 0.5, 0.5)),
    egg(v(-0.9, -2.2, 0), v(1.5, 0.42, 1.2)),
    bar([0.5, -0.4, 0], [1.9, 0.35, 0], 0.44),
    egg(v(-0.9, 2, 0), v(1.7, 0.62, 1.4)), egg(v(1.95, 0.55, 0), v(1.05, 0.55, 1)),
  ),
  [-1.3, -1.7, 0.9], [-0.62, 2.1, -1.37], [[0.2, -0.52, -0.53], [-0.53, 0.52, -0.49], [-0.9, -2.6, -0.4]], [0.15, -0.3],
)

// Lima: criaturas.

/** Ballena: se entra por la boca y se sale por el lomo. */
const whale = figure(
  [3.4, 2.3, 2],
  blend(0.12,
    carve(0.14,
      blend(0.2, egg(v(-0.85, -0.2, 0), v(2.05, 1.4, 1.45)), horn(through3([-0.3, -0.3, 0], [1.2, -0.1, 0], [2.1, 0.5, 0], [2.4, 1.3, 0]), sizes(1.2, 0.85, 0.5, 0.42))),
      tube(through3([-3.4, -0.6, 0], [-2, -0.45, 0], [-0.9, 0.2, 0], [-0.75, 1.6, 0]), 0.52, 0, 1, false)),
    ...both((side) => egg(v(2.6, 1.55, side * 0.8), v(0.62, 0.36, 1))),
    ...both((side) => egg(v(-0.2, -1, side * 1.25), v(0.6, 0.36, 0.7))),
  ),
  [0.4, 1.1, 0.4], [1.27, 0.31, -0.81], [[-1.68, -0.31, 0.52], [0.63, -0.73, -1.11], [-0.84, -1.66, 0.11]], [0.25, 0.55],
)

const octopus = figure(
  [3.9, 2.6, 3.9],
  blend(0.17, egg(v(0, 1.05, 0), v(1.3, 1.35, 1.3)), egg(v(0, -0.55, 0), v(2, 0.6, 2)),
    place(v(0, 0, 0), wheel(8, 0.3, tube(through3([0.5, 0, 0.1], [1.4, 0, -0.35], [2.1, 0, -1.15], [2.85, 0, -1.4], [3.35, 0, -0.75]), 0.38, 0, 1, false, 32)), UPRIGHT)),
  [0.24, 1.2, 1.27], [1.34, 0.23, -0.09], [[2.13, -0.84, 0.44], [-1, -1.2, 1.54], [0, -1.4, 0]], [0.35, -0.2],
)

const turtle = figure(
  [3.1, 1.8, 2.3],
  blend(0.12,
    carve(0.12, egg(v(0, -0.15, 0), v(1.95, 1.45, 1.65)), place(v(0, -1.65, 0), block(v(5, 1.1, 5), 0.2))),
    ...both((side) => bar([1, -0.35, side * 1], [1.55, -0.95, side * 1.5], 0.46)), ...both((side) => bar([-1, -0.35, side * 1], [-1.5, -0.95, side * 1.45], 0.46)),
    bar([1.6, -0.1, 0], [2.2, 0.35, 0], 0.46), ball(v(2.35, 0.55, 0), 0.62), limb(v(-1.7, -0.25, 0), v(-2.4, -0.4, 0), 0.42, 0.36),
  ),
  [0.8, 1, 0.8], [1.99, 0.11, 0.56], [[-1.43, 0.59, -0.74], [0.53, -0.57, 0.53], [-1.79, -0.59, -0.36]], [0.45, -0.6],
)

/** Serpiente que se muerde la cola, ondulando. */
const slither: Curve = (t, out) => {
  const angle = 0.35 + t * (TURN - 0.55)
  out.set(Math.cos(angle) * 2.2, Math.sin(angle * 4) * 0.5, Math.sin(angle) * 2.2)
}
const snake = figure(
  [3.2, 1.4, 3.2],
  blend(0.08, horn(slither, sizes(0.36, 0.46, 0.5, 0.5, 0.46), 160), egg(v(2.2, -0.05, -0.2), v(0.78, 0.5, 1))),
  [-1.2, 0.86, 1.75], [0.36, -0.03, -1.77], [[-1.73, -0.09, 0.43], [-1.13, 0.24, -1.47], [0.42, -0.04, 1.81]], [0.6, -0.5],
)

const duck = figure(
  [2.8, 2.3, 1.7],
  blend(0.12, egg(v(-0.1, -0.75, 0), v(1.75, 1.15, 1.3)), limb(v(-1.2, -0.5, 0), v(-1.95, 0.25, 0), 0.6, 0.38),
    ball(v(0.75, 1.1, 0), 0.98), egg(v(1.75, 0.95, 0), v(0.72, 0.36, 0.55)),
    ...both((side) => egg(v(-0.35, -0.6, side * 1.15), v(0.95, 0.6, 0.42)))),
  [-0.7, 0.4, 0.5], [0.75, 2.1, 0], [[2.4, 0.95, 0], [-1.88, 0.62, 0], [0.63, -0.04, 0.9]], [0.2, -0.5],
)

// Turquesa: objetos.

const teapot = figure(
  [3.4, 2.1, 1.9],
  blend(0.1, egg(v(0, -0.1, 0), v(1.65, 1.35, 1.65)), egg(v(0, 1.15, 0), v(0.95, 0.42, 0.95)), ball(v(0, 1.6, 0), 0.4),
    tube(through3([-1.2, 0.65, 0], [-2.2, 1, 0], [-2.85, 0.2, 0], [-2.2, -0.7, 0], [-1.2, -0.65, 0]), 0.37, 0, 1, false),
    horn(through3([1, -0.5, 0], [1.9, -0.2, 0], [2.3, 0.5, 0], [2.8, 1, 0]), sizes(0.65, 0.52, 0.42, 0.4))),
  [0.42, 0.5, 1.42], [0.94, 1.24, -0.21], [[-1.34, -0.81, 0.5], [1.89, 0.11, -0.47], [0.21, -1.43, -0.21]], [0.3, -0.35],
)

const chair = figure(
  [1.8, 2.7, 1.8],
  blend(0.04, box([0, -0.3, 0], [1.5, 0.38, 1.5]), ...both((side) => box([1 * side, -1.4, 1], [0.38, 1.05, 0.38])), ...both((side) => box([1 * side, -1.4, -1], [0.38, 1.05, 0.38])),
    carve(0.08, box([0, 1.1, -0.98], [1.36, 1.4, 0.38]), box([0, 1.15, -0.98], [0.66, 0.6, 3], 0.35))),
  [0.4, 0.1, 0.5], [-0.1, 2.2, -0.6], [[0.62, -1.16, 0.95], [-0.31, 0.54, -1.16], [-0.32, -0.68, -0.32]], [0.3, -0.5],
)

const key = figure(
  [1.8, 3.3, 0.7],
  blend(0.06, place(v(0, 1.75, 0), ring(Z, 0.95, 0.42, 0.45, 0.25)), box([0, -0.95, 0], [0.42, 2, 0.45]),
    box([0.7, -1.05, 0], [0.75, 0.36, 0.4]), box([0.7, -2.47, 0], [0.75, 0.36, 0.4])),
  [0, 0.2, 0.6], [0, -2, -0.6], [[-0.53, 2.42, 0.45], [1.16, -1.3, -0.35], [-0.73, 1.58, -0.45]], [0.15, -0.45],
)

const gear = figure(
  [2.8, 2.8, 0.8],
  carve(0.08, weld(0.25, ring(Z, 0, 1.85, 0.55, 0.25), wheel(8, 0.1, box([1.7, 0, 0], [0.9, 0.42, 0.55]))), rod(Z, 0.8)),
  [0.21, -1.26, 0.55], [-0.44, 1.71, -0.5], [[2.6, -0.21, -0.1], [-1.05, 1.26, 0.55], [0.46, 0.69, 0.46]], [0.25, -0.5],
)

const anchor = figure(
  [2.9, 3.6, 0.9],
  blend(0.1, bar([0, -2, 0], [0, 1.45, 0], 0.42), place(v(0, 2.25, 0), tube((t, out) => out.set(Math.cos(t) * 0.78, Math.sin(t) * 0.78, 0), 0.37, 0, TURN, true)),
    bar([-1, 1.05, 0], [1, 1.05, 0], 0.4),
    tube((t, out) => out.set(Math.sin(t) * 2, -Math.cos(t) * 2, 0), 0.44, -1.25, 1.25, false),
    ...both((side) => limb(v(side * 1.8, -0.8, 0), v(side * 2.1, -0.15, 0), 0.45, 0.42))),
  [0.89, -1.4, 0.27], [-0.32, 3.31, -0.17], [[1.61, -0.21, 0.21], [-0.42, 0.21, 0], [-0.11, -1.05, -0.41]], [0.15, -0.45],
)

// Naranja: construcciones.

const PHI = (1 + Math.sqrt(5)) / 2
const pentagons = [v(0, 1, PHI), v(0, 1, -PHI), v(1, PHI, 0), v(-1, PHI, 0), v(PHI, 0, 1), v(-PHI, 0, 1)].map((axis) => axis.normalize())
/** Dodecaedro hueco: doce caras planas, todas con su ventana redonda menos la de la bandera y su opuesta. */
const dodecahedron = figure(
  [2.6, 2.6, 2.6],
  carve(0.08, common(0.05, ...pentagons.map((axis) => slab(v(0, 0, 0), axis, 2.1))), ball(v(0, 0, 0), 1.6), ...pentagons.filter((_, i) => i !== 2).map((axis) => rod(axis, 0.86))),
  [0.68, 0.42, 1.69], [0, 2.16, 1.13], [[-1.05, 0.68, 1.3], [1.41, -1.05, 0.58], [-0.42, -1.43, 0.84]], [0.2, -0.25],
)

/** Rosca de sección cuadrada que gira sobre sí misma: siguiendo una cara se acaba pasando por las cuatro. */
const twist = figure(
  [3, 1.2, 3],
  measured((p) => {
    const angle = Math.atan2(p.z, p.x) * 0.75
    const [across, height] = [Math.hypot(p.x, p.z) - 1.95, p.y]
    const a = Math.abs(across * Math.cos(angle) + height * Math.sin(angle)) - 0.45
    const b = Math.abs(height * Math.cos(angle) - across * Math.sin(angle)) - 0.45
    return Math.hypot(Math.max(0, a), Math.max(0, b)) + Math.min(0, Math.max(a, b)) - 0.27
  }),
  [0, 1, 1.9], [-1.9, 1, 0], [[1.24, -0.53, 0], [-0.01, -0.86, -1.67], [-1.1, -0.09, 0.21]], [0.7, -0.3],
)

const castle = figure(
  [2.8, 2.5, 2.8],
  blend(0.04,
    carve(0.08, box([0, -1.15, 0], [1.75, 1.05, 1.75]), box([0, 0.55, 0], [1.1, 1.8, 1.1], 0.35), place(v(0, -1.05, 0), through(limb(v(0, -0.2, 0), v(0, 0.05, 0), 0.45, 0.45)))),
    // Torres cuadradas: dos ranuras en cruz dejan una almena en cada esquina.
    everyCornerFlat(carve(0.06, box([1.7, -0.4, 1.7], [0.92, 1.8, 0.92], 0.18), box([1.7, 1.55, 1.7], [0.42, 0.55, 3], 0.12), box([1.7, 1.55, 1.7], [3, 0.55, 0.42], 0.12)))),
  [0, 0, 1.5], [-1.26, 0.98, -1.47], [[1.26, 0.98, 1.47], [1.11, -0.31, 0], [0, 0, -1.5]], [0.5, -0.4],
)

/** Esponja de Menger: un hueco en el centro de cada cara y ocho más pequeños alrededor, que no llegan a atravesarla. */
const DENT = 1.93
const sponge = figure(
  [3.1, 3.1, 3.1],
  carve(0.06, block(v(2.9, 2.9, 2.9), 0.35),
    ...[v(Infinity, 0.97, 0.97), v(0.97, Infinity, 0.97), v(0.97, 0.97, Infinity)].map((hole) => block(hole, 0.3)),
    everyCorner(either(...([[0, DENT], [DENT, 0], [DENT, DENT]] as const).flatMap(([a, b]) => [
      box([3, a, b], [0.46, 0.42, 0.42], 0.2), box([a, 3, b], [0.42, 0.46, 0.42], 0.2), box([a, b, 3], [0.42, 0.42, 0.46], 0.2)])))),
  [1.15, 0.94, 2.9], [0.96, -0.74, 2.62], [[2.77, 0.1, 1.5], [0, -1, 1.9], [0.93, -0.93, 0.93]], [0.5, -0.6],
)

/** Torre inclinada: tres pisos cada vez más estrechos, con hornacinas alrededor, terrazas y un pozo arriba. */
const LEAN = new Quaternion().setFromAxisAngle(Z, -0.2)
const storeys = ([[-1.6, 2.3, 8], [0, 1.85, 7], [1.6, 1.4, 5]] as const).map(([y, radius, count]) => place(v(0, y, 0), carve(0.08,
  rounded(0.2, rod(Y, radius), slab(v(0, 0, 0), Y, 0.85)),
  place(v(0, 0, 0), wheel(count, 0.1, bar([radius + 0.25, 0, -0.2], [radius + 0.25, 0, 0.1], 0.38)), UPRIGHT))))
const tower = figure(
  [3.1, 3.1, 2.6],
  place(v(0, 0, 0), carve(0.08, blend(0.05, ...storeys), rounded(0.2, rod(Y, 0.86), slab(v(0, 2.7, 0), Y, 0.9))), LEAN),
  [0.2, -0.75, 1.9], [0.5, 1.8, 0], [[1.7, 2.2, 0], [0.46, 0.65, 1.8], [0.23, -2, 2.21]], [0.35, -0.2],
)

// Índigo: cosmos.

const WAVE = TURN / 4.1
/** Giroide: una sola pared curva que separa dos laberintos, recortada en una bola. */
const gyroid = figure(
  [3.1, 3.1, 3.1],
  rounded(0.27, ball(v(0, 0, 0), 3), (p, gradient) => {
    const [x, y, z] = [p.x * WAVE, p.y * WAVE, p.z * WAVE]
    const [sx, cx, sy, cy, sz, cz] = [Math.sin(x), Math.cos(x), Math.sin(y), Math.cos(y), Math.sin(z), Math.cos(z)]
    const height = sx * cy + sy * cz + sz * cx
    gradient.set(cx * cy - sz * sx, cy * cz - sx * sy, cz * cx - sy * sz).multiplyScalar((height < 0 ? -1 : 1) / 1.5)
    return (Math.abs(height) - 0.72) / (1.5 * WAVE)
  }),
  [-1.56, 1.33, 2], [-0.12, -1.59, 0.72], [[-2.44, 0.52, 0.27], [0.96, -0.26, 0.53], [-0.44, 0.61, 0.37]], [0.3, -0.4],
)

/** Anillos borromeos: ninguno está enlazado con otro, pero los tres juntos no se sueltan. Se tocan para poder pasar. */
const hoop = (long: Vector3, short: Vector3) =>
  tube((t, out) => out.copy(long).multiplyScalar(Math.cos(t) * 2.45).addScaledVector(short, Math.sin(t) * 1.72), 0.42, 0, TURN, true)
const borromean = figure(
  [3, 3, 3],
  blend(0.15, hoop(X, Y), hoop(Y, Z), hoop(Z, X)),
  [0, 0.4, 2.8], [0, 2.9, 0], [[-0.63, 1.68, 0.43], [1.51, -0.38, 0], [0.84, 1.18, 0]], [0.4, -0.5],
)

/** Platillo volante: cúpula con ventanas redondas, un ala ancha y tres patas de aterrizaje. */
const saucer = figure(
  [3.1, 2.6, 3.1],
  blend(0.1,
    carve(0.08, blend(0.12, lathe(limb(v(0, -0.1, 0), v(2.45, -0.1, 0), 0.85, 0.4)), egg(v(0, 0.5, 0), v(1.55, 1.45, 1.55))),
      place(v(0, 1.1, 0), wheel(6, 0.1, ball(v(1.62, 0, 0), 0.46)), UPRIGHT)),
    ...[0, 1, 2].map((leg) => {
      const [cos, sin] = [Math.cos((leg / 3 + 0.25) * TURN), Math.sin((leg / 3 + 0.25) * TURN)]
      return rounded(0.16, limb(v(cos * 1.1, -0.5, sin * 1.1), v(cos * 1.8, -2, sin * 1.8), 0.42, 0.6), slab(v(0, 0, 0), Y, 1.95))
    })),
  [0.4, 0.4, 2.1], [1.22, 0.89, 0.11], [[2.46, 0.3, -0.11], [1.29, -0.74, 0.1], [0.5, -1.26, 1.36]], [0.3, -0.3],
)

/** Galaxia: un núcleo y dos brazos que se abren en espiral. */
const swirl = (side: number) => horn((t, out) => {
  const [angle, reach] = [t * 2.9, 0.6 + t * 2.5]
  out.set(side * Math.cos(angle) * reach, side * Math.sin(angle) * reach, 0)
}, sizes(0.6, 0.55, 0.5, 0.42), 96)
const galaxy = figure(
  [3.7, 2.4, 3.7],
  place(v(0, 0, 0), blend(0.35, egg(v(0, 0, 0), v(1, 1, 0.8)), ...both(swirl)), new Quaternion().setFromUnitVectors(Z, v(0.15, 1, 0.3).normalize())),
  [0.5, 0.8, 0.6], [-0.53, -0.48, -0.8], [[1.16, -0.21, 1.78], [-0.11, 0.03, -2], [1.48, 0.13, -0.85]], [0.6, -0.2],
)

/** Pezuña de tres dedos: media esfera con tres surcos, uno hacia dentro. */
const hoof = carve(0.06, ball(v(2, -1.9, 2), 0.72), slab(v(0, -3.1, 0), Y, 1.1),
  ...[-1, 1, 3].map((third) => {
    const [x, z] = [Math.cos(TURN / 8 + (third * TURN) / 6), Math.sin(TURN / 8 + (third * TURN) / 6)]
    return bar([2 + x * 0.8, -2.05, 2 + z * 0.8], [2 + x * 0.45, -1.25, 2 + z * 0.45], 0.08)
  }))
/** El propio robot, enorme, de pie sobre sus cuatro patas. */
const giant = figure(
  [3, 3.2, 3],
  blend(0.08,
    // El cristal va hundido y es más ancho abajo, con los dos ojos en relieve; detrás, la ranura de carga.
    carve(0.05, egg(v(0, 0.35, 0), v(1.75, 1.6, 1.75)),
      blend(0.12, egg(v(0, 0.55, 1.75), v(1.42, 0.62, 0.62)), egg(v(0, 1, 1.6), v(1.1, 0.62, 0.62))),
      bar([-0.32, 1.1, -1.55], [0.32, 1.1, -1.55], 0.17)),
    ...both((side) => bar([side * 0.48, 0.6, 1.2], [side * 0.48, 1.05, 1.02], 0.21)),
    // Muslo y espinilla se ensanchan al llegar a la rodilla.
    everyCornerFlat(blend(0.1,
      horn(through3([0.9, -0.1, 0.9], [1.6, 0.35, 1.6], [2, -0.4, 2], [2, -1.6, 2]), sizes(0.34, 0.42, 0.47, 0.44, 0.38, 0.32), 32), hoof))),
  [0.8, 1.8, 0.7], [-0.28, 1.78, -0.73], [[0.85, -1, 0.42], [-0.85, 0.85, -1.43], [-0.21, -1.23, -0.21]], [0.2, -0.3],
)

/** Como `everyCorner`, pero solo en planta: arriba y abajo son distintos. */
function everyCornerFlat(field: Field): Field {
  const folded = new Vector3()
  return (p, gradient) => {
    const distance = field(folded.set(Math.abs(p.x), p.y, Math.abs(p.z)), gradient)
    if (p.x < 0) gradient.x *= -1
    if (p.z < 0) gradient.z *= -1
    return distance
  }
}

/** Figuras de los niveles 26 a 50. */
export const figures26to50 = [
  mushroom, flower, grapes, nautilus, bonsai,
  whale, octopus, turtle, snake, duck,
  teapot, chair, key, gear, anchor,
  dodecahedron, twist, castle, sponge, tower,
  gyroid, borromean, saucer, galaxy, giant,
]
