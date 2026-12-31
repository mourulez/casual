import {
  CapsuleGeometry, DataTexture, DoubleSide, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion,
  SRGBColorSpace, Vector3,
} from 'three'
import type { BufferAttribute, BufferGeometry } from 'three'

const Y = new Vector3(0, 1, 0)
/** Asoma sobre el robot, pero cabe en pantalla también cuando queda tumbada hacia un lado. */
const HEIGHT = 0.98
const POLE_RADIUS = 0.018
const CLOTH_WIDTH = 0.46
const CLOTH_HEIGHT = 0.3
/** Cuadros de la tela a lo ancho y a lo alto: con sus medidas salen cuadrados. */
const CHECKS = [6, 4]
/** Rigidez y freno del palo: vibra unas cuantas veces antes de pararse. */
const STIFFNESS = 95
const DAMPING = 2.4
/** Lo máximo que se aparta la punta. */
const MAX_BEND = 0.65
/** Lo que sube al ganar, para que la tela ondee por encima del robot, que queda centrado debajo. */
const LIFT = 0.2
/** El viento sopla siempre hacia la derecha de la pantalla: la tela se ve bien se gire como se gire la forma. */
const WIND = new Vector3(1, 0, 0.3).normalize()

/** Bandera a cuadros de la meta. El palo es flexible, como los de golf; todo se mueve por código. */
export class Flag {
  readonly object = new Group()
  private readonly pole: Mesh<BufferGeometry, MeshStandardMaterial>
  private readonly poleRest: BufferAttribute
  private readonly cloth: Mesh<PlaneGeometry, MeshStandardMaterial>
  private readonly clothRest: BufferAttribute
  /** Desvío de la punta (x, z) y su velocidad. */
  private readonly bend = new Vector3()
  private readonly speed = new Vector3()
  /** Tras tocarla el robot, ondea con más fuerza. */
  private excited = false
  private readonly ground: Vector3
  private lift = 0
  /** Hacia dónde ondea la tela. */
  private readonly flow = new Vector3(1, 0, 0)
  private lastTip?: Vector3
  private phase = 0

  constructor(point: Vector3, normal: Vector3) {
    this.ground = point
    this.object.position.copy(point)
    this.object.quaternion.setFromUnitVectors(Y, normal)
    const pole = new CapsuleGeometry(POLE_RADIUS, HEIGHT, 6, 12, 16).translate(0, HEIGHT / 2, 0)
    this.pole = new Mesh(pole, new MeshStandardMaterial({ color: '#2b3350', roughness: 0.4 }))
    this.poleRest = pole.attributes.position.clone() as BufferAttribute
    const cloth = new PlaneGeometry(1, 1, 20, 8).translate(0.5, -0.5, 0)
    this.cloth = new Mesh(cloth, new MeshStandardMaterial({
      map: checkers, roughness: 0.8, side: DoubleSide, emissive: '#ffffff', emissiveMap: checkers, emissiveIntensity: 0.4,
    }))
    this.clothRest = cloth.attributes.position.clone() as BufferAttribute
    for (const mesh of [this.pole, this.cloth]) {
      mesh.frustumCulled = false
      this.object.add(mesh)
    }
    this.pose()
  }

  reset() {
    this.excited = false
    this.lift = 0
    this.object.position.copy(this.ground)
    this.bend.set(0, 0, 0)
    this.speed.set(0, 0, 0)
    this.lastTip = undefined
  }

  /** El robot, que está en `robot`, choca con el palo: se dobla hacia el otro lado y vuelve. */
  celebrate(robot: Vector3) {
    this.excited = true
    const away = this.object.position.clone().sub(robot).applyQuaternion(this.object.quaternion.clone().invert())
    this.speed.add(away.setY(0).setLength(5))
  }

  update(dt: number) {
    if (dt <= 0) return
    this.lift += ((this.excited ? LIFT : 0) - this.lift) * (1 - Math.exp(-7 * dt))
    this.object.position.copy(this.ground).addScaledVector(Y.clone().applyQuaternion(this.object.quaternion), this.lift)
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
    }

    const wind = WIND.clone().applyQuaternion(toLocal).setY(0)
    // De frente al viento no hay un lado mejor que otro: se queda como estaba.
    if (wind.length() < 0.25) wind.copy(this.flow)
    wind.normalize().addScaledVector(drag, 0.25).addScaledVector(this.speed, -0.15)
    const flow = this.flow.lerp(wind, 1 - Math.exp(-6 * dt))
    if (flow.lengthSq() < 1e-4) flow.set(1, 0, 0)
    flow.normalize()
    this.phase += dt * (this.excited ? 15 : 7.5)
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
    const strength = this.excited ? 0.075 : 0.055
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
  }
}

/** Lo que mide cada cuadro en la textura: de sobra para que sus bordes salgan nítidos. */
const CHECK_PIXELS = 32
/** La comparten todas las banderas. */
const checkers = checkerTexture()

function checkerTexture(): DataTexture {
  const [width, height] = CHECKS.map((count) => count * CHECK_PIXELS)
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const dark = (Math.floor((i % width) / CHECK_PIXELS) + Math.floor(i / width / CHECK_PIXELS)) % 2
    data.set(dark ? [21, 24, 31, 255] : [255, 255, 255, 255], i * 4)
  }
  const texture = new DataTexture(data, width, height)
  texture.colorSpace = SRGBColorSpace
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}
