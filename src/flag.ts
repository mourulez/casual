import { CapsuleGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three'
import type { BufferAttribute, BufferGeometry } from 'three'

const Y = new Vector3(0, 1, 0)
/** Asoma sobre el robot, pero cabe en pantalla también cuando queda tumbada hacia un lado. */
const HEIGHT = 0.98
const POLE_RADIUS = 0.018
const CLOTH_WIDTH = 0.46
const CLOTH_HEIGHT = 0.3
/** Rigidez y freno del palo: vibra unas cuantas veces antes de pararse. */
const STIFFNESS = 95
const DAMPING = 2.4
/** Lo máximo que se aparta la punta. */
const MAX_BEND = 0.65
/** Lo que puede volver hacia el robot sin atravesarlo. */
const ROBOT_GAP = 0.12
/** El viento sopla siempre hacia la derecha de la pantalla: la tela se ve bien se gire como se gire la forma. */
const WIND = new Vector3(1, 0, 0.3).normalize()

/** Bandera de la meta. El palo es flexible, como los de golf; todo se mueve por código. */
export class Flag {
  readonly object = new Group()
  /** Puntos de la bandera que se pueden tocar con el dedo, en las coordenadas de `object`. */
  readonly handles = [new Vector3(), new Vector3()]
  private readonly pole: Mesh<BufferGeometry, MeshStandardMaterial>
  private readonly poleRest: BufferAttribute
  private readonly cloth: Mesh<PlaneGeometry, MeshStandardMaterial>
  private readonly clothRest: BufferAttribute
  /** Desvío de la punta (x, z) y su velocidad. */
  private readonly bend = new Vector3()
  private readonly speed = new Vector3()
  /** Tras tocarla el robot, ondea con más fuerza y hacia el lado contrario, para no taparlo. */
  private away?: Vector3
  /** Hacia dónde ondea la tela. */
  private readonly flow = new Vector3(1, 0, 0)
  private lastTip?: Vector3
  private phase = 0

  constructor(point: Vector3, normal: Vector3) {
    this.object.position.copy(point)
    this.object.quaternion.setFromUnitVectors(Y, normal)
    const pole = new CapsuleGeometry(POLE_RADIUS, HEIGHT, 6, 12, 16).translate(0, HEIGHT / 2, 0)
    this.pole = new Mesh(pole, new MeshStandardMaterial({ color: '#2b3350', roughness: 0.4 }))
    this.poleRest = pole.attributes.position.clone() as BufferAttribute
    const cloth = new PlaneGeometry(1, 1, 20, 8).translate(0.5, -0.5, 0)
    this.cloth = new Mesh(cloth, new MeshStandardMaterial({
      color: '#ffffff', roughness: 0.8, side: DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.18,
    }))
    this.clothRest = cloth.attributes.position.clone() as BufferAttribute
    for (const mesh of [this.pole, this.cloth]) {
      mesh.castShadow = true
      mesh.frustumCulled = false
      this.object.add(mesh)
    }
    this.pose()
  }

  reset() {
    this.away = undefined
    this.bend.set(0, 0, 0)
    this.speed.set(0, 0, 0)
    this.lastTip = undefined
  }

  /** Empuja la punta. `push` va en las coordenadas de la forma, como la posición de la bandera. */
  hit(push: Vector3) {
    this.speed.add(this.flatten(push))
  }

  /** El robot, que está en `robot`, choca con el palo. */
  celebrate(robot: Vector3) {
    this.away = this.flatten(this.object.position.clone().sub(robot)).normalize()
    this.speed.addScaledVector(this.away, 5)
  }

  /** Pasa una dirección de la forma al plano del suelo de la bandera. */
  private flatten(direction: Vector3): Vector3 {
    return direction.clone().applyQuaternion(this.object.quaternion.clone().invert()).setY(0)
  }

  update(dt: number) {
    if (dt <= 0) return
    this.object.updateWorldMatrix(true, false)
    const toLocal = this.object.getWorldQuaternion(new Quaternion()).invert()

    // Al girar la forma, el aire frena la bandera y la dobla hacia atrás.
    const tip = this.object.localToWorld(new Vector3(0, HEIGHT, 0))
    const drag = tip.clone().sub(this.lastTip ?? tip).divideScalar(-dt).applyQuaternion(toLocal).setY(0)
    this.lastTip = tip
    const rest = drag.clone().multiplyScalar(0.05).clampLength(0, 0.35)

    // Pasos cortos para que el muelle no se dispare si el móvil va lento.
    const steps = Math.ceil(dt / 0.01)
    for (let i = 0; i < steps; i++) {
      const h = dt / steps
      this.speed.addScaledVector(this.bend.clone().sub(rest), -STIFFNESS * h).multiplyScalar(Math.exp(-DAMPING * h))
      this.bend.addScaledVector(this.speed, h).clampLength(0, MAX_BEND)
      // Al volver rebota en el robot.
      const inside = this.away ? -ROBOT_GAP - this.bend.dot(this.away) : 0
      if (this.away && inside > 0) {
        this.bend.addScaledVector(this.away, inside)
        this.speed.addScaledVector(this.away, Math.max(0, -this.speed.dot(this.away)) * 1.7)
      }
    }

    const wind = this.away?.clone() ?? WIND.clone().applyQuaternion(toLocal).setY(0)
    // De frente al viento no hay un lado mejor que otro: se queda como estaba.
    if (wind.length() < 0.25) wind.copy(this.flow)
    wind.normalize().addScaledVector(drag, 0.25).addScaledVector(this.speed, -0.15)
    const flow = this.flow.lerp(wind, 1 - Math.exp(-6 * dt))
    if (flow.lengthSq() < 1e-4) flow.set(1, 0, 0)
    flow.normalize()
    this.phase += dt * (this.away ? 15 : 7.5)
    this.pose()
  }

  /** Punto del palo a la altura `s`; se dobla más cuanto más arriba, sin estirarse. */
  private along(s: number): Vector3 {
    const t = Math.max(0, s / HEIGHT)
    return new Vector3(0, s - (2 * this.bend.lengthSq() * t ** 3) / (3 * HEIGHT), 0).addScaledVector(this.bend, t * t)
  }

  private pose() {
    const pole = this.pole.geometry.attributes.position
    for (let i = 0; i < pole.count; i++) {
      const p = this.along(this.poleRest.getY(i))
      pole.setXYZ(i, p.x + this.poleRest.getX(i), p.y, p.z + this.poleRest.getZ(i))
    }
    pole.needsUpdate = true
    this.pole.geometry.computeVertexNormals()

    const cloth = this.cloth.geometry.attributes.position
    const side = new Vector3().crossVectors(Y, this.flow)
    const strength = this.away ? 0.075 : 0.055
    for (let i = 0; i < cloth.count; i++) {
      const u = this.clothRest.getX(i)
      // Se estrecha hacia la punta y acaba redondeada.
      const width = (1 - 0.2 * u) * Math.sqrt(1 - Math.max(0, (u - 0.8) / 0.2) ** 2 * 0.75)
      const v = 0.5 + (-this.clothRest.getY(i) - 0.5) * width
      const wave = Math.sin(u * 7.5 - this.phase + v * 0.9) * strength * Math.sqrt(u) * Math.min(1, u * 4)
      const p = this.along(HEIGHT - v * CLOTH_HEIGHT)
        .addScaledVector(this.flow, u * CLOTH_WIDTH)
        .addScaledVector(side, wave)
      p.y += Math.sin(u * 5 - this.phase * 0.8) * 0.014 * u - 0.04 * u * u
      cloth.setXYZ(i, p.x, p.y, p.z)
    }
    cloth.needsUpdate = true
    this.cloth.geometry.computeVertexNormals()

    this.handles[0].copy(this.along(HEIGHT - CLOTH_HEIGHT / 2)).addScaledVector(this.flow, CLOTH_WIDTH / 2)
    this.handles[1].copy(this.along(HEIGHT * 0.45))
  }
}
