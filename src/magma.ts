import {
  BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, SphereGeometry, Vector3, Vector4,
} from 'three'
import { Bubbles, gulpAt } from './lava.ts'
import type { LavaUniforms } from './lava.ts'
import { meshSurface } from './mesh.ts'
import { PLATFORM_SIZE } from './platform.ts'
import type { PlatformRoute } from './platform.ts'
import { signedDistance } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'
import { NET } from './water.ts'
import type { Volume } from './water.ts'

/** Lo más que se hincha la lava en reposo: sumado a la zona de muerte, nunca se ve lava donde no mata. */
export const MAGMA_SWELL = 0.03
/** Gotas calientes que suben por dentro, como en una lámpara de lava. */
const BLOBS = 7
const SEEDS = 26

interface Blob {
  x: number
  z: number
  size: number
  speed: number
  phase: number
}

/** Lava que llena un hueco: un volumen macizo en el que se ve hacia dentro, con gotas que suben y pepitas que asoman. */
export class Magma {
  readonly object = new Group()
  /** También tapa al robot y recibe los toques. */
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>

  private readonly uniforms: LavaUniforms & { blobs: { value: Vector4[] }; block: { value: Vector3 } }
  private readonly blobs: Blob[]
  private readonly half: Vector3
  private readonly center: Vector3
  private readonly bubbles: Bubbles
  private readonly seeds: InstancedMesh<SphereGeometry, ShaderMaterial>
  private burning = Infinity

  /** `surface`: la forma que la contiene. `alarm`: brillo de aviso. `platform`: la que se hunde en ella, si la hay. */
  constructor({ shape, center }: Volume, surface: Surface, cell: number, alarm: { value: number }, platform?: PlatformRoute) {
    this.half = shape.half
    this.center = center
    this.uniforms = {
      time: { value: 0 }, alarm, gulp: { value: 0 }, robot: { value: new Vector3(0, 99, 0) },
      blobs: { value: Array.from({ length: BLOBS }, () => new Vector4()) },
      block: { value: new Vector3(0, 99, 0) },
    }
    const { uniforms } = this
    const { vertices, quads } = meshSurface(shape, cell)
    const places = vertices.map(({ point, normal }) => ({ point: point.clone().add(center), normal }))
    const shore = places.map(({ point }) => signedDistance(surface, point))
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(places.flatMap(({ point }) => point.toArray()), 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(places.flatMap(({ normal }) => normal.toArray()), 3))
    geometry.setAttribute('shore', new Float32BufferAttribute(shore, 1))
    // Lo enterrado no se ve nunca.
    geometry.setIndex(quads.filter((quad) => quad.some((i) => shore[i] > -cell)).flatMap(([a, b, c, d]) => [a, b, c, a, c, d]))
    this.mesh = new Mesh(geometry, new ShaderMaterial({ vertexShader: SWELL + VERTEX, fragmentShader: SWELL + FRAGMENT, uniforms }))
    this.mesh.frustumCulled = false

    const open = places.filter((_, i) => shore[i] > 0.1)
    this.bubbles = new Bubbles(open.filter(({ normal }) => normal.y > 0.95), 0, uniforms)
    this.seeds = seedsOn(open.filter(({ normal }) => Math.abs(normal.z) > 0.98), uniforms)
    this.object.add(this.mesh, this.bubbles.mesh, this.seeds)

    // Siempre las mismas: números pseudoaleatorios con semilla fija.
    let seed = 11
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    this.blobs = Array.from({ length: BLOBS }, (_, i) => ({
      x: ((i + 0.5) / BLOBS) * 2 - 1, z: random() * 2 - 1, size: 0.13 + random() * 0.11, speed: 0.045 + random() * 0.04, phase: random(),
    }))
    if (platform) this.uniforms.block.value.copy(platform.docks[0].center)
    this.stir()
  }

  dispose() {
    this.bubbles.mesh.dispose()
    this.seeds.dispose()
  }

  /** El robot la ha tocado: da un sorbo y tiembla. */
  burn() {
    this.burning = 0
  }

  reset() {
    this.burning = Infinity
  }

  /** `top`: centro de la cara de arriba de la plataforma. */
  movePlatform(top: Vector3) {
    this.uniforms.block.value.copy(top)
  }

  /** `robot`: punto que pisa. */
  update(dt: number, robot: Vector3) {
    this.uniforms.time.value += dt
    this.uniforms.robot.value.copy(robot)
    this.burning += dt
    this.uniforms.gulp.value = gulpAt(this.burning)
    this.bubbles.update(dt)
    this.stir()
  }

