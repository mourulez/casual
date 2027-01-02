import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, RingGeometry, Vector3,
} from 'three'
import type { Bolt, Cactus } from './cactus.ts'
import { Charger } from './charger.ts'
import { Flag } from './flag.ts'
import { Garden } from './garden.ts'
import { Puffs } from './jet.ts'
import { Land } from './land.ts'
import type { Level } from './level.ts'
import { meshSurface } from './mesh.ts'
import { PalmTree } from './palm.ts'
import type { Raft } from './raft.ts'
import type { Port } from './robot.ts'
import { Sea } from './sea.ts'
import { newShade, paintShade } from './shade.ts'
import { Star } from './star.ts'
import type { Surface, SurfacePoint } from './surface.ts'

const Z = new Vector3(0, 0, 1)
/** Lo fina que es la malla de la forma. */
export const MESH_CELL = 0.085
/** Color de los aros del suelo. */
const RING = '#fff3cf'
/** Bocanadas de humo por segundo con los motores encendidos. */
const SMOKE = 26
/** Brillo de la forma al ganar. */
const SHINE = 0.28
// Un color por cara ayuda a orientarse al girar la forma.
const FACES: [Vector3, Color][] = [
  [new Vector3(0, 1, 0), new Color('#9fd8c4')],
  [new Vector3(0, -1, 0), new Color('#8f8fc9')],
  [new Vector3(0, 0, 1), new Color('#f7a88f')],
  [new Vector3(0, 0, -1), new Color('#f5cf86')],
  [new Vector3(1, 0, 0), new Color('#e58aa0')],
  [new Vector3(-1, 0, 0), new Color('#86b8de')],
]

/** La forma y todo lo que hay sobre ella, salvo el robot. */
export class World {
  readonly object = new Group()
  readonly shape: Mesh<BufferGeometry, MeshStandardMaterial>
  /** Radio de la esfera que envuelve la forma. */
  readonly radius: number
  /** Sombra del robot. */
  readonly shade = newShade()

  private readonly surface: Surface
  private readonly stars: Star[]
  private readonly flag: Flag
  private readonly puffs = new Puffs()
  /** Humo de los motores que falta por soltar. */
  private smoke = 0
  private readonly palm?: PalmTree
  private celebrating = false
  /** Tierra y agua, si el nivel las tiene. */
  private readonly land?: Land
  private readonly sea?: Sea
  private readonly charger?: Charger
  private readonly garden?: Garden

