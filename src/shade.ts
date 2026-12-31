import { Matrix4, Mesh, MeshBasicMaterial, OrthographicCamera, Vector3, WebGLRenderTarget } from 'three'
import type { Object3D, Texture, WebGLProgramParametersWithUniforms, WebGLRenderer } from 'three'
import { Copies } from './ghost.ts'
import { signedDistance } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'

/** Medio lado de lo que abarca la silueta. */
const REACH = 0.85
const SIZE = 256

/** Lo que necesitan los sombreadores para pintar la sombra. */
export interface Shade {
  /** Lo que pisa el robot o donde caería, y hacia dónde es arriba, en los ejes de la forma. */
  spot: { value: Vector3 }
  up: { value: Vector3 }
  /** El robot visto desde arriba, y cómo se pasa de un punto de la forma a ese dibujo. */
  outline: { value: Texture | null }
  toOutline: { value: Matrix4 }
  /** Lo que está el robot por encima de `spot`. */
  lift: { value: number }
}

export const newShade = (): Shade => ({
  spot: { value: new Vector3(0, 99, 0) },
  up: { value: new Vector3(0, 1, 0) },
  outline: { value: null },
  toOutline: { value: new Matrix4() },
  lift: { value: 0 },
})

/**
 * Donde se vuela hay una sola regla: toda sombra cae recta hacia el suelo, como la del robot. Así, cuando su sombra toca
 * la de una plataforma es que está justo debajo. Lo que no se mueve se calcula una vez, al crear la malla.
 */

/** Lo rápido que se difumina el borde de la sombra de una plataforma según lo alta que está. */
const CRISP = 16
/** Hasta dónde se busca algo por encima. */
const SKY = 3.4
/** Lo que alcanza el oscurecido de los rincones, donde un obstáculo toca el suelo. */
const CORNER = 0.24
const CORNER_NEAR = 0.1

/** Para cada vértice: sombra que recibe, a qué altura está lo que se la da, lo que mira hacia arriba y lo metido que está en un rincón. */
export function bakeShade(vertices: SurfacePoint[], surface: Surface, core: Surface, floats?: Surface): number[] {
  return vertices.flatMap(({ point, normal }) => {
    const up = core.project(point).normal
    const facing = normal.dot(up)
    const from = point.clone().addScaledVector(normal, 0.02)
    let light = Infinity
    let roof = SKY
    if (floats && facing > 0) {
      for (let t = 0.05; t < SKY; ) {
        const gap = signedDistance(floats, from.clone().addScaledVector(up, t))
        const seen = Math.max(0, (CRISP * gap) / t)
        if (seen < light) [light, roof] = [seen, t]
        if (gap < 1e-3) break
        t += Math.max(0.02, gap)
      }
    }
    const crowd = (reach: number) => Math.max(0, 1 - signedDistance(surface, point.clone().addScaledVector(normal, reach)) / reach)
    const wide = crowd(CORNER)
    return [1 - Math.min(1, light), roof, facing, wide > 0.02 ? wide * 0.6 + crowd(CORNER_NEAR) * 0.4 : 0]
  })
}

/** La sombra del robot: su silueta vista desde arriba, igual en tierra que en el aire. Marca dónde va a caer. */
export class Silhouette {
  private readonly parts: Copies
  private readonly camera = new OrthographicCamera(-REACH, REACH, REACH, -REACH, 0, 4)
  private readonly target = new WebGLRenderTarget(SIZE, SIZE)
  private readonly shade: Shade

  constructor(robot: Object3D, shade: Shade) {
    this.shade = shade
    shade.outline.value = this.target.texture
    const parts: Mesh[] = []
    robot.traverse((child) => {
      if (child instanceof Mesh && child.castShadow) parts.push(child)
    })
    for (const part of parts) part.castShadow = false
    this.parts = new Copies(parts, new MeshBasicMaterial())
  }

  dispose() {
    this.target.dispose()
    this.parts.material.dispose()
  }

