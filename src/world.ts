import {
  BufferGeometry, CircleGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, RingGeometry, Shape, ExtrudeGeometry, SphereGeometry, Vector3,
} from 'three'
import type { Level } from './level.ts'
import { meshSurface } from './mesh.ts'
import { pathLength, pointAlong } from './path.ts'
import type { Surface } from './surface.ts'

const Z = new Vector3(0, 0, 1)
const Y = new Vector3(0, 1, 0)
const DOT_SPACING = 0.17
const MAX_DOTS = 80
const STAR_HEIGHT = 0.42
export const MESH_CELL = 0.085
/** Rojo de lo que acaba con el robot: zonas de muerte y tramos sin batería. */
const DEADLY = '#e0344a'
// Un color por cara ayuda a orientarse al girar la forma.
const FACES: [Vector3, Color][] = [
  [new Vector3(0, 1, 0), new Color('#9fd8c4')],
  [new Vector3(0, -1, 0), new Color('#8f8fc9')],
  [new Vector3(0, 0, 1), new Color('#f7a88f')],
  [new Vector3(0, 0, -1), new Color('#f5cf86')],
  [new Vector3(1, 0, 0), new Color('#e58aa0')],
  [new Vector3(-1, 0, 0), new Color('#86b8de')],
]

interface Lamp {
  bulb: Mesh<SphereGeometry, MeshStandardMaterial>
  ring: Mesh<RingGeometry, MeshBasicMaterial>
  on: boolean
}

/** La forma y todo lo que hay sobre ella, salvo el robot. */
export class World {
  readonly object = new Group()
  readonly shape: Mesh<BufferGeometry, MeshStandardMaterial>

  private readonly surface: Surface
  private readonly lamps: Lamp[]
  private readonly star: Mesh
  private readonly goal: Vector3
  private starBase: Vector3
  private goalNormal: Vector3
  private readonly marker: Mesh<BufferGeometry, MeshBasicMaterial>
  private readonly dots = new InstancedMesh(new CircleGeometry(0.026, 16), new MeshBasicMaterial(), MAX_DOTS)
  private time = 0
  private shine = 0
  /** Brillo de las zonas de muerte; lo lee el sombreador. */
  private readonly alarm = { value: 0 }
  /** El camino marcado acaba en una zona de muerte. */
  private warning = false
  private celebrating = false

