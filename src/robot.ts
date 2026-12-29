import {
  CapsuleGeometry, Color, CylinderGeometry, Euler, Group, MathUtils, Matrix4, Mesh, MeshStandardMaterial, Plane, Quaternion, SphereGeometry, Vector3,
} from 'three'
import type { Object3D } from 'three'
import type { Level } from './level.ts'
import { keepClear } from './surface.ts'
import type { Surface } from './surface.ts'

// Tamaño general del robot; el resto de medidas están a escala 1.
const SIZE = 1.35
const BODY_RADIUS = 0.22
/** El visor es un poco más ancho que alto. */
const VISOR_WIDTH = 1.12
const VISOR_ROUGHNESS = 0.25
export const BODY_HEIGHT = 0.29 * SIZE
const SLEEP_HEIGHT = 0.2 * SIZE
/** Hueco mínimo entre el centro del cuerpo y cualquier pared. */
export const BODY_CLEARANCE = 0.25 * SIZE
const NUDGE_SPEED = 20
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
/** Hasta dónde se abren las cortinas de los dibujos de la cara: los dejan ver enteros. */
const LID_OPEN = 0.085
/** Segundos que tardan en cerrarse o en abrirse. */
const LID_TIME = 0.11
/** Al morir tiembla un momento y después sale despedido. */
const SHOCK_TIME = 0.35
const FLIGHT_TIME = 0.9
/** El rayo lo sacude un poco más y luego salta en pedazos. */
const JOLT_TIME = 0.5
const BURST_TIME = 0.8

export type Mood = 'normal' | 'asleep' | 'happy' | 'dead' | 'shocked'
/** Lo que se ve en la pantalla de la cara. */
export type Face = 'eyes' | 'crosses' | 'bars' | 'skulls'

