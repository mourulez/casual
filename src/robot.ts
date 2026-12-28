import {
  CapsuleGeometry, Color, CylinderGeometry, Group, MathUtils, Matrix4, Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3,
} from 'three'
import type { Object3D } from 'three'
import type { Level } from './level.ts'
import type { Surface } from './surface.ts'

// Tamaño general del robot; el resto de medidas están a escala 1.
const SIZE = 1.35
const BODY_RADIUS = 0.22
const BODY_HEIGHT = 0.29 * SIZE
const SLEEP_HEIGHT = 0.2 * SIZE
/** Hueco mínimo entre el centro del cuerpo y cualquier pared. */
const BODY_CLEARANCE = 0.25 * SIZE
const KNEE_CLEARANCE = 0.045 * SIZE
const FOOT_RADIUS = 0.08
const FOOT_REACH = 0.36 * SIZE
const THIGH = 0.2 * SIZE
const SHIN = 0.2 * SIZE
/** Segundos de camino que se anticipan; compensan el suavizado del giro. */
const LOOK_AHEAD = 0.07
const STEP_TIME = 0.15
const STEP_TRIGGER = 0.12
const STEP_LIFT = 0.13

const Y = new Vector3(0, 1, 0)
const FULL = new Color('#7df3ff')
const LOW = new Color('#ff7a5c')
/** Al morir tiembla un momento y después sale despedido. */
const SHOCK_TIME = 0.35
const FLIGHT_TIME = 0.9

export type Mood = 'normal' | 'asleep' | 'happy' | 'dead' | 'paused'

interface Leg {
  /** Dirección de la pata respecto al cuerpo (z = delante). */
  side: Vector3
  /** Las patas en diagonal comparten grupo y se mueven a la vez. */
  pair: number
  planted: Vector3
  from: Vector3
  /** Progreso del paso; 1 = pie apoyado. */
  step: number
  foot: Mesh
  knee: Mesh
  thigh: Mesh
  shin: Mesh
}

/** Robot de cuatro patas. Todo el movimiento se calcula aquí; no hay clips de animación. */
export class Robot {
  readonly object = new Group()
  /** Punto de la superficie sobre el que está el cuerpo. */
  readonly position = new Vector3()
  mood: Mood = 'normal'
  /** Carga de 0 a 1; se ve en el color de los ojos. */
  charge = 1
  /** Va directo a una zona de muerte: los pies dejan de esquivarla. */
  doomed = false
  /** Radianes que ha girado sobre sí mismo para mirar en la última actualización. */
  turned = 0

  private readonly surface: Surface
  private readonly hazard: Level['hazard']
  /** Símbolo de pausa que sustituye a los ojos. */
  private readonly bars = new Group()
  private readonly body = new Group()
  private readonly eyes = new Group()
  /** Ojos en «x», para cuando se queda sin batería. */
  private readonly crosses = new Group()
  private readonly glow = new MeshStandardMaterial({ color: '#000', emissive: FULL.clone(), emissiveIntensity: 1 })
  private readonly legs: Leg[]
  private readonly up = new Vector3(0, 1, 0)
  private readonly heading = new Vector3(0, 0, 1)
  private readonly velocity = new Vector3()
  private readonly lastPosition = new Vector3()
  private height = BODY_HEIGHT
  private time = 0
  private nextBlink = 2
  private deadTime = 0

