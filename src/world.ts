import {
  Box3, BufferGeometry, CircleGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, RingGeometry, Vector3,
} from 'three'
import type { WebGLProgramParametersWithUniforms } from 'three'
import { BeachBall } from './beach-ball.ts'
import type { Beam } from './beam.ts'
import { beltAttribute, BELT_SPEED, paintBelt } from './belt.ts'
import { Bolt } from './bolt.ts'
import { Flag } from './flag.ts'
import { Puffs } from './jet.ts'
import { lavaLift, Lava, paintGlow } from './lava.ts'
import { PIECE_EDGE } from './level.ts'
import type { Level, Piece } from './level.ts'
import { Magma, MAGMA_SWELL } from './magma.ts'
import { meshSurface } from './mesh.ts'
import type { SurfaceMesh } from './mesh.ts'
import { pathLength, pointAlong } from './path.ts'
import { Block, PLATFORM_SIZE, summit } from './platform.ts'
import type { Platform } from './platform.ts'
import { paintRind } from './rind.ts'
import { bakeShade, newShade, paintShade } from './shade.ts'
import type { Shade } from './shade.ts'
import { Star } from './star.ts'
import { RoundedBox } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'
import { Gel, paintWet } from './water.ts'

const Z = new Vector3(0, 0, 1)
const DOT_SPACING = 0.17
const MAX_DOTS = 80
/** Una estrella a más distancia que esta de la superficie flota en el aire. */
const FLOATING = 0.2
/** Lo que asoma el robot por encima de la plataforma. */
const RIDER_HEIGHT = 0.7
export const MESH_CELL = 0.085
/** Más fina que la de la forma, para que sus cantos salgan lisos. */
export const PLATFORM_CELL = 0.04
/** Rojo de lo que acaba con el robot: zonas de muerte y tramos sin batería. */
const DEADLY = '#e0344a'
/** El mismo aviso encima de la lava, donde el rojo no se lee. */
const DEADLY_ON_LAVA = '#4a0418'
// Un color por cara ayuda a orientarse al girar la forma.
const FACES: [Vector3, Color][] = [
  [new Vector3(0, 1, 0), new Color('#9fd8c4')],
  [new Vector3(0, -1, 0), new Color('#8f8fc9')],
  [new Vector3(0, 0, 1), new Color('#f7a88f')],
  [new Vector3(0, 0, -1), new Color('#f5cf86')],
  [new Vector3(1, 0, 0), new Color('#e58aa0')],
  [new Vector3(-1, 0, 0), new Color('#86b8de')],
]

/** Un destino: un punto de la forma o la plataforma. */
export type Target = Vector3 | 'platform'

/** La forma y todo lo que hay sobre ella, salvo el robot. */
export class World {
  readonly object = new Group()
  readonly shape: Mesh<BufferGeometry, MeshStandardMaterial>

  readonly platform?: Mesh<BufferGeometry, MeshStandardMaterial>
  /** Radio de la esfera que envuelve la forma y el viaje de la plataforma. */
  readonly radius: number

  private readonly surface: Surface
  private readonly hazard: Level['hazard']
  private readonly gel?: Gel
  readonly ball?: BeachBall
  private readonly lava?: Lava | Magma
  private readonly bolt?: Bolt
  private readonly stars: Star[]
  /** Las que flotan en el aire. */
  private readonly floating = new Set<Star>()
  private readonly flag: Flag
  private readonly goal: Vector3
  private readonly marker: Mesh<BufferGeometry, MeshBasicMaterial>
  private readonly dots = new InstancedMesh(new CircleGeometry(0.026, 16), new MeshBasicMaterial(), MAX_DOTS)
  private readonly puffs?: Puffs
  /** Sombra del robot, donde se vuela. */
  readonly shade?: Shade
  private smoke = 0
  private time = 0
  private readonly pieces: Mesh[]
  private shine = 0
  /** Brillo de la lava; lo leen su sombreador y el de la forma. */
  private readonly alarm = { value: 0 }
  private readonly beltClock = { travel: { value: 0 }, time: { value: 0 } }
  private readonly belt: Level['belt']
  /** El camino marcado acaba en una zona de muerte. */
  private warning = false
  private celebrating = false

