import type { WebGLProgramParametersWithUniforms } from 'three'
import {
  Box3, BufferGeometry, CircleGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Path, Quaternion, RingGeometry, Shape, ShapeGeometry, Vector3,
} from 'three'
import type { Beam } from './beam.ts'
import { Bolt } from './bolt.ts'
import { Flag } from './flag.ts'
import type { Level } from './level.ts'
import { meshSurface } from './mesh.ts'
import { pathLength, pointAlong } from './path.ts'
import { Block, PLATFORM_EDGE, PLATFORM_SIZE, summit } from './platform.ts'
import type { Platform } from './platform.ts'
import { Star } from './star.ts'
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
/** Aro de la plataforma: del color de los demás aros del suelo, y apenas visible cuando no se puede subir. */
const RIM = new Color('#fff3cf')
const RIM_MISSED = new Color(DEADLY)
const RIM_FAINT = 0.25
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
  private readonly gel?: Gel
  private readonly bolt?: Bolt
  private readonly rim?: Mesh<ShapeGeometry, MeshBasicMaterial>
  private readonly stars: Star[]
  /** Las que flotan en el aire. */
  private readonly floating = new Set<Star>()
  private readonly flag: Flag
  private readonly goal: Vector3
  private readonly marker: Mesh<BufferGeometry, MeshBasicMaterial>
  private readonly dots = new InstancedMesh(new CircleGeometry(0.026, 16), new MeshBasicMaterial(), MAX_DOTS)
  private time = 0
  private shine = 0
  /** Brillo de las zonas de muerte; lo lee el sombreador. */
  private readonly alarm = { value: 0 }
  /** El camino marcado acaba en una zona de muerte. */
  private warning = false
  private celebrating = false
  /** Aviso de que el robot ha perdido la plataforma, de 1 a 0. */
  private missed = 0

  constructor(level: Level) {
    const surface = (this.surface = level.surface)
    this.shape = new Mesh(
      shapeGeometry(level),
      shapeMaterial(),
    )
    if (level.water) {
      this.gel = new Gel(level.water, surface, this.shape.geometry, MESH_CELL)
      this.object.add(this.gel.object)
    }
    this.paint(level)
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

    this.radius = this.shape.geometry.boundingSphere!.radius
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
      this.platform.castShadow = true
      this.platform.receiveShadow = true
      this.rim = new Mesh(rimGeometry(), new MeshBasicMaterial({ transparent: true }))
      this.rim.rotation.x = -Math.PI / 2
      this.rim.position.y = 0.006
      this.platform.add(this.rim)
      this.object.add(this.platform)
    }

    if (level.beam) {
      this.bolt = new Bolt(level.beam, surface)
      this.object.add(this.bolt.object)
    }

    this.marker = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: '#ffffff', side: DoubleSide }))
    this.marker.visible = false
    this.object.add(this.marker)
  }

  dispose() {
    this.gel?.dispose()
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

  /** Un dedo toca la bandera. `direction`: hacia dónde empuja. */
  nudgeFlag(direction: Vector3) {
    this.flag.hit(direction.clone().setLength(3))
  }

  /** Deja la bandera y las estrellas en su sitio para volver a empezar. */
  reset() {
    this.celebrating = false
    this.flag.reset()
    for (const star of this.stars) star.reset()
  }

  take(index: number) {
    this.stars[index].taken = true
  }

  /** Dibuja el aro de destino y el camino; en rojo, lo que la batería no alcanza o queda tras una zona de muerte. */
  showPath(path: Vector3[], battery: number, hazardAhead: number) {
    const total = pathLength(path)
    const limit = Math.min(battery, hazardAhead)
    this.warning = hazardAhead < Infinity
    this.marker.geometry.dispose()
    this.marker.geometry = this.ringGeometry(path[path.length - 1], 0.22, 0.28, 0.018)
    this.marker.material.color.set(total > battery || this.warning ? DEADLY : '#ffffff')
    this.marker.visible = true
    this.dots.count = Math.min(MAX_DOTS, Math.max(0, Math.floor((total - 0.2) / DOT_SPACING)))
    const color = new Color()
    for (let i = 0; i < this.dots.count; i++) {
      // Se cuentan desde el destino para que no se muevan mientras el robot avanza.
      const distance = total - 0.2 - i * DOT_SPACING
      const { point, normal } = this.surface.project(pointAlong(path, distance))
      const turn = new Quaternion().setFromUnitVectors(Z, normal)
      this.dots.setMatrixAt(i, new Matrix4().makeRotationFromQuaternion(turn).setPosition(point.addScaledVector(normal, 0.018)))
      this.dots.setColorAt(i, color.set(distance > limit ? DEADLY : '#ffffff'))
    }
    this.dots.instanceMatrix.needsUpdate = true
    if (this.dots.instanceColor) this.dots.instanceColor.needsUpdate = true
  }

  /** El aro se enciende cuando se puede subir y se apaga según se acaba la espera; en rojo, el robot la ha perdido. */
  movePlatform({ position, waiting }: Platform, missed: boolean, dt: number) {
    this.platform?.position.copy(position)
    this.missed = missed ? 1 : Math.max(0, this.missed - dt / 0.6)
    if (!this.rim) return
    this.rim.material.color.copy(RIM).lerp(RIM_MISSED, this.missed)
    this.rim.material.opacity = Math.max(RIM_FAINT, Math.sqrt(waiting), this.missed)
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
    this.gel?.update(dt, robot)
    const alarm = this.warning ? 0.75 + Math.sin(this.time * 14) * 0.25 : 0.12 + Math.sin(this.time * 2.4) * 0.08
    this.alarm.value += (alarm - this.alarm.value) * (1 - Math.exp(-14 * dt))
    this.shine += ((this.celebrating ? 0.28 : 0) - this.shine) * ease * 0.5
    this.shape.material.emissiveIntensity = this.shine
    if (this.platform) this.platform.material.emissiveIntensity = this.shine
  }

  /** Añade al sombreador de la forma lo que tenga el nivel: zonas de muerte y partes bajo el agua. */
  private paint({ hazard }: Level) {
    const { gel, alarm } = this
    if (!hazard && !gel) return
    const { material } = this.shape
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vPlace;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vPlace = position;`)
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vPlace;`)
      if (hazard) paintHazard(shader, alarm)
      if (gel) paintWet(shader, gel.time)
    }
    // Sin esto, three.js reutilizaría el mismo programa para niveles con añadidos distintos.
    material.customProgramCacheKey = () => `${Boolean(hazard)} ${Boolean(gel)}`
  }

  private decal(center: Vector3, inner: number, outer: number, color: string) {
    return new Mesh(this.ringGeometry(center, inner, outer), new MeshBasicMaterial({ color, side: DoubleSide }))
  }

  /** Aro que se adapta a la curvatura de la superficie. */
  private ringGeometry(center: Vector3, inner: number, outer: number, height = 0.01): RingGeometry {
    const { point, normal } = this.surface.project(center)
    const geometry = new RingGeometry(inner, outer, 48, 3)
    const turn = new Quaternion().setFromUnitVectors(Z, normal)
    const position = geometry.attributes.position
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i).applyQuaternion(turn).add(point)
      const on = this.surface.project(p)
      on.point.addScaledVector(on.normal, height)
      position.setXYZ(i, on.point.x, on.point.y, on.point.z)
    }
    geometry.computeBoundingSphere()
    return geometry
  }
}

