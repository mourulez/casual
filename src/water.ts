import {
  BackSide, BufferGeometry, Float32BufferAttribute, FramebufferTexture, Group, InstancedMesh, LinearFilter, Matrix4, Mesh, MeshBasicMaterial,
  NoBlending, Quaternion, ShaderMaterial, SphereGeometry, Vector2, Vector3,
} from 'three'
import type { WebGLProgramParametersWithUniforms, WebGLRenderer } from 'three'
import { BALL_RADIUS } from './beach-ball.ts'
import { meshSurface } from './mesh.ts'
import type { SurfaceMesh } from './mesh.ts'
import { signedDistance } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'

/**
 * Agua o lava que no se derrama, como gelatina. Es un volumen con sus propios límites: vale cualquier forma
 * cerrada, puede sobresalir y no cambia por dónde se pisa. Lo que quede enterrado en la forma del nivel no se ve.
 */
export interface Volume {
  shape: Surface
  center: Vector3
}

/** Profundidad de un punto bajo la superficie del agua o de la lava; negativa fuera. */
export function depthAt({ shape, center }: Volume, p: Vector3): number {
  return -signedDistance(shape, p.clone().sub(center))
}

const BUBBLES = 26
/** Altura del centro del cuerpo del robot sobre lo que pisa. */
const BODY_HEIGHT = 0.4
const BODY_SIZE = 0.4
/** Muelles de la gelatina: tiembla unas cuantas veces antes de pararse. */
const STIFFNESS = 130
const DAMPING = 3.2

interface Bubble {
  rest: Vector3
  size: number
  phase: number
}

/** Lo que se ve del agua: la superficie, que refracta lo que tiene detrás, y burbujas atrapadas dentro. */
export class Gel {
  readonly object = new Group()
  /** Segundos; lo comparten el sombreador del agua y el de lo que hay bajo ella. */
  readonly time = { value: 0 }
  /** Puntos de la superficie del agua que quedan al aire. */
  readonly open: Vector3[]

  private readonly water: Volume
  private readonly material: ShaderMaterial
  private readonly bubbles: Bubble[] = []
  private readonly spheres = new InstancedMesh(new SphereGeometry(1, 12, 8), new MeshBasicMaterial({ color: '#c9fbff' }), BUBBLES)
  /** Copia de lo ya dibujado, para verlo deformado a través del agua. */
  private behind?: FramebufferTexture
  private readonly slosh = new Vector3()
  private readonly sloshSpeed = new Vector3()
  private jolt = 0
  private joltSpeed = 0
  private stir = 0
  private lastPlace?: Vector3
  private lastRobot?: Vector3
  private wasIn = false