/** Trozo suelto cuando el rayo lo destruye. */
interface Piece {
  part: Object3D
  from: Vector3
  size: Vector3
  velocity: Vector3
  spin: Vector3
}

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
  /** Cara fija, para los retratos; si no hay, depende del ánimo. */
  face?: Face
  /** Balanceo del cuerpo sobre las patas, para los retratos. */
  readonly sway = new Euler()
  /** Carga de 0 a 1; se ve en el color de los ojos. */
  charge = 1
  /** Va directo a una zona de muerte: los pies dejan de esquivarla. */
  doomed = false
  /** Está bajo el agua: flota y se mece. */
  wading = false
  /** Radianes que ha girado sobre sí mismo para mirar en la última actualización. */
  turned = 0

  /** Lo que pisa: la forma o una plataforma. */
  surface: Surface
  private readonly hazard: Level['hazard']
  private readonly body = new Group()
  private readonly eyes = new Group()
  /** Dibujos que sustituyen a los ojos. */
  private readonly symbols: Record<Exclude<Face, 'eyes'>, Group>
  /** Cortinas de arriba y de abajo que recortan los dibujos al parpadear. */
  private readonly lids = [new Plane(), new Plane()]
  private lidOpen = 1
  private readonly glow = screenMaterial(FULL)
  private readonly legs: Leg[]
  private readonly up = new Vector3(0, 1, 0)
  private readonly heading = new Vector3(0, 0, 1)
  private readonly velocity = new Vector3()
  private readonly lastPosition = new Vector3()
  private height = BODY_HEIGHT
  /** Lo que se aparta el cuerpo de las paredes cercanas. */
  private readonly nudge = new Vector3()
  private time = 0
  private nextBlink = 2
  /** Lo que se nota el agua, de 0 a 1. */
  private float = 0
  private deadTime = 0
  private pieces: Piece[] = []
  /** Lo que se ilumina cuando le da el rayo. */
  private readonly skin: MeshStandardMaterial[]

  constructor({ surface, hazard }: Pick<Level, 'surface' | 'hazard'>) {
    this.surface = surface
    this.hazard = hazard
    const shell = new MeshStandardMaterial({ color: '#fff6ea', roughness: 0.35 })
    const dark = new MeshStandardMaterial({ color: '#2b3350', roughness: VISOR_ROUGHNESS })
    const accent = new MeshStandardMaterial({ color: '#ff8f70', roughness: 0.4 })
    this.skin = [shell, dark, accent]
    for (const material of this.skin) material.emissive.set('#8a6bff')
    this.shine(0)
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
    visor.scale.x = VISOR_WIDTH
    for (const x of [-1, 1]) {
      const eye = add(this.eyes, new SphereGeometry(0.043, 24, 16), this.glow)
      eye.castShadow = false
      eye.position.set(x * 0.078, 0, 0.203)
      eye.rotation.y = x * 0.36
      eye.scale.set(0.85, 1.35, 0.4)
    }
    this.symbols = { crosses: crosses(), bars: bars(), skulls: skulls() }
    for (const symbol of Object.values(this.symbols)) {
      symbol.traverse((child) => {
        if (!(child instanceof Mesh)) return
        child.material.clippingPlanes = this.lids
        underGlass(child.material, face)
      })
    }
    underGlass(this.glow, face)
    face.add(this.eyes, ...Object.values(this.symbols))
    this.body.add(face)
    add(this.body, new CylinderGeometry(0.01, 0.01, 0.12, 8), dark).position.set(0, 0.25, -0.05)
    add(this.body, new SphereGeometry(0.036, 20, 14), accent).position.set(0, 0.325, -0.05)
    this.body.scale.setScalar(SIZE)
    this.object.add(this.body)

    // Esfera con la mitad de abajo aplastada: la planta queda cerrada y su contorno se puede dibujar entero.
    const footShape = new SphereGeometry(FOOT_RADIUS * SIZE, 32, 32)
    const { position } = footShape.attributes
    for (let i = 0; i < position.count; i++) position.setY(i, Math.max(0, position.getY(i)))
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
    this.nudge.set(0, 0, 0)
    this.mood = 'normal'
    this.charge = 1
    this.doomed = false
    this.wading = false
    this.float = 0
    this.deadTime = 0
    for (const { part, size } of this.pieces) part.scale.copy(size)
    this.pieces = []
    this.shine(0)
    this.lidOpen = 1
    this.object.position.set(0, 0, 0)
    this.object.quaternion.identity()
    this.object.scale.setScalar(1)
    for (const leg of this.legs) {
      leg.planted.copy(this.home(leg))
      leg.step = 1
    }
  }

  /** La plataforma lo ha movido: los pies apoyados van con ella y no cuenta como caminar. */
  carry(by: Vector3) {
    this.lastPosition.add(by)
    for (const leg of this.legs) {
      leg.planted.add(by)
      leg.from.add(by)
    }
  }

  /** `look`: dirección (en el espacio de la forma) hacia la que debe mirar. */
  update(dt: number, look: Vector3) {
    this.time += dt
    this.turned = 0
    this.showFace(this.face ?? (this.mood === 'asleep' ? 'crosses' : this.isDestroyed ? 'skulls' : 'eyes'))
    if (this.isDestroyed) {
      if (this.mood === 'dead') this.die(dt)
      else this.burst(dt)
      this.placeLids()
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
    this.placeLids()
  }

  /** Los planos de recorte van en coordenadas del mundo, así que siguen a la cara en cada fotograma. */
  private placeLids() {
    if (this.eyes.visible) return
    const face = this.eyes.parent!
    face.updateWorldMatrix(true, false)
    const height = this.isDestroyed ? LID_OPEN : LID_OPEN * this.lidOpen
    this.lids[0].set(new Vector3(0, -1, 0), height).applyMatrix4(face.matrixWorld)
    this.lids[1].set(new Vector3(0, 1, 0), height).applyMatrix4(face.matrixWorld)
  }

  private showFace(face: Face) {
    this.eyes.visible = face === 'eyes'
    for (const [name, symbol] of Object.entries(this.symbols)) symbol.visible = name === face
  }

  /** Mueve el robot entero, con la postura que tenía, alrededor del centro del cuerpo. */
  private die(dt: number) {
    this.deadTime += dt
    const center = this.body.position
    const flight = MathUtils.clamp((this.deadTime - SHOCK_TIME) / FLIGHT_TIME, 0, 1)
    const side = this.up.clone().cross(this.heading)
    const offset = this.up.clone().multiplyScalar(flight * 1.1)
    if (flight === 0) offset.addScaledVector(side, Math.sin(this.deadTime * 95) * 0.035)
    this.object.scale.setScalar(1 - flight ** 2)
    this.object.quaternion.setFromAxisAngle(side, -flight * 7)
    const turned = center.clone().multiply(this.object.scale).applyQuaternion(this.object.quaternion)
    this.object.position.copy(center).add(offset).sub(turned)
  }

  /** Se sacude echando chispas y sus piezas salen volando, cada una por su lado. */
  private burst(dt: number) {
    this.deadTime += dt
    const time = this.deadTime - JOLT_TIME
    if (time < 0) {
      const side = this.up.clone().cross(this.heading)
      this.object.position.copy(side).multiplyScalar(Math.sin(this.deadTime * 95) * 0.045)
        .addScaledVector(this.up, Math.abs(Math.sin(this.deadTime * 41)) * 0.05)
      this.shine(0.35 + 0.3 * Math.sin(this.deadTime * 38))
      return
    }
    if (!this.pieces.length) this.breakUp()
    this.shine(0.5 * Math.max(0, 1 - time * 4))
    const left = 1 - Math.min(1, time / BURST_TIME) ** 3
    for (const { part, from, size, velocity, spin } of this.pieces) {
      part.position.copy(from).addScaledVector(velocity, time).addScaledVector(this.up, -2.6 * time * time)
      part.rotateOnAxis(spin, 9 * dt)
      part.scale.copy(size).multiplyScalar(left)
    }
  }

  private breakUp() {
    this.object.position.set(0, 0, 0)
    const random = () => new Vector3().randomDirection()
    const parts = [this.body, ...this.legs.flatMap(({ foot, knee, thigh, shin }) => [foot, knee, thigh, shin])]
    this.pieces = parts.map((part) => ({
      part,
      from: part.position.clone(),
      size: part.scale.clone(),
      velocity: part.position.clone().sub(this.body.position).setLength(part === this.body ? 0 : 1.3)
        .addScaledVector(this.up, 2).addScaledVector(random(), 0.5),
      spin: random(),
    }))
  }

  private shine(intensity: number) {
    for (const material of this.skin) material.emissiveIntensity = intensity
  }

  /** Ha terminado la animación de su final: ya se ha apagado, ha salido despedido o se ha hecho pedazos. */
  get settled(): boolean {
    if (this.mood === 'dead') return this.deadTime >= SHOCK_TIME + FLIGHT_TIME
    if (this.mood === 'shocked') return this.deadTime >= JOLT_TIME + BURST_TIME
    return this.mood !== 'asleep' || this.height - SLEEP_HEIGHT < 0.01
  }

  private get isDestroyed(): boolean {
    return this.mood === 'dead' || this.mood === 'shocked'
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
    this.float += (Number(this.wading && this.mood !== 'asleep') - this.float) * (1 - Math.exp(-3 * dt))
    bob += this.float * (0.03 + Math.sin(this.time * 1.9) * 0.025)
    const at = this.position.clone().addScaledVector(this.up, this.height + bob)
    const clear = at.clone()
    if (this.mood !== 'asleep') keepClear(this.surface, clear, BODY_CLEARANCE)
    // En un rincón cerrado la salida cambia de lado de golpe: se suaviza para que el cuerpo no tiemble.
    this.nudge.lerp(clear.sub(at), 1 - Math.exp(-NUDGE_SPEED * dt))
    this.body.position.copy(at).add(this.nudge)
    const lean = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.min(speed, 1.5) * 0.1)
    this.body.quaternion.setFromRotationMatrix(this.frame()).multiply(lean).multiply(new Quaternion().setFromEuler(this.sway))
      .multiply(new Quaternion().setFromEuler(new Euler(Math.sin(this.time * 1.5) * 0.1 * this.float, 0, Math.sin(this.time * 1.1) * 0.13 * this.float)))
  }

  private poseFace(dt: number) {
    this.nextBlink -= dt
    if (this.nextBlink < (this.eyes.visible ? -0.12 : -0.17)) this.nextBlink = 1.5 + Math.random() * 3
    const open = this.mood === 'asleep' ? 0.12 : this.mood === 'happy' ? 0.45 : this.nextBlink < 0 ? 0.1 : 1
    this.eyes.scale.y += (open - this.eyes.scale.y) * (1 - Math.exp(-30 * dt))
    const lid = this.nextBlink < 0 ? -dt / LID_TIME : dt / LID_TIME
    this.lidOpen = MathUtils.clamp(this.lidOpen + lid, 0, 1)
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
    keepClear(this.surface, knee, KNEE_CLEARANCE)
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

/** Color plano que no depende de la luz, como en una pantalla; solo le añade brillo el cristal del visor. */
function screenMaterial(color: string | Color): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: '#000', emissive: color, roughness: VISOR_ROUGHNESS })
}

