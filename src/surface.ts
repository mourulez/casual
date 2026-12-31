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
  /** Distancia con signo, si se puede saber sin proyectar. Fuera de la superficie puede ser aproximada. */
  distance?(p: Vector3): number
}

/** Distancia con signo a una forma: negativa por dentro. */
export function signedDistance(surface: Surface, p: Vector3): number {
  if (surface.distance) return surface.distance(p)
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

/** Un suelo llano sin fin, a cierta altura: la gravedad tira siempre hacia el mismo lado. */
export class Floor implements Surface {
  readonly half = new Vector3()
  private readonly top: number

  constructor(top: number) {
    this.top = top
  }

  project(p: Vector3): SurfacePoint {
    return { point: new Vector3(p.x, this.top, p.z), normal: new Vector3(0, 1, 0) }
  }
}

/** Un dónut tumbado: gira alrededor del eje y. */
export class Torus implements Surface {
  readonly half: Vector3
  /** Radio del círculo que recorre el centro del tubo. */
  readonly ring: number
  /** Radio del tubo. */
  readonly tube: number

  constructor(ring: number, tube: number) {
    this.ring = ring
    this.tube = tube
    // Un poco de holgura para que la malla no toque la caja.
    this.half = new Vector3(ring + tube, tube, ring + tube).addScalar(0.05)
  }

  /**
   * Punto a cierto rumbo, visto desde arriba, y a cierta altura del tubo, en grados. El rumbo se mide desde el frente
   * hacia la derecha; en el tubo, 0 es el borde de fuera, 90 lo alto y 180 el fondo del agujero.
   */
  at(heading: number, around: number, height = 0): Vector3 {
    const [h, a] = [(heading * Math.PI) / 180, (around * Math.PI) / 180]
    const reach = this.ring + (this.tube + height) * Math.cos(a)
    return new Vector3(Math.sin(h) * reach, (this.tube + height) * Math.sin(a), Math.cos(h) * reach)
  }

  project(p: Vector3): SurfacePoint {
    const center = new Vector3(p.x, 0, p.z)
    if (center.lengthSq() < 1e-12) center.set(0, 0, 1)
    center.setLength(this.ring)
    const normal = p.clone().sub(center)
    if (normal.lengthSq() < 1e-12) normal.set(0, 1, 0)
    normal.normalize()
    return { point: center.addScaledVector(normal, this.tube), normal }
  }
}

/**
 * Canto rodado: una losa de contorno ovalado (dos semicírculos unidos por tramos rectos en el eje y)
 * con el grosor en z y las aristas redondeadas.
 */
export class Pebble implements Surface {
  readonly half: Vector3
  private readonly edge: number
  /** Medidas del núcleo de aristas vivas, que se engorda `edge` unidades. */
  private readonly straight: number
  private readonly coreRadius: number
  private readonly coreThickness: number

  constructor(half: Vector3, edge: number) {
    this.half = half
    this.edge = edge
    this.straight = half.y - half.x
    this.coreRadius = half.x - edge
    this.coreThickness = half.z - edge
  }

  project(p: Vector3): SurfacePoint {
    const axis = Math.max(-this.straight, Math.min(this.straight, p.y))
    const out = new Vector3(p.x, p.y - axis, 0)
    const radius = out.length()
    if (radius > 1e-9) out.divideScalar(radius)
    else out.set(1, 0, 0)
    const inner = new Vector3(0, axis, Math.max(-this.coreThickness, Math.min(this.coreThickness, p.z)))
      .addScaledVector(out, Math.min(radius, this.coreRadius))
    const normal = p.clone().sub(inner)
    if (normal.lengthSq() < 1e-12) {
      // Dentro del núcleo: se sale por el lado más cercano.
      if (this.coreRadius - radius < this.coreThickness - Math.abs(p.z)) {
        normal.copy(out)
        inner.addScaledVector(out, this.coreRadius - radius)
      } else {
        normal.set(0, 0, p.z < 0 ? -1 : 1)
        inner.z = normal.z * this.coreThickness
      }
    }
    normal.normalize()
    return { point: inner.addScaledVector(normal, this.edge), normal }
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
    // Casi siempre bastan unas pocas vueltas; junto a los cantos de un aro pequeño hacen falta más.
    for (let i = 0; i < 200; i++) {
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
 * Calabaza de peregrino de pie: una bola grande abajo y otra menor arriba, unidas por una cintura en curva.
 *
 * Es un perfil de tres arcos tangentes que gira alrededor del eje y, así que la proyección es exacta.
 */
export class Gourd implements Surface {
  readonly half: Vector3
  /** Radio y altura de la parte más estrecha. */
  readonly waist: { radius: number; y: number }
  /** Las bolas, de abajo arriba: altura del centro y radio. */
  private readonly balls: { y: number; radius: number }[]
  /** Centro del arco de la cintura, en coordenadas (distancia al eje, y). */
  private readonly bend: Vector2
  private readonly bendRadius: number

  /** `distance` separa los centros de las bolas y `bendRadius` es el radio de la curva que las une. */
  constructor(bottom: number, top: number, distance: number, bendRadius: number) {
    const height = (bottom + distance + top) / 2
    const wide = Math.max(bottom, top)
    this.half = new Vector3(wide, height, wide)
    this.balls = [{ y: bottom - height, radius: bottom }, { y: height - top, radius: top }]
    this.bendRadius = bendRadius
    const toBottom = bottom + bendRadius
    const toTop = top + bendRadius
    const up = (distance ** 2 + toBottom ** 2 - toTop ** 2) / (2 * distance)
    this.bend = new Vector2(Math.sqrt(toBottom ** 2 - up ** 2), this.balls[0].y + up)
    this.waist = { radius: this.bend.x - bendRadius, y: this.bend.y }
  }

  /** Punto a cierta altura sobre la cintura. El ángulo se mide desde +x hacia +z. */
  around(angle: number, height = 0): Vector3 {
    const radius = this.waist.radius + height
    return new Vector3(Math.cos(angle) * radius, this.waist.y, Math.sin(angle) * radius)
  }

  project(p: Vector3): SurfacePoint {
    const r = Math.hypot(p.x, p.z)
    const out = r < 1e-9 ? new Vector3(1, 0, 0) : new Vector3(p.x / r, 0, p.z / r)
    const flat = new Vector2(r, p.y)
    const fromBend = flat.clone().sub(this.bend)
    const [toBottom, toTop] = this.balls.map(({ y }) => new Vector2(0, y).sub(this.bend))
    let point: Vector2
    let normal: Vector2
    if (fromBend.lengthSq() > 1e-12 && toTop.cross(fromBend) >= 0 && fromBend.cross(toBottom) >= 0) {
      normal = fromBend.normalize().negate()
      point = this.bend.clone().addScaledVector(normal, -this.bendRadius)
    } else {
      const gap = (ball: { y: number; radius: number }) => Math.hypot(r, p.y - ball.y) - ball.radius
      const ball = this.balls.reduce((a, b) => (gap(b) < gap(a) ? b : a))
      normal = new Vector2(r, p.y - ball.y)
      if (normal.lengthSq() < 1e-12) normal.set(1, 0)
      normal.normalize()
      point = new Vector2(0, ball.y).addScaledVector(normal, ball.radius)
    }
    const lift = ({ x, y }: Vector2) => out.clone().multiplyScalar(x).setY(y)
    return { point: lift(point), normal: lift(normal) }
  }
}

/**
 * Huevo de pie: una bola abajo y otra menor arriba, unidas por una panza en curva.
 *
 * Como la calabaza, es un perfil de tres arcos tangentes que gira alrededor del eje y; aquí el arco de los
 * lados se curva hacia fuera.
 */
export class Egg implements Surface {
  readonly half: Vector3
  /** Radio y altura de la parte más ancha. */
  readonly belly: { radius: number; y: number }
  /** Las bolas, de abajo arriba: altura del centro y radio. */
  private readonly balls: { y: number; radius: number }[]
  /** Centro del arco de los lados, en coordenadas (distancia al eje, y): queda al otro lado del eje. */
  private readonly bend: Vector2
  private readonly bendRadius: number

  /** `distance` separa los centros de las bolas y `bendRadius` es el radio de la curva de los lados. */
  constructor(bottom: number, top: number, distance: number, bendRadius: number) {
    const height = (bottom + distance + top) / 2
    this.balls = [{ y: bottom - height, radius: bottom }, { y: height - top, radius: top }]
    this.bendRadius = bendRadius
    const toBottom = bendRadius - bottom
    const toTop = bendRadius - top
    const up = (distance ** 2 + toBottom ** 2 - toTop ** 2) / (2 * distance)
    this.bend = new Vector2(-Math.sqrt(toBottom ** 2 - up ** 2), this.balls[0].y + up)
    this.belly = { radius: this.bend.x + bendRadius, y: this.bend.y }
    this.half = new Vector3(this.belly.radius, height, this.belly.radius)
  }

  project(p: Vector3): SurfacePoint {
    const r = Math.hypot(p.x, p.z)
    const out = r < 1e-9 ? new Vector3(1, 0, 0) : new Vector3(p.x / r, 0, p.z / r)
    const flat = new Vector2(r, p.y)
    const [toBottom, toTop] = this.balls.map(({ y }) => new Vector2(0, y).sub(this.bend))
    const fromBend = flat.clone().sub(this.bend)
    let center = this.bend
    let radius = this.bendRadius
    if (toBottom.cross(fromBend) < 0 || fromBend.cross(toTop) < 0) {
      const ball = this.balls[fromBend.cross(toTop) < 0 ? 1 : 0]
      center = new Vector2(0, ball.y)
      radius = ball.radius
    }
    const normal = flat.sub(center)
    if (normal.lengthSq() < 1e-12) normal.set(1, 0)
    normal.normalize()
    const point = center.clone().addScaledVector(normal, radius)
    const lift = ({ x, y }: Vector2) => out.clone().multiplyScalar(x).setY(y)
    return { point: lift(point), normal: lift(normal) }
  }
}

/**
 * Aparta un punto de la superficie si está más cerca que `distance`. En un pellizco hay pared a los dos lados: se
 * repite hasta salir.
 */
export function keepClear(surface: Surface, p: Vector3, distance: number) {
  for (let i = 0; i < 16; i++) {
    const { point, normal } = surface.project(p)
    const gap = p.clone().sub(point).dot(normal)
    if (gap > distance - 1e-3) return
    p.addScaledVector(normal, distance - gap)
  }
}