  /** Las gotas suben despacio, menguan al llegar arriba y vuelven a salir del fondo. */
  private stir() {
    const time = this.uniforms.time.value
    const { half, center } = this
    this.blobs.forEach(({ x, z, size, speed, phase }, i) => {
      const t = (phase + time * speed) % 1
      const y = -half.y * 0.85 + t * half.y * 1.0
      // El fondo es redondo: abajo caben menos a lo ancho.
      const wide = Math.sqrt(Math.max(0, 1 - (y / half.y) ** 2)) * half.x * 0.85
      this.uniforms.blobs.value[i].set(
        center.x + x * wide + Math.sin(time * 0.5 + phase * 20) * 0.06,
        center.y + y,
        center.z + z * half.z * 0.45,
        size * Math.sin(Math.PI * t) ** 0.5,
      )
    })
  }
}

/** Pepitas medio hundidas en las caras del corte, con la punta hacia el corazón de la sandía. */
function seedsOn(spots: SurfacePoint[], uniforms: LavaUniforms) {
  const geometry = new SphereGeometry(1, 14, 10)
  const { position } = geometry.attributes
  // Se afila hacia +y.
  for (let i = 0; i < position.count; i++) {
    const taper = 1 - 0.55 * Math.max(0, position.getY(i)) ** 1.5
    position.setXYZ(i, position.getX(i) * taper, position.getY(i) * 1.15, position.getZ(i) * taper)
  }
  geometry.computeVertexNormals()
  const seeds = new InstancedMesh(geometry, new ShaderMaterial({ vertexShader: SWELL + SEED_VERTEX, fragmentShader: SEED_FRAGMENT, uniforms }), SEEDS)
  seeds.frustumCulled = false
  let count = 0
  for (const side of [-1, 1]) {
    const face = spots.filter(({ normal }) => normal.z * side > 0)
    // Dos arcos alternados, como en un gajo de verdad.
    for (const [radius, amount, from] of [[1.02, 7, 20], [0.62, 5, 28]] as const) {
      for (let i = 0; i < amount; i++) {
        const angle = ((from + ((180 - 2 * from) * i) / (amount - 1) + Math.sin(i * 5.3 + side) * 4) * Math.PI) / 180
        const reach = radius + Math.sin(i * 7.1 + side * 2) * 0.05
        const at = new Vector3(Math.cos(angle) * reach, -Math.sin(angle) * reach, 0)
        const gap = ({ point }: SurfacePoint) => Math.hypot(point.x - at.x, point.y - at.y)
        const nearest = face.reduce((a, b) => (gap(b) < gap(a) ? b : a), face[0])
        if (!nearest || gap(nearest) > 0.12 || count >= SEEDS) continue
        at.z = nearest.point.z
        const tip = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2 + Math.atan2(at.y, at.x) + Math.sin(i * 3.7) * 0.25)
        seeds.setMatrixAt(count++, new Matrix4().compose(at, tip, new Vector3(0.042, 0.066, 0.032)))
      }
    }
  }
  seeds.count = count
  return seeds
}

/** Lo que se hincha la superficie (w) y su pendiente (xyz). */
const SWELL = /* glsl */ `
  uniform float time;
  uniform float gulp;
  uniform vec3 robot;

  vec4 wave(vec3 p, vec3 k, float speed) {
    float angle = dot(p, k) + time * speed;
    return vec4(k * cos(angle), sin(angle));
  }

  vec4 swell(vec3 p) {
    vec4 sum = wave(p, vec3(3.1, 2.7, -2.3), 0.9) * 0.014 + wave(p, vec3(-4.2, 3.9, 4.9), -1.2) * 0.009;
    // Tiembla al tragarse al robot.
    vec3 away = p - robot;
    return sum + vec4(-6.0 * away, 1.0) * gulp * 0.09 * exp(-dot(away, away) * 3.0);
  }
`

const VERTEX = /* glsl */ `
  attribute float shore;
  varying float vShore;
  varying vec3 vPlace;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vInward;

  void main() {
    vShore = shore;
    vNormal = normal;
    vPlace = position + normal * swell(position).w;
    vec4 place = modelViewMatrix * vec4(vPlace, 1.0);
    vView = -place.xyz;
    // La mirada en los ejes de la forma, para ver dentro de la lava.
    vInward = place.xyz * mat3(modelViewMatrix);
    gl_Position = projectionMatrix * place;
  }
`

