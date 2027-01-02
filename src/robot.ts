import {
  BufferAttribute, BufferGeometry, Color, Euler, Group, MathUtils, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3,
} from 'three'
import type { Object3D } from 'three'
import { below } from './flight.ts'
import { HURT, hurtHop, hurtTilt } from './hurt.ts'
import { Jet } from './jet.ts'
import type { Level } from './level.ts'
import { meshes } from './robot-mesh.ts'
import { Screen } from './screen.ts'
import type { Face } from './screen.ts'
import { spinTwist, spread } from './spin.ts'
import { keepClear, signedDistance } from './surface.ts'
import type { Surface } from './surface.ts'

// Tamaño general del robot; el resto de medidas están a escala 1. Las exportadas también dan forma a sus piezas,
// que modela tools/robot.ts: tras cambiarlas hay que ejecutar `npm run robot`.
export const SIZE = 1.35
export const BODY_RADIUS = 0.22
export const BODY_FLATNESS = 0.92
/** La cara mira un poco hacia arriba para que se vea desde la cámara. */
export const FACE_TILT = -0.6
export const FOOT_RADIUS = 0.08
export const KNEE_RADIUS = 0.043
/** Largo del muslo y de la espinilla. */
export const BONE = 0.2
/** Del centro del cuerpo a cada cadera. */
export const HIP_DISTANCE = 0.204
/** Dirección de una cadera en ejes del cuerpo: algo atrás y abajo, para dejar sitio al cristal. */
export const hipDirection = ({ x, z }: Vector3) =>
  new Vector3(Math.sign(x) * Math.cos(HIP_YAW), -0.284, Math.sign(z) * Math.sin(HIP_YAW)).normalize()
const HIP_YAW = MathUtils.degToRad(28)
/** Ranura USB tumbada en la espalda: lo que mira hacia arriba, medio largo y redondeo. */
export const PLUG = { lift: 0.5, half: 0.03, radius: 0.021 }
/** Hacia dónde mira la ranura, en ejes del cuerpo, y lo que queda del centro. */
export const PLUG_OUT = new Vector3(0, Math.sin(PLUG.lift), -Math.cos(PLUG.lift))
export const PLUG_REACH = BODY_RADIUS / Math.hypot(PLUG_OUT.y / BODY_FLATNESS, PLUG_OUT.z)
/** Color y brillo de cada parte. */
export const PAINT = {
  shell: { color: '#fff6ea', roughness: 0.35 },
  dark: { color: '#2b3350', roughness: 0.25 },
  accent: { color: '#ff8f70', roughness: 0.4 },
  gasket: { color: '#15181f', roughness: 0.9 },
}
export const BODY_HEIGHT = 0.29 * SIZE
const SLEEP_HEIGHT = 0.2 * SIZE
/** Hueco mínimo entre el centro del cuerpo y cualquier pared. */
const BODY_CLEARANCE = 0.25 * SIZE
/** Agachado, el cuerpo puede acercarse más. */
const BODY_LOW = 0.2 * SIZE
const NUDGE_SPEED = 20
const KNEE_CLEARANCE = 0.045 * SIZE
const FOOT_REACH = 0.36 * SIZE
const THIGH = BONE * SIZE
const SHIN = BONE * SIZE
/** Segundos de camino que se anticipan; compensan el suavizado del giro. */
const LOOK_AHEAD = 0.07
/** Lo que dura un paso, y la velocidad desde la que los da más deprisa. */
const STEP_TIME = 0.15
const BRISK = 2.4
const STEP_TRIGGER = 0.12
const STEP_LIFT = 0.13

/** Segundos que tardan en cerrarse o en abrirse las cortinas de los dibujos de la cara. */
const LID_TIME = 0.11
/** Al morir tiembla un momento y después sale despedido. */
const SHOCK_TIME = 0.35
const FLIGHT_TIME = 0.9
/** El rayo lo sacude un poco más y luego salta en pedazos. */
const JOLT_TIME = 0.5
const BURST_TIME = 0.8

