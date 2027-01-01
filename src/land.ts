import {
  BoxGeometry, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3,
} from 'three'
import type { WebGLProgramParametersWithUniforms } from 'three'
import { RAFT_HALF, reachOf } from './raft.ts'
import type { Raft } from './raft.ts'
import { BANK } from './relief.ts'
import type { Relief } from './relief.ts'
import { paintShade } from './shade.ts'
import type { Shade } from './shade.ts'

const Y = new Vector3(0, 1, 0)
/** Cuadros por lado de cada una de las seis caras de la malla del planeta. */
const GROUND_GRID = 58
/** Hondura del fondo del mar, y lo que tarda en bajar desde la orilla. */
export const DEPTH = 0.5
const SLOPE = 0.55
/** Ancho del canto redondo de la orilla. */
const ROUND = 0.15
/** Lo que se hunde una plataforma, y cuadros de su malla: del centro al borde y alrededor. */
const DRAFT = 0.16
const RAFT_RINGS = [0.3, 0.55, 0.72, 0.82, 0.89, 0.94, 0.975, 0.995, 1]
const RAFT_SIDES = 56
const TUFTS = 620
const FLOWERS = 46
const PETALS = ['#fff6ea', '#ffd166', '#ff9eb0']

/** La tierra, las plataformas, que están hechas de lo mismo, y lo que crece encima. */
export class Land {
  readonly object = new Group()
  readonly ground: Mesh<BufferGeometry, MeshStandardMaterial>
  private readonly rafts: InstancedMesh<BufferGeometry, MeshStandardMaterial>
  private readonly sea: number
  private readonly wind = { time: { value: 0 }, feet: { value: new Vector3(0, 99, 0) } }

  /** `clear`: sitios donde no crece nada. */
  constructor(relief: Relief, rafts: number, shade: Shade, clear: Vector3[]) {
    this.sea = relief.planet.sea
    const material = soilMaterial(shade, this.sea)
    this.ground = new Mesh(groundGeometry(relief), material)
    this.rafts = new InstancedMesh(raftGeometry(this.sea), material, rafts)
    this.rafts.frustumCulled = false
    this.object.add(this.ground, this.rafts, ...this.plant(relief, shade, clear))
  }

  float(rafts: Raft[], feet: Vector3) {
    this.wind.feet.value.copy(feet)
    rafts.forEach((raft, i) => {
      const lift = Y.clone().applyQuaternion(raft.place).multiplyScalar(raft.top - BANK)
      this.rafts.setMatrixAt(i, new Matrix4().makeRotationFromQuaternion(raft.place).setPosition(lift))
    })
    this.rafts.instanceMatrix.needsUpdate = true
  }

  update(dt: number) {
    this.wind.time.value += dt
  }