  constructor({ surface, stars, goal, relief, charger, rafts = [], cacti = [] }: Level) {
    this.surface = surface
    if (relief) {
      this.land = new Land(relief, rafts.length, this.shade)
      this.sea = new Sea(relief, rafts.length, this.shade)
      this.shape = this.land.ground
      this.radius = relief.half.y
      this.object.add(this.land.object, this.sea.object)
      if (relief.trunk) {
        this.palm = new PalmTree(relief, this.shade)
        this.object.add(this.palm.object)
      }
    } else {
      const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.75, emissive: '#ffdf9e', emissiveIntensity: 0 })
      material.onBeforeCompile = (shader) => paintShade(shader, this.shade)
      const { geometry, radius } = shapeGeometry(surface)
      this.shape = new Mesh(geometry, material)
      this.radius = radius
    }

    if (charger) {
      this.charger = new Charger(surface, charger)
      this.object.add(this.charger.object)
    }

    if (cacti.length) {
      this.garden = new Garden(surface, cacti.length)
      this.object.add(this.garden.object)
    }

    this.stars = stars.map((at) => {
      const { point, normal } = surface.project(at)
      const ring = this.decal(point, 0.15, 0.2)
      ring.material.transparent = true
      const star = new Star(point, normal, ring)
      this.object.add(star.mesh, ring)
      return star
    })

    const { point, normal } = surface.project(goal)
    this.flag = new Flag(point, normal)
    this.object.add(this.shape, this.puffs.mesh, this.flag.object, this.decal(point, 0, 0.3), this.decal(point, 0.34, 0.39))
  }

  /** Pone la sombra del robot donde pisa o donde caería; `height`, lo alto que va. */
  castShade({ point, up, height }: { point: Vector3; up: Vector3; height: number }) {
    this.shade.spot.value.copy(point)
    this.shade.up.value.copy(up)
    this.shade.lift.value = height
  }

  /** Pone las plataformas en su sitio. */
  float(rafts: Raft[]) {
    this.land?.float(rafts)
    this.sea?.float(rafts)
  }

  /** Lo que puede tapar al robot. */
  get solids(): Mesh[] {
    return [this.shape, ...(this.charger?.solids ?? []), ...(this.palm?.solids ?? [])]
  }

  /** Mueve el cable del panel solar. `port`: dónde está enchufado, o nada si ya se ha soltado. */
  charge(dt: number, port: Port | null) {
    this.charger?.update(dt, port)
  }

  /** Mueve los cactus y la energía que sueltan, que vuela hacia el robot al cogerla. */
  tend(dt: number, cacti: Cactus[], bolts: Bolt[], robot: Vector3, up: Vector3) {
    this.garden?.update(dt, cacti, bolts, robot, up)
  }

  /** Un cactus ha saltado en pedazos. */
  shatter({ position, up }: Cactus) {
    this.puffs.ring(position, up, 14, 2)
  }

  /** El robot ha caído al agua en `at`. */
  electrify(at: Vector3) {
    this.sea?.electrify(at)
  }

  /** Mece las hojas de la palmera, que se apartan del robot. `body`: el centro de su cuerpo. */
  rustle(dt: number, body: Vector3) {
    this.palm?.update(dt, body)
  }

  /** Humo a ras de suelo, al despegar o al aterrizar. */
  puff({ point, normal }: SurfacePoint, strength: number) {
    this.puffs.ring(point, normal, 12, strength)
  }

  /** Humo de los motores mientras empujan. */
  exhaust(dt: number, feet: Vector3, up: Vector3) {
    this.smoke += dt * SMOKE
    for (; this.smoke > 1; this.smoke--) this.puffs.trail(feet, up)
  }

  dispose() {
    this.object.removeFromParent()
    this.object.traverse((child) => {
      if (!(child instanceof Mesh)) return
      child.geometry.dispose()
      child.material.dispose()
      if (child instanceof InstancedMesh) child.dispose()
    })
  }

  /** El robot toca la bandera. */
  celebrate(robot: Vector3) {
    this.celebrating = true
    this.flag.celebrate(robot)
  }

  /** Deja la bandera y las estrellas en su sitio para volver a empezar. */
  reset() {
    this.celebrating = false
    this.flag.reset()
    this.puffs.reset()
    this.sea?.reset()
    for (const star of this.stars) star.reset()
  }

  take(index: number) {
    this.stars[index].taken = true
  }

  /** `robot`: lo que tiene debajo. */
  update(dt: number, { point, normal }: SurfacePoint) {
    for (const star of this.stars) star.update(dt, point, normal)
    this.flag.update(dt)
    this.puffs.update(dt)
    this.land?.update(dt)
    this.sea?.update(dt)
    const { material } = this.shape
    material.emissiveIntensity += ((this.celebrating ? SHINE : 0) - material.emissiveIntensity) * (1 - Math.exp(-3 * dt))
  }

  /** Aro pegado al suelo, que se adapta a su curvatura. */
  private decal(center: Vector3, inner: number, outer: number): Mesh<BufferGeometry, MeshBasicMaterial> {
    const { point, normal } = this.surface.project(center)
    const geometry = new RingGeometry(inner, outer, 48, 3)
    const turn = new Quaternion().setFromUnitVectors(Z, normal)
    const { position } = geometry.attributes
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i).applyQuaternion(turn).add(point)
      const on = this.surface.project(p)
      on.point.addScaledVector(on.normal, 0.01)
      position.setXYZ(i, on.point.x, on.point.y, on.point.z)
    }
    geometry.computeBoundingSphere()
    return new Mesh(geometry, new MeshBasicMaterial({ color: RING, side: DoubleSide }))
  }
}

function shapeGeometry(surface: Surface): { geometry: BufferGeometry; radius: number } {
  const { vertices, quads } = meshSurface(surface, MESH_CELL)
  const colors = vertices.flatMap(({ normal }) => {
    const color = new Color(0, 0, 0)
    for (const [axis, tint] of FACES) color.add(tint.clone().multiplyScalar(Math.max(0, normal.dot(axis)) ** 2))
    return color.toArray()
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices.flatMap((v) => v.point.toArray()), 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(vertices.flatMap((v) => v.normal.toArray()), 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]))
  geometry.computeBoundingSphere()
  return { geometry, radius: Math.max(...vertices.map(({ point }) => point.length())) }
}