  constructor(level: Level) {
    const surface = (this.surface = level.surface)
    const body = level.body ?? surface
    this.hazard = level.hazard
    if (level.flight) this.shade = newShade()
    this.shape = new Mesh(
      shapeGeometry({ ...level, surface: body }, level.cell, surface),
      shapeMaterial(),
    )
    if (level.water) {
      this.gel = new Gel(level.water, surface, this.shape.geometry, MESH_CELL)
      this.object.add(this.gel.object)
      if (level.ball) {
        this.ball = new BeachBall(level.ball, level.water, surface)
        this.object.add(this.ball.mesh)
      }
    }
    if (level.hazard) {
      this.lava = level.magma
        ? new Magma(level.magma, body, MESH_CELL, this.alarm, level.platform)
        : new Lava(level.hazard, this.shape.geometry, this.alarm, this.shade)
      this.object.add(this.lava.object)
    }
    this.belt = level.belt
    this.paint(level)
    // Comparten material con la forma: las mismas sombras y el mismo brillo.
    this.pieces = (level.pieces ?? []).map((piece) => new Mesh(pieceGeometry(piece, level), this.shape.material))
    for (const mesh of this.pieces) this.object.add(mesh)
    this.shape.castShadow = true
    this.shape.receiveShadow = true
    this.object.add(this.shape, this.dots)
    this.dots.frustumCulled = false
    this.dots.count = 0

    this.stars = level.stars.map((at) => {
      const { point, normal } = surface.project(at)
      if (at.distanceTo(point) > FLOATING) {
        const star = new Star(at.clone(), new Vector3(0, 1, 0))
        this.floating.add(star)
        this.object.add(star.mesh)
        return star
      }
      const star = new Star(point, normal)
      star.ring = this.decal(point, 0.15, 0.2, '#fff3cf')
      star.ring.material.transparent = true
      this.object.add(star.mesh, star.ring)
      return star
    })

    const goal = surface.project(level.goal)
    this.goal = level.goal
    this.flag = new Flag(goal.point, goal.normal)
    this.object.add(this.flag.object, this.decal(goal.point, 0, 0.3, '#fff3cf'), this.decal(goal.point, 0.34, 0.39, '#fff3cf'))

    // Desde el centro de giro, que en figuras como el nudo o la estrella no es el de su caja.
    this.radius = Math.max(...points(this.shape.geometry).map((p) => p.length()))
    if (this.gel) {
      // El agua puede sobresalir: el conjunto se centra para que gire y quepa entero.
      const all = [...points(this.shape.geometry), ...this.gel.open]
      const center = new Box3().setFromPoints(all).getCenter(new Vector3())
      this.object.position.copy(center).negate()
      this.radius = Math.max(...all.map((p) => p.distanceTo(center)))
    }
    if (level.platform) {
      this.radius = Math.max(this.radius, summit(level.platform).length() + RIDER_HEIGHT)
      const block = shapeGeometry({ surface: new Block(level.platform.wall) }, PLATFORM_CELL).translate(0, -PLATFORM_SIZE / 2, 0)
      this.platform = new Mesh(block, shapeMaterial())
      if (level.rind) {
        const { material } = this.platform
        material.onBeforeCompile = (shader) => {
          passPlace(shader)
          paintRind(shader, PLATFORM_SIZE)
        }
        material.customProgramCacheKey = () => 'rind block'
      }
      this.platform.castShadow = true
      this.platform.receiveShadow = true
      this.object.add(this.platform)
    }

    if (level.beam) {
      this.bolt = new Bolt(level.beam, surface)
      this.object.add(this.bolt.object)
    }

    this.marker = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: '#ffffff', side: DoubleSide }))
    this.marker.visible = false
    this.object.add(this.marker)

    if (level.flight) {
      this.puffs = new Puffs()
      this.object.add(this.puffs.mesh)
    }
  }

  /** Pone la sombra del robot donde pisa o donde caería; `height`, lo alto que va. */
  castShade(point: Vector3, up: Vector3, height: number) {
    const { shade } = this
    if (!shade) return
    shade.spot.value.copy(point)
    shade.up.value.copy(up)
    shade.lift.value = height
  }

  /** Humo a ras de suelo, al despegar o al aterrizar. */
  puff({ point, normal }: SurfacePoint, strength: number) {
    this.puffs?.ring(point, normal, 12, strength)
  }

  /** Humo de los motores mientras empujan. */
  exhaust(dt: number, feet: Vector3, up: Vector3) {
    this.smoke += dt * 26
    for (; this.smoke > 1; this.smoke--) this.puffs?.trail(feet, up)
  }

  /** Lo que se puede tocar y lo que puede tapar al robot. */
  get solids(): Mesh[] {
    return [this.shape, ...this.pieces, this.platform, this.pulp].filter((mesh) => mesh !== undefined)
  }

  /** La lava maciza, si la hay. */
  private get pulp(): Mesh | undefined {
    return this.lava instanceof Magma ? this.lava.mesh : undefined
  }

  dispose() {
    this.gel?.dispose()
    this.lava?.dispose()
    this.object.removeFromParent()
    this.object.traverse((child) => {
      if (!(child instanceof Mesh)) return
      child.geometry.dispose()
      child.material.dispose()
    })
    this.dots.dispose()
  }

  /** Lo que queda por alcanzar: dónde se ve y a qué punto de la superficie corresponde. */
  get pending(): { seen: Vector3; point: Target }[] {
    const { object, handles } = this.flag
    const flag = handles.map((at) => ({ seen: at.clone().applyQuaternion(object.quaternion).add(object.position), point: this.goal }))
    const stars = this.stars.filter((star) => !star.taken)
      .map((star) => ({ seen: star.mesh.position, point: this.floating.has(star) ? 'platform' as const : star.point }))
    return [...flag, ...stars]
  }

  /** El robot toca la bandera: el palo se dobla hacia el otro lado y vuelve. */
  celebrate(robot: Vector3) {
    this.celebrating = true
    this.flag.celebrate(robot)
  }

  /** El robot muere al tocar la lava. */
  burn() {
    this.lava?.burn()
  }

  /** Un dedo toca la bandera. `direction`: hacia dónde empuja. */
  nudgeFlag(direction: Vector3) {
    this.flag.hit(direction.clone().setLength(3))
  }

  /** Deja la bandera y las estrellas en su sitio para volver a empezar. */
  reset() {
    this.celebrating = false
    this.flag.reset()
    this.lava?.reset()
    this.ball?.reset()
    this.puffs?.reset()
    for (const star of this.stars) star.reset()
  }

  take(index: number) {
    this.stars[index].taken = true
  }

  /** Dibuja el aro de destino y el camino; en rojo, lo que queda tras una zona de muerte. */
  showPath(path: Vector3[], hazardAhead: number) {
    const total = pathLength(path)
    this.warning = hazardAhead < Infinity
    this.marker.geometry.dispose()
    this.marker.geometry = this.ringGeometry(path[path.length - 1], 0.22, 0.28, 0.018)
    this.marker.material.color.set(this.warning ? this.deadly(path[path.length - 1]) : '#ffffff')
    this.marker.visible = true
    this.dots.count = Math.min(MAX_DOTS, Math.max(0, Math.floor((total - 0.2) / DOT_SPACING)))
    const color = new Color()
    for (let i = 0; i < this.dots.count; i++) {
      // Se cuentan desde el destino para que no se muevan mientras el robot avanza.
      const distance = total - 0.2 - i * DOT_SPACING
      const { point, normal } = this.surface.project(pointAlong(path, distance))
      const turn = new Quaternion().setFromUnitVectors(Z, normal)
      this.dots.setColorAt(i, color.set(distance > hazardAhead ? this.deadly(point) : '#ffffff'))
      this.dots.setMatrixAt(i, new Matrix4().makeRotationFromQuaternion(turn).setPosition(point.addScaledVector(normal, 0.018 + this.lift(point))))
    }
    this.dots.instanceMatrix.needsUpdate = true
    if (this.dots.instanceColor) this.dots.instanceColor.needsUpdate = true
  }

  movePlatform({ position }: Platform) {
    this.platform?.position.copy(position)
    if (this.lava instanceof Magma) this.lava.movePlatform(position)
  }

  updateBeam(beam: Beam, dt: number) {
    this.bolt?.update(dt, beam)
  }

  /** Borra los puntos que el robot ya ha recorrido. */
  trimPath(remaining: number) {
    this.dots.count = Math.min(this.dots.count, Math.max(0, Math.floor((remaining - 0.2) / DOT_SPACING)))
  }

  hidePath() {
    this.warning = false
    this.marker.visible = false
    this.dots.count = 0
  }

  /** `robot`: punto que pisa, en la forma o en la plataforma. */
  update(dt: number, robot: SurfacePoint) {
    this.time += dt
    const ease = 1 - Math.exp(-6 * dt)
    const { point, normal } = robot
    for (const star of this.stars) star.update(dt, point, normal)
    this.flag.update(dt)
    this.puffs?.update(dt)
    this.ball?.update(dt, point, normal)
    this.gel?.update(dt, robot, this.ball?.mesh.position)
    this.lava?.update(dt, point)
    const alarm = this.warning ? 0.75 + Math.sin(this.time * 14) * 0.25 : 0.12 + Math.sin(this.time * 2.4) * 0.08
    this.alarm.value += (alarm - this.alarm.value) * (1 - Math.exp(-14 * dt))
    // Avanza justo lo que empuja al robot.
    if (this.belt) {
      const { travel, time } = this.beltClock
      travel.value = (travel.value + (BELT_SPEED * dt) / this.belt.length) % 1
      time.value += dt
    }
    this.shine += ((this.celebrating ? 0.28 : 0) - this.shine) * ease * 0.5
    this.shape.material.emissiveIntensity = this.shine
    if (this.platform) this.platform.material.emissiveIntensity = this.shine
  }

  /** Añade al sombreador de la forma lo que tenga el nivel: el resplandor de la lava, corteza, cinta y partes bajo el agua. */
  private paint({ hazard, belt, rind }: Level) {
    const { gel, alarm, shade } = this
    if (!hazard && !belt && !gel && !rind && !shade) return
    const { material } = this.shape
    material.onBeforeCompile = (shader) => {
      passPlace(shader)
      if (rind) paintRind(shader, rind)
      if (hazard) paintGlow(shader, alarm)
      if (belt) paintBelt(shader, belt, this.beltClock)
      if (gel) paintWet(shader, gel.time)
      if (shade) paintShade(shader, shade, '#include <opaque_fragment>', true)
    }
    // Sin esto, three.js reutilizaría el mismo programa para niveles con añadidos distintos.
    material.customProgramCacheKey = () => `${Boolean(hazard)} ${belt?.length} ${belt?.halfWidth} ${belt?.waves} ${belt?.drip} ${Boolean(gel)} ${rind?.radius} ${rind?.halfThickness} ${Boolean(shade)}`
  }

  /** Lo que hay que subir un dibujo pegado a la forma para que la lava no lo tape. */
  private lift(point: Vector3) {
    const depth = this.hazard ? this.hazard(point) : 0
    if (this.pulp) return depth > 0 ? MAGMA_SWELL : 0
    return lavaLift(depth)
  }

  private deadly(point: Vector3) {
    return this.lift(point) > 0 ? DEADLY_ON_LAVA : DEADLY
  }

  private decal(center: Vector3, inner: number, outer: number, color: string) {
    return new Mesh(this.ringGeometry(center, inner, outer), new MeshBasicMaterial({ color, side: DoubleSide }))
  }

  /** Aro que se adapta a la curvatura de la superficie. */
  private ringGeometry(center: Vector3, inner: number, outer: number, height = 0.01, bands = 3): RingGeometry {
    const { point, normal } = this.surface.project(center)
    const geometry = new RingGeometry(inner, outer, 48, bands)
    const turn = new Quaternion().setFromUnitVectors(Z, normal)
    const position = geometry.attributes.position
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i).applyQuaternion(turn).add(point)
      const on = this.surface.project(p)
      on.point.addScaledVector(on.normal, height + this.lift(on.point))
      position.setXYZ(i, on.point.x, on.point.y, on.point.z)
    }
    geometry.computeBoundingSphere()
    return geometry
  }
}

