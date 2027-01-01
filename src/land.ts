import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3,
} from 'three'
import type { WebGLProgramParametersWithUniforms } from 'three'
import { RAFT_HALF, reachOf } from './raft.ts'
import type { Raft } from './raft.ts'
import { DECK } from './relief.ts'
import type { Relief } from './relief.ts'
import { paintShade } from './shade.ts'
import type { Shade } from './shade.ts'

const Y = new Vector3(0, 1, 0)
/** Cuadros por lado de cada una de las seis caras de la malla del planeta. */
const GROUND_GRID = 66
/** Hondura del fondo del mar. */
export const DEPTH = 0.5
/** Ancho del canto redondo de las plataformas. */
const ROUND = 0.11
/** Lo que se hunde una plataforma, y cuadros de su malla: del centro al borde y alrededor. */
const DRAFT = 0.16
const RAFT_RINGS = [0.3, 0.55, 0.72, 0.82, 0.89, 0.94, 0.975, 0.995, 1]
const RAFT_SIDES = 56

/** La tierra y las plataformas, que están hechas de lo mismo. */
export class Land {
  readonly object = new Group()
  readonly ground: Mesh<BufferGeometry, MeshStandardMaterial>
  private readonly rafts: InstancedMesh<BufferGeometry, MeshStandardMaterial>
  private readonly sea: number
  /** Mueve la orilla. */
  private readonly time = { value: 0 }

  constructor(relief: Relief, rafts: number, shade: Shade) {
    this.sea = relief.planet.sea
    const material = soilMaterial(shade, this.sea, this.time)
    this.ground = new Mesh(groundGeometry(relief), material)
    this.rafts = new InstancedMesh(raftGeometry(this.sea), material, rafts)
    this.rafts.frustumCulled = false
    this.object.add(this.ground, this.rafts)
  }

  float(rafts: Raft[]) {
    rafts.forEach((raft, i) => {
      const lift = Y.clone().applyQuaternion(raft.place).multiplyScalar(raft.top - DECK)
      this.rafts.setMatrixAt(i, new Matrix4().makeRotationFromQuaternion(raft.place).setPosition(lift))
    })
    this.rafts.instanceMatrix.needsUpdate = true
  }

  update(dt: number) {
    this.time.value += dt
  }
}

/**
 * Hierba, caminos de tierra y playa. Dónde está cada cosa viene ya calculado en cada vértice: el sombreador solo
 * desdibuja los bordes con un ruido barato y mezcla unos pocos colores, sin texturas.
 */
function soilMaterial(shade: Shade, sea: number, time: { value: number }): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.9, emissive: '#ffdf9e', emissiveIntensity: 0 })
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    paintShade(shader, shade)
    shader.uniforms.time = time
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float grass;
        attribute float shore;
        varying float vGrass;
        varying float vShore;
        varying vec3 vOwn;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGrass = grass;
        vShore = shore;
        // En los ejes de cada pieza: el dibujo de una plataforma viaja con ella.
        vOwn = position;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float time;
        varying float vGrass;
        varying float vShore;
        varying vec3 vOwn;
        ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float high = length(vPlace) - ${sea.toFixed(3)};
        float broad = noise(vOwn * 2.3);
        float fine = noise(vOwn * 9.0);
        float field = vGrass + (broad - 0.5) * 0.03;

        vec3 soil = mix(vec3(0.5, 0.245, 0.115), vec3(0.7, 0.4, 0.2), 0.25 + 0.5 * broad + 0.25 * fine);
        // El centro del camino está más pisado.
        soil = mix(soil, vec3(0.76, 0.48, 0.27), 0.55 * smoothstep(-0.12, -0.4, field));
        // Al pie de la hierba la tierra se oscurece poco a poco.
        float cut = smoothstep(-0.22, -0.02, field);
        vec3 sand = mix(vec3(0.83, 0.62, 0.36), vec3(0.93, 0.75, 0.48), 0.3 + 0.4 * broad + 0.3 * fine);
        vec3 green = mix(vec3(0.21, 0.48, 0.14), vec3(0.27, 0.54, 0.155), broad);
        // Hacia el canto amarillea, para acercarse al color de la tierra.
        green = mix(green, vec3(0.43, 0.56, 0.18), 0.75 * (1.0 - smoothstep(0.0, 0.24, field)));
        // El camino se pierde en la arena.
        float beach = 1.0 - smoothstep(0.2, 0.5, vShore + (fine - 0.5) * 0.12);
        vec3 bare = mix(soil, sand, beach) * mix(vec3(1.0), vec3(0.8, 0.76, 0.66), cut);
        vec3 land = mix(bare, green, smoothstep(-0.075, 0.065, field));

        // La última ola sube por la arena y la deja mojada.
        float lap = 0.055 + 0.045 * sin(time * 0.9 + broad * 7.0) + (fine - 0.5) * 0.03;
        land *= mix(vec3(1.0), vec3(0.72, 0.66, 0.6), 1.0 - smoothstep(0.1, 0.19, vShore + (fine - 0.5) * 0.04));
        land = mix(land, vec3(0.36, 0.78, 0.74), 0.45 * (1.0 - smoothstep(lap - 0.02, lap, vShore)));
        land = mix(land, vec3(0.95, 1.0, 1.0), 0.85 * (1.0 - smoothstep(0.006, 0.022, abs(vShore - lap))));

        // El fondo empieza siendo arena y se pierde en el azul.
        vec3 bed = mix(sand * vec3(0.62, 0.86, 0.8), vec3(0.06, 0.4, 0.46), smoothstep(-0.01, -0.13, high));
        bed = mix(bed, vec3(0.01, 0.13, 0.28), smoothstep(-0.1, -0.42, high));
        diffuseColor.rgb = mix(bed, land, smoothstep(-0.012, 0.0, high));`)
  }
  return material
}

/** Ruido suave, de 0 a 1. */
const NOISE = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * 0.3183 + vec3(0.11, 0.17, 0.13));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }`