  /** Añade a `ground`, la malla de la forma, los datos que necesita `paintWet`. */
  constructor(water: Volume, surface: Surface, ground: BufferGeometry, cell: number) {
    this.water = water
    const { vertices, quads } = meshSurface(water.shape, cell)
    const places = vertices.map((v) => v.point.clone().add(water.center))
    const shore = places.map((p) => signedDistance(surface, p))
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(places.flatMap((p) => p.toArray()), 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(vertices.flatMap((v) => v.normal.toArray()), 3))
    geometry.setAttribute('shore', new Float32BufferAttribute(shore, 1))
    geometry.setAttribute('curve', new Float32BufferAttribute(curvature(vertices, quads, cell), 1))
    // Lo enterrado no se dibuja nunca: se quita para no gastar en ello.
    const seen = quads.filter((quad) => quad.some((i) => shore[i] > -cell))
    geometry.setIndex(seen.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]))
    this.open = places.filter((_, i) => shore[i] > 0)
    addWetness(ground, water, this.open)

    this.material = new ShaderMaterial({
      vertexShader: WAVES + VERTEX,
      fragmentShader: WAVES + FRAGMENT,
      // Se dibuja después de todo lo opaco, pero mezcla él mismo con lo que hay detrás.
      transparent: true,
      blending: NoBlending,
      uniforms: {
        time: this.time,
        behind: { value: null },
        resolution: { value: new Vector2(1, 1) },
        center: { value: water.center },
        robot: { value: new Vector3(0, 99, 0) },
        ball: { value: new Vector3(0, 99, 0) },
        slosh: { value: this.slosh },
        jolt: { value: 0 },
        stir: { value: 0 },
      },
    })
    // El lado de dentro de la pared del fondo da cuerpo al agua donde detrás solo hay aire.
    const inside = new Mesh(geometry, new ShaderMaterial({
      vertexShader: WAVES + VERTEX,
      fragmentShader: INSIDE,
      side: BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: this.material.uniforms,
    }))
    const mesh = new Mesh(geometry, this.material)
    inside.frustumCulled = mesh.frustumCulled = false
    // Primero el fondo, para que la superficie lo refracte también.
    inside.renderOrder = 1
    mesh.renderOrder = 2
    mesh.onBeforeRender = (renderer) => this.copyBehind(renderer)
    this.spheres.frustumCulled = false
    this.object.add(inside, mesh, this.spheres)
    this.scatter(surface)
    this.poseBubbles()
  }

  dispose() {
    this.behind?.dispose()
    this.spheres.dispose()
  }

  /** `robot`: punto que pisa. `ball`: centro de la pelota, si la hay. */
  update(dt: number, { point, normal }: SurfacePoint, ball?: Vector3) {
    if (dt <= 0) return
    this.time.value += dt
    const { uniforms } = this.material
    const body = point.clone().addScaledVector(normal, BODY_HEIGHT)
    uniforms.robot.value.copy(body)
    if (ball) uniforms.ball.value.copy(ball)

    // Al girar la forma, la gelatina se queda un poco atrás.
    this.object.updateWorldMatrix(true, false)
    const place = this.object.localToWorld(this.water.center.clone())
    const toLocal = this.object.getWorldQuaternion(new Quaternion()).invert()
    const lag = place.clone().sub(this.lastPlace ?? place).divideScalar(-dt).applyQuaternion(toLocal)
    lag.multiplyScalar(0.03).clampLength(0, 0.07)
    this.lastPlace = place

    // Entrar o salir la hace temblar.
    const isIn = depthAt(this.water, body) > 0
    if (isIn !== this.wasIn) this.joltSpeed += isIn ? -1 : 1
    this.wasIn = isIn
    const speed = body.distanceTo(this.lastRobot ?? body) / dt
    this.lastRobot = body
    const near = Math.max(0, 1 + Math.min(0, depthAt(this.water, body)) * 3)
    this.stir += (Math.min(1, speed * 1.6) * near - this.stir) * (1 - Math.exp(-4 * dt))
    uniforms.stir.value = this.stir

    // Pasos cortos para que los muelles no se disparen si el móvil va lento.
    const steps = Math.ceil(dt / 0.01)
    for (let i = 0; i < steps; i++) {
      const h = dt / steps
      const brake = Math.exp(-DAMPING * h)
      this.sloshSpeed.addScaledVector(this.slosh.clone().sub(lag), -STIFFNESS * h).multiplyScalar(brake)
      this.slosh.addScaledVector(this.sloshSpeed, h).clampLength(0, 0.09)
      this.joltSpeed = (this.joltSpeed - this.jolt * STIFFNESS * h) * brake
      this.jolt += this.joltSpeed * h
    }
    uniforms.jolt.value = this.jolt
    this.poseBubbles(body)
  }

  /** Una copia de la pantalla por fotograma: mucho más barato que dibujar la escena otra vez. */
  private copyBehind(renderer: WebGLRenderer) {
    const { uniforms } = this.material
    const size = renderer.getDrawingBufferSize(uniforms.resolution.value)
    if (this.behind?.image.width !== size.x || this.behind.image.height !== size.y) {
      this.behind?.dispose()
      this.behind = new FramebufferTexture(size.x, size.y)
      this.behind.minFilter = this.behind.magFilter = LinearFilter
      uniforms.behind.value = this.behind
    }
    renderer.copyFramebufferToTexture(this.behind)
  }

  /** Reparte las burbujas por el agua, lejos de las paredes. */
  private scatter(surface: Surface) {
    const { shape, center } = this.water
    // Siempre las mismas: números pseudoaleatorios con semilla fija.
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let tries = 0; tries < 2000 && this.bubbles.length < BUBBLES; tries++) {
      const rest = new Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1).multiply(shape.half).add(center)
      const size = 0.012 + random() ** 3 * 0.035
      if (depthAt(this.water, rest) < 0.1 || signedDistance(surface, rest) < 0.12) continue
      this.bubbles.push({ rest, size, phase: random() * 6.28 })
    }
    this.spheres.count = this.bubbles.length
  }

  /** Flotan en su sitio y se apartan del robot. */
  private poseBubbles(robot?: Vector3) {
    const t = this.time.value
    this.bubbles.forEach(({ rest, size, phase }, i) => {
      const p = rest.clone().add(new Vector3(Math.sin(t * 0.7 + phase), Math.cos(t * 0.6 + phase * 2), Math.sin(t * 0.5 + phase * 3)).multiplyScalar(0.03))
      p.add(this.slosh)
      if (robot) {
        const away = p.clone().sub(robot)
        const distance = away.length()
        if (distance < 0.7) p.addScaledVector(away.divideScalar(distance || 1), (0.7 - distance) * 0.6)
      }
      this.spheres.setMatrixAt(i, new Matrix4().makeScale(size, size, size).setPosition(p))
    })
    this.spheres.instanceMatrix.needsUpdate = true
  }
}