/** Lleva a los dos sombreadores el punto que se pinta, en los ejes de la forma. */
function passPlace(shader: WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      varying vec3 vPlace;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vPlace = position;`)
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
    varying vec3 vPlace;`)
}

function points({ attributes: { position } }: BufferGeometry): Vector3[] {
  return Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i))
}

/** El mismo para la forma y para lo que se mueve con ella, como la plataforma. */
function shapeMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ vertexColors: true, roughness: 0.75, emissive: '#ffdf9e', emissiveIntensity: 0 })
}

/** Lo fina que es la malla de las piezas, y cuánto se nota en su color hacia dónde mira cada cara. */
const PIECE_CELL = 0.075
const PIECE_FACES = 0.22

function pieceGeometry({ at, half, turn, color }: Piece, { surface, flight }: Level): BufferGeometry {
  const mesh = meshSurface(new RoundedBox(half, PIECE_EDGE), PIECE_CELL)
  for (const { point, normal } of mesh.vertices) {
    point.applyQuaternion(turn).add(at)
    normal.applyQuaternion(turn)
  }
  return geometryOf(mesh, { surface, flight }, new Color(color))
}

function shapeGeometry(level: Pick<Level, 'surface' | 'hazard' | 'belt' | 'flight'>, cell = MESH_CELL, whole = level.surface): BufferGeometry {
  return geometryOf(meshSurface(level.surface, cell, Boolean(level.flight)), { ...level, surface: whole })
}