  /** Hay que llamarlo antes de dibujar la escena. `ground`: la forma; `feet`: dónde está el robot sobre ella. */
  prepare(renderer: WebGLRenderer, ground: Object3D, feet: Vector3) {
    const { up, toOutline } = this.shade
    const { camera } = this
    this.parts.follow()
    ground.updateWorldMatrix(true, false)
    camera.position.copy(feet).addScaledVector(up.value, 2).applyMatrix4(ground.matrixWorld)
    camera.up.set(1, 0, 0)
    camera.lookAt(feet.clone().applyMatrix4(ground.matrixWorld))
    camera.updateMatrixWorld()
    toOutline.value.makeTranslation(0.5, 0.5, 0.5).scale(new Vector3(0.5, 0.5, 0.5))
      .multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse).multiply(ground.matrixWorld)
    renderer.setRenderTarget(this.target)
    renderer.render(this.parts.scene, camera)
    renderer.setRenderTarget(null)
  }
}

const TAPS = 12

const DARKEN = /* glsl */ `
  vec2 shadeAt = (toOutline * vec4(vPlace, 1.0)).xy;
  // Lo que está el robot por encima de este punto: solo da sombra a lo que tiene debajo, y no a la otra cara del planeta.
  float shaded = 0.0;
  float above = shadeLift - dot(vPlace - shadeSpot, shadeUp);
  if (above > -0.3 && dot(vPlace - shadeSpot, shadeUp) > -3.0 && all(greaterThan(shadeAt, vec2(0.0))) && all(lessThan(shadeAt, vec2(1.0)))) {
    float blur = 0.012 + 0.014 * clamp(above, 0.0, 3.0);
    for (int i = 0; i < ${TAPS}; i++) {
      float turn = float(i) * 2.4;
      shaded += texture2D(outline, shadeAt + vec2(cos(turn), sin(turn)) * sqrt((float(i) + 0.5) / ${TAPS}.0) * blur).a;
    }
    shaded /= ${TAPS}.0;
  }
  float under = 0.0;
  float corner = 0.0;
#ifdef BAKED
  float facing = smoothstep(0.0, 0.3, vShade.z);
  under = vShade.x * facing;
  // Si entre los dos hay una plataforma, la sombra del robot se queda en ella; si vuela por debajo, se distingue de la suya.
  float covered = step(vShade.y, above);
  shaded *= facing * (1.0 - under * covered);
  gl_FragColor.rgb *= 1.0 - 0.45 * shaded * under * (1.0 - covered);
  under = max(under, smoothstep(0.1, 0.8, -vShade.z) * 0.6);
  corner = clamp(vShade.w, 0.0, 1.0);
#endif
  gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.32, 0.36, 0.5), min(1.0, shaded + under)) * mix(vec3(1.0), vec3(0.5, 0.5, 0.62), corner);`

/**
 * La pinta en un sombreador que ya conoce `vPlace`, el punto en los ejes de la forma, justo después de `after`. `baked`:
 * si la malla lleva en el atributo `shade` lo que calcula `bakeShade`.
 */
export function paintShade(shader: WebGLProgramParametersWithUniforms, shade: Shade, after: string, baked: boolean) {
  Object.assign(shader.uniforms, { shadeSpot: shade.spot, shadeUp: shade.up, outline: shade.outline, toOutline: shade.toOutline, shadeLift: shade.lift })
  if (baked) {
    shader.vertexShader = shader.vertexShader.replace('void main() {', `attribute vec4 shade;
      varying vec4 vShade;
      void main() {
        vShade = shade;`)
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `${baked ? '#define BAKED\n varying vec4 vShade;' : ''}
      uniform vec3 shadeSpot;
      uniform vec3 shadeUp;
      uniform sampler2D outline;
      uniform mat4 toOutline;
      uniform float shadeLift;
      void main() {`)
    .replace(after, after + DARKEN)
}