/** Pinta las zonas de muerte en el sombreador: así el límite sale nítido aunque la malla sea gruesa. */
function paintHazard(shader: WebGLProgramParametersWithUniforms, alarm: { value: number }) {
  shader.uniforms.alarm = alarm
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute float hazard;
      varying float vHazard;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vHazard = hazard;`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform float alarm;
      varying float vHazard;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      // Donde la distancia es constante fwidth da 0 y smoothstep queda indefinido.
      float blur = max(fwidth(vHazard), 1e-4);
      float deadly = smoothstep(-blur, blur, vHazard);
      float wave = sin((vPlace.x + vPlace.y + vPlace.z) * 16.0);
      float soft = max(fwidth(wave), 1e-4);
      float stripe = smoothstep(-soft, soft, wave);
      vec3 deadlyColor = mix(vec3(0.62, 0.02, 0.06), vec3(0.09, 0.01, 0.04), stripe);
      diffuseColor.rgb = mix(diffuseColor.rgb, deadlyColor, deadly);`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(1.0, 0.05, 0.08) * alarm * deadly * (1.0 - stripe * 0.7);`)
}

function points({ attributes: { position } }: BufferGeometry): Vector3[] {
  return Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i))
}

/** El mismo para la forma y para lo que se mueve con ella, como la plataforma. */
function shapeMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ vertexColors: true, roughness: 0.75, emissive: '#ffdf9e', emissiveIntensity: 0 })
}

function shapeGeometry({ surface, hazard }: Pick<Level, 'surface' | 'hazard'>, cell = MESH_CELL): BufferGeometry {
  const { vertices, quads } = meshSurface(surface, cell)
  const colors: number[] = []
  for (const { normal } of vertices) {
    const color = new Color(0, 0, 0)
    for (const [axis, tint] of FACES) {
      const weight = Math.max(0, normal.dot(axis)) ** 2
      color.r += tint.r * weight
      color.g += tint.g * weight
      color.b += tint.b * weight
    }
    colors.push(color.r, color.g, color.b)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices.flatMap((v) => v.point.toArray()), 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(vertices.flatMap((v) => v.normal.toArray()), 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  if (hazard) geometry.setAttribute('hazard', new Float32BufferAttribute(vertices.map((v) => hazard(v.point)), 1))
  geometry.setIndex(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]))
  geometry.computeBoundingSphere()
  return geometry
}

/** Marco cuadrado de esquinas redondas para la cara de arriba de la plataforma. */
function rimGeometry(): ShapeGeometry {
  const square = <T extends Path>(path: T, half: number, corner: number): T => {
    path.absarc(half - corner, half - corner, corner, 0, Math.PI / 2)
    path.absarc(corner - half, half - corner, corner, Math.PI / 2, Math.PI)
    path.absarc(corner - half, corner - half, corner, Math.PI, Math.PI * 1.5)
    path.absarc(half - corner, corner - half, corner, Math.PI * 1.5, Math.PI * 2)
    path.closePath()
    return path
  }
  const half = PLATFORM_SIZE / 2 - PLATFORM_EDGE
  const frame = square(new Shape(), half, 0.1)
  frame.holes.push(square(new Path(), half - 0.07, 0.05))
  return new ShapeGeometry(frame)
}