const FRAGMENT = /* glsl */ `
  uniform float alarm;
  uniform vec4 blobs[${BLOBS}];
  uniform vec3 block;
  uniform mat3 normalMatrix;
  varying float vShore;
  varying vec3 vPlace;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vInward;

  void main() {
    vec3 flatNormal = normalize(vNormal);
    vec3 slope = swell(vPlace).xyz;
    slope -= flatNormal * dot(slope, flatNormal);
    vec3 up = normalize(flatNormal - slope * 1.5);
    vec3 n = normalize(normalMatrix * up);
    vec3 view = normalize(vView);
    vec3 ray = refract(normalize(vInward), up, 0.75);

    // Vetas a tres profundidades: las hondas se ven más apagadas y se mueven menos al girar.
    float veins = 0.0;
    float fade = 1.0;
    for (int layer = 0; layer < 3; layer++) {
      vec3 q = (vPlace + ray * (0.06 + float(layer) * 0.24)) * (2.5 + float(layer) * 0.5) + float(layer) * 4.0;
${NET}
      veins += net * fade;
      fade *= 0.52;
    }

    // Gotas calientes: a cuánto pasa la mirada de cada una y a qué profundidad.
    float heat = 0.0;
    for (int i = 0; i < ${BLOBS}; i++) {
      vec3 to = blobs[i].xyz - vPlace;
      float along = max(0.0, dot(to, ray));
      float size = max(blobs[i].w, 0.001);
      float gap = length(to - ray * along) / size;
      heat += (smoothstep(1.05, 0.7, gap) * 0.75 + 0.3 * exp(-gap * gap * 0.55)) * exp(-along * 1.1) * smoothstep(0.0, 0.06, size);
    }
    heat = min(heat, 1.0);

    vec3 color = mix(vec3(0.80, 0.05, 0.13), vec3(0.95, 0.17, 0.15), 0.5 + 0.5 * sin(vPlace.x * 1.7 - vPlace.y * 2.3 + time * 0.3));
    color = mix(color, vec3(1.0, 0.50, 0.17), min(1.0, veins * 0.62));
    color = mix(color, vec3(1.0, 0.76, 0.26), heat * 0.85);

    // Donde toca la corteza o la plataforma, arde.
    float inset = max(0.0, block.y - vPlace.y - 0.3);
    vec2 side = abs(vPlace.xz - block.xz) - vec2(${(PLATFORM_SIZE / 2).toFixed(3)} - (1.2 - sqrt(max(0.0, 1.44 - inset * inset))), ${(PLATFORM_SIZE / 2).toFixed(3)}) + 0.17;
    float wall = length(max(side, 0.0)) - 0.17;
    float sunk = step(block.y - ${PLATFORM_SIZE.toFixed(3)}, vPlace.y) * step(0.5, flatNormal.y);
    float contact = min(vShore, mix(1.0, max(0.0, wall), sunk));
    color = mix(color, vec3(1.0, 0.68, 0.26), (1.0 - smoothstep(0.0, 0.075, contact)) * 0.8);

    color *= 0.88 + 0.2 * dot(n, normalize(vec3(-0.35, 0.8, 0.45)));
    float fresnel = pow(1.0 - max(0.0, dot(n, view)), 3.0);
    color = mix(color, vec3(1.0, 0.55, 0.40), fresnel * 0.5);
    color = mix(color, vec3(1.0, 0.80, 0.32), alarm * 0.5);

    // Brillos de borde nítido, como los del agua.
    vec3 halfway = normalize(view + normalize(vec3(-0.35, 0.62, 0.7)));
    color = mix(color, vec3(1.0, 0.95, 0.84), smoothstep(0.982, 0.99, dot(n, halfway)) * 0.7);
    gl_FragColor = vec4(color, 1.0);
  }
`

const SEED_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec3 spot = instanceMatrix[3].xyz;
    vec4 at = instanceMatrix * vec4(position, 1.0);
    // Suben y bajan con la lava.
    at.z += sign(spot.z) * swell(spot).w;
    at.xy += vec2(sin(time * 0.5 + spot.x * 9.0), cos(time * 0.4 + spot.y * 9.0)) * 0.012;
    vec4 place = modelViewMatrix * at;
    vNormal = normalMatrix * mat3(instanceMatrix) * (normal / vec3(dot(instanceMatrix[0], instanceMatrix[0]), dot(instanceMatrix[1], instanceMatrix[1]), dot(instanceMatrix[2], instanceMatrix[2])));
    vView = -place.xyz;
    gl_Position = projectionMatrix * place;
  }
`

const SEED_FRAGMENT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 view = normalize(vView);
    vec3 color = vec3(0.13, 0.05, 0.08) + vec3(0.10, 0.06, 0.07) * max(0.0, dot(n, normalize(vec3(-0.35, 0.8, 0.45))));
    // El borde recoge la luz de la lava.
    color += vec3(0.75, 0.16, 0.04) * pow(1.0 - max(0.0, dot(n, view)), 2.5);
    vec3 halfway = normalize(view + normalize(vec3(-0.35, 0.62, 0.7)));
    color = mix(color, vec3(1.0, 0.95, 0.88), smoothstep(0.95, 0.975, dot(n, halfway)) * 0.8);
    gl_FragColor = vec4(color, 1.0);
  }
`