/**
 * Hace que el dibujo refleje la luz con la curva del visor y no con la suya:
 * así el reflejo del cristal pasa por delante sin cortarse.
 */
function underGlass(material: MeshStandardMaterial, face: Object3D) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.faceMatrix = { value: face.matrixWorld }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 faceMatrix;')
      .replace('#include <normal_vertex>', `
        vec3 onFace = ((modelMatrix * vec4(position, 1.0)).xyz - faceMatrix[3].xyz) * mat3(faceMatrix);
        onFace.x /= ${(VISOR_WIDTH ** 2).toFixed(4)};
        vNormal = mat3(viewMatrix) * mat3(faceMatrix) * onFace;`)
  }
}

/** Parte de un dibujo de la cara. */
function lit(geometry: SphereGeometry | CapsuleGeometry, color: string): Mesh {
  return new Mesh(geometry, screenMaterial(color))
}

/** Pone un dibujo en el sitio de cada ojo. */
function pair(draw: () => Group): Group {
  const group = new Group()
  for (const x of [-1, 1]) {
    const one = draw()
    one.position.set(x * 0.085, 0, 0.212)
    one.rotation.y = x * 0.36
    group.add(one)
  }
  return group
}

/** Ojos en «x»: sin batería. */
function crosses(): Group {
  return pair(() => {
    const cross = new Group()
    for (const turn of [-1, 1]) {
      const bar = lit(new CapsuleGeometry(0.018, 0.085, 6, 12), '#ff2f45')
      bar.rotation.z = (turn * Math.PI) / 4
      cross.add(bar)
    }
    return cross
  })
}