/** Lo que un pie busca apoyo hacia arriba y hacia abajo. */
const FOOT_SEARCH = 0.42
/** Pisa las paredes algo más abajo de donde topa con ellas. */
const WALL_DROP = 0.2
/** Puntos del suelo con los que decide cómo inclinarse. */
const STANCE = 8
/** Lo que se agacha al encender los motores y al aterrizar. */
const CROUCH = 0.68
/** En el aire las patas caen de la cadera por su peso, casi estiradas. Cuánto se abren hacia fuera quieto en el aire, subiendo y cayendo. */
const HANG = { still: 0.16, rising: 0.06, falling: 0.3 }
/** Lo que mide la pata colgando, respecto a estirada del todo: la rodilla queda suelta, y como mucho se encoge un poco con los meneos. */
const RELAXED = 0.98
const SLACK = 0.95
/** Velocidades a las que el aire ya las cierra o las abre del todo. */
const WIND = { rising: 5, falling: 3 }
/** Cada pata es un péndulo flojo: la inercia la deja atrás al arrancar y la lanza al frenar, y el aire la arrastra. Cada diagonal, a su ritmo. */
const LOOSE = { stiffness: [48, 74], damping: 3.2, inertia: [0.16, 0.24], drag: 0.12, most: 0.3 }
/** Al ir a tocar suelo se tensan y vuelven a la postura de pie: empiezan a la primera altura y están listas en la segunda. */
const BRACE = { stiffness: 700, damping: 44, from: 0.62, ready: 0.2 }
/** Buscan el suelo algo más abajo que de pie. Una diagonal se planta un poco antes que la otra, a estas alturas. */
const LAND_REACH = 1.2
const TOUCH = [0.15, 0.07]
/** Al caer, el cuerpo sigue bajando sobre las patas y rebota: muelle, freno, parte del golpe que recibe y lo más que se hunde. */
const CUSHION = { stiffness: 230, damping: 17, share: 0.75, least: 0.7 }
/** Voltereta al soltarse del techo, en radianes por segundo: nunca más lenta que `least`. */
const FLIP = { least: 4, ease: 5 }
/**
 * El molinillo. La fuerza centrífuga levanta las patas hasta `open`, en radianes desde la vertical. Al acelerar se quedan
 * atrás y al frenar se adelantan: `lag`, lo que se retrasan por cada radián por segundo de cambio en un segundo, y `most`, el máximo.
 */
const WHIRL = { open: 1.62, lag: 0.0075, most: 0.6, stiffness: 420, damping: 24, lean: 0.12 }
/** Lo que alcanza la pata sin quedar recta. */
const LEG_REACH = (THIGH + SHIN) * 0.985
/** Sitio que necesita la tobera entre el pie y el suelo. */
const JET_ROOM = 0.07
/** La llama se va apagando cuando queda menos batería que esto. */
const FADING = 0.15

/** Tumbado de espaldas, lo que queda el centro del cuerpo por debajo de donde está de pie. */
const LYING_DROP = 0.07
/** Color con el que se ilumina al darle el rayo y al golpearse. */
const GLARE = { shock: '#8a6bff', hurt: '#ff3b30' }

const Y = new Vector3(0, 1, 0)

export type Mood = 'normal' | 'asleep' | 'happy' | 'dead' | 'shocked'
/** Trozo suelto cuando el rayo lo destruye. */
interface Piece {
  part: Object3D
  from: Vector3
  size: Vector3
  velocity: Vector3
  spin: Vector3
}

/** Dónde se enchufa el cable. */
export interface Port {
  at: Vector3
  out: Vector3
  wide: Vector3
}

interface Leg {
  /** Dirección de la pata respecto al cuerpo (z = delante). */
  side: Vector3
  /** Lo mismo para la cadera. */
  hip: Vector3
  /** Las patas en diagonal comparten grupo y se mueven a la vez. */
  pair: number
  planted: Vector3
  from: Vector3
  /** Progreso del paso; 1 = pie apoyado. */
  step: number
  /** Hacia dónde apunta el dedo de fuera: solo gira con el pie en el aire. */
  toe: Vector3
  foot: Mesh
  knee: Mesh
  thigh: Mesh
  shin: Mesh
  jet: Jet
  /** En el aire, el pie respecto al cuerpo (y = arriba) y su velocidad. */
  hang: Vector3
  swing: Vector3
}

/** Robot de cuatro patas. Todo el movimiento se calcula aquí; no hay clips de animación. */
export class Robot {
  readonly object = new Group()
  /** Punto de la superficie sobre el que está el cuerpo. */
  readonly position = new Vector3()
  /** Contento da vueltas y brinca; dormido se apaga; `dead` y `shocked` son los dos finales en los que acaba destruido. */
  mood: Mood = 'normal'
  /** Cara fija, para los retratos; si no hay, depende del ánimo. */
  face?: Face
  /** Balanceo del cuerpo sobre las patas, para los retratos. */
  readonly sway = new Euler()
  /** Carga de 0 a 1; se ve en el color de los ojos. */
  charge = 1
  /** Los micromotores empujan, o están a punto. */
  thrusting = false
  airborne = false
  /** Altura a la que planea hacia el suelo; infinita si está subiendo. */
  falling = Infinity
  /** Segundos que lleva haciendo el molinillo; nada si no lo hace. */
  spin: number | null = null
  /** Segundos desde que se golpeó, nada si ya se le ha pasado, y hacia dónde lo lanzó el golpe. */
  hurt: number | null = null
  readonly blow = new Vector3()

