import {
  BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, SphereGeometry, Vector3,
} from 'three'
import type { WebGLProgramParametersWithUniforms } from 'three'
import { paintShade } from './shade.ts'
import type { Shade } from './shade.ts'
import type { SurfacePoint } from './surface.ts'
import { NET } from './water.ts'

/** Lo que sobresale la lava de la forma. */
const HEIGHT = 0.075
/** Anchura del borde redondeado. */
const LIP = 0.085
/** La orilla ondula por dentro del límite real, como mucho a esta distancia: nunca se ve lava donde no mata. */
const SHORE = 0.05
/** Partes en que se divide cada lado de los cuadriláteros de la forma, para que el borde salga redondo. */
const SPLIT = 3
const BUBBLES = 12
/** La burbuja crece casi todo su tiempo y al final revienta. */
const POP = 0.9
const Y = new Vector3(0, 1, 0)

/** Altura a la que algo pegado a la forma queda por encima de la lava. `depth`: lo que se adentra en la zona. */
export function lavaLift(depth: number): number {
  return (HEIGHT + 0.03) * Math.min(1, Math.max(0, depth / 0.04))
}

/** Lo que comparten los sombreadores de la lava. */
export type LavaUniforms = Record<'time' | 'alarm' | 'gulp', { value: number }> & { robot: { value: Vector3 } }

/** Temblor de la lava cuando han pasado `seconds` desde que se tragó al robot. */
export function gulpAt(seconds: number): number {
  return seconds < 3 ? Math.sin(seconds * 13) * Math.exp(-seconds * 2.6) : 0
}

interface Bubble {
  spot: number
  size: number
  age: number
  life: number
}

/** Burbujas que crecen y revientan sobre la lava. */
export class Bubbles {
  readonly mesh: InstancedMesh<SphereGeometry, ShaderMaterial>
  /** Dónde pueden salir: punto y normal. */
  private readonly spots: SurfacePoint[]
  /** Altura de la lava sobre esos puntos. */
  private readonly height: number
  private readonly bubbles: Bubble[] = []

  constructor(spots: SurfacePoint[], height: number, uniforms: LavaUniforms) {
    this.spots = spots
    this.height = height
    this.mesh = new InstancedMesh(
      new SphereGeometry(1, 16, 10), new ShaderMaterial({ vertexShader: BUBBLE_VERTEX, fragmentShader: BUBBLE_FRAGMENT, uniforms }), BUBBLES,
    )
    this.mesh.frustumCulled = false
    for (let i = 0; i < BUBBLES && spots.length; i++) {
      const bubble = this.sprout()
      bubble.age = Math.random() * bubble.life
      this.bubbles.push(bubble)
    }
    this.mesh.count = this.bubbles.length
    this.pose()
  }

  update(dt: number) {
    this.bubbles.forEach((bubble, i) => {
      bubble.age += dt
      if (bubble.age > bubble.life) this.bubbles[i] = this.sprout()
    })
    this.pose()
  }

  private sprout(): Bubble {
    return { spot: Math.floor(Math.random() * this.spots.length), size: 0.035 + Math.random() ** 2 * 0.055, age: 0, life: 1.6 + Math.random() * 2.4 }
  }

