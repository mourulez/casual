import { Vector2, Vector3 } from 'three'
import type { Quaternion } from 'three'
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

/** Une volúmenes sin tocar nada: para piezas separadas o que ya coinciden donde se tocan. */
export function either(...fields: Field[]): Field {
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

/** Une dos volúmenes que siguen uno en el otro: solo suaviza donde forman rincón, sin engordar donde ya coinciden. */
export function weld(softness: number, one: Field, two: Field): Field {
  const other = new Vector3()
  return (p, gradient) => {
    const a = one(p, gradient)
    const b = two(p, other)
    // Las direcciones coinciden donde uno sigue al otro y se separan en los rincones.
    const k = Math.max(1e-6, (softness * (1 - gradient.dot(other))) / 2)
    const weight = 1 / (1 + Math.exp(Math.max(-700, Math.min(700, (b - a) / k))))
    gradient.lerp(other, weight)
    return Math.min(a, b) - k * Math.log1p(Math.exp(-Math.abs(a - b) / k))
  }
}

/** Para `either`: un volumen que solo se mira cerca de un punto. Más allá tiene que coincidir con otro, que es el que cuenta. */
export function around(center: Vector3, reach: number, field: Field): Field {
  return (p, gradient) => (p.distanceToSquared(center) < reach ** 2 ? field(p, gradient) : Infinity)
}

/** Repite en los ocho rincones lo que hay donde x, y, z son positivas. */
export function everyCorner(field: Field): Field {
  const folded = new Vector3()
  return (p, gradient) => {
    const distance = field(folded.set(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)), gradient)
    if (p.x < 0) gradient.x *= -1
    if (p.y < 0) gradient.y *= -1
    if (p.z < 0) gradient.z *= -1
    return distance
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

/** Lo que tienen en común varios volúmenes, con los cantos redondeados. */
export function common(softness: number, ...fields: Field[]): Field {
  return invert(blend(softness, ...fields.map(invert)))
}

/** Lo que tienen en común dos volúmenes, con el canto en media caña de radio `edge`. */
export function rounded(edge: number, one: Field, two: Field): Field {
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

export function ball(center: Vector3, radius: number): Field {
  return (p, gradient) => away(gradient.copy(p).sub(center)) - radius
}

/** Cilindro sin fin que pasa por el origen. */
export function rod(axis: Vector3, radius: number): Field {
  return (p, gradient) => away(gradient.copy(p).addScaledVector(axis, -p.dot(axis))) - radius
}

/** Bola estirada: `radii` son sus tres radios. Su distancia es aproximada. */
export function egg(center: Vector3, radii: Vector3): Field {
  const least = Math.min(radii.x, radii.y, radii.z)
  return (p, gradient) => {
    gradient.copy(p).sub(center).divide(radii)
    const length = gradient.length()
    if (length < 1e-9) return gradient.set(0, 1, 0), -least
    gradient.divide(radii).multiplyScalar(least / length)
    return (length - 1) * least
  }
}

/** Losa sin fin de medio grosor `half`, centrada en un punto y perpendicular a `axis`. */
export function slab(center: Vector3, axis: Vector3, half: number): Field {
  const middle = center.dot(axis)
  return (p, gradient) => {
    const height = p.dot(axis) - middle
    gradient.copy(axis)
    if (height < 0) gradient.negate()
    return Math.abs(height) - half
  }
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

/** Tubo alrededor de una curva entre los parámetros `from` y `to`. Si no es cerrada, acaba en media bola. Un trozo corto se apaña con menos tramos. */
export function tube(curve: Curve, radius: number, from: number, to: number, closed: boolean, COUNT = 64): Field {
  const step = (to - from) / COUNT
  const at = (i: number) => {
    const point = new Vector3()
    curve(from + i * step, point)
    return point
  }
  // Cada toque consulta el tubo miles de veces: la curva se guarda como tramos cúbicos, a + b·s + c·s² + d·s³.
  const pieces = new Float64Array(COUNT * 12)
  for (let i = 0; i < COUNT; i++) {
    const slope = (k: number) => {
      // La curva puede no existir más allá de sus extremos.
      const [before, after] = closed ? [k - 1e-3, k + 1e-3] : [Math.max(0, k - 1e-3), Math.min(COUNT, k + 1e-3)]
      return at(after).sub(at(before)).divideScalar(after - before)
    }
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

/** Tubo que cambia de grosor: `radius` dice cuánto mide en cada punto de la curva. Acaba en media bola. */
export function horn(curve: Curve, radius: (t: number) => number, COUNT = 64): Field {
  const spots = Array.from({ length: COUNT + 1 }, (_, i) => {
    const at = new Vector3()
    curve(i / COUNT, at)
    return { at, radius: radius(i / COUNT) }
  })
  const pieces = spots.slice(1).map(({ at, radius }, i) => limb(spots[i].at, at, spots[i].radius, radius))
  const other = new Vector3()
  return (p, gradient) => {
    let best = 0
    let least = Infinity
    for (let i = 0; i <= COUNT; i++) {
      const distance = p.distanceTo(spots[i].at) - spots[i].radius
      if (distance >= least) continue
      least = distance
      best = i
    }
    // El más cercano está en uno de los dos tramos que salen de ahí.
    if (best === 0) return pieces[0](p, gradient)
    const before = pieces[best - 1](p, gradient)
    if (best === COUNT) return before
    const after = pieces[best](p, other)
    if (after < before) gradient.copy(other)
    return Math.min(before, after)
  }
}

/** Aro de sección rectangular y cantos redondeados, centrado en el origen y perpendicular a `axis`. */
export function ring(axis: Vector3, radius: number, halfWidth: number, halfThickness: number, edge: number): Field {
  const out = new Vector3()
  return (p, gradient) => {
    const height = p.dot(axis)
    const across = away(out.copy(p).addScaledVector(axis, -height)) - radius
    const u = Math.max(0, Math.abs(across) - halfWidth + edge)
    const v = Math.max(0, Math.abs(height) - halfThickness + edge)
    const inside = Math.max(Math.abs(across) - halfWidth, Math.abs(height) - halfThickness) + edge
    let [a, b] = [u, v]
    if (inside <= 0) [a, b] = Math.abs(across) - halfWidth > Math.abs(height) - halfThickness ? [1, 0] : [0, 1]
    const length = Math.hypot(a, b)
    gradient.copy(out).multiplyScalar((across < 0 ? -a : a) / length).addScaledVector(axis, (height < 0 ? -b : b) / length)
    return (inside > 0 ? length : inside) - edge
  }
}

/** Bloque de cantos redondeados centrado en el origen. Con un lado infinito es una barra sin fin. */
export function block(half: Vector3, radius: number): Field {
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

/**
 * Estrella de cinco puntas de caras planas, con el grosor en z y una punta hacia +y. `tip` y `valley` son los
 * radios de su silueta viva, que se engorda `edge` unidades para redondearla; `softness`, lo suave de los valles.
 */
export function star(tip: number, valley: number, halfThickness: number, edge: number, softness: number): Field {
  const slice = Math.PI / 5
  // Media punta: el lado que va de la punta al valle. Lo demás son giros y reflejos.
  const side = new Vector2(valley * Math.cos(slice) - tip, valley * Math.sin(slice))
  const length = side.length()
  side.divideScalar(length)
  const toSide = (x: number, y: number, out: Vector2) => {
    const along = Math.max(0, Math.min(length, (x - tip) * side.x + y * side.y))
    out.set(x - tip - side.x * along, y - side.y * along)
    const outside = (x - tip) * side.y - y * side.x > 0
    const distance = out.length()
    if (distance < 1e-9) out.set(side.y, -side.x)
    else out.divideScalar(outside ? distance : -distance)
    return outside ? distance : -distance
  }
  const own = new Vector2()
  const other = new Vector2()
  const cos = Math.cos(2 * slice)
  const sin = Math.sin(2 * slice)
  return (p, gradient) => {
    // Se gira hasta la punta más cercana, sobre el eje x, y se refleja a su mitad de arriba.
    const turn = Math.round((Math.atan2(p.y, p.x) - Math.PI / 2) / (2 * slice)) * 2 * slice + Math.PI / 2
    const [ct, st] = [Math.cos(turn), Math.sin(turn)]
    const x = p.x * ct + p.y * st
    const flip = p.y * ct - p.x * st < 0 ? -1 : 1
    const y = Math.abs(p.y * ct - p.x * st)
    // En el valle se funde con la punta de al lado, que es su reflejo.
    const near = toSide(x, y, own)
    const far = toSide(x * cos + y * sin, x * sin - y * cos, other)
    other.set(other.x * cos + other.y * sin, other.x * sin - other.y * cos)
    const weight = Math.exp((near - far) / softness)
    own.addScaledVector(other, weight).divideScalar(1 + weight)
    const outline = near - softness * Math.log(1 + weight)
    const face = Math.abs(p.z) - halfThickness + edge

    // Silueta y caras forman un núcleo de aristas vivas, que se engorda.
    const inside = Math.max(outline, face)
    let [a, b] = outline > face ? [1, 0] : [0, 1]
    let distance = inside
    if (inside > 0) {
      distance = Math.hypot(Math.max(0, outline), Math.max(0, face))
      a = Math.max(0, outline) / distance
      b = Math.max(0, face) / distance
    }
    const v = own.y * flip
    gradient.set((own.x * ct - v * st) * a, (own.x * st + v * ct) * a, p.z < 0 ? -b : b)
    return distance - edge
  }
}

/** Volumen de lado a lado con la silueta que tiene `outline` en z = 0. */
export function through(outline: Field): Field {
  const flat = new Vector3()
  return (p, gradient) => outline(flat.set(p.x, p.y, 0), gradient)
}

/** Volumen de una forma que ya existe, llevada a otro sitio: sirve para excavarla en otra. */
export function filled(surface: Surface, center = new Vector3()): Field {
  const own = new Vector3()
  return (p, gradient) => {
    const { point, normal } = surface.project(own.copy(p).sub(center))
    gradient.copy(normal)
    return own.sub(point).dot(normal)
  }
}

/** Lleva un volumen a otro sitio y, si se quiere, lo gira. */
export function place(center: Vector3, field: Field, turn?: Quaternion): Field {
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

/** Repite `count` veces alrededor del eje z lo que hay sobre el eje x, y suaviza el rincón entre cada copia y la siguiente. */
export function wheel(count: number, softness: number, field: Field): Field {
  const own = new Vector3()
  const slice = (Math.PI * 2) / count
  const copy = (turn: number): Field => (p, gradient) => {
    const angle = Math.atan2(p.y, p.x) / slice
    const near = Math.round(angle)
    const at = (turn ? near + (angle < near ? -1 : 1) : near) * slice
    const [cos, sin] = [Math.cos(at), Math.sin(at)]
    const distance = field(own.set(p.x * cos + p.y * sin, p.y * cos - p.x * sin, p.z), gradient)
    return gradient.set(gradient.x * cos - gradient.y * sin, gradient.x * sin + gradient.y * cos, gradient.z), distance
  }
  return weld(softness, copy(0), copy(1))
}

/** Volumen del que solo se sabe la distancia: hacia dónde crece se mide alrededor de cada punto. */
export function measured(distance: (p: Vector3) => number): Field {
  const near = new Vector3()
  const step = 1e-4
  return (p, gradient) => {
    for (const axis of ['x', 'y', 'z'] as const) {
      near.copy(p)[axis] += step
      const ahead = distance(near)
      near[axis] -= 2 * step
      gradient[axis] = (ahead - distance(near)) / (2 * step)
    }
    return distance(p)
  }
}

/** Pieza de torno: gira alrededor del eje y la silueta que tiene `outline` en z = 0, a la derecha del eje. */
export function lathe(outline: Field): Field {
  const flat = new Vector3()
  return (p, gradient) => {
    const reach = Math.hypot(p.x, p.z)
    const distance = outline(flat.set(reach, p.y, 0), gradient)
    const out = reach > 1e-9 ? gradient.x / reach : 0
    return gradient.set(p.x * out, gradient.y, p.z * out), distance
  }
}

/** Prisma de pie con los cantos redondeados. `corners` son las esquinas vivas (x, z) de su planta convexa, en orden de x hacia z. */
export function prism(corners: [number, number][], halfHeight: number, edge: number): Field {
  const sides = corners.map(([x, z], i) => {
    const [nextX, nextZ] = corners[(i + 1) % corners.length]
    const length = Math.hypot(nextX - x, nextZ - z)
    return { x, z, length, alongX: (nextX - x) / length, alongZ: (nextZ - z) / length }
  })
  return (p, gradient) => {
    // La planta y la altura del núcleo de aristas vivas: por dentro manda el lado más cercano; por fuera, el punto más cercano.
    let plan = -Infinity
    let least = Infinity
    let [insideX, insideZ, outsideX, outsideZ] = [0, 0, 0, 0]
    for (const { x, z, length, alongX, alongZ } of sides) {
      const [dx, dz] = [p.x - x, p.z - z]
      const distance = dx * alongZ - dz * alongX
      if (distance > plan) [plan, insideX, insideZ] = [distance, alongZ, -alongX]
      const t = Math.max(0, Math.min(length, dx * alongX + dz * alongZ))
      const [gapX, gapZ] = [dx - alongX * t, dz - alongZ * t]
      const gap = Math.hypot(gapX, gapZ)
      if (gap < least) [least, outsideX, outsideZ] = [gap, gapX, gapZ]
    }
    const height = Math.abs(p.y) - halfHeight + edge
    const up = p.y < 0 ? -1 : 1
    if (plan <= 0 && height <= 0) {
      if (plan > height) gradient.set(insideX, 0, insideZ)
      else gradient.set(0, up, 0)
      return Math.max(plan, height) - edge
    }
    gradient.set(plan > 0 ? outsideX : 0, up * Math.max(0, height), plan > 0 ? outsideZ : 0)
    return away(gradient) - edge
  }
}

/** Deja unitario el vector y devuelve lo que medía. */
function away(v: Vector3): number {
  const length = v.length()
  if (length < 1e-9) v.set(0, 1, 0)
  else v.divideScalar(length)
  return length
}