/** Lo que gira la superficie en cada vértice respecto a sus vecinos: 0 en lo plano y cerca de 1 en los cantos. */
function curvature(vertices: SurfacePoint[], quads: SurfaceMesh['quads'], cell: number): number[] {
  const curve = vertices.map(() => 0)
  for (const [a, b, c, d] of quads) {
    for (const [i, j] of [[a, c], [b, d]]) {
      const turn = (vertices[i].normal.angleTo(vertices[j].normal) / cell) * 0.35
      curve[i] = Math.max(curve[i], Math.min(1, turn))
      curve[j] = Math.max(curve[j], Math.min(1, turn))
    }
  }
  // La malla no reparte igual los giros: sin suavizarlos, los cantos salen a rayas y con triangulitos.
  let smooth = curve
  for (let pass = 0; pass < 6; pass++) {
    const sum = smooth.map(() => 0)
    const count = smooth.map(() => 0)
    for (const quad of quads) {
      const mean = quad.reduce((total, i) => total + smooth[i], 0) / 4
      for (const i of quad) {
        sum[i] += mean
        count[i]++
      }
    }
    smooth = sum.map((total, i) => total / Math.max(1, count[i]))
  }
  return smooth
}

/** Red de luz que se mueve, a partir de un punto `q`. */
export const NET = /* glsl */ `
      for (int i = 0; i < 3; i++) q += sin(q.yzx * 1.3 + time * vec3(0.7, 0.9, 0.6) + float(i)) * 0.55;
      float net = pow(1.0 - abs(sin(q.x + q.y + q.z)), 5.0);`

/** Guarda en cada vértice si está bajo el agua (`wet`) y a cuánto queda la superficie que se ve (`murk`). */
function addWetness(ground: BufferGeometry, water: Volume, open: Vector3[]) {
  const position = ground.attributes.position
  const wet: number[] = []
  const murk: number[] = []
  for (let i = 0; i < position.count; i++) {
    const p = new Vector3().fromBufferAttribute(position, i)
    const depth = depthAt(water, p)
    wet.push(depth)
    let nearest = Infinity
    if (depth > -0.2) for (const other of open) nearest = Math.min(nearest, p.distanceToSquared(other))
    murk.push(nearest < Infinity ? Math.sqrt(nearest) : 0)
  }
  ground.setAttribute('wet', new Float32BufferAttribute(wet, 1))
  ground.setAttribute('murk', new Float32BufferAttribute(murk, 1))
}

/** Tiñe la parte de la forma que está bajo el agua, más oscura cuanto más honda, con una red de luz que se mueve. */
export function paintWet(shader: WebGLProgramParametersWithUniforms, time: { value: number }) {
  shader.uniforms.time = time
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute float wet;
      attribute float murk;
      varying float vWet;
      varying float vMurk;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vWet = wet;
      vMurk = murk;`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform float time;
      varying float vWet;
      varying float vMurk;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      float under = smoothstep(-0.01, 0.01, vWet);
      float deep = 1.0 - exp(-vMurk * 1.5);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.1, 0.62, 0.68), vec3(0.01, 0.13, 0.3), deep), under);`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec3 q = vPlace * 3.2;
${NET}
      totalEmissiveRadiance += vec3(0.1, 0.5, 0.5) * net * under * (1.0 - deep * 0.6);`)
}

/** Altura de las ondas (w) y su pendiente (xyz) en un punto. Son funciones del espacio: sirven para cualquier forma. */
const WAVES = /* glsl */ `
  uniform float time;
  uniform vec3 center;
  uniform vec3 robot;
  uniform vec3 ball;
  uniform vec3 slosh;
  uniform float jolt;
  uniform float stir;

  vec4 wave(vec3 p, vec3 k, float speed, float height) {
    float angle = dot(p, k) + time * speed;
    return height * vec4(k * cos(angle), sin(angle));
  }

  vec4 waves(vec3 p) {
    vec4 sum = wave(p, vec3(3.1, 1.7, 2.3), 1.3, 0.011)
      + wave(p, vec3(-2.2, 3.9, -1.9), -1.7, 0.008)
      + wave(p, vec3(4.7, -3.3, 5.1), 2.1, 0.004);
    sum += vec4(slosh, dot(p - center, slosh));
    // Ondas que salen del robot cuando se mueve cerca de la superficie.
    vec3 away = p - robot;
    float r = length(away);
    float ring = stir * 0.02 * exp(-r * 1.3);
    float angle = r * 13.0 - time * 9.0;
    sum += ring * vec4(away / max(r, 0.01) * 13.0 * cos(angle), sin(angle));
    // Al entrar o salir se hunde o se hincha entera por ese lado.
    float dent = jolt * exp(-r * r * 0.9);
    sum += dent * vec4(-1.8 * away, 1.0);
    return sum;
  }
`

const VERTEX = /* glsl */ `
  attribute float curve;
  varying float vCurve;
  attribute float shore;
  varying float vShore;
  varying vec3 vPlace;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vShore = shore;
    vCurve = curve;
    vPlace = position;
    vNormal = normal;
    vec4 place = modelViewMatrix * vec4(position + normal * waves(position).w, 1.0);
    vView = -place.xyz;
    gl_Position = projectionMatrix * place;
  }
