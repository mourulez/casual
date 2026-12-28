import { Vector2, Vector3 } from 'three'

export interface SurfacePoint {
  point: Vector3
  normal: Vector3
}

/** Una forma sobre la que se puede caminar: solo necesita proyectar puntos a su superficie. */
export interface Surface {
  /** Mitad de la caja centrada en el origen que envuelve la forma. */
  readonly half: Vector3
  project(p: Vector3): SurfacePoint
}

/** Distancia con signo a una forma: negativa por dentro. */
export function signedDistance(surface: Surface, p: Vector3): number {
  const { point, normal } = surface.project(p)
  return p.clone().sub(point).dot(normal)
}

export class RoundedBox implements Surface {
  readonly half: Vector3
  readonly radius: number

  constructor(half: Vector3, radius: number) {
    this.half = half
    this.radius = radius
  }

  project(p: Vector3): SurfacePoint {
    const core = this.half.clone().subScalar(this.radius)
    const inner = p.clone().clamp(core.clone().negate(), core)
    const normal = p.clone().sub(inner)
    if (normal.lengthSq() < 1e-12) {
      // Dentro del núcleo: se sale por la cara más cercana.
      const gap = (axis: 'x' | 'y' | 'z') => core[axis] - Math.abs(p[axis])
      const axis = (['x', 'y', 'z'] as const).reduce((a, b) => (gap(b) < gap(a) ? b : a))
      const sign = p[axis] < 0 ? -1 : 1
      inner[axis] = sign * core[axis]
      normal[axis] = sign
    }
    normal.normalize()
    return { point: inner.addScaledVector(normal, this.radius), normal }
  }
}

interface Edge {
  from: Vector2
  to: Vector2
  normal: Vector2
}

interface Fillet {
  center: Vector2
  /** Del centro hacia el rincón. */
  middle: Vector2
  /** Coseno de la mitad del ángulo que abarca el arco. */
  spread: number
}

/**
 * Perfil 2D extruido a lo ancho (eje x), con las aristas redondeadas y los rincones en curva.
 * El perfil se da en sentido antihorario con coordenadas (z, y) y centrado en el origen.
 *
 * Es un núcleo de aristas vivas engordado `edge` unidades, así que la proyección es exacta.
 */
export class Extrusion implements Surface {
  readonly half: Vector3
  private readonly edge: number
  private readonly coreWidth: number
  private readonly filletRadius: number
  private readonly edges: Edge[] = []
  private readonly fillets: Fillet[] = []

  constructor(profile: Vector2[], halfWidth: number, edge: number, corner: number) {
    this.edge = edge
    this.coreWidth = halfWidth - edge
    this.filletRadius = corner + edge
    this.half = new Vector3(
      halfWidth,
      Math.max(...profile.map((p) => Math.abs(p.y))),
      Math.max(...profile.map((p) => Math.abs(p.x))),
    )
    const count = profile.length
    const normals = profile.map((p, i) => {
      const along = profile[(i + 1) % count].clone().sub(p).normalize()
      return new Vector2(along.y, -along.x)
    })
    // Cada vértice se mete hacia dentro; en los rincones, además, se recortan los lados para dejar sitio al arco.
    const corners = profile.map((p, i) => {
      const before = normals[(i + count - 1) % count]
      const after = normals[i]
      const cos = before.dot(after)
      const vertex = p.clone().addScaledVector(before.clone().add(after), -edge / (1 + cos))
      if (before.cross(after) >= 0) return { vertex, trim: 0 }
      const out = before.clone().add(after).normalize()
      const spread = Math.sqrt((1 + cos) / 2)
      this.fillets.push({
        center: vertex.clone().addScaledVector(out, this.filletRadius / spread),
        middle: out.negate(),
        spread,
      })
      return { vertex, trim: this.filletRadius * Math.sqrt((1 - cos) / (1 + cos)) }
    })
    corners.forEach(({ vertex, trim }, i) => {
      const next = corners[(i + 1) % count]
      const along = next.vertex.clone().sub(vertex)
      if (along.length() < trim + next.trim) throw new Error('El perfil no deja sitio para la curva de un rincón')
      along.normalize()
      this.edges.push({
        from: vertex.clone().addScaledVector(along, trim),
        to: next.vertex.clone().addScaledVector(along, -next.trim),
        normal: normals[i],
      })
    })
  }