  /** Matas de hierba y alguna flor, repartidas siempre igual. */
  private plant(relief: Relief, shade: Shade, clear: Vector3[]) {
    const blades = new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: DoubleSide })
    blades.onBeforeCompile = (shader) => {
      paintShade(shader, shade)
      Object.assign(shader.uniforms, { time: this.wind.time, feet: this.wind.feet })
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float time;\nuniform vec3 feet;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          // La mece el viento, y se aparta del robot.
          vec3 root = instanceMatrix[3].xyz;
          float high = position.y * 7.0;
          transformed.xz += high * high * 0.016 * vec2(sin(time * 2.1 + root.x * 3.0 + root.y * 2.0), cos(time * 1.7 + root.z * 3.0));
          vec3 away = root - feet;
          float near = 1.0 - smoothstep(0.15, 0.55, length(away));
          transformed.xz += (normalize(away + 1e-4) * mat3(instanceMatrix)).xz * high * near * 0.07;
          transformed.y *= 1.0 - 0.5 * near;`)
    }
    const tufts = new InstancedMesh(tuftGeometry(), blades, TUFTS)
    const flowers = new InstancedMesh(flowerGeometry(), blades, FLOWERS)
    let seed = 11
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const scatter = (mesh: InstancedMesh, least: number, size: number) => {
      let count = 0
      for (let tries = 0; tries < 9000 && count < mesh.count; tries++) {
        const d = new Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1)
        if (d.lengthSq() > 1) continue
        d.normalize()
        // Más tupida hacia el centro de cada mancha.
        if (relief.grass(d) < least + random() * 0.25) continue
        const { point, normal } = relief.project(d)
        if (clear.some((at) => at.distanceTo(point) < 0.45)) continue
        const turn = new Quaternion().setFromUnitVectors(Y, normal).multiply(new Quaternion().setFromAxisAngle(Y, random() * 6.28))
        mesh.setMatrixAt(count, new Matrix4().compose(point, turn, new Vector3().setScalar(size * (0.7 + random() * 0.6))))
        if (mesh === flowers) mesh.setColorAt(count, new Color(PETALS[count % PETALS.length]))
        count++
      }
      mesh.count = count
      mesh.frustumCulled = false
    }
    scatter(tufts, 0.05, 1)
    scatter(flowers, 0.1, 1)
    return [tufts, flowers]
  }
}

/**
 * Tierra con manchas de hierba. Dónde crece viene ya calculado en cada vértice: el sombreador solo recorta el borde y
 * mezcla unos pocos colores, sin texturas.
 */
function soilMaterial(shade: Shade, sea: number): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.85, emissive: '#ffdf9e', emissiveIntensity: 0 })
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    paintShade(shader, shade)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float grass;\nvarying float vGrass;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrass = grass;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGrass;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float high = length(vPlace) - ${sea.toFixed(3)};
        vec3 grain = sin(vPlace * 19.0 + sin(vPlace.zxy * 13.0) * 1.7);
        float rough = grain.x * grain.y + grain.z * 0.4;
        float soft = sin(vPlace.x * 3.1 + 1.4) * sin(vPlace.y * 2.7 + vPlace.z * 2.3);
        float field = vGrass + rough * 0.035;
        // La tierra: más oscura hacia abajo, a capas, y a la sombra del borde de la hierba.
        vec3 soil = mix(vec3(0.56, 0.255, 0.115), vec3(0.72, 0.38, 0.19), 0.5 + 0.35 * soft + 0.15 * rough);
        soil *= 1.0 - 0.22 * smoothstep(0.35, 0.9, rough * grain.z);
        float deep = smoothstep(0.13, 0.02, high + rough * 0.008);
        soil = mix(soil, vec3(0.34, 0.13, 0.075), deep * 0.75);
        soil *= 1.0 - 0.3 * smoothstep(-0.16, -0.01, field);
        vec3 green = mix(vec3(0.13, 0.43, 0.13), vec3(0.34, 0.62, 0.16), 0.5 + 0.4 * soft + 0.16 * rough);
        green = mix(green, vec3(0.5, 0.74, 0.25), 1.0 - smoothstep(0.015, 0.07, field));
        vec3 land = mix(soil, green, smoothstep(-0.008, 0.008, field));
        // Bajo el agua todo es azul, más oscuro cuanto más hondo.
        vec3 bed = mix(vec3(0.07, 0.42, 0.47), vec3(0.01, 0.13, 0.28), smoothstep(0.0, -0.4, high));
        diffuseColor.rgb = mix(bed, land, smoothstep(-0.02, 0.0, high));`)
  }
  return material
}

/** Altura sobre el agua de lo que se ve, con la orilla en media caña y el fondo del mar. */
function drawnHeight(relief: Relief, d: Vector3): number {
  const shore = relief.shore(d)
  if (shore >= ROUND) return relief.top(d, shore)
  if (shore >= 0) return BANK * Math.sqrt(1 - (1 - shore / ROUND) ** 2)
  return -DEPTH * Math.sqrt(1 - Math.max(0, 1 + shore / SLOPE) ** 2)
}

/** Una esfera hecha con un cubo hinchado: triángulos parecidos en todas partes, sin polos. Solo direcciones e índices. */
export function ball(grid: number): { directions: Vector3[]; index: number[] } {
  const box = new BoxGeometry(2, 2, 2, grid, grid, grid)
  const { position } = box.attributes
  const even = (x: number) => Math.tan((x * Math.PI) / 4)
  const directions = Array.from({ length: position.count }, (_, i) =>
    new Vector3(even(position.getX(i)), even(position.getY(i)), even(position.getZ(i))).normalize())
  const index = [...box.index!.array]
  box.dispose()
  return { directions, index }
}

export function groundGeometry(relief: Relief): BufferGeometry {
  const { sea } = relief.planet
  const { directions, index } = ball(GROUND_GRID)
  const radius = (d: Vector3) => sea + drawnHeight(relief, d)
  const points: number[] = []
  const normals: number[] = []
  const grass: number[] = []
  const step = 0.008
  for (const d of directions) {
    const side = new Vector3(Math.abs(d.y) < 0.9 ? 0 : 1, Math.abs(d.y) < 0.9 ? 1 : 0, 0).cross(d).normalize()
    const other = d.clone().cross(side)
    const at = (axis: Vector3, by: number) => {
      const way = d.clone().addScaledVector(axis, by).normalize()
      return way.multiplyScalar(radius(way))
    }
    const normal = at(side, step).sub(at(side, -step)).cross(at(other, step).sub(at(other, -step))).normalize()
    points.push(...d.clone().multiplyScalar(radius(d)).toArray())
    normals.push(...normal.toArray())
    grass.push(relief.grass(d))
  }
  return build(points, normals, index, { grass })
}

