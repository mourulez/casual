import { Color, Float32BufferAttribute, Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3 } from 'three'
import type { BufferGeometry, Matrix4 } from 'three'
import { signedDistance } from './surface.ts'
import type { Surface } from './surface.ts'
import type { Volume } from './water.ts'

export const BALL_RADIUS = 0.27
/** Parte del radio que queda por encima de la gelatina, contada desde el centro. */
const FLOAT = 0.3
/** Muelle y freno con los que cabecea al flotar. */
const STIFFNESS = 60
const BOB_DAMPING = 3.5
/** Lo que frena la gelatina al deslizarse. */
const DRAG = 0.75
/** Velocidad que conserva al rebotar en el borde de la piscina. */
const BOUNCE = 0.65
const MAX_SPEED = 1.7
/** Hueco que el robot ocupa alrededor del centro de su cuerpo. */
const ROBOT_RADIUS = 0.36
const ROBOT_HEIGHT = 0.39
/** Lo que nota los giros del planetoide: con 1 se quedaría quieta en el aire mientras la piscina se mueve debajo. */
const INERTIA = 0.45
const TAP_SPEED = 1.1
/** El centro se queda a esta distancia de la orilla, en radios. */
const MARGIN = 0.9

/**
 * Pelota de playa que flota en el agua de un nivel. Es solo un adorno: vive en el dibujo y las reglas no saben que
 * existe, así que ni frena al robot, ni gasta batería, ni cambia el camino.
 */