  private pose() {
    this.bubbles.forEach(({ spot, size, age, life }, i) => {
      const { point, normal } = this.spots[spot]
      const t = age / life
      // Al reventar se ensancha y se aplasta.
      const pop = Math.max(0, (t - POP) / (1 - POP))
      const grown = size * Math.min(1, t / POP) ** 0.6
      const wide = grown * (1 + pop * 0.5)
      const tall = grown * (1 - pop)
      const place = point.clone().addScaledVector(normal, this.height + grown * 0.25 * (1 - pop * 2))
      this.mesh.setMatrixAt(i, new Matrix4().compose(place, new Quaternion().setFromUnitVectors(Y, normal), new Vector3(wide, Math.max(tall, 1e-4), wide)))
    })
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

/** La lava que cubre las zonas de muerte: una gelatina espesa pegada a la forma, de la familia del agua. */
export class Lava {
  readonly object = new Group()

  private readonly uniforms: LavaUniforms
  /** Dónde puede salir una burbuja. */
  private readonly spots: SurfacePoint[] = []
  private readonly bubbles: Bubbles
  private burning = Infinity

  /** `ground`: la malla de la forma, hecha de cuadriláteros. `alarm`: brillo de aviso. `shade`: sombra guía, donde se vuela. */
  constructor(hazard: (point: Vector3) => number, ground: BufferGeometry, alarm: { value: number }, shade?: Shade) {
    this.uniforms = { time: { value: 0 }, alarm, gulp: { value: 0 }, robot: { value: new Vector3(0, 99, 0) } }
    const { uniforms } = this
    const material = new ShaderMaterial({ vertexShader: SWELL + VERTEX, fragmentShader: SWELL + FRAGMENT, uniforms })
    if (shade) material.onBeforeCompile = (shader) => paintShade(shader, shade, 'gl_FragColor = vec4(color, 1.0);', false)
    const mesh = new Mesh(this.cover(hazard, ground), material)
    mesh.frustumCulled = false
    this.bubbles = new Bubbles(this.spots, HEIGHT, uniforms)
    this.object.add(mesh, this.bubbles.mesh)
  }

  dispose() {
    this.bubbles.mesh.dispose()
  }

  /** El robot la ha tocado: da un sorbo y tiembla. */
  burn() {
    this.burning = 0
  }

  reset() {
    this.burning = Infinity
  }

  /** `robot`: punto que pisa. */
  update(dt: number, robot: Vector3) {
    this.uniforms.time.value += dt
    this.uniforms.robot.value.copy(robot)
    this.burning += dt
    this.uniforms.gulp.value = gulpAt(this.burning)
    this.bubbles.update(dt)
  }

  /** Malla fina sobre la parte de la forma que mata. */
  private cover(hazard: (point: Vector3) => number, ground: BufferGeometry): BufferGeometry {
    const { position, normal } = ground.attributes
    const index = ground.index!
    const deadly = ground.attributes.hazard
    const corners = new Map<number, { point: Vector3; normal: Vector3; depth: number; slope: Vector3 }>()
    const cornerAt = (i: number) => {
      let corner = corners.get(i)
      if (!corner) {
        const point = new Vector3().fromBufferAttribute(position, i)
        const slope = new Vector3()
        for (const axis of ['x', 'y', 'z'] as const) {
          const [before, after] = [point.clone(), point.clone()]
          before[axis] -= 0.01
          after[axis] += 0.01
          slope[axis] = (hazard(after) - hazard(before)) / 0.02
        }
        corner = { point, normal: new Vector3().fromBufferAttribute(normal, i), depth: deadly.getX(i), slope }
        corners.set(i, corner)
        if (corner.depth > SHORE + LIP * 0.7) this.spots.push(corner)
      }
      return corner
    }

    const points: number[] = []
    const normals: number[] = []
    const depths: number[] = []
    const slopes: number[] = []
    const triangles: number[] = []
    // Cada cuadrilátero son dos triángulos seguidos: a b c, a c d.
    for (let q = 0; q < index.count; q += 6) {
      const ids = [index.getX(q), index.getX(q + 1), index.getX(q + 2), index.getX(q + 5)]
      if (ids.every((i) => deadly.getX(i) <= 0)) continue
      const [a, b, c, d] = ids.map(cornerAt)
      const first = depths.length
      for (let v = 0; v <= SPLIT; v++) {
        for (let u = 0; u <= SPLIT; u++) {
          const [s, t] = [u / SPLIT, v / SPLIT]
          const weights = [(1 - s) * (1 - t), s * (1 - t), s * t, (1 - s) * t]
          const blend = (key: 'point' | 'normal' | 'slope') =>
            [a, b, c, d].reduce((sum, corner, i) => sum.addScaledVector(corner[key], weights[i]), new Vector3())
          points.push(...blend('point').toArray())
          normals.push(...blend('normal').normalize().toArray())
          slopes.push(...blend('slope').toArray())
          depths.push([a, b, c, d].reduce((sum, corner, i) => sum + corner.depth * weights[i], 0))
          if (u === SPLIT || v === SPLIT) continue
          const i = first + u + v * (SPLIT + 1)
          const above = i + SPLIT + 1
          triangles.push(i, i + 1, above + 1, i, above + 1, above)
        }
      }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
    geometry.setAttribute('depth', new Float32BufferAttribute(depths, 1))
    geometry.setAttribute('slope', new Float32BufferAttribute(slopes, 3))
    geometry.setIndex(triangles)
    return geometry
  }
}

/** Resplandor de la lava sobre la forma que la rodea. */
export function paintGlow(shader: WebGLProgramParametersWithUniforms, alarm: { value: number }) {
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
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float heat = exp(min(vHazard - 0.02, 0.0) * 11.0);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.1, 0.03), heat * 0.75);
      totalEmissiveRadiance += vec3(1.0, 0.22, 0.03) * heat * (0.25 + alarm * 0.5);`)
}

/** Altura de la lava (w) y su pendiente (xyz). `depth`: lo que se adentra el punto en la zona; `slope`: hacia dónde crece. */
const SWELL = /* glsl */ `
  uniform float time;
  uniform float gulp;
  uniform vec3 robot;

  vec4 wave(vec3 p, vec3 k, float speed) {
    float angle = dot(p, k) + time * speed;
    return vec4(k * cos(angle), sin(angle));
  }

  vec4 swell(vec3 p, float depth, vec3 slope) {
    // La orilla ondula despacio, siempre por dentro del límite.
    vec4 shore = (wave(p, vec3(5.3, 4.1, -4.7), 0.6) + wave(p, vec3(-3.9, 7.1, 5.9), -0.8)) * ${(SHORE / 4).toFixed(4)};
    float inside = depth - ${(SHORE / 2).toFixed(4)} + shore.w;
    if (inside <= 0.0) return vec4(0.0, 0.0, 0.0, -1.0);
    float t = min(1.0, inside / ${LIP.toFixed(4)});
    float lip = sqrt(1.0 - (1.0 - t) * (1.0 - t));
    vec3 lipSlope = (slope + shore.xyz) * (1.0 - t) / max(lip, 0.25) / ${LIP.toFixed(4)};

    // Oleaje lento y espeso.
    vec4 thick = vec4(0.0, 0.0, 0.0, ${HEIGHT.toFixed(4)})
      + wave(p, vec3(3.1, 2.7, -2.3), 0.9) * 0.013
      + wave(p, vec3(-4.2, 3.9, 4.9), -1.2) * 0.009;
    // Se hincha hacia el robot cuando está cerca y tiembla al tocarlo.
    vec3 away = p - robot;
    float r2 = dot(away, away);
    float reach = (0.03 + gulp * 0.07) * exp(-r2 * 4.0);
    thick += vec4(-8.0 * away, 1.0) * reach;
    return vec4(lipSlope * thick.w + thick.xyz * lip, lip * thick.w);
  }
`

const VERTEX = /* glsl */ `
  attribute float depth;
  attribute vec3 slope;
  varying float vDepth;
  varying vec3 vSlope;
  varying vec3 vPlace;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vInward;

  void main() {
    vDepth = depth;
    vSlope = slope;
    vPlace = position;
    vNormal = normal;
    vec4 place = modelViewMatrix * vec4(position + normal * (0.002 + max(0.0, swell(position, depth, slope).w)), 1.0);
    vView = -place.xyz;
    // La mirada en los ejes de la forma, para ver dentro de la lava.
    vInward = place.xyz * mat3(modelViewMatrix);
    gl_Position = projectionMatrix * place;
  }
`

const FRAGMENT = /* glsl */ `
  uniform float alarm;
  uniform mat3 normalMatrix;
  varying float vDepth;
  varying vec3 vSlope;
  varying vec3 vPlace;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vInward;

  void main() {
    vec4 surface = swell(vPlace, vDepth, vSlope);
    if (surface.w <= 0.0) discard;
    vec3 up = normalize(vNormal);
    vec3 slope = surface.xyz - up * dot(surface.xyz, up);
    vec3 n = normalize(normalMatrix * (up - slope));
    vec3 view = normalize(vView);

    // Las vetas se dibujan algo por debajo de la superficie: al girar la forma se nota el grosor.
    vec3 q = (vPlace + normalize(vInward) * 0.16 - slope * 0.05) * 2.6;
${NET}
    float warm = 0.5 + 0.5 * sin(q.x * 0.9 - q.y * 0.7 + q.z * 1.1);
    vec3 color = mix(vec3(0.70, 0.04, 0.14), vec3(0.96, 0.27, 0.10), warm);
    color = mix(color, vec3(1.0, 0.72, 0.20), net * 0.85);

    float lit = dot(n, normalize(vec3(-0.35, 0.8, 0.45)));
    color *= 0.86 + 0.2 * lit;
    // El borde redondeado es más fino y deja pasar más luz.
    float rim = 1.0 - smoothstep(0.35, 0.95, surface.w / ${HEIGHT.toFixed(4)});
    color = mix(color, vec3(1.0, 0.62, 0.18), rim * 0.7);
    float fresnel = pow(1.0 - max(0.0, dot(n, view)), 3.0);
    color = mix(color, vec3(1.0, 0.55, 0.35), fresnel * 0.45);
    color = mix(color, vec3(1.0, 0.80, 0.32), alarm * 0.5);

    // Brillos de borde nítido, como los del agua.
    vec3 halfway = normalize(view + normalize(vec3(-0.35, 0.62, 0.7)));
    color = mix(color, vec3(1.0, 0.95, 0.84), smoothstep(0.982, 0.99, dot(n, halfway)) * 0.75);
    gl_FragColor = vec4(color, 1.0);
  }
`

const BUBBLE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec4 place = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * mat3(instanceMatrix) * normal;
    vView = -place.xyz;
    gl_Position = projectionMatrix * place;
  }
`

const BUBBLE_FRAGMENT = /* glsl */ `
  uniform float alarm;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 view = normalize(vView);
    float facing = max(0.0, dot(n, view));
    vec3 color = mix(vec3(1.0, 0.74, 0.26), vec3(0.95, 0.34, 0.12), smoothstep(0.2, 0.9, facing));
    color = mix(color, vec3(1.0, 0.80, 0.32), alarm * 0.5);
    vec3 halfway = normalize(view + normalize(vec3(-0.35, 0.62, 0.7)));
    color = mix(color, vec3(1.0, 0.95, 0.84), smoothstep(0.93, 0.96, dot(n, halfway)) * 0.85);
    gl_FragColor = vec4(color, 1.0);
  }
`