function geometryOf({ vertices, quads }: SurfaceMesh, { surface, hazard, belt, flight }: Pick<Level, 'surface' | 'hazard' | 'belt' | 'flight'>, tint?: Color): BufferGeometry {
  const colors: number[] = []
  for (const { normal } of vertices) {
    const color = new Color(0, 0, 0)
    for (const [axis, tint] of FACES) {
      const weight = Math.max(0, normal.dot(axis)) ** 2
      color.r += tint.r * weight
      color.g += tint.g * weight
      color.b += tint.b * weight
    }
    if (tint) color.lerp(tint, 1 - PIECE_FACES)
    colors.push(color.r, color.g, color.b)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices.flatMap((v) => v.point.toArray()), 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(vertices.flatMap((v) => v.normal.toArray()), 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  if (hazard) geometry.setAttribute('hazard', new Float32BufferAttribute(vertices.map((v) => hazard(v.point)), 1))
  if (belt) geometry.setAttribute('belt', new Float32BufferAttribute(beltAttribute(belt, vertices.map((v) => v.point)), 4))
  if (flight) geometry.setAttribute('shade', new Float32BufferAttribute(bakeShade(vertices, surface, flight.core, flight.floats), 4))
  geometry.setIndex(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]))
  geometry.computeBoundingSphere()
  return geometry
}