  /** Lo que pisa. */
  private readonly surface: Surface
  /** En el aire, la gravedad tira hacia aquí. */
  private readonly core: Surface
  /** Lo mismo que pisa con las esquinas en curva, para inclinarse poco a poco. */
  private readonly path: Surface
  /** Altura media del corro de los pies respecto al punto que pisa, y la que ya ha tomado el cuerpo. */
  private midLevel = 0
  private level = 0
  private readonly body = new Group()
  private readonly screen = new Screen()
  /** Lo abiertos que están los ojos y las cortinas de los demás dibujos. */
  private squint = 1
  private lids = 1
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
  /** Cuánto cuelga de los motores en vez de apoyarse, y cuánto empujan, de 0 a 1. */
  private lifted = 0
  private thrust = 0
  /** Lo tensas que están las patas para aterrizar, de 0 a 1. */
  private brace = 0
  /** Velocidad sobre el suelo, en ejes del robot. */
  private readonly drift = new Vector3()
  /** Velocidad completa en ejes del robot, para la inercia de las patas. */
  private readonly motion = new Vector3()
  /** Velocidad a la que sube o baja el cuerpo sobre las patas. */
  private heave = 0
  /** Se está dando la vuelta en el aire: se ha soltado del techo o de una pared. */
  private tumbling = false
  /** Lo que lleva girado el cuerpo en el molinillo, a qué velocidad y cuánto se retrasan las patas. */
  private twist = 0
  private twistSpeed = 0
  private lag = 0
  /** Lo abiertas que están las patas por el giro, de 0 a 1. */
  private whirl = 0
  /** Segundos desde que empezó a destruirse. */
  private deadTime = 0
  private pieces: Piece[] = []
  /** Lo que se ilumina cuando le da el rayo. */
  private readonly skin: MeshStandardMaterial[]

