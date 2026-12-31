import { Color, Group, InstancedMesh, LatheGeometry, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, SphereGeometry, Vector2, Vector3 } from 'three'

const Y = new Vector3(0, 1, 0)

/** Micromotor que sale de la base de una pezuña: tobera y llama. Se cuelga del pie. */
export class Jet {
  readonly object = new Group()
  private readonly flame = new Group()
  /** Cuánto ha salido la tobera y cuánto empuja la llama, de 0 a 1. */
  private out = 0
  private power = 0
  private time = Math.random() * 9

  constructor() {
    const nozzle = new Mesh(
      lathe([[0, 0.03], [0.036, 0.03], [0.038, -0.012], [0.056, -0.05], [0.057, -0.058], [0.049, -0.058], [0.03, -0.02], [0, -0.016]]),
      new MeshStandardMaterial({ color: '#2b3350', roughness: 0.35 }),
    )
    const rim = new Mesh(
      lathe([[0.053, -0.045], [0.062, -0.05], [0.063, -0.061], [0.055, -0.066], [0.05, -0.058]]),
      new MeshStandardMaterial({ color: '#ff8f70', roughness: 0.4 }),
    )
    nozzle.castShadow = rim.castShadow = true
    // Dos gotas, una dentro de otra: simples y planas, como el resto del juego.
    const drop = (width: number, length: number, color: string, order: number) => {
      const mesh = new Mesh(
        lathe([[0, 0], [0.75, -0.02], [1, -0.16], [0.86, -0.42], [0.45, -0.76], [0, -1]]),
        new MeshBasicMaterial({ color, transparent: true, opacity: order ? 1 : 0.85, depthWrite: false }),
      )
      mesh.scale.set(width, length, width)
      mesh.renderOrder = order
      return mesh
    }
    this.flame.add(drop(0.066, 0.4, '#ff7a2e', 0), drop(0.042, 0.25, '#fff3b0', 1))
    this.flame.position.y = -0.045
    this.object.add(nozzle, rim, this.flame)
    this.reset()
  }

  reset() {
    this.out = this.power = 0
    this.object.visible = false
  }

  update(dt: number, out: boolean, power: number) {
    this.time += dt
    this.out = MathUtils.clamp(this.out + (out ? dt / 0.14 : -dt / 0.22), 0, 1)
    this.power += ((out ? power : 0) - this.power) * (1 - Math.exp(-16 * dt))
    this.object.visible = this.out > 0
    // Sale con un pequeño rebote.
    const slide = MathUtils.smoothstep(this.out, 0, 1) + Math.sin(this.out * Math.PI) * 0.25
    this.object.position.y = 0.05 * (1 - slide)
    this.object.scale.setScalar(0.4 + 0.6 * this.out)
    const flicker = 1 + Math.sin(this.time * 61) * 0.1 + Math.sin(this.time * 97) * 0.08
    this.flame.visible = this.power > 0.03
    this.flame.scale.set(0.6 + 0.45 * this.power, this.power * flicker, 0.6 + 0.45 * this.power)
  }
}

function lathe(profile: [number, number][]): LatheGeometry {
  return new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)).reverse(), 24)
}

interface Puff {
  at: Vector3
  velocity: Vector3
  size: number
  age: number
  life: number
}

const PUFFS = 48

/** Nubecillas de humo: al despegar, al aterrizar y bajo los motores. */
export class Puffs {
  readonly mesh = new InstancedMesh(
    new SphereGeometry(1, 14, 10),
    new MeshStandardMaterial({ color: '#fffaf2', roughness: 1, emissive: new Color('#fff1e2'), emissiveIntensity: 0.35 }),
    PUFFS,
  )
  private puffs: Puff[] = []

  constructor() {
    this.mesh.frustumCulled = false
    this.mesh.count = 0
  }

  reset() {
    this.puffs = []
    this.mesh.count = 0
  }

  /** Corona de humo a ras de suelo. */
  ring(point: Vector3, normal: Vector3, count: number, strength: number) {
    const turn = new Quaternion().setFromUnitVectors(Y, normal)
    for (let i = 0; i < count; i++) {
      const angle = ((i + Math.random() * 0.6) / count) * Math.PI * 2
      const out = new Vector3(Math.cos(angle), 0, Math.sin(angle)).applyQuaternion(turn)
      this.add(point.clone().addScaledVector(out, 0.24).addScaledVector(normal, 0.05),
        out.multiplyScalar(strength * (0.8 + Math.random() * 0.5)).addScaledVector(normal, 0.25), 0.06 + Math.random() * 0.05, 0.5 + Math.random() * 0.25)
    }
  }

  /** Bocanada que baja desde los motores. */
  trail(point: Vector3, normal: Vector3) {
    const spread = new Vector3().randomDirection().multiplyScalar(0.22).projectOnPlane(normal)
    this.add(point.clone().add(spread), spread.clone().multiplyScalar(1.2).addScaledVector(normal, -0.5), 0.035 + Math.random() * 0.03, 0.4)
  }

  private add(at: Vector3, velocity: Vector3, size: number, life: number) {
    if (this.puffs.length >= PUFFS) this.puffs.shift()
    this.puffs.push({ at, velocity, size, age: 0, life })
  }

  update(dt: number) {
    this.puffs = this.puffs.filter((puff) => (puff.age += dt) < puff.life)
    const matrix = new Matrix4()
    this.puffs.forEach(({ at, velocity, size, age, life }, i) => {
      at.addScaledVector(velocity, dt)
      velocity.multiplyScalar(Math.exp(-3.5 * dt))
      const t = age / life
      const scale = size * Math.min(1, t * 5) * (1 + t) * (1 - t ** 3)
      this.mesh.setMatrixAt(i, matrix.makeScale(scale, scale, scale).setPosition(at))
    })
    this.mesh.count = this.puffs.length
    this.mesh.instanceMatrix.needsUpdate = true
  }
}
