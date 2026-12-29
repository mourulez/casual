import { Vector3 } from 'three'
import type { Surface, SurfacePoint } from './surface.ts'

/**
 * Volumen descrito por su distancia con signo a un punto (negativa por dentro). Deja en `gradient` hacia dónde
 * crece. Puede ser aproximada lejos de la superficie, pero su signo tiene que ser exacto.
 */
export type Field = (p: Vector3, gradient: Vector3) => number

/** Forma libre a partir de un volumen: sirve para fundir piezas sencillas en una figura continua. */
export class Sculpture implements Surface {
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

/** Une volúmenes con un rincón en curva; `softness` es lo suave que queda. */
export function blend(softness: number, ...fields: Field[]): Field {
  const values = new Float64Array(fields.length)
  const gradients = fields.map(() => new Vector3())
  return (p, gradient) => {
    let least = Infinity
    for (let i = 0; i < fields.length; i++) {
      values[i] = fields[i](p, gradients[i])
      if (values[i] < least) least = values[i]
    }
    let sum = 0
    gradient.set(0, 0, 0)
    for (let i = 0; i < fields.length; i++) {
      const weight = Math.exp((least - values[i]) / softness)
      sum += weight
      gradient.addScaledVector(gradients[i], weight)
    }
    gradient.divideScalar(sum)
    return least - softness * Math.log(sum)
  }
}

/** Lo de fuera pasa a ser lo de dentro. */
export function invert(field: Field): Field {
  return (p, gradient) => {
    const distance = -field(p, gradient)
    gradient.negate()
    return distance
  }
}

/** Quita a un volumen lo que ocupan otros, con los bordes redondeados. */
export function carve(softness: number, body: Field, ...holes: Field[]): Field {
  return invert(blend(softness, invert(body), ...holes))
}

export function ball(center: Vector3, radius: number): Field {
  return (p, gradient) => away(gradient.copy(p).sub(center)) - radius
}

/** Cilindro sin fin que pasa por el origen. */
export function rod(axis: Vector3, radius: number): Field {
  return (p, gradient) => away(gradient.copy(p).addScaledVector(axis, -p.dot(axis))) - radius
}

/** Cáscara esférica centrada en el origen. */
export function shell(radius: number, halfThickness: number): Field {
  return (p, gradient) => {
    const offset = away(gradient.copy(p)) - radius
    if (offset < 0) gradient.negate()
    return Math.abs(offset) - halfThickness
  }
}

/** Dos bolas y el cono que las une. */
export function limb(from: Vector3, to: Vector3, start: number, end: number): Field {
  const axis = to.clone().sub(from)
  const length = axis.length()
  axis.divideScalar(length)
  const sin = (start - end) / length
  const tan = sin / Math.sqrt(1 - sin ** 2)
  return (p, gradient) => {
    gradient.copy(p).sub(from)
    const along = gradient.dot(axis)
    const across = Math.sqrt(Math.max(0, gradient.lengthSq() - along ** 2))
    const s = Math.max(0, Math.min(length, along - across * tan))
    return away(gradient.addScaledVector(axis, -s)) - (start - s * sin)
  }
}

/** Curva paramétrica: escribe en `out` el punto que corresponde a `t`. */
export type Curve = (t: number, out: Vector3) => void

/** Tubo alrededor de una curva entre los parámetros `from` y `to`. Si no es cerrada, acaba en media bola. */
export function tube(curve: Curve, radius: number, from: number, to: number, closed: boolean): Field {
  const COUNT = 64
  const step = (to - from) / COUNT
  const at = (i: number) => {
    const point = new Vector3()
    curve(from + i * step, point)
    return point
  }
  // Cada toque consulta el tubo miles de veces: la curva se guarda como tramos cúbicos, a + b·s + c·s² + d·s³.
  const pieces = new Float64Array(COUNT * 12)
  for (let i = 0; i < COUNT; i++) {
    const slope = (k: number) => at(k + 1e-3).sub(at(k - 1e-3)).divideScalar(2e-3)
    const [start, end, leave, arrive] = [at(i), at(i + 1), slope(i), slope(i + 1)]
    const jump = end.sub(start)
    start.toArray(pieces, i * 12)
    leave.toArray(pieces, i * 12 + 3)
    jump.clone().multiplyScalar(3).addScaledVector(leave, -2).sub(arrive).toArray(pieces, i * 12 + 6)
    jump.multiplyScalar(-2).add(leave).add(arrive).toArray(pieces, i * 12 + 9)
  }
  return (p, gradient) => {
    let t = 0
    let least = Infinity
    const { x, y, z } = p
    for (let i = 0; i < COUNT; i++) {
      const dx = pieces[i * 12] - x
      const dy = pieces[i * 12 + 1] - y
      const dz = pieces[i * 12 + 2] - z
      const distance = dx * dx + dy * dy + dz * dz
      if (distance >= least) continue
      least = distance
      t = i
    }
    // Afina el punto más cercano de la curva con el método de Newton.
    for (let turn = 0; turn < 12; turn++) {
      const i = Math.min(COUNT - 1, Math.floor(t))
      const s = t - i
      let along = 0
      let speed = 0
      let bend = 0
      for (let axis = 0; axis < 3; axis++) {
        const k = i * 12 + axis
        const b = pieces[k + 3]
        const c = pieces[k + 6]
        const d = pieces[k + 9]
        const gap = (axis === 0 ? x : axis === 1 ? y : z) - (pieces[k] + (b + (c + d * s) * s) * s)
        const pace = b + (2 * c + 3 * d * s) * s
        if (axis === 0) gradient.x = gap
        else if (axis === 1) gradient.y = gap
        else gradient.z = gap
        along += gap * pace
        speed += pace * pace
        bend += gap * (2 * c + 6 * d * s)
      }
      const last = t
      t += Math.max(-1, Math.min(1, along / Math.max(speed - bend, speed * 0.2)))
      t = closed ? (t + COUNT) % COUNT : Math.max(0, Math.min(COUNT, t))
      if (Math.abs(t - last) < 1e-9) break
    }
    return away(gradient) - radius
  }
}

/** Las doce aristas de un cubo de medio lado `half`, como barras redondas que se funden en las esquinas. */
export function cubeFrame(half: number, radius: number, softness: number): Field {
  // Basta con mirar las tres barras de una esquina: las demás son su reflejo.
  const corner = new Vector3(half, half, half)
  const bars = blend(softness, ...(['x', 'y', 'z'] as const).map((axis) =>
    limb(corner, corner.clone().setComponent('xyz'.indexOf(axis), -half), radius, radius)))
  const folded = new Vector3()
  return (p, gradient) => {
    const distance = bars(folded.set(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)), gradient)
    if (p.x < 0) gradient.x *= -1
    if (p.y < 0) gradient.y *= -1
    if (p.z < 0) gradient.z *= -1
    return distance
  }
}

/** Giroide: un laberinto de pasadizos curvos sin principio ni fin. `shift` mueve el dibujo y `bias` engorda la parte maciza. */
export function gyroid(period: number, shift: Vector3, bias: number): Field {
  const k = (Math.PI * 2) / period
  // La pendiente media junto a la superficie, para que se parezca a una distancia.
  const scale = 1 / (1.4 * k)
  return (p, gradient) => {
    const [x, y, z] = [(p.x + shift.x) * k, (p.y + shift.y) * k, (p.z + shift.z) * k]
    const [sx, sy, sz] = [Math.sin(x), Math.sin(y), Math.sin(z)]
    const [cx, cy, cz] = [Math.cos(x), Math.cos(y), Math.cos(z)]
    gradient.set(cx * cy - sz * sx, cy * cz - sx * sy, cz * cx - sy * sz).multiplyScalar(k * scale)
    return (sx * cy + sy * cz + sz * cx) * scale - bias
  }
}

/** Deja unitario el vector y devuelve lo que medía. */
function away(v: Vector3): number {
  const length = v.length()
  if (length < 1e-9) v.set(0, 1, 0)
  else v.divideScalar(length)
  return length
}