  constructor({ surface, core = surface, path = surface }: Pick<Level, 'surface' | 'core' | 'path'>) {
    this.surface = surface
    this.core = core
    this.path = path
    const paint = paintMaterial()
    this.skin = [paint, this.screen.material]
    this.shine(0)
    shapes ??= loadShapes()
    const add = (parent: Object3D, shape: keyof typeof shapes, material = paint) => {
      const mesh = new Mesh(shapes[shape], material)
      mesh.castShadow = true
      parent.add(mesh)
      return mesh
    }

    add(this.body, 'body')
    add(this.body, 'glass', this.screen.material).rotation.x = FACE_TILT
    this.body.scale.setScalar(SIZE)
    this.object.add(this.body)
    this.legs = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, z], i) => {
      const side = new Vector3(x, 0, z).normalize()
      return {
        side,
        hip: hipDirection(side).multiplyScalar(HIP_DISTANCE * SIZE),
        pair: i % 2,
        planted: new Vector3(),
        from: new Vector3(),
        step: 1,
        toe: new Vector3(),
        foot: add(this.object, 'foot'),
        knee: add(this.object, 'knee'),
        thigh: add(this.object, 'thigh'),
        shin: add(this.object, 'shin'),
        jet: new Jet(),
        hang: new Vector3(),
        swing: new Vector3(),
      }
    })
    for (const { foot, jet } of this.legs) foot.add(jet.object)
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
    this.thrusting = this.airborne = false
    this.lifted = this.thrust = 0
    this.midLevel = this.level = 0
    this.brace = 1
    this.falling = Infinity
    this.drift.set(0, 0, 0)
    this.motion.set(0, 0, 0)
    this.heave = 0
    this.tumbling = false
    this.spin = this.hurt = null
    this.object.visible = true
    this.twist = this.twistSpeed = this.lag = this.whirl = 0
    this.deadTime = 0
    for (const { part, size } of this.pieces) part.scale.copy(size)
    this.pieces = []
    this.shine(0)
    this.squint = 1
    this.lids = 1
    this.object.position.set(0, 0, 0)
    this.object.quaternion.identity()
    this.object.scale.setScalar(1)
    for (const leg of this.legs) {
      leg.planted.copy(this.home(leg))
      leg.step = 1
      leg.jet.reset()
      leg.toe.copy(leg.side).applyMatrix4(this.frame())
    }
  }

  /** Sus pies han cambiado de sitio sin que el cuerpo se mueva: no cuenta como caminar. */
  carry(by: Vector3) {
    this.lastPosition.add(by)
    for (const leg of this.legs) {
      leg.planted.add(by)
      leg.from.add(by)
    }
  }

  /** Lo lleva una plataforma alrededor del planeta: va entero con ella, sin dar pasos. */
  ride(turn: Quaternion) {
    for (const v of [this.position, this.lastPosition, this.up, this.heading]) v.applyQuaternion(turn)
    for (const leg of this.legs) for (const v of [leg.planted, leg.from, leg.toe]) v.applyQuaternion(turn)
  }

  /** Lo que era arriba ha cambiado de golpe: se da la vuelta alrededor de su cuerpo. */
  tumble() {
    this.tumbling = true
  }

  /** La ranura USB de la espalda: dónde está, hacia dónde sale el enchufe y hacia dónde es ancha. */
  get port(): Port {
    const { position, quaternion } = this.body
    const out = PLUG_OUT.clone().applyQuaternion(quaternion)
    return { at: position.clone().addScaledVector(out, PLUG_REACH * SIZE), out, wide: new Vector3(1, 0, 0).applyQuaternion(quaternion) }
  }

  /** Con las patas en el aire, vuele o no. */
  private get loose(): boolean {
    return this.airborne || this.tumbling || this.stunned
  }

  /** Aún no se ha puesto de pie tras un golpe. */
  private get stunned(): boolean {
    return this.hurt !== null && this.hurt < HURT.end - 0.12
  }

  /** Toca suelo cayendo a `speed`: lo amortigua con las patas. */
  land(speed: number) {
    this.heave = -speed * CUSHION.share
  }

  /** `look`: dirección (en el espacio de la forma) hacia la que debe mirar. */
  update(dt: number, look: Vector3) {
    this.time += dt
    if (this.isDestroyed) {
      for (const { jet } of this.legs) jet.update(dt, false, 0)
      if (this.mood === 'dead') this.die(dt)
      else this.burst(dt)
      this.lids = 1
      this.showFace()
      return
    }
    const velocity = this.position.clone().sub(this.lastPosition).divideScalar(dt)
    this.velocity.lerp(velocity, 1 - Math.exp(-14 * dt))
    this.lastPosition.copy(this.position)

    // Mira un poco por delante para inclinarse a tiempo al entrar en un rincón o cruzar una arista.
    const ahead = this.position.clone().addScaledVector(this.velocity, LOOK_AHEAD)
    if (this.tumbling) this.flip(dt)
    else this.up.lerp(this.uprightAt(ahead), 1 - Math.exp(-10 * dt)).normalize()
    this.turn(dt, look)
    this.updateSpin(dt)
    this.updateFlight(dt)
    if (!this.loose) this.updateSteps(dt)
    this.poseBody(dt)
    this.poseFace(dt)
    for (const leg of this.legs) this.poseLeg(leg)
    this.poseHurt()
  }

  /** Cae de espaldas y se levanta: gira entero, con la postura que tenga, alrededor del centro del cuerpo. */
  private poseHurt() {
    const { object, hurt } = this
    const time = hurt ?? HURT.safe
    // Mientras no le pueden hacer daño, parpadea.
    object.visible = time < HURT.end || hurt === null || Math.sin(time * 38) > -0.3
    this.shine(time < HURT.fall ? 0.75 * (1 - time / HURT.fall) : 0, GLARE.hurt)
    if (time >= HURT.end) {
      object.position.set(0, 0, 0)
      object.quaternion.identity()
      return
    }
    const center = this.body.position
    const tilt = hurtTilt(time)
    object.quaternion.setFromAxisAngle(this.up.clone().cross(this.heading), -tilt)
    object.position.copy(center).addScaledVector(this.up, hurtHop(time) - LYING_DROP * Math.min(1, Math.abs(tilt)))
      .sub(center.clone().applyQuaternion(object.quaternion))
  }

  /** Hacia dónde va a quedar su espalda cuando acabe de darse la vuelta. */
  private get righted(): Vector3 {
    return (this.airborne ? this.core : this.path).project(this.position).normal
  }

  private flip(dt: number) {
    const target = this.righted
    const angle = this.up.angleTo(target)
    // Boca abajo del todo se puede girar hacia cualquier lado: da una voltereta hacia delante.
    const axis = this.up.clone().cross(angle > 2.8 ? this.heading : target).normalize()
    const step = Math.min(angle, (FLIP.least + angle * FLIP.ease) * dt)
    this.up.applyAxisAngle(axis, step)
    this.heading.applyAxisAngle(axis, step)
    if (angle - step < 0.05) this.tumbling = false
  }

  /** Hacia dónde queda su espalda en un punto. */
  private uprightAt(p: Vector3): Vector3 {
    if (this.airborne) return this.core.project(p).normal
    const { point, normal } = this.path.project(p)
    // La perpendicular al corro de puntos donde caen los pies: un escalón lo inclina un poco, no lo tumba contra la pared.
    const side = new Vector3().crossVectors(this.up, this.heading).normalize()
    const ring = Array.from({ length: STANCE }, (_, i) => {
      const angle = (i / STANCE) * Math.PI * 2
      const at = point.clone().addScaledVector(this.heading, Math.cos(angle) * FOOT_REACH).addScaledVector(side, Math.sin(angle) * FOOT_REACH)
      return this.path.project(this.path.dry?.(at) ?? at).point.sub(point)
    })
    const middle = ring.reduce((sum, at) => sum.add(at), new Vector3()).divideScalar(STANCE)
    this.midLevel = MathUtils.clamp(middle.dot(this.up), -0.2, 0.2)
    const plane = new Vector3()
    ring.forEach((at, i) => plane.add(at.clone().cross(ring[(i + 1) % STANCE])))
    // Al dar la vuelta a un borde fino, el corro se reparte entre las dos caras y no vale.
    return plane.lengthSq() > 1e-6 && plane.dot(this.up) > 0 && plane.normalize().dot(normal) > 0.8 ? plane : normal
  }

  /** Lo que toca ver en la pantalla. */
  private get shown(): Face {
    return this.face ?? (this.mood === 'asleep' || this.stunned ? 'crosses' : this.isDestroyed ? 'skulls' : 'eyes')
  }

  private showFace() {
    this.screen.show(this.shown, { charge: this.charge, squint: this.squint, lids: this.lids })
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

  private shine(intensity: number, color = GLARE.shock) {
    for (const material of this.skin) {
      material.emissive.set(color)
      material.emissiveIntensity = intensity
    }
  }

  /** Ha terminado la animación de su final: ya se ha apagado, ha salido despedido o se ha hecho pedazos. */
  get settled(): boolean {
    if (this.mood === 'dead') return this.deadTime >= SHOCK_TIME + FLIGHT_TIME
    if (this.mood === 'shocked') return this.deadTime >= JOLT_TIME + BURST_TIME
    return this.mood !== 'asleep' || (!this.loose && this.height - SLEEP_HEIGHT < 0.01)
  }

  private get isDestroyed(): boolean {
    return this.mood === 'dead' || this.mood === 'shocked'
  }

  private turn(dt: number, look: Vector3) {
    this.heading.projectOnPlane(this.up).normalize()
    const target = (this.stunned ? this.blow.clone().negate() : look.clone()).projectOnPlane(this.up)
    if (this.mood === 'happy') {
      this.heading.applyAxisAngle(this.up, 5 * dt)
    } else if (this.mood === 'normal' && target.length() > 0.15) {
      target.normalize()
      const angle = Math.atan2(this.heading.clone().cross(target).dot(this.up), this.heading.dot(target))
      this.heading.applyAxisAngle(this.up, angle * (1 - Math.exp(-(this.stunned ? 22 : 7) * dt)))
    }
  }

  private updateSpin(dt: number) {
    const before = this.twist
    if (this.spin !== null) this.twist = spinTwist(this.spin)
    else {
      // Una vuelta entera es como ninguna. Si algo lo ha cortado a medias, vuelve a su sitio por el lado más corto.
      this.twist = Math.atan2(Math.sin(this.twist), Math.cos(this.twist)) * Math.exp(-14 * dt)
      if (Math.abs(this.twist) < 1e-4) this.twist = 0
    }
    const speed = this.spin === null ? 0 : (this.twist - before) / dt
    const lag = MathUtils.clamp(-(speed - this.twistSpeed) / dt * WHIRL.lag, -WHIRL.most, WHIRL.most)
    this.twistSpeed = speed
    this.lag += (lag - this.lag) * (1 - Math.exp(-22 * dt))
    const whirl = this.loose ? spread(speed) : 0
    this.whirl += (whirl - this.whirl) * (1 - Math.exp(-28 * dt))
  }

  /** Hacia dónde mira el cuerpo, con lo que lleve girado. Los pies en el suelo no giran con él. */
  private facing(): Quaternion {
    return new Quaternion().setFromRotationMatrix(this.frame()).multiply(new Quaternion().setFromAxisAngle(Y, this.twist))
  }

  private frame(): Matrix4 {
    return new Matrix4().makeBasis(this.up.clone().cross(this.heading), this.up, this.heading)
  }

  /** Dónde debería apoyarse un pie según la posición y la velocidad del cuerpo. `drop`: lo que le falta para tocar suelo. */
  private home(leg: Leg, drop = 0): Vector3 {
    const offset = leg.side.clone().multiplyScalar(FOOT_REACH).applyMatrix4(this.frame())
    const center = this.position.clone().addScaledVector(drop ? this.velocity.clone().projectOnPlane(this.up) : this.velocity, 0.12).addScaledVector(this.up, -drop)
    const at = center.add(offset)
    return this.foothold(this.surface.dry?.(at) ?? at)
  }

  private updateFlight(dt: number) {
    this.lifted += (Number(this.loose) - this.lifted) * (1 - Math.exp(-(this.loose ? 30 : 18) * dt))
    this.thrust += (Number(this.thrusting) - this.thrust) * (1 - Math.exp(-10 * dt))
    const brace = this.airborne ? 1 - MathUtils.smoothstep(this.falling, BRACE.ready, BRACE.from) : Number(!this.stunned)
    this.brace += (brace - this.brace) * (1 - Math.exp(-30 * dt))
    const motion = this.velocity.clone().applyQuaternion(this.facing().invert())
    // Lo que cambia por girar no es un tirón.
    const jolt = motion.clone().sub(this.motion).multiplyScalar(this.spin === null ? 1 : 0)
    this.motion.copy(motion)
    for (const leg of this.legs) {
      // Las toberas se recogen antes de pisar.
      leg.jet.update(dt, this.thrusting || (this.airborne && this.spin === null && this.falling > 1), this.thrusting ? MathUtils.lerp(0.35, 1, MathUtils.smoothstep(this.charge, 0, FADING)) : 0)
      if (!this.loose) {
        if (this.lifted < 0.01) {
          leg.hang.copy(this.standing(leg))
          leg.swing.set(0, 0, 0)
        }
        continue
      }
      this.dangle(leg, dt, jolt)
      leg.step = 1
      // Los pies ya apuntan a donde caerían, y el que toca suelo se queda ahí.
      if (!this.airborne) leg.planted.copy(this.home(leg))
      else if (this.falling < BRACE.from && this.falling > TOUCH[leg.pair]) leg.planted.copy(this.home(leg, this.falling))
      leg.toe.copy(leg.side).applyMatrix4(this.frame())
    }
  }

  /** Dónde queda el pie, respecto al cuerpo, con el robot de pie. */
  private standing({ side }: Leg): Vector3 {
    return side.clone().multiplyScalar(FOOT_REACH).setY(-BODY_HEIGHT)
  }

  /** `jolt`: lo que ha cambiado la velocidad del cuerpo, en sus ejes. */
  private dangle(leg: Leg, dt: number, jolt: Vector3) {
    const { side, hip, pair, hang, swing } = leg
    const { brace, whirl } = this
    // Nunca se quedan quietas: cada una va un poco a su aire.
    const wander = (speed: number, shift: number) => Math.sin(this.time * speed + side.x * 1.7 + side.z * 2.9 + shift)
    const { y } = this.motion
    const wind = MathUtils.clamp(Math.abs(y) / (y > 0 ? WIND.rising : WIND.falling), 0, 1)
    const blown = y > 0 ? HANG.rising : HANG.falling
    const ankle = FOOT_RADIUS * SIZE * 0.8
    const loose = side.clone().multiplyScalar(MathUtils.lerp(HANG.still, blown, wind)).setY(-1)
      .setLength((THIGH + SHIN) * RELAXED).add(hip)
    loose.y -= ankle
    loose.add(new Vector3(wander(2.7, 0) * 0.07, wander(3.4, 1) * 0.05, wander(2.2, 2) * 0.07))
      .add(this.drift.clone().multiplyScalar(-LOOSE.drag).clampLength(0, LOOSE.most))
    if (whirl > 1e-3) {
      // De colgando a horizontal en arco, no en línea recta: la pata no se encoge por el camino.
      const angle = MathUtils.lerp(HANG.still, WHIRL.open, whirl)
      const flung = side.clone().applyAxisAngle(Y, this.lag).multiplyScalar(Math.sin(angle)).setY(-Math.cos(angle))
      const sole = flung.clone().multiplyScalar(whirl).addScaledVector(Y, whirl - 1).setLength(ankle)
      loose.lerp(flung.multiplyScalar((THIGH + SHIN) * RELAXED).add(hip).add(sole), Math.min(1, whirl * 4))
    }
    const landing = this.standing(leg)
    landing.y *= LAND_REACH
    const target = loose.lerp(landing, brace)
    swing.addScaledVector(jolt, -LOOSE.inertia[pair] * (1 - brace))
    const turning = this.spin !== null
    const stiffness = MathUtils.lerp(turning ? WHIRL.stiffness : LOOSE.stiffness[pair], BRACE.stiffness, brace)
    const damping = MathUtils.lerp(turning ? WHIRL.damping : LOOSE.damping, BRACE.damping, brace)
    swing.addScaledVector(target.sub(hang), stiffness * dt).multiplyScalar(Math.exp(-damping * dt))
    hang.addScaledVector(swing, dt)
  }

  /** Dónde pisar cerca de un punto. Busca el rellano de debajo, no la pared de un escalón. */
  private foothold(p: Vector3): Vector3 {
    // La pata sale del cuerpo: si por el camino hay una pared, pisa en ella y no al otro lado.
    const from = this.position.clone().addScaledVector(this.up, BODY_HEIGHT)
    const over = p.clone().addScaledVector(this.up, FOOT_SEARCH)
    const seen = reachable(this.surface, from, over)
    if (seen.distanceTo(over) > 1e-3) return this.surface.project(seen.addScaledVector(this.up, -WALL_DROP)).point
    const { point, normal } = below(this.surface, over, this.up)
    if (normal.dot(this.up) > 0.6 && Math.abs(point.clone().sub(p).dot(this.up)) < FOOT_SEARCH) return point
    return this.surface.project(reachable(this.surface, over, p)).point
  }

  private updateSteps(dt: number) {
    const pace = Math.max(1, this.velocity.length() / BRISK) / STEP_TIME
    for (const leg of this.legs) {
      if (leg.step >= 1) continue
      leg.step = Math.min(1, leg.step + dt * pace)
      leg.toe.lerp(leg.side.clone().applyMatrix4(this.frame()), 1 - Math.exp(-17 * dt))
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
    const crouch = (this.thrusting || this.spin !== null) && !this.airborne
    this.level += ((this.airborne ? 0 : this.midLevel * 0.7) - this.level) * (1 - Math.exp(-10 * dt))
    const target = this.mood === 'asleep' ? SLEEP_HEIGHT : BODY_HEIGHT
    if (crouch) {
      this.height += (BODY_HEIGHT * CROUCH - this.height) * (1 - Math.exp(-32 * dt))
    } else {
      this.heave = (this.heave + (target - this.height) * CUSHION.stiffness * dt) * Math.exp(-CUSHION.damping * dt)
      this.height = Math.max(Math.min(target, BODY_HEIGHT * CUSHION.least), this.height + this.heave * dt)
    }
    const speed = this.velocity.length() * (1 - this.lifted)
    let bob = Math.sin(this.time * (this.mood === 'asleep' ? 1.6 : 2.6)) * 0.007
    bob += Math.sin(this.time * 21) * 0.01 * Math.min(1, speed)
    if (this.mood === 'happy') bob += Math.abs(Math.sin(this.time * 7)) * 0.09
    const at = this.position.clone().addScaledVector(this.tumbling ? this.righted : this.up, this.height + bob + this.level)
    const clear = at.clone()
    if (this.mood !== 'asleep') keepClear(this.surface, clear, Math.min(BODY_CLEARANCE, Math.max(BODY_LOW, this.height * 0.95)))
    // En un rincón cerrado la salida cambia de lado de golpe: se suaviza para que el cuerpo no tiemble.
    this.nudge.lerp(clear.sub(at), 1 - Math.exp(-NUDGE_SPEED * dt))
    this.body.position.copy(at).add(this.nudge)
    const lean = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.min(speed, 1.5) * 0.1)
    // Volando se inclina hacia donde va, como un dron.
    const drift = this.drift.copy(this.velocity).projectOnPlane(this.up).applyQuaternion(new Quaternion().setFromRotationMatrix(this.frame()).invert())
    const tilt = Math.min(drift.length(), 3) * 0.13 * this.lifted
    if (tilt > 1e-4) lean.multiply(new Quaternion().setFromAxisAngle(new Vector3(drift.z, 0, -drift.x).normalize(), tilt))
    // En el molinillo se ladea un poco, como una peonza.
    if (this.whirl > 1e-3) lean.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), this.whirl * WHIRL.lean))
    lean.multiply(new Quaternion().setFromAxisAngle(Y, this.twist))
    this.body.quaternion.setFromRotationMatrix(this.frame()).multiply(lean).multiply(new Quaternion().setFromEuler(this.sway))
  }

  private poseFace(dt: number) {
    this.nextBlink -= dt
    if (this.nextBlink < (this.shown === 'eyes' ? -0.12 : -0.17)) this.nextBlink = 1.5 + Math.random() * 3
    const open = this.mood === 'happy' || this.spin !== null ? 0.45 : this.nextBlink < 0 ? 0.1 : 1
    this.squint += (open - this.squint) * (1 - Math.exp(-30 * dt))
    this.lids = MathUtils.clamp(this.lids + (this.nextBlink < 0 ? -dt : dt) / LID_TIME, 0, 1)
    this.showFace()
  }

  private poseLeg(leg: Leg) {
    if (leg.step < 1) {
      const t = MathUtils.smoothstep(leg.step, 0, 1)
      const between = leg.from.clone().lerp(this.home(leg), t)
      // Al pasar de una cara a otra, por delante de la pared y no por dentro.
      leg.planted.copy(this.surface.project(reachable(this.surface, this.body.position, between)).point)
    }
    const ground = this.surface.project(leg.planted)
    const lift = leg.step < 1 ? Math.sin(leg.step * Math.PI) * STEP_LIFT : 0
    leg.foot.position.copy(ground.point).addScaledVector(ground.normal, lift)
    if (lift > 0) leg.foot.position.copy(reachable(this.surface, this.body.position, leg.foot.position))
    leg.foot.quaternion.copy(basis(ground.normal, leg.toe))
    if (this.lifted > 0.01) this.hangFoot(leg)
    const sole = new Vector3(0, 1, 0).applyQuaternion(leg.foot.quaternion)

    const out = leg.side.clone().applyQuaternion(this.body.quaternion)
    const hip = this.body.position.clone().add(leg.hip.clone().applyQuaternion(this.body.quaternion))
    const ankle = leg.foot.position.clone().addScaledVector(sole, FOOT_RADIUS * SIZE * 0.8)
    // Colgando, la rodilla deja de tirar hacia arriba y cae hacia fuera.
    const bend = out.addScaledVector(this.up, 1 - 0.8 * this.lifted * (1 - this.brace) * (1 - this.whirl)).normalize()
    const knee = solveKnee(hip, ankle, bend.clone())
    keepClear(this.surface, knee, KNEE_CLEARANCE)
    leg.knee.position.copy(knee)
    // Por dónde se dobla. Con la pata estirada del todo no se sabe, y decide `bend`.
    const crook = hip.clone().add(ankle).multiplyScalar(0.5).sub(knee).addScaledVector(bend, -1e-3)
    stretch(leg.thigh, hip, knee, crook)
    stretch(leg.shin, knee, ankle, crook)
  }

  /** En el aire los pies cuelgan del cuerpo, pero no se inclinan con él: tiran hacia abajo. */
  private hangFoot({ foot, side, hang, hip, pair }: Leg) {
    const { whirl } = this
    const turn = this.facing()
    const shake = Math.sin(this.time * 83 + side.x * 2 + side.z) * 0.004 * this.thrust
    const from = this.body.position.clone().add(hip.clone().applyQuaternion(this.body.quaternion))
    const ankle = this.up.clone().multiplyScalar(FOOT_RADIUS * SIZE * 0.8)
    // Con la pata abierta por el giro, el tobillo queda hacia dentro y no encima del pie.
    if (whirl > 1e-3) {
      const inward = hip.clone().sub(hang).applyQuaternion(turn).setLength(ankle.length())
      ankle.lerp(inward, whirl).setLength(inward.length())
    }
    const at = hang.clone().applyQuaternion(turn).add(this.body.position).addScaledVector(this.up, shake)
    at.add(ankle).sub(from).clampLength((THIGH + SHIN) * SLACK * (1 - this.brace), LEG_REACH).add(from).sub(ankle)
    // Ni atraviesa la pared de al lado.
    at.copy(reachable(this.surface, this.body.position, at))
    // Junto al suelo aún no hay sitio para estirarse: la pata se despliega según sube.
    keepClear(this.surface, at, JET_ROOM * (1 - this.brace))
    // La pezuña acompaña a la pata, y la llama con ella.
    const up = from.sub(at).normalize().multiplyScalar(0.8 * (1 - this.brace)).addScaledVector(this.up, 1 - 0.95 * whirl).normalize()
    // Al bajar, cada pie se clava en su sitio antes de que llegue el cuerpo.
    const contact = 1 - MathUtils.smoothstep(this.falling, TOUCH[pair], TOUCH[pair] + 0.16)
    foot.position.lerp(at, this.lifted * (1 - contact))
    foot.quaternion.slerp(basis(up, side.clone().applyQuaternion(turn).addScaledVector(this.up, whirl)), this.lifted * (1 - contact))
  }
}

