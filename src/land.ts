import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3,
} from 'three'
import type { Texture, WebGLProgramParametersWithUniforms } from 'three'
import { RAFT_HALF, reachOf } from './raft.ts'
import type { Raft } from './raft.ts'
import { SKIRT } from './palm.ts'
import { DECK } from './relief.ts'
import type { Relief } from './relief.ts'
import { paintShade } from './shade.ts'
import type { Shade } from './shade.ts'
import { dirt, leaves, texture, TILE } from './texture.ts'

const Y = new Vector3(0, 1, 0)
/** Cuadros por lado de cada una de las seis caras de la malla del planeta. */
const GROUND_GRID = 66
/** Ancho del canto redondo de las plataformas. */
const ROUND = 0.11
/** Lo que se hunde una plataforma, y cuadros de su malla: del centro al borde y alrededor. */
const DRAFT = 0.16
const RAFT_RINGS = [0.3, 0.55, 0.72, 0.82, 0.89, 0.94, 0.975, 0.995, 1]
const RAFT_SIDES = 56

/** Las texturas del suelo, que se dibujan una sola vez, al entrar en el primer nivel que las usa. */
let drawn: Record<'leaves' | 'dirt', { value: Texture }> | undefined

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
 * Hierba, caminos de tierra y playa. Dónde está cada cosa viene ya calculado en cada vértice; las hojas y las piedras
 * salen de dos texturas dibujadas al cargar. El borde de la hierba es nítido y lo recortan sus propias hojas.
 */
