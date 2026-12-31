import { Quaternion, Vector3 } from 'three'
import type { Level } from '../src/level.ts'
import { Sphere } from '../src/surface.ts'
import type { Surface, SurfacePoint } from '../src/surface.ts'

// Sitios con paredes y techos para probar el control del robot: en el juego aún no hay ninguno.

/**
 * Volumen descrito por su distancia con signo a un punto (negativa por dentro). Deja en `gradient` hacia dónde
 * crece. Puede ser aproximada lejos de la superficie, pero su signo tiene que ser exacto.
 */
type Field = (p: Vector3, gradient: Vector3) => number

/** Forma libre a partir de un volumen: sirve para fundir piezas sencillas en una figura continua. */
class Sculpture implements Surface {
  readonly half: Vector3
  private readonly field: Field

  /** El volumen debe caber en la caja de medio lado `half`, centrada en el origen. */
  constructor(half: Vector3, field: Field) {
    this.half = half
    this.field = field
  }

  distance(p: Vector3): number {
    return this.field(p, new Vector3())
  }

  project(p: Vector3): SurfacePoint {
    const point = p.clone()
    const normal = new Vector3()
    // Baja por el gradiente hasta la superficie. De cerca bastan dos o tres pasos.
    for (let i = 0; i < 30; i++) {
      const distance = this.field(point, normal)
      if (Math.abs(distance) < 1e-7) break
      const slope = normal.lengthSq()
      if (slope < 1e-6) point.x += 1e-3
      else point.addScaledVector(normal, Math.max(-0.5, Math.min(0.5, -distance / slope)))
    }
    return { point, normal: normal.normalize() }
  }
}

/** Une volúmenes sin tocar nada: para piezas separadas o que ya coinciden donde se tocan. */
function either(...fields: Field[]): Field {
  const other = new Vector3()
  return (p, gradient) => {
    let least = fields[0](p, gradient)
    for (let i = 1; i < fields.length; i++) {
      const distance = fields[i](p, other)
      if (distance >= least) continue
      least = distance
      gradient.copy(other)
    }
    return least
  }
}

/** Lo de fuera pasa a ser lo de dentro. */
function invert(field: Field): Field {
  return (p, gradient) => {
    const distance = -field(p, gradient)
    gradient.negate()
    return distance
  }
}

/** Lo que tienen en común dos volúmenes, con el canto en media caña de radio `edge`. */
function rounded(edge: number, one: Field, two: Field): Field {
  const other = new Vector3()
  return (p, gradient) => {
    const a = one(p, gradient) + edge
    const b = two(p, other) + edge
    if (a <= 0 && b <= 0) {
      if (b > a) gradient.copy(other)
      return Math.max(a, b) - edge
    }
    const distance = Math.hypot(Math.max(0, a), Math.max(0, b))
    gradient.multiplyScalar(Math.max(0, a) / distance).addScaledVector(other, Math.max(0, b) / distance)
    return distance - edge
  }
}

/** Bloque de cantos redondeados centrado en el origen. Con un lado infinito es una barra sin fin. */
function block(half: Vector3, radius: number): Field {
  return (p, gradient) => {
    const x = Math.abs(p.x) - half.x + radius
    const y = Math.abs(p.y) - half.y + radius
    const z = Math.abs(p.z) - half.z + radius
    const inside = Math.max(x, y, z)
    let distance = inside
    if (inside > 0) distance = away(gradient.set(Math.max(0, x), Math.max(0, y), Math.max(0, z)))
    else gradient.set(Number(x === inside), Number(x !== inside && y === inside), Number(x !== inside && y !== inside))
    if (p.x < 0) gradient.x *= -1
    if (p.y < 0) gradient.y *= -1
    if (p.z < 0) gradient.z *= -1
    return distance - radius
  }
}

/** Lleva un volumen a otro sitio y, si se quiere, lo gira. */
function place(center: Vector3, field: Field, turn?: Quaternion): Field {
  const own = new Vector3()
  const back = turn?.clone().invert()
  return (p, gradient) => {
    own.copy(p).sub(center)
    if (back) own.applyQuaternion(back)
    const distance = field(own, gradient)
    if (turn) gradient.applyQuaternion(turn)
    return distance
  }
}

/** Une volúmenes con los rincones en media caña de radio `edge`, sin engordar nada más. */
const joined = (edge: number, ...fields: Field[]) => fields.reduce((all, field) => invert(rounded(edge, invert(all), invert(field))))

/** Deja unitario el vector y devuelve lo que medía. */
function away(v: Vector3): number {
  const length = v.length()
  if (length < 1e-9) v.set(0, 1, 0)
  else v.divideScalar(length)
  return length
}

/** Un suelo llano sin fin, a cierta altura: la gravedad tira siempre hacia abajo. */
class Floor implements Surface {
  readonly half = new Vector3()
  private readonly top: number