/** Hasta dónde se llega en línea recta de un punto a otro sin entrar en la forma. */
function reachable(surface: Surface, from: Vector3, to: Vector3): Vector3 {
  const way = to.clone().sub(from)
  const length = way.length()
  if (length < 1e-6) return to.clone()
  way.divideScalar(length)
  const at = from.clone()
  for (let gone = 0; gone < length; ) {
    const room = signedDistance(surface, at)
    if (room < 4e-3) return at
    const step = Math.min(length - gone, Math.max(4e-3, room * 0.95))
    at.addScaledVector(way, step)
    gone += step
  }
  return at
}

/** IK de dos huesos: posición de la rodilla, doblada hacia `bend`. */
export function solveKnee(hip: Vector3, ankle: Vector3, bend: Vector3): Vector3 {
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

/** Giro con el eje y en `up` y el z lo más cerca posible de `front`. */
export function basis(up: Vector3, front: Vector3): Quaternion {
  const z = front.clone().projectOnPlane(up).normalize()
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(up.clone().cross(z), up, z))
}

/** Lleva un hueso de `from` a `to`, abierto hacia `crook`. */
export function stretch(mesh: Object3D, from: Vector3, to: Vector3, crook: Vector3) {
  const dir = to.clone().sub(from)
  const length = dir.length()
  mesh.position.copy(from).addScaledVector(dir, 0.5)
  mesh.scale.y = length
  mesh.quaternion.copy(basis(dir.divideScalar(length), crook))
}