  project(p: Vector3): SurfacePoint {
    const flat = new Vector2(p.z, p.y)
    const { point: near, normal: side, distance } = this.nearestOutline(flat)
    const x = Math.max(-this.coreWidth, Math.min(this.coreWidth, p.x))
    const inner = distance > 0 ? new Vector3(x, near.y, near.x) : new Vector3(x, p.y, p.z)
    const normal = p.clone().sub(inner)
    if (normal.lengthSq() < 1e-12) {
      // Dentro del núcleo: se sale por el lado más cercano.
      if (this.coreWidth - Math.abs(p.x) < -distance) {
        normal.set(p.x < 0 ? -1 : 1, 0, 0)
        inner.x = normal.x * this.coreWidth
      } else {
        normal.set(0, side.y, side.x)
        inner.set(x, near.y, near.x)
      }
    }
    normal.normalize()
    return { point: inner.addScaledVector(normal, this.edge), normal }
  }

  /** Punto más cercano del contorno del núcleo; la distancia es negativa por dentro. */
  private nearestOutline(p: Vector2): { point: Vector2; normal: Vector2; distance: number } {
    let best = Infinity
    let point = p
    let normal = p
    for (const edge of this.edges) {
      const dx = edge.to.x - edge.from.x
      const dy = edge.to.y - edge.from.y
      const length = dx * dx + dy * dy
      const t = length ? Math.max(0, Math.min(1, ((p.x - edge.from.x) * dx + (p.y - edge.from.y) * dy) / length)) : 0
      const x = edge.from.x + dx * t
      const y = edge.from.y + dy * t
      const distance = Math.hypot(p.x - x, p.y - y)
      if (distance >= best) continue
      best = distance
      point = new Vector2(x, y)
      normal = edge.normal
    }
    for (const { center, middle, spread } of this.fillets) {
      const out = p.clone().sub(center)
      const length = out.length()
      if (length < 1e-9 || out.dot(middle) < length * spread) continue
      const distance = Math.abs(length - this.filletRadius)
      if (distance >= best) continue
      best = distance
      out.divideScalar(length)
      point = center.clone().addScaledVector(out, this.filletRadius)
      normal = out.negate()
    }
    const outside = (p.x - point.x) * normal.x + (p.y - point.y) * normal.y >= 0
    return { point, normal, distance: outside ? best : -best }
  }
}

/** Escalera de peldaños iguales que sube hacia el fondo (−z). */
export function stairs(steps: number, run: number, rise: number, width: number): Extrusion {
  const z = (steps * run) / 2
  const y = (steps * rise) / 2
  const profile = [new Vector2(-z, -y), new Vector2(z, -y)]
  for (let i = 0; i < steps; i++) {
    profile.push(new Vector2(z - i * run, (i + 1) * rise - y), new Vector2(z - (i + 1) * run, (i + 1) * rise - y))
  }
  return new Extrusion(profile, width / 2, 0.3, 0.45)
}

/**
 * Cinta de Moebius gruesa: un rectángulo de cantos redondeados que da media vuelta mientras recorre
 * un aro en el plano xy. Tiene una sola cara: tras una vuelta se llega al otro lado, y tras dos, al inicio.
 */
export class Moebius implements Surface {
  readonly half: Vector3
  private readonly radius: number
  private readonly halfThickness: number
  private readonly edge: number
  private readonly coreWidth: number
  private readonly coreThickness: number

  constructor(radius: number, halfWidth: number, halfThickness: number, edge: number) {
    this.radius = radius
    this.halfThickness = halfThickness
    this.edge = edge
    this.coreWidth = halfWidth - edge
    this.coreThickness = halfThickness - edge
    const reach = Math.hypot(halfWidth, halfThickness)
    this.half = new Vector3(radius + reach, radius + reach, reach)
  }

