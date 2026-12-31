import { ExtrudeGeometry, MathUtils, Mesh, MeshStandardMaterial, Quaternion, Shape, Vector3 } from 'three'
import type { BufferGeometry, MeshBasicMaterial } from 'three'

const Y = new Vector3(0, 1, 0)
/** Altura a la que flota sobre la superficie. */
export const HEIGHT = 0.3
/** Altura sobre el suelo, encima de la cabeza del robot, a la que acaba al recogerla. */
const OVERHEAD = 1.05
const COLLECT_TIME = 0.75
/** Del centro a la punta. */
export const STAR_RADIUS = 0.18

/** Estrella que flota y gira; al recogerla vuela sobre el robot y desaparece. */
export class Star {
  readonly mesh = new Mesh(
    starGeometry(),
    new MeshStandardMaterial({ color: '#ffc93d', roughness: 0.35, emissive: '#ff9d00', emissiveIntensity: 0.35 }),
  )
  taken = false

  /** Punto de la superficie sobre el que flota. */
  private readonly point: Vector3
  private readonly normal: Vector3
  /** Aro del suelo; se desvanece al recogerla. */
  private readonly ring: Mesh<BufferGeometry, MeshBasicMaterial>
  private time = 0
  /** Progreso de la recogida, de 0 a 1. */
  private collected = 0

  constructor(point: Vector3, normal: Vector3, ring: Mesh<BufferGeometry, MeshBasicMaterial>) {
    this.point = point
    this.normal = normal
    this.ring = ring
    this.update(0, point, normal)
  }

  reset() {
    this.taken = false
    this.collected = 0
  }

  /** `robot` y `up`: dónde pisa el robot y hacia dónde es arriba allí. */
  update(dt: number, robot: Vector3, up: Vector3) {
    this.time += dt
    if (this.taken) this.collected = Math.min(1, this.collected + dt / COLLECT_TIME)
    const t = this.collected
    const { mesh } = this
    mesh.visible = t < 1
    this.ring.visible = t < 0.5
    this.ring.material.opacity = 1 - MathUtils.smoothstep(t, 0, 0.5)
    if (!mesh.visible) return
    const flight = MathUtils.smoothstep(t, 0, 0.6)
    const hover = HEIGHT + Math.sin(this.time * 2.2) * 0.03
    mesh.position.copy(this.point).addScaledVector(this.normal, hover)
      .lerp(robot.clone().addScaledVector(up, OVERHEAD), flight)
    mesh.quaternion.setFromUnitVectors(Y, this.normal)
      .slerp(new Quaternion().setFromUnitVectors(Y, up), flight)
    mesh.rotateY(this.time * 1.4 + t * t * 14)
    // Crece un poco al soltarse y se encoge al final.
    mesh.scale.setScalar((1 + Math.sin(Math.min(1, t / 0.6) * Math.PI) * 0.4) * (1 - MathUtils.smoothstep(t, 0.6, 1)) + 1e-4)
  }
}

function starGeometry(): ExtrudeGeometry {
  const shape = new Shape()
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 ? 0.08 : 0.15
    const angle = (i * Math.PI) / 5 + Math.PI / 2
    shape[i ? 'lineTo' : 'moveTo'](Math.cos(angle) * radius, Math.sin(angle) * radius)
  }
  shape.closePath()
  const geometry = new ExtrudeGeometry(shape, { depth: 0.035, bevelSize: 0.027, bevelThickness: 0.027, bevelSegments: 5 })
  return geometry.center()
}