/** Altura sobre el agua de lo que se ve: bajo ella, la playa sigue bajando poco a poco hasta el fondo. */
function drawnHeight(relief: Relief, d: Vector3): number {
  const shore = relief.shore(d)
  return shore >= 0 ? relief.top(d, shore) : -DEPTH * (1 - Math.exp(0.4 * shore - 1.5 * shore * shore))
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
  const shore: number[] = []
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
    shore.push(relief.shore(d))
  }
  return build(points, normals, index, { grass, shore })
}

/** Una plataforma en lo más alto del planeta: curva como el agua, con el canto redondo y mojada por debajo. */
function raftGeometry(sea: number): BufferGeometry {
  const points: number[] = []
  const grass: number[] = []
  const index: number[] = []
  const add = (x: number, z: number, high: number) => {
    const up = Math.sqrt(sea * sea - x * x - z * z)
    points.push(...new Vector3(x, up, z).multiplyScalar((sea + high) / sea).toArray())
    grass.push(reachOf(x, z) - 0.12)
  }
  const ring = (scale: number, high: number) => {
    for (let i = 0; i < RAFT_SIDES; i++) {
      const angle = (i / RAFT_SIDES) * Math.PI * 2
      const [x, z] = [Math.sin(angle), Math.cos(angle)]
      const edge = (RAFT_HALF * scale) / (x ** 4 + z ** 4) ** 0.25
      add(x * edge, z * edge, high)
    }
  }
  add(0, 0, DECK)
  const round = ROUND / RAFT_HALF
  for (const scale of RAFT_RINGS) ring(scale, DECK * Math.sqrt(1 - Math.max(0, 1 - (1 - scale) / round) ** 2))
  for (const [scale, high] of [[0.99, -0.05], [0.94, -0.11], [0.8, -DRAFT], [0.02, -DRAFT]]) ring(scale, high)
  for (let i = 0; i < RAFT_SIDES; i++) index.push(0, 1 + i, 1 + ((i + 1) % RAFT_SIDES))
  for (let r = 0; r < RAFT_RINGS.length + 3; r++) {
    for (let i = 0; i < RAFT_SIDES; i++) {
      const next = (i + 1) % RAFT_SIDES
      const [a, b] = [1 + r * RAFT_SIDES, 1 + (r + 1) * RAFT_SIDES]
      index.push(a + i, b + i, b + next, a + i, b + next, a + next)
    }
  }
  const geometry = build(points, points, index, { grass, shore: grass.map(() => 9) })
  geometry.computeVertexNormals()
  return geometry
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