  /** Punto de la cara: `turns` son las vueltas dadas al aro desde lo alto y `across`, el desvío hacia un lateral. */
  at(turns: number, across = 0): Vector3 {
    const { center, wide, thick } = this.section(Math.PI / 2 + turns * Math.PI * 2)
    return center.addScaledVector(wide, across).addScaledVector(thick, this.halfThickness)
  }

  /** Distancia de un punto al centro de la cinta, medida a lo ancho. */
  offCenter(p: Vector3): number {
    const { center, wide } = this.section(this.nearest(p).angle)
    return Math.abs(p.clone().sub(center).dot(wide))
  }

  project(p: Vector3): SurfacePoint {
    const { angle, u, v } = this.nearest(p)
    const { center, wide, thick } = this.section(angle)
    const inner = center.addScaledVector(wide, u).addScaledVector(thick, v)
    const normal = p.clone().sub(inner)
    if (normal.lengthSq() < 1e-12) {
      // Dentro del núcleo: se sale por el lado más cercano.
      const toSide = this.coreWidth - Math.abs(u)
      const toFace = this.coreThickness - Math.abs(v)
      const sign = (toSide < toFace ? u : v) < 0 ? -1 : 1
      normal.copy(toSide < toFace ? wide : thick).multiplyScalar(sign)
      inner.addScaledVector(normal, Math.min(toSide, toFace))
    }
    normal.normalize()
    return { point: inner.addScaledVector(normal, this.edge), normal }
  }

  /** Centro y ejes del corte de la cinta en un ángulo del aro. */
  private section(angle: number) {
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const twist = twistAt(angle)
    const ct = Math.cos(twist)
    const st = Math.sin(twist)
    return {
      center: new Vector3(cos * this.radius, sin * this.radius, 0),
      wide: new Vector3(cos * st, sin * st, ct),
      thick: new Vector3(cos * ct, sin * ct, -st),
    }
  }

  /** Punto del núcleo más cercano, como ángulo del aro y coordenadas dentro del corte. */
  private nearest(p: Vector3): { angle: number; u: number; v: number } {
    let angle = Math.atan2(p.y, p.x)
    let u = 0
    let v = 0
    // La torsión inclina las caras, así que el más cercano no está justo en el corte de `p`: se afina el ángulo.
    for (let i = 0; i < 40; i++) {
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const twist = twistAt(angle)
      const ct = Math.cos(twist)
      const st = Math.sin(twist)
      const radial = p.x * cos + p.y * sin - this.radius
      const along = p.y * cos - p.x * sin
      const wide = radial * st + p.z * ct
      const thick = radial * ct - p.z * st
      u = Math.max(-this.coreWidth, Math.min(this.coreWidth, wide))
      v = Math.max(-this.coreThickness, Math.min(this.coreThickness, thick))
      // Derivada del punto (u, v) al avanzar por el aro, en los ejes del corte.
      const da = this.radius + u * st + v * ct
      const du = v * TWIST
      const dv = -u * TWIST
      const step = (along * da + (wide - u) * du + (thick - v) * dv) / (da * da + du * du + dv * dv)
      if (Math.abs(step) < 1e-9) break
      angle += Math.max(-0.3, Math.min(0.3, step))
    }
    return { angle, u, v }
  }
}

/** Media vuelta de torsión por cada vuelta al aro. */
const TWIST = 0.5

/** En lo alto del aro la cinta queda tumbada. */
function twistAt(angle: number): number {
  return (angle - Math.PI / 2) * TWIST
}

/**
 * Gota de pie (la punta hacia +y) con un túnel redondo que atraviesa su bola de lado a lado.
 *
 * Es un núcleo de bordes vivos engordado `edge` unidades, así que las bocas quedan redondeadas y la
 * proyección es exacta: al punto más cercano de la gota, de la pared del túnel o del borde de una boca.
 */