/** Una plataforma en lo más alto del planeta: curva como el agua, con el canto redondo y mojada por debajo. */
function raftGeometry(sea: number): BufferGeometry {
  const points: number[] = []
  const grass: number[] = []
  const index: number[] = []
  const add = (x: number, z: number, high: number) => {
    const up = Math.sqrt(sea * sea - x * x - z * z)
    points.push(...new Vector3(x, up, z).multiplyScalar((sea + high) / sea).toArray())
    const reach = reachOf(x, z)
    grass.push(Math.min(0.3 + 0.16 * Math.sin(x * 7 + 1) * Math.cos(z * 8), (reach - 0.14) * 2))
  }
  const ring = (scale: number, high: number) => {
    for (let i = 0; i < RAFT_SIDES; i++) {
      const angle = (i / RAFT_SIDES) * Math.PI * 2
      const [x, z] = [Math.sin(angle), Math.cos(angle)]
      const edge = (RAFT_HALF * scale) / (x ** 4 + z ** 4) ** 0.25
      add(x * edge, z * edge, high)
    }
  }
  add(0, 0, BANK)
  const round = ROUND / RAFT_HALF
  for (const scale of RAFT_RINGS) ring(scale, BANK * Math.sqrt(1 - Math.max(0, 1 - (1 - scale) / round) ** 2))
  for (const [scale, high] of [[0.99, -0.05], [0.94, -0.11], [0.8, -DRAFT], [0.02, -DRAFT]]) ring(scale, high)
  for (let i = 0; i < RAFT_SIDES; i++) index.push(0, 1 + i, 1 + ((i + 1) % RAFT_SIDES))
  for (let r = 0; r < RAFT_RINGS.length + 3; r++) {
    for (let i = 0; i < RAFT_SIDES; i++) {
      const next = (i + 1) % RAFT_SIDES
      const [a, b] = [1 + r * RAFT_SIDES, 1 + (r + 1) * RAFT_SIDES]
      index.push(a + i, b + i, b + next, a + i, b + next, a + next)
    }
  }
  const geometry = build(points, points, index, { grass })
  geometry.computeVertexNormals()
  return geometry
}

/** Unas hojas en punta que nacen juntas; abajo son del color del suelo de hierba. */
function tuftGeometry(): BufferGeometry {
  const points: number[] = []
  const colors: number[] = []
  const [low, tip] = [new Color('#62ad46'), new Color('#b5dd6c')]
  for (let i = 0; i < 5; i++) {
    const angle = i * 2.4
    const out = new Vector3(Math.cos(angle), 0, Math.sin(angle))
    const side = new Vector3(-out.z, 0, out.x).multiplyScalar(0.014)
    const root = out.clone().multiplyScalar(0.012)
    const high = 0.1 + 0.035 * (i % 3)
    points.push(...root.clone().add(side).toArray(), ...root.clone().sub(side).toArray(), ...out.multiplyScalar(0.045).setY(high).toArray())
    colors.push(...low.toArray(), ...low.toArray(), ...tip.toArray())
  }
  return build(points, points.map((_, i) => (i % 3 === 1 ? 1 : 0)), undefined, { color: colors })
}

/** Una flor redonda sobre un tallo corto. El color de los pétalos es el de cada ejemplar. */
function flowerGeometry(): BufferGeometry {
  const points: number[] = []
  const HIGH = 0.13
  const corner = (i: number) => new Vector3(Math.cos((i / 10) * Math.PI * 2), 0, Math.sin((i / 10) * Math.PI * 2)).multiplyScalar(i % 2 ? 0.026 : 0.05).setY(HIGH + 0.012)
  for (let i = 0; i < 10; i++) points.push(0, HIGH, 0, ...corner(i + 1).toArray(), ...corner(i).toArray())
  points.push(-0.007, 0, 0, 0.007, 0, 0, 0, HIGH, 0)
  return build(points, points.map((_, i) => (i % 3 === 1 ? 1 : 0)), undefined, { color: points.map(() => 1) })
}

function build(points: number[], normals: number[], index?: number[], more: Record<string, number[]> = {}): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  for (const [name, values] of Object.entries(more)) {
    geometry.setAttribute(name, new Float32BufferAttribute(values, (values.length * 3) / points.length))
  }
  if (index) geometry.setIndex(index)
  return geometry
}