/** El color y el brillo van en cada vértice: así cada parte del robot es una sola malla. */
export function paintMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float gloss;\nvarying float vGloss;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGloss = gloss;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGloss;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vGloss;')
  }
  return material
}

/** Las comparten todos los robots. */
let shapes: ReturnType<typeof loadShapes>

/** Deshace lo que guarda tools/robot.ts. */
function unpack(name: keyof typeof meshes, scale: [number, number, number]): BufferGeometry {
  const paints = Object.values(PAINT).map(({ color, roughness }) => ({ color: new Color(color), roughness }))
  const { vertices, indices, reach, data } = meshes[name]
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0)).buffer
  const shape = new BufferGeometry()
  const position = Float32Array.from(new Int16Array(bytes, 0, vertices * 3), (value) => (value / 32767) * reach)
  shape.setAttribute('position', new BufferAttribute(position, 3))
  shape.setAttribute('normal', new BufferAttribute(new Int16Array(bytes, vertices * 6, vertices * 3), 3, true))
  shape.setIndex(new BufferAttribute(new Uint16Array(bytes, vertices * 12, indices), 1))
  const rest = vertices * 12 + indices * 2
  if (name === 'glass') {
    shape.setAttribute('screen', new BufferAttribute(Float32Array.from(new Int16Array(bytes, rest, vertices * 2), (value) => (value / 32767) * 2), 2))
    shape.setAttribute('rim', new BufferAttribute(new Int16Array(bytes, rest + vertices * 4, vertices), 1, true))
  } else {
    const paint = [...new Uint8Array(bytes, rest, vertices)].map((i) => paints[i])
    shape.setAttribute('color', new BufferAttribute(Float32Array.from(paint.flatMap(({ color }) => color.toArray())), 3))
    shape.setAttribute('gloss', new BufferAttribute(Float32Array.from(paint, ({ roughness }) => roughness), 1))
  }
  return shape.scale(...scale)
}

function loadShapes() {
  // El cuerpo se escala entero y los huesos miden 1 de largo.
  return {
    body: unpack('body', [1, 1, 1]),
    glass: unpack('glass', [1, 1, 1]),
    thigh: unpack('thigh', [SIZE, 1, SIZE]),
    shin: unpack('shin', [SIZE, 1, SIZE]),
    knee: unpack('knee', [SIZE, SIZE, SIZE]),
    foot: unpack('foot', [SIZE, SIZE, SIZE]),
  }
}

/** Cristal y patas para los otros robots de la familia, con las patas más ligeras. */
export const spareShapes = () => ({
  glass: unpack('glass', [1, 1, 1]),
  thigh: unpack('thighLight', [SIZE, 1, SIZE]),
  shin: unpack('shinLight', [SIZE, 1, SIZE]),
  foot: unpack('footLight', [SIZE, SIZE, SIZE]),
})