export class TunnelDrop implements Surface {
  readonly half: Vector3
  /** Centro de la bola, por donde pasa el túnel. */
  readonly center: Vector3
  private readonly along: Vector3
  private readonly up: Vector3
  private readonly side: Vector3
  private readonly edge: number
  private readonly tunnel: number
  private readonly ball: number
  private readonly height: number
  /** Seno y tangente de la inclinación del cono que une la bola con la punta. */
  private readonly sin: number
  private readonly tan: number

  /** `height` va del centro de la bola al de la punta; `tilt` es lo que sube el túnel hacia +x, en radianes. */
  constructor(ball: number, tip: number, height: number, tunnel: number, tilt: number, edge: number) {
    this.edge = edge
    this.tunnel = tunnel + edge
    this.ball = ball - edge
    this.height = height
    this.sin = (ball - tip) / height
    this.tan = this.sin / Math.sqrt(1 - this.sin ** 2)
    this.along = new Vector3(Math.cos(tilt), Math.sin(tilt), 0)
    this.up = new Vector3(-Math.sin(tilt), Math.cos(tilt), 0)
    this.side = new Vector3(0, 0, 1)
    this.half = new Vector3(ball, (ball + height + tip) / 2, ball)
    this.center = new Vector3(0, ball - this.half.y, 0)
  }

  /** Punto de la pared del túnel: `t` es la distancia al centro y `angle` se mide desde el techo. */
  inside(t: number, angle: number): Vector3 {
    return this.project(this.wall(t, angle, this.tunnel - this.edge).add(this.center)).point
  }

  /** Si un punto de la superficie está dentro del túnel y no en el exterior de la gota. */
  isInside(p: Vector3): boolean {
    const q = p.clone().sub(this.center)
    const t = q.dot(this.along)
    return q.addScaledVector(this.along, -t).length() < this.tunnel && Math.abs(t) < this.ball
  }

  project(p: Vector3): SurfacePoint {
    const q = p.clone().sub(this.center)
    const t = q.dot(this.along)
    const angle = Math.atan2(q.dot(this.side), q.dot(this.up))
    const radius = q.clone().addScaledVector(this.along, -t).length()
    const skin = this.nearestSkin(q)
    const skinPoint = q.clone().addScaledVector(skin.normal, -skin.distance)
    const skinRadius = skinPoint.clone().addScaledVector(this.along, -skinPoint.dot(this.along)).length()
    const wallPoint = this.wall(t, angle, this.tunnel)
    const wallNormal = this.wall(0, angle, -1)
    const onSkin = skinRadius >= this.tunnel
    const onWall = this.nearestSkin(wallPoint).distance <= 0

    let point: Vector3
    let normal: Vector3
    if (onWall && (radius < this.tunnel || (skin.distance < 0 && radius - this.tunnel < -skin.distance))) {
      point = wallPoint
      normal = wallNormal
    } else if (onSkin) {
      point = skinPoint
      normal = skin.normal
    } else {
      point = this.nearestRim(q, angle, t < 0 ? -1 : 1)
      normal = q.sub(point)
      if (normal.lengthSq() < 1e-12) normal.copy(skin.normal).add(wallNormal)
      normal.normalize()
    }
    return { point: point.addScaledVector(normal, this.edge).add(this.center), normal }
  }

  private wall(t: number, angle: number, radius: number): Vector3 {
    return this.along.clone().multiplyScalar(t)
      .addScaledVector(this.up, Math.cos(angle) * radius)
      .addScaledVector(this.side, Math.sin(angle) * radius)
  }

  /** Distancia con signo al núcleo de la gota sin túnel: la envuelven esferas que menguan hacia la punta. */
  private nearestSkin(q: Vector3): { distance: number; normal: Vector3 } {
    const s = Math.max(0, Math.min(this.height, q.y - Math.hypot(q.x, q.z) * this.tan))
    const normal = new Vector3(q.x, q.y - s, q.z)
    const length = normal.length()
    if (length < 1e-9) normal.set(0, 1, 0)
    else normal.divideScalar(length)
    return { distance: length - (this.ball - s * this.sin), normal }
  }