/** Símbolo de pausa. */
function bars(): Group {
  const group = new Group()
  for (const x of [-1, 1]) {
    const bar = lit(new CapsuleGeometry(0.024, 0.09, 6, 16), '#7df3ff')
    bar.position.set(x * 0.05, 0, 0.222)
    group.add(bar)
  }
  return group
}

/** Calaveras cabezonas y simpáticas. */
function skulls(): Group {
  return pair(() => {
    const skull = new Group()
    const part = (radius: number, color: string, at: [number, number, number], scale: [number, number, number]) => {
      const mesh = lit(new SphereGeometry(radius, 24, 16), color)
      mesh.position.set(...at)
      mesh.scale.set(...scale)
      skull.add(mesh)
    }
    const bone = '#fff1dc'
    const hole = '#2b3350'
    part(0.058, bone, [0, 0.014, 0], [1.08, 0.95, 0.4])
    // Tres dientes redondos.
    for (const x of [-1, 0, 1]) part(0.0155, bone, [x * 0.021, -0.046, 0.002], [0.85, 1.25, 0.8])
    for (const x of [-1, 1]) part(0.0195, hole, [x * 0.026, 0.006, 0.019], [0.9, 1.15, 0.5])
    part(0.0065, hole, [0, -0.02, 0.021], [1.2, 0.9, 0.5])
    return skull
  })
}