  constructor(level: Level) {
    const surface = (this.surface = level.surface)
    this.shape = new Mesh(
      shapeGeometry(level),
      new MeshStandardMaterial({ vertexColors: true, roughness: 0.75, emissive: '#ffdf9e', emissiveIntensity: 0 }),
    )
    if (level.hazard) paintHazard(this.shape.material, this.alarm)
    this.shape.castShadow = true
    this.shape.receiveShadow = true
    this.object.add(this.shape, this.dots)
    this.dots.frustumCulled = false
    this.dots.count = 0

    this.lamps = level.lights.map((at) => {
      const { point, normal } = surface.project(at)
      const bulb = new Mesh(
        new SphereGeometry(0.1, 32, 20),
        new MeshStandardMaterial({ color: '#59608a', roughness: 0.3, emissive: '#ffc93d', emissiveIntensity: 0 }),
      )
      bulb.castShadow = true
      bulb.position.copy(point).addScaledVector(normal, 0.03)
      const ring = this.decal(point, 0.15, 0.2, '#59608a')
      this.object.add(bulb, ring)
      return { bulb, ring, on: false }
    })

    const goal = surface.project(level.goal)
    this.goal = level.goal
    this.goalNormal = goal.normal
    this.starBase = goal.point.clone().addScaledVector(goal.normal, STAR_HEIGHT)
    this.star = new Mesh(
      starGeometry(),
      new MeshStandardMaterial({ color: '#ffc93d', roughness: 0.35, emissive: '#ff9d00', emissiveIntensity: 0.35 }),
    )
    this.star.castShadow = true
    this.star.position.copy(this.starBase)
    this.object.add(this.star, this.decal(goal.point, 0, 0.3, '#fff3cf'), this.decal(goal.point, 0.34, 0.39, '#fff3cf'))

    this.marker = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: '#ffffff', side: DoubleSide }))
    this.marker.visible = false
    this.object.add(this.marker)
  }

  dispose() {
    this.object.removeFromParent()
    this.object.traverse((child) => {
      if (!(child instanceof Mesh)) return
      child.geometry.dispose()
      child.material.dispose()
    })
    this.dots.dispose()
  }

  /** Lo que queda por recoger: dónde se ve y a qué punto de la superficie corresponde. */
  get pending(): { seen: Vector3; point: Vector3 }[] {
    const lamps = this.lamps.filter((lamp) => !lamp.on).map(({ bulb }) => ({ seen: bulb.position, point: bulb.position }))
    return [{ seen: this.star.position, point: this.goal }, ...lamps]
  }

  /** La estrella vuela hasta quedar sobre el robot. */
  celebrate(at: Vector3) {
    this.celebrating = true
    this.placeStar(at)
  }

  /** Deja la estrella en su sitio para volver a empezar. */
  reset() {
    this.celebrating = false
    this.placeStar(this.goal)
  }

  private placeStar(at: Vector3) {
    const { point, normal } = this.surface.project(at)
    this.goalNormal = normal
    this.starBase = point.addScaledVector(normal, STAR_HEIGHT)
  }

  setLamp(index: number, on: boolean) {
    const lamp = this.lamps[index]
    lamp.on = on
    lamp.ring.material.color.set(on ? '#ffe28a' : '#59608a')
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

  /** Borra los puntos que el robot ya ha recorrido. */
  trimPath(remaining: number) {
    this.dots.count = Math.min(this.dots.count, Math.max(0, Math.floor((remaining - 0.2) / DOT_SPACING)))
  }

  hidePath() {
    this.warning = false
    this.marker.visible = false
    this.dots.count = 0
  }

  update(dt: number) {
    this.time += dt
    const ease = 1 - Math.exp(-6 * dt)
    for (const { bulb, on } of this.lamps) {
      bulb.material.emissiveIntensity += ((on ? 1 : 0) - bulb.material.emissiveIntensity) * ease
      bulb.scale.setScalar(bulb.scale.x + ((on ? 1.25 : 1) - bulb.scale.x) * ease)
    }
    const alarm = this.warning ? 0.75 + Math.sin(this.time * 14) * 0.25 : 0.12 + Math.sin(this.time * 2.4) * 0.08
    this.alarm.value += (alarm - this.alarm.value) * (1 - Math.exp(-14 * dt))
    this.shine += ((this.celebrating ? 0.28 : 0) - this.shine) * ease * 0.5
    this.shape.material.emissiveIntensity = this.shine
    const hover = Math.sin(this.time * 2.2) * 0.04 + (this.celebrating ? 0.65 : 0)
    this.star.position.lerp(this.starBase.clone().addScaledVector(this.goalNormal, hover), ease)
    this.star.quaternion.setFromUnitVectors(Y, this.goalNormal)
    this.star.rotateY(this.time * (this.celebrating ? 5 : 1.4))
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
function paintHazard(material: MeshStandardMaterial, alarm: { value: number }) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.alarm = alarm
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float hazard;
        varying float vHazard;
        varying vec3 vPlace;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vHazard = hazard;
        vPlace = position;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float alarm;
        varying float vHazard;
        varying vec3 vPlace;`)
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
}

function shapeGeometry({ surface, hazard }: Level): BufferGeometry {
  const { vertices, quads } = meshSurface(surface, MESH_CELL)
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

function starGeometry(): ExtrudeGeometry {
  const shape = new Shape()
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 ? 0.095 : 0.18
    const angle = (i * Math.PI) / 5 + Math.PI / 2
    shape[i ? 'lineTo' : 'moveTo'](Math.cos(angle) * radius, Math.sin(angle) * radius)
  }
  shape.closePath()
  const geometry = new ExtrudeGeometry(shape, { depth: 0.04, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 5 })
  return geometry.center()
}