  /** Punto más cercano del borde de una boca, donde la pared del túnel corta la gota. */
  private nearestRim(q: Vector3, start: number, mouth: number): Vector3 {
    let t = mouth * (this.ball + this.height)
    // Punto del borde en un ángulo, y derivada de la distancia a `q` al recorrerlo.
    const rim = (angle: number) => {
      let point = this.wall(t, angle, this.tunnel)
      let skin = this.nearestSkin(point)
      for (let i = 0; i < 20 && Math.abs(skin.distance) > 1e-12; i++) {
        t -= skin.distance / skin.normal.dot(this.along)
        point = this.wall(t, angle, this.tunnel)
        skin = this.nearestSkin(point)
      }
      const tangent = this.wall(0, angle + Math.PI / 2, this.tunnel)
      tangent.addScaledVector(this.along, -tangent.dot(skin.normal) / this.along.dot(skin.normal))
      return { point, slope: tangent.dot(point.clone().sub(q)) }
    }
    let angle = start
    let here = rim(angle)
    for (let i = 0; i < 12; i++) {
      const bend = Math.abs(rim(angle + 1e-4).slope - here.slope) / 1e-4
      const step = Math.max(-0.3, Math.min(0.3, here.slope / Math.max(bend, 0.05)))
      angle -= step
      here = rim(angle)
      if (Math.abs(step) < 1e-9) break
    }
    return here.point
  }
}

/**
 * Herradura de pie: medio aro en el plano xy con dos brazos rectos hacia +y de cimas planas.
 *
 * Es un núcleo de aristas vivas engordado `edge` unidades. Desenrollado, el núcleo es una caja, y el
 * punto más cercano de la caja es también el más cercano de la herradura.
 */
export class Horseshoe implements Surface {
  readonly half: Vector3
  private readonly radius: number
  private readonly edge: number
  private readonly arm: number
  private readonly coreThickness: number
  private readonly coreWidth: number

  /** `radius` va del centro del aro al medio del grosor y `arm` es la altura de las cimas sobre ese centro. */
  constructor(radius: number, halfThickness: number, halfWidth: number, arm: number, edge: number) {
    this.radius = radius
    this.edge = edge
    this.arm = arm
    this.coreThickness = halfThickness - edge
    this.coreWidth = halfWidth - edge
    const reach = radius + halfThickness
    this.half = new Vector3(reach, reach, halfWidth)
  }

  /** Punto de la cima de un brazo (`side`, −1 o 1); `across` va desde el medio del grosor hacia fuera. */
  top(side: number, across: number, z = 0): Vector3 {
    return this.project(new Vector3(side * (this.radius + across), this.arm, z)).point
  }

  project(p: Vector3): SurfacePoint {
    const side = p.x < 0 ? -1 : 1
    const length = Math.hypot(p.x, p.y)
    // Hacia fuera del aro; en los brazos, en horizontal.
    const out = p.y >= 0 || length < 1e-9 ? new Vector3(side, 0, 0) : new Vector3(p.x / length, p.y / length, 0)
    const u = (p.y >= 0 ? Math.abs(p.x) : length) - this.radius
    const nearU = Math.max(-this.coreThickness, Math.min(this.coreThickness, u))
    const nearZ = Math.max(-this.coreWidth, Math.min(this.coreWidth, p.z))
    const coreTop = this.arm - this.edge
    const inner = p.clone().addScaledVector(out, nearU - u).setZ(nearZ)
    inner.y = Math.min(inner.y, coreTop)
    const normal = p.clone().sub(inner)
    if (normal.lengthSq() < 1e-12) {
      // Dentro del núcleo: se sale por el lado más cercano.
      const toSide = this.coreThickness - Math.abs(u)
      const toFace = this.coreWidth - Math.abs(p.z)
      const toTop = coreTop - p.y
      const nearest = Math.min(toSide, toFace, toTop)
      if (nearest === toTop) normal.set(0, 1, 0)
      else if (nearest === toFace) normal.set(0, 0, p.z < 0 ? -1 : 1)
      else normal.copy(out).multiplyScalar(u < 0 ? -1 : 1)
      inner.addScaledVector(normal, nearest)
    }
    normal.normalize()
    return { point: inner.addScaledVector(normal, this.edge), normal }
  }
}