export class BeachBall {
  readonly mesh = new Mesh(ballGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }))
  readonly velocity = new Vector3()
  private readonly water: Volume
  private readonly surface: Surface
  private readonly home: Vector3
  /** Punto de la superficie del agua sobre el que flota y hacia dónde es arriba allí. */
  private readonly spot = new Vector3()
  private readonly up = new Vector3()
  private height = BALL_RADIUS * FLOAT
  private rise = 0
  private time = 0
  private lastRobot?: Vector3
  /** Colocación en pantalla del planetoide en la última actualización. */
  private lastFrame?: Matrix4
  private readonly lastDrift = new Vector3()

  /** `home`: hacia dónde queda, sobre el agua, el sitio en el que empieza. */
  constructor(home: Vector3, water: Volume, surface: Surface) {
    this.home = home
    this.water = water
    this.surface = surface
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.reset()
  }

  reset() {
    this.settle(this.home)
    this.velocity.set(0, 0, 0)
    this.height = BALL_RADIUS * FLOAT
    this.rise = 0
    this.lastRobot = undefined
    this.lastFrame = undefined
    this.lastDrift.set(0, 0, 0)
    // Un poco ladeada, para que se vean los gajos y el botón.
    this.mesh.quaternion.setFromAxisAngle(new Vector3(1, 0.4, 0).normalize(), 0.9)
    this.pose()
  }

  /** `robot` y `normal`: dónde pisa el robot y hacia dónde es arriba allí. */
  update(dt: number, robot: Vector3, normal: Vector3) {
    if (dt <= 0) return
    this.feelTurn(dt)
    const body = robot.clone().addScaledVector(normal, ROBOT_HEIGHT)
    const pace = body.clone().sub(this.lastRobot ?? body)
    this.lastRobot = body.clone()
    // Pasos cortos para que no atraviese nada si el móvil va lento.
    const steps = Math.ceil(dt / 0.01)
    for (let i = 1; i <= steps; i++) {
      this.step(dt / steps, body.clone().addScaledVector(pace, i / steps - 1), pace.clone().divideScalar(dt))
    }
    this.pose()
  }

  /** Un dedo la toca en `at`: sale hacia el otro lado y se hunde un poco. */
  tap(at: Vector3) {
    const away = this.mesh.position.clone().sub(at).projectOnPlane(this.up)
    // Justo en el centro no hay otro lado: vale cualquiera.
    if (away.length() < 0.02) away.set(Math.sin(this.time * 7), Math.cos(this.time * 7), 0).projectOnPlane(this.up)
    this.velocity.addScaledVector(away.normalize(), TAP_SPEED)
    this.rise -= 0.9
  }

  private step(dt: number, robot: Vector3, pace: Vector3) {
    this.time += dt
    // Una corriente muy suave: nunca está quieta del todo.
    this.velocity.x += Math.sin(this.time * 0.43) * 0.02 * dt
    this.velocity.y += Math.cos(this.time * 0.31) * 0.02 * dt
    this.velocity.multiplyScalar(Math.exp(-DRAG * dt))

    this.rise += ((BALL_RADIUS * FLOAT + Math.sin(this.time * 1.9) * 0.012 - this.height) * STIFFNESS - this.rise * BOB_DAMPING) * dt
    this.height += this.rise * dt

    // El robot la empuja desde donde esté, también desde abajo.
    const away = this.center.sub(robot)
    const overlap = ROBOT_RADIUS + BALL_RADIUS - away.length()
    if (overlap > 0) {
      if (away.lengthSq() < 1e-9) away.copy(this.up)
      away.normalize()
      const lift = away.dot(this.up)
      const side = away.addScaledVector(this.up, -lift)
      // Con el robot justo debajo solo subiría: se le da un lado para que resbale.
      if (side.length() < 0.15) side.add(new Vector3(0.6, 0.8, 0).projectOnPlane(this.up).setLength(0.15))
      this.spot.addScaledVector(side, overlap)
      this.rise += Math.max(0, lift) * overlap * 250 * dt
      side.normalize()
      const push = Math.max(0.55, pace.dot(side) * 1.5 + 0.3)
      const speed = this.velocity.dot(side)
      if (speed < push) this.velocity.addScaledVector(side, push - speed)
    }
    this.velocity.clampLength(0, MAX_SPEED)
    const from = this.mesh.position.clone()
    this.settle(this.spot.clone().addScaledVector(this.velocity, dt))
    this.velocity.projectOnPlane(this.up)
    this.mesh.position.copy(this.center)
    this.roll(this.mesh.position.clone().sub(from).projectOnPlane(this.up))
  }

  private get center(): Vector3 {
    return this.spot.clone().addScaledVector(this.up, this.height)
  }

  /** Lleva un punto a la superficie del agua, lejos de la orilla, y hace que la velocidad rebote en ella. */
  private settle(p: Vector3) {
    const { shape, center } = this.water
    this.spot.copy(p)
    const margin = BALL_RADIUS * MARGIN
    for (let i = 0; i < 8; i++) {
      const top = shape.project(this.spot.sub(center))
      this.spot.copy(top.point).add(center)
      this.up.copy(top.normal)
      // En medio de la piscina el suelo más cercano puede ser cualquiera: solo se busca hacia dónde queda junto a la orilla.
      const gap = signedDistance(this.surface, this.spot)
      if (gap > margin - 1e-3) return
      const inward = this.surface.project(this.spot).normal.projectOnPlane(this.up)
      if (inward.lengthSq() < 1e-6) return
      inward.normalize()
      const speed = this.velocity.dot(inward)
      if (speed < 0) this.velocity.addScaledVector(inward, -speed * (1 + BOUNCE))
      this.spot.addScaledVector(inward, margin - gap)
    }
  }

  /** Al girar el planetoide se queda un poco atrás, y al pararlo sigue un poco. */
  private feelTurn(dt: number) {
    const parent = this.mesh.parent
    if (!parent) return
    parent.updateWorldMatrix(true, false)
    const before = this.lastFrame ?? parent.matrixWorld.clone()
    // Lo que el giro ha movido en pantalla el punto en el que está.
    const drift = this.spot.clone().applyMatrix4(parent.matrixWorld).sub(this.spot.clone().applyMatrix4(before)).divideScalar(dt)
    const kick = drift.clone().sub(this.lastDrift).applyQuaternion(parent.getWorldQuaternion(new Quaternion()).invert())
    this.velocity.addScaledVector(kick.projectOnPlane(this.up).clampLength(0, 1.5), -INERTIA)
    this.lastDrift.copy(drift)
    this.lastFrame = before.copy(parent.matrixWorld)
  }

  private roll(step: Vector3) {
    const distance = step.length()
    if (distance < 1e-7) return
    const axis = this.up.clone().cross(step).normalize()
    this.mesh.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, distance / BALL_RADIUS)).normalize()
  }

  private pose() {
    this.mesh.position.copy(this.center)
  }
}

/** Seis gajos de colores y un botón blanco en cada polo. */
function ballGeometry(): BufferGeometry {
  const colors = ['#ff5a5f', '#fffaf0', '#ffc93d', '#fffaf0', '#3f8fe8', '#fffaf0'].map((color) => new Color(color))
  const cap = new Color('#fffaf0')
  // Cada triángulo lleva su color: así los gajos salen nítidos sin textura.
  const geometry = new SphereGeometry(BALL_RADIUS, 48, 24).toNonIndexed()
  const { position, uv } = geometry.attributes
  const paint: number[] = []
  for (let i = 0; i < position.count; i += 3) {
    const around = (uv.getX(i) + uv.getX(i + 1) + uv.getX(i + 2)) / 3
    const height = Math.abs(position.getY(i) + position.getY(i + 1) + position.getY(i + 2)) / 3
    const color = height > BALL_RADIUS * 0.955 ? cap : colors[Math.floor(around * colors.length) % colors.length]
    for (let k = 0; k < 3; k++) paint.push(color.r, color.g, color.b)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(paint, 3))
  return geometry
}