`

const INSIDE = /* glsl */ `
  uniform float time;
  varying vec3 vPlace;

  void main() {
    vec3 q = vPlace * 3.2;
${NET}
    gl_FragColor = vec4(vec3(0.1, 0.42, 0.56) + vec3(0.1, 0.4, 0.4) * net, 0.72);
  }
`

const FRAGMENT = /* glsl */ `
  varying float vCurve;
  uniform sampler2D behind;
  uniform vec2 resolution;
  uniform mat3 normalMatrix;
  varying float vShore;
  varying vec3 vPlace;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec3 flatNormal = normalize(vNormal);
    vec3 slope = waves(vPlace).xyz;
    slope -= flatNormal * dot(slope, flatNormal);
    vec3 smoothNormal = normalize(normalMatrix * flatNormal);
    vec3 n = normalize(normalMatrix * (flatNormal - slope * 1.6));
    vec3 view = normalize(vView);

    // Lo de detrás se ve movido por las ondas, y cada color un poco distinto, como en un prisma.
    vec2 uv = gl_FragCoord.xy / resolution;
    vec2 bend = -((n - smoothNormal).xy * 0.055 + smoothNormal.xy * 0.006);
    bend.x *= resolution.y / resolution.x;
    vec4 middle = texture2D(behind, uv + bend);
    vec3 color = vec3(texture2D(behind, uv + bend * 0.7).r, middle.g, texture2D(behind, uv + bend * 1.3).b);

    // Tinte ligero: el robot conserva sus colores y destaca sobre el fondo, que es oscuro.
    float fresnel = pow(1.0 - max(0.0, dot(n, view)), 3.0);
    // Las caras que miran a la luz son más lechosas: así se lee el bloque y no solo lo de dentro.
    vec3 sun = normalize(vec3(-0.35, 0.8, 0.45));
    float lit = dot(smoothNormal, sun);
    float body = 0.12 + 0.5 * fresnel + 0.3 * smoothstep(0.45, 0.95, lit);
    color = color * vec3(0.92, 0.98, 1.0) * (1.0 - body) + vec3(0.32, 0.88, 0.9) * body;
    float alpha = middle.a * (1.0 - body) + body;

    // Brillos de borde nítido, como en un caramelo.
    vec3 halfway = normalize(view + normalize(vec3(-0.35, 0.62, 0.7)));
    float shine = smoothstep(0.982, 0.99, dot(n, halfway));
    // Los cantos curvos son más claros: dibujan el bloque se mire por donde se mire.
    shine = max(shine, 0.4 * smoothstep(0.45, 0.85, vCurve));
    // Orilla: contra la forma y alrededor del robot si asoma.
    float edge = 1.0 - smoothstep(0.02, 0.05, vShore);
    float ring = abs(distance(vPlace, robot) - ${BODY_SIZE.toFixed(2)});
    edge = max(edge, 1.0 - smoothstep(0.012, 0.035, ring));
    // Y alrededor de la pelota.
    edge = max(edge, 1.0 - smoothstep(0.01, 0.03, abs(distance(vPlace, ball) - ${BALL_RADIUS.toFixed(2)})));
    float light = max(shine * 0.6, edge * 0.55);
    color = mix(color, vec3(0.92, 1.0, 1.0), light);
    alpha = mix(alpha, 1.0, light);

    gl_FragColor = vec4(color, alpha);
  }
`