/**
 * Cubo con una pila cuadrada excavada en la cara +z.
 *
 * Es un núcleo de aristas vivas engordado `edge` unidades: el borde de la pila queda redondeado y la
 * proyección es exacta, a la cara más cercana del cubo, a la pared de la pila o a su borde.
 */
export class Basin implements Surface {
  readonly half: Vector3
  private readonly edge: number
  private readonly core: number
  /** La pila del núcleo es una caja redondeada sin tapa: medio lado recto, comienzo del fondo recto y radio. */
  private readonly flat: number
  private readonly bottom: number
  private readonly corner: number

  /** `opening` es el medio lado de la pila y `corner`, el radio de sus rincones. */
  constructor(half: number, opening: number, depth: number, corner: number, edge: number) {
    this.half = new Vector3().setScalar(half)
    this.edge = edge
    this.core = half - edge
    this.corner = corner + edge
    this.flat = opening - corner
    this.bottom = half - depth + corner
  }

  project(p: Vector3): SurfacePoint {
    const { point, normal } = this.nearest(p)
    return { point: point.addScaledVector(normal, this.edge), normal }
  }

  private nearest(p: Vector3): SurfacePoint {
    const { core } = this
    const onBox = p.clone().clampScalar(-core, core)
    const outside = onBox.distanceToSquared(p) > 1e-18
    // Por encima de la boca, lo más cercano es el borde.
    if (p.z > core && this.pool(onBox).distance < 0) {
      const rim = this.pool(onBox, true)
      const point = onBox.addScaledVector(rim.normal, -rim.distance)
      return { point, normal: p.clone().sub(point).normalize() }
    }
    if (outside) return { point: onBox, normal: p.clone().sub(onBox).normalize() }

    const pool = this.pool(p)
    const wall = { point: p.clone().addScaledVector(pool.normal, -pool.distance), normal: pool.normal.clone().negate() }
    if (pool.distance <= 0) return wall
    // Dentro del núcleo: se sale por el lado más cercano.
    const axis = (['x', 'y', 'z'] as const).reduce((a, b) => (Math.abs(p[b]) > Math.abs(p[a]) ? b : a))
    if (pool.distance < core - Math.abs(p[axis])) return wall
    const normal = new Vector3()
    normal[axis] = p[axis] < 0 ? -1 : 1
    onBox[axis] = normal[axis] * core
    return { point: onBox, normal }
  }

  /** Distancia con signo a la pared de la pila (negativa en el hueco) y dirección que se aleja de él. */
  private pool(p: Vector3, sidesOnly = false): { distance: number; normal: Vector3 } {
    const { flat, corner } = this
    const x = Math.max(-flat, Math.min(flat, p.x))
    const y = Math.max(-flat, Math.min(flat, p.y))
    const z = sidesOnly ? p.z : Math.max(this.bottom, p.z)
    const normal = p.clone().sub(new Vector3(x, y, z))
    const length = normal.length()
    if (length > 1e-9) return { distance: length - corner, normal: normal.divideScalar(length) }
    const toX = flat - Math.abs(p.x)
    const toY = flat - Math.abs(p.y)
    const toBottom = sidesOnly ? Infinity : p.z - this.bottom
    const nearest = Math.min(toX, toY, toBottom)
    if (nearest === toBottom) normal.set(0, 0, -1)
    else if (nearest === toX) normal.set(p.x < 0 ? -1 : 1, 0, 0)
    else normal.set(0, p.y < 0 ? -1 : 1, 0)
    return { distance: -nearest - corner, normal }
  }
}
