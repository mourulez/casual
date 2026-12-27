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

export class RoundedCube implements Surface {
  readonly half: Vector3
  readonly radius: number

  constructor(half: number, radius: number) {
    this.half = new Vector3().setScalar(half)
    this.radius = radius
  }

  project(p: Vector3): SurfacePoint {
    const core = this.half.x - this.radius
    const inner = p.clone().clampScalar(-core, core)
    const normal = p.clone().sub(inner)
    if (normal.lengthSq() < 1e-12) {
      // Dentro del núcleo: se sale por la cara más cercana.
      const axis = (['x', 'y', 'z'] as const).reduce((a, b) => (Math.abs(p[b]) > Math.abs(p[a]) ? b : a))
      const sign = p[axis] < 0 ? -1 : 1
      inner[axis] = sign * core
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