  constructor({ surface, hazard }: Pick<Level, 'surface' | 'hazard'>) {
    this.surface = surface
    this.hazard = hazard
    const shell = new MeshStandardMaterial({ color: '#fff6ea', roughness: 0.35 })
    const dark = new MeshStandardMaterial({ color: '#2b3350', roughness: 0.25 })
    const accent = new MeshStandardMaterial({ color: '#ff8f70', roughness: 0.4 })
    const add = (parent: Object3D, geometry: SphereGeometry | CylinderGeometry | CapsuleGeometry, material: MeshStandardMaterial) => {
      const mesh = new Mesh(geometry, material)
      mesh.castShadow = true
      parent.add(mesh)
      return mesh
    }

    add(this.body, new SphereGeometry(BODY_RADIUS, 48, 32), shell).scale.y = 0.92
    // Visor: un casquete oscuro inclinado hacia arriba para que la cara se vea desde la cámara.
    const face = new Group()
    face.rotation.x = -0.6
    const visor = add(face, new SphereGeometry(BODY_RADIUS * 1.03, 40, 24, 0, Math.PI * 2, 0, 0.72), dark)
    visor.rotation.x = Math.PI / 2
    visor.scale.x = 1.12
    const red = new MeshStandardMaterial({ color: '#000', emissive: '#ff2f45' })
    for (const x of [-1, 1]) {
      const eye = add(this.eyes, new SphereGeometry(0.043, 24, 16), this.glow)
      eye.castShadow = false
      eye.position.set(x * 0.078, 0, 0.203)
      eye.rotation.y = x * 0.36
      eye.scale.set(0.85, 1.35, 0.4)
    }
    for (const x of [-1, 1]) {
      const cross = new Group()
      cross.position.set(x * 0.085, 0, 0.212)
      cross.rotation.y = x * 0.36
      for (const turn of [-1, 1]) {
        const bar = add(cross, new CapsuleGeometry(0.014, 0.085, 6, 12), red)
        bar.castShadow = false
        bar.rotation.z = turn * Math.PI / 4
      }
      this.crosses.add(cross)
    }
    const calm = new MeshStandardMaterial({ color: '#000', emissive: FULL })
    for (const x of [-1, 1]) {
      const bar = add(this.bars, new CapsuleGeometry(0.024, 0.09, 6, 16), calm)
      bar.castShadow = false
      bar.position.set(x * 0.05, 0, 0.222)
    }
    this.crosses.visible = this.bars.visible = false
    face.add(this.eyes, this.crosses, this.bars)
    this.body.add(face)
    add(this.body, new CylinderGeometry(0.01, 0.01, 0.12, 8), dark).position.set(0, 0.25, -0.05)
    add(this.body, new SphereGeometry(0.036, 20, 14), accent).position.set(0, 0.325, -0.05)
    this.body.scale.setScalar(SIZE)
    this.object.add(this.body)

    const footShape = new SphereGeometry(FOOT_RADIUS * SIZE, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2)
    const thighShape = new CylinderGeometry(0.032 * SIZE, 0.028 * SIZE, 1, 16)
    const shinShape = new CylinderGeometry(0.028 * SIZE, 0.024 * SIZE, 1, 16)
    this.legs = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, z], i) => ({
      side: new Vector3(x, 0, z).normalize(),
      pair: i % 2,
      planted: new Vector3(),
      from: new Vector3(),
      step: 1,
      foot: add(this.object, footShape, accent),
      knee: add(this.object, new SphereGeometry(0.042 * SIZE, 20, 14), shell),
      thigh: add(this.object, thighShape, dark),
      shin: add(this.object, shinShape, dark),
    }))
  }

  place(at: Vector3, facing: Vector3) {
    const { point, normal } = this.surface.project(at)
    this.position.copy(point)
    this.lastPosition.copy(point)
    this.velocity.set(0, 0, 0)
    this.up.copy(normal)
    this.heading.copy(facing).projectOnPlane(normal).normalize()
    this.height = BODY_HEIGHT
    this.mood = 'normal'
    this.charge = 1
    this.doomed = false
    this.deadTime = 0
    this.object.position.set(0, 0, 0)
    this.object.quaternion.identity()
    this.object.scale.setScalar(1)
    for (const leg of this.legs) {
      leg.planted.copy(this.home(leg))
      leg.step = 1
    }
  }

  /** `look`: dirección (en el espacio de la forma) hacia la que debe mirar. */
  update(dt: number, look: Vector3) {
    this.time += dt
    this.turned = 0
    this.crosses.visible = this.mood === 'asleep'
    this.bars.visible = this.mood === 'paused'
    this.eyes.visible = !this.crosses.visible && !this.bars.visible
    if (this.mood === 'dead') {
      this.die(dt)
      return
    }
    const velocity = this.position.clone().sub(this.lastPosition).divideScalar(dt)
    this.velocity.lerp(velocity, 1 - Math.exp(-14 * dt))
    this.lastPosition.copy(this.position)

    // Mira un poco por delante para inclinarse a tiempo al entrar en un rincón o cruzar una arista.
    const ahead = this.position.clone().addScaledVector(this.velocity, LOOK_AHEAD)
    this.up.lerp(this.surface.project(ahead).normal, 1 - Math.exp(-14 * dt)).normalize()
    this.turn(dt, look)
    this.updateSteps(dt)
    this.poseBody(dt)
    this.poseFace(dt)
    for (const leg of this.legs) this.poseLeg(leg)
  }

  /** Mueve el robot entero, con la postura que tenía, alrededor del centro del cuerpo. */
  private die(dt: number) {
    this.deadTime += dt
    this.eyes.scale.y = 0.12
    this.glow.emissive.copy(LOW)
    const center = this.body.position
    const flight = MathUtils.clamp((this.deadTime - SHOCK_TIME) / FLIGHT_TIME, 0, 1)
    const side = this.up.clone().cross(this.heading)
    const offset = this.up.clone().multiplyScalar(flight * 1.1)
    if (flight === 0) offset.addScaledVector(side, Math.sin(this.deadTime * 95) * 0.035)
    this.glow.emissiveIntensity = flight === 0 && Math.sin(this.deadTime * 60) > 0 ? 1.6 : 0.2
    this.object.scale.setScalar(1 - flight ** 2)
    this.object.quaternion.setFromAxisAngle(side, -flight * 7)
    const turned = center.clone().multiply(this.object.scale).applyQuaternion(this.object.quaternion)
    this.object.position.copy(center).add(offset).sub(turned)
  }

  private turn(dt: number, look: Vector3) {
    this.heading.projectOnPlane(this.up).normalize()
    const target = look.clone().projectOnPlane(this.up)
    if (this.mood === 'happy') {
      this.heading.applyAxisAngle(this.up, 5 * dt)
    } else if (this.mood === 'normal' && target.length() > 0.15) {
      target.normalize()
      const angle = Math.atan2(this.heading.clone().cross(target).dot(this.up), this.heading.dot(target))
      this.turned = angle * (1 - Math.exp(-7 * dt))
      this.heading.applyAxisAngle(this.up, this.turned)
    }
  }

  private frame(): Matrix4 {
    return new Matrix4().makeBasis(this.up.clone().cross(this.heading), this.up, this.heading)
  }

  /** Dónde debería apoyarse un pie según la posición y la velocidad del cuerpo. */
  private home(leg: Leg): Vector3 {
    const offset = leg.side.clone().multiplyScalar(FOOT_REACH).applyMatrix4(this.frame())
    const center = this.position.clone().addScaledVector(this.velocity, 0.12)
    const reach = (scale: number) => this.surface.project(center.clone().addScaledVector(offset, scale)).point
    let foot = reach(1)
    if (!this.hazard || this.doomed) return foot
    // Junto a una zona de muerte encoge la pata para no pisarla.
    for (let scale = 0.85; scale > 0.3 && this.hazard(foot) > -FOOT_RADIUS * SIZE; scale -= 0.15) foot = reach(scale)
    return foot
  }

  private updateSteps(dt: number) {
    for (const leg of this.legs) {
      if (leg.step < 1) leg.step = Math.min(1, leg.step + dt / STEP_TIME)
    }
    // Solo una diagonal en el aire cada vez; empieza la que más lejos está de su sitio.
    if (this.legs.some((leg) => leg.step < 1)) return
    const error = (leg: Leg) => leg.planted.distanceTo(this.home(leg))
    const worst = this.legs.reduce((a, b) => (error(b) > error(a) ? b : a))
    if (error(worst) < STEP_TRIGGER) return
    for (const leg of this.legs) {
      if (leg.pair !== worst.pair) continue
      leg.from.copy(leg.planted)
      leg.step = 0
    }
  }

  private poseBody(dt: number) {
    const target = this.mood === 'asleep' ? SLEEP_HEIGHT : BODY_HEIGHT
    this.height += (target - this.height) * (1 - Math.exp(-5 * dt))
    const speed = this.velocity.length()
    let bob = Math.sin(this.time * (this.mood === 'asleep' ? 1.6 : 2.6)) * 0.007
    bob += Math.sin(this.time * 21) * 0.01 * Math.min(1, speed)
    if (this.mood === 'happy') bob += Math.abs(Math.sin(this.time * 7)) * 0.09
    this.body.position.copy(this.position).addScaledVector(this.up, this.height + bob)
    if (this.mood !== 'asleep') this.keepClear(this.body.position, BODY_CLEARANCE)
    const lean = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.min(speed, 1.5) * 0.1)
    this.body.quaternion.setFromRotationMatrix(this.frame()).multiply(lean)
  }

  /** Aparta un punto de la superficie si está más cerca que `distance`. */
  private keepClear(p: Vector3, distance: number) {
    const { point, normal } = this.surface.project(p)
    const gap = p.clone().sub(point).dot(normal)
    if (gap < distance) p.addScaledVector(normal, distance - gap)
  }

  private poseFace(dt: number) {
    this.nextBlink -= dt
    if (this.nextBlink < -0.12) this.nextBlink = 1.5 + Math.random() * 3
    const open = this.mood === 'asleep' ? 0.12 : this.mood === 'happy' ? 0.45 : this.nextBlink < 0 ? 0.1 : 1
    this.eyes.scale.y += (open - this.eyes.scale.y) * (1 - Math.exp(-30 * dt))
    this.glow.emissive.lerpColors(LOW, FULL, MathUtils.smoothstep(this.charge, 0.1, 0.5))
    this.glow.emissiveIntensity = this.mood === 'asleep' ? 0.35 : 1
  }

  private poseLeg(leg: Leg) {
    if (leg.step < 1) {
      const t = MathUtils.smoothstep(leg.step, 0, 1)
      leg.planted.copy(this.surface.project(leg.from.clone().lerp(this.home(leg), t)).point)
    }
    const ground = this.surface.project(leg.planted)
    const lift = leg.step < 1 ? Math.sin(leg.step * Math.PI) * STEP_LIFT : 0
    leg.foot.position.copy(ground.point).addScaledVector(ground.normal, lift)
    leg.foot.quaternion.setFromUnitVectors(Y, ground.normal)

    const out = leg.side.clone().applyQuaternion(this.body.quaternion)
    const hip = this.body.position.clone().addScaledVector(out, BODY_RADIUS * SIZE * 0.8).addScaledVector(this.up, -0.05 * SIZE)
    const ankle = leg.foot.position.clone().addScaledVector(ground.normal, FOOT_RADIUS * SIZE * 0.8)
    const knee = solveKnee(hip, ankle, out.add(this.up))
    this.keepClear(knee, KNEE_CLEARANCE)
    leg.knee.position.copy(knee)
    stretch(leg.thigh, hip, knee)
    stretch(leg.shin, knee, ankle)
  }
}

/** IK de dos huesos: posición de la rodilla, doblada hacia `bend`. */
function solveKnee(hip: Vector3, ankle: Vector3, bend: Vector3): Vector3 {
  const axis = ankle.clone().sub(hip)
  const reach = axis.length()
  axis.normalize()
  // Si el pie queda fuera de alcance la pata se estira un poco en vez de despegarse.
  const d = Math.min(reach, THIGH + SHIN)
  const along = (THIGH * THIGH - SHIN * SHIN + d * d) / (2 * d)
  const height = Math.sqrt(Math.max(0, THIGH * THIGH - along * along))
  return hip.clone()
    .addScaledVector(axis, along * (reach / d))
    .addScaledVector(bend.projectOnPlane(axis).normalize(), height)
}

function stretch(mesh: Mesh, from: Vector3, to: Vector3) {
  const dir = to.clone().sub(from)
  const length = dir.length()
  mesh.position.copy(from).addScaledVector(dir, 0.5)
  mesh.scale.y = length
  mesh.quaternion.setFromUnitVectors(Y, dir.divideScalar(length))
}