  constructor(top: number) {
    this.top = top
  }

  project(p: Vector3): SurfacePoint {
    return { point: new Vector3(p.x, this.top, p.z), normal: new Vector3(0, 1, 0) }
  }
}

const Y = new Vector3(0, 1, 0)
const AWAY = new Vector3(0, 99, 0)

/** Un suelo con una pared inclinada: 0 grados es a plomo, más se echa hacia atrás y menos se echa encima. Mira hacia +x. */
export function room(tilt: number): Level {
  const ground: Field = (p, gradient) => {
    gradient.copy(Y)
    return p.y
  }
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (tilt * Math.PI) / 180)
  const wall = place(new Vector3(0, 1.6, 0).add(new Vector3(-1, 0, 0).applyQuaternion(turn)), block(new Vector3(1, 4, 4), 0.1), turn)
  return { surface: new Sculpture(new Vector3(8, 8, 8), either(ground, wall)), core: new Floor(0), start: new Vector3(3, 0, 0), goal: AWAY, stars: [] }
}

/** Una C de lado sobre un suelo, con los rincones en curva: por la pared de dentro se sube hasta el techo. */
const GROUND = -1.5
const ROOM = { wall: -1.3, height: 2.35, corner: 0.55 }
const hook = rounded(
  0.36,
  place(new Vector3(-0.25, -0.1, 0), block(new Vector3(1.75, 1.8, 1.15), 0.36)),
  invert(place(new Vector3(ROOM.wall + 3, GROUND + ROOM.height - 2, 0), block(new Vector3(3, 2, 9), ROOM.corner))),
)
const cave = new Sculpture(new Vector3(3, 2.5, 1.9), joined(ROOM.corner, hook, place(new Vector3(0, GROUND - 0.35, 0), block(new Vector3(2.8, 0.35, 1.7), 0.3))))
export const ceiling = GROUND + ROOM.height
export const hollow: Level = {
  surface: cave,
  core: new Floor(GROUND),
  start: cave.project(new Vector3(1.1, GROUND, 0.3)).point,
  goal: AWAY,
  stars: [cave.project(new Vector3(0.3, ceiling, 0.1)).point],
}

/** Un planeta con una C y una caja sin un lado, hechas de bloques de rincones rectos: por eso lleva `path`. */
const WORLD = 3
const planet = new Sphere(WORLD)
const solid: Field = (p, gradient) => {
  const { normal } = planet.project(p)
  gradient.copy(normal)
  return planet.distance(p)
}
/** Donde el techo se apoya en las paredes, lo que mide de grueso y lo hondo que se clavan ellas, desde el centro. */
const [EAVES, SLAB, BURIED] = [4.75, 0.9, 1.7]
const boxTurn = new Quaternion().setFromUnitVectors(Y, new Vector3(0.3, -0.55, 0.8).normalize())
  .multiply(new Quaternion().setFromAxisAngle(Y, Math.PI))
const built = (edge: number) => {
  const wall = (x: number, z: number, halfX: number, halfZ: number, turn = new Quaternion()) =>
    place(new Vector3(x, (EAVES + BURIED) / 2, z).applyQuaternion(turn), block(new Vector3(halfX, (EAVES - BURIED) / 2, halfZ), edge), turn)
  const roof = (x: number, z: number, halfX: number, halfZ: number, turn = new Quaternion()) =>
    place(new Vector3(x, EAVES + SLAB / 2, z).applyQuaternion(turn), block(new Vector3(halfX, SLAB / 2, halfZ), edge), turn)
  return [
    wall(-1.2, 0, 0.3, 1.05), roof(-0.05, 0, 1.6, 1.15),
    wall(-1.45, -0.05, 0.28, 1.3, boxTurn), wall(1.45, -0.05, 0.28, 1.3, boxTurn), wall(0, -1.03, 1.3, 0.24, boxTurn), roof(0, -0.05, 1.85, 1.42, boxTurn),
  ]
}
const reach = new Vector3(4, 6.1, 6.1)
const blocks = new Sculpture(reach, either(solid, ...built(0.09)))
const onBlocks = (x: number, y: number, z: number) => blocks.project(new Vector3(x, y, z)).point
export const planetoid: Level = {
  surface: blocks,
  core: planet,
  path: new Sculpture(reach, joined(0.35, solid, ...built(0.22))),
  start: onBlocks(2.75, 1.2, 0),
  goal: AWAY,
  stars: [onBlocks(0.4, EAVES, 0), blocks.project(new Vector3(0, EAVES, 0.3).applyQuaternion(boxTurn)).point, onBlocks(-2.4, -0.6, -2)],
}
/** Hacia la pared del fondo de cada construcción. */
export const backs = [new Vector3(-1, 0, 0), new Vector3(0, 0, -1).applyQuaternion(boxTurn)]