function soilMaterial(shade: Shade, sea: number, time: { value: number }): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.9, emissive: '#ffdf9e', emissiveIntensity: 0 })
  drawn ??= { leaves: { value: texture(leaves()) }, dirt: { value: texture(dirt()) } }
  const textures = drawn
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    paintShade(shader, shade)
    Object.assign(shader.uniforms, { time, ...textures })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float grass;
        attribute float shore;
        varying float vGrass;
        varying float vShore;
        varying vec3 vOwn;
        varying mat3 vTurn;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGrass = grass;
        vShore = shore;
        // En los ejes de cada pieza: el dibujo de una plataforma viaja con ella.
        vOwn = position;
        vTurn = mat3(modelViewMatrix);
        #ifdef USE_INSTANCING
          vTurn = vTurn * mat3(instanceMatrix);
        #endif`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float time;
        varying float vGrass;
        varying float vShore;
        varying vec3 vOwn;
        varying mat3 vTurn;
        uniform sampler2D leaves;
        uniform sampler2D dirt;
        ${NOISE}
        ${WRAPPED}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float high = length(vPlace) - ${sea.toFixed(3)};
        float broad = noise(vOwn * 2.3);
        // Solo se lee la textura que hace falta: las dos a la vez, únicamente en el borde; en lo hondo, ninguna.
        vec3 leafSlope = vec3(0.0);
        vec3 dirtSlope = vec3(0.0);
        vec2 leaf = vec2(0.5);
        vec2 stone = vec2(0.35, 0.0);
        vec3 along = dFdx(vOwn);
        vec3 across = dFdy(vOwn);
        if (high > -0.24) {
          if (vGrass > -0.12) leaf = wrapped(leaves, along, across, leafSlope);
          if (vGrass < 0.12) stone = wrapped(dirt, along, across, dirtSlope);
        }
        float fine = stone.x;

        // La punta de cada hoja sobresale o se queda corta: el borde lo recortan ellas.
        float field = vGrass + (leaf.x - 0.5) * 0.12;
        float crisp = max(fwidth(field), 0.004);
        float grassy = smoothstep(-crisp, crisp, field);

        vec3 soil = mix(vec3(0.47, 0.235, 0.11), vec3(0.76, 0.46, 0.25), clamp(0.15 + 0.4 * broad + 0.9 * (fine - 0.3), 0.0, 1.0));
        soil = mix(soil, mix(vec3(0.45, 0.29, 0.19), vec3(0.74, 0.54, 0.37), fine), 0.8 * stone.y);
        vec3 sand = mix(vec3(0.8, 0.58, 0.32), vec3(0.95, 0.78, 0.51), clamp(0.2 + 0.4 * broad + 0.9 * (fine - 0.3), 0.0, 1.0));
        vec3 green = mix(vec3(0.17, 0.42, 0.1), vec3(0.3, 0.58, 0.16), clamp(0.5 * broad + 0.5 * leaf.y, 0.0, 1.0));
        // Entre las hojas hay sombra, y a las de arriba les da la luz.
        green *= 0.62 + 0.62 * leaf.x;
        // La arena entra en el camino en lenguas, y su borde son granos sueltos: primero unos pocos, luego todo.
        float tongue = vShore + 0.13 * sin(dot(vOwn, vec3(2.9, -2.3, 3.4))) + 0.06 * sin(dot(vOwn, vec3(-6.1, 5.3, 4.7))) + (broad - 0.5) * 0.25;
        float drift = tongue + (fine - 0.4) * 0.5;
        float soft = max(fwidth(drift), 0.012);
        float beach = smoothstep(0.78 + soft, 0.78 - soft, drift);
        // La tierra se aclara al acercarse y la arena se tuesta un poco: los tonos se encuentran a mitad.
        float near = smoothstep(0.5, 0.0, abs(tongue - 0.74));
        vec3 bare = mix(mix(soil, sand, 0.42 * near), mix(sand, soil, 0.22 * near), beach);
        // La sombra estrecha que dejan las hojas en la tierra.
        float under = smoothstep(-0.05, -0.005, field) * smoothstep(-0.075, -0.035, vGrass);
        bare *= mix(vec3(1.0), vec3(0.5, 0.42, 0.4), under);
        vec3 land = mix(bare, green, grassy);

        // La última ola sube por la arena.
        float curl = 0.022 * sin(dot(vOwn, vec3(8.0, 5.0, -7.0))) + 0.012 * sin(dot(vOwn, vec3(-17.0, 12.0, 15.0)));
        float lap = 0.13 + 0.075 * sin(time * 0.9 + broad * 5.0) + curl;
        land = mix(land, vec3(0.42, 0.84, 0.8), 0.5 * step(vShore, lap));
        // Su espuma: una franja blanca que se ensancha y se estrecha.
        float lace = 0.05 + 0.022 * sin(dot(vOwn, vec3(9.0, -11.0, 10.0)) + time * 0.5) + 0.014 * sin(dot(vOwn, vec3(-16.0, 13.0, 12.0)));
        float blur = max(fwidth(vShore), 0.003);
        float foam = smoothstep(lap + blur, lap - blur, vShore) * smoothstep(-blur, blur, vShore - lap + lace);
        land = mix(land, vec3(0.97, 1.0, 1.0), foam);

        // El fondo empieza siendo arena y se pierde en el azul.
        vec3 bed = mix(sand * vec3(0.66, 1.02, 1.08), vec3(0.07, 0.5, 0.55), smoothstep(0.0, -0.24, high));
        bed = mix(bed, vec3(0.01, 0.13, 0.28), smoothstep(-0.2, -0.46, high));
        float emerged = smoothstep(-0.012, 0.0, high);
        diffuseColor.rgb = mix(bed, land, emerged);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 bumps = mix(dirtSlope * mix(0.8, 0.4, beach), leafSlope * 0.9, grassy) * emerged;
        normal = normalize(normal - vTurn * (bumps - dot(bumps, normalize(vOwn)) * normalize(vOwn)));`)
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

/** Una textura puesta desde los tres ejes, sin polos ni costuras: devuelve altura y tono, y deja la pendiente en `slope`. */
const WRAPPED = /* glsl */ `
  vec2 wrapped(sampler2D drawing, vec3 along, vec3 across, out vec3 slope) {
    vec3 facing = pow(abs(normalize(vOwn)), vec3(20.0));
    facing /= facing.x + facing.y + facing.z;
    // Cada eje, desplazado: así no se ve el mismo dibujo en espejo donde se juntan. Casi siempre basta con un eje. Los otros dos se descartan y los pesos se vuelven a ajustar.
    facing = max(facing - 0.02, 0.0);
    facing /= facing.x + facing.y + facing.z;
    vec3 p = vOwn / ${TILE.toFixed(1)};
    along /= ${TILE.toFixed(1)};
    across /= ${TILE.toFixed(1)};
    vec4 none = vec4(0.5, 0.5, 0.0, 0.0);
    vec4 x = facing.x > 0.0 ? textureGrad(drawing, p.zy + 0.31, along.zy, across.zy) : none;
    vec4 y = facing.y > 0.0 ? textureGrad(drawing, p.xz, along.xz, across.xz) : none;
    vec4 z = facing.z > 0.0 ? textureGrad(drawing, p.xy + 0.67, along.xy, across.xy) : none;
    x.rg = (x.rg * 2.0 - 1.0) * facing.x;
    y.rg = (y.rg * 2.0 - 1.0) * facing.y;
    z.rg = (z.rg * 2.0 - 1.0) * facing.z;
    slope = vec3(y.r + z.r, x.g + z.g, x.r + y.g);
    return x.ba * facing.x + y.ba * facing.y + z.ba * facing.z;
  }`

/** Altura sobre el agua de lo que se ve: bajo ella, la playa sigue bajando poco a poco hasta el fondo. */
function drawnHeight(relief: Relief, d: Vector3): number {
  const shore = relief.shore(d)
  return shore >= 0 ? relief.top(d, shore) + relief.mound(d, SKIRT) : -relief.depth(d, shore)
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
