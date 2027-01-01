import { Matrix4, Mesh, MeshBasicMaterial, OrthographicCamera, Vector3, WebGLRenderTarget } from 'three'
import type { Object3D, Texture, WebGLProgramParametersWithUniforms, WebGLRenderer } from 'three'
import { Copies } from './ghost.ts'

/** Medio lado de lo que abarca la silueta. */
const REACH = 0.85
const SIZE = 256

/**
 * Lo que necesitan los sombreadores para pintar la sombra del robot, que cae siempre recta hacia el suelo: así marca
 * dónde va a caer.
 */
export interface Shade {
  /** Dónde cae la sombra, y hacia dónde es arriba, en los ejes de la forma. */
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

/** La sombra del robot: su silueta vista desde arriba, igual en tierra que en el aire. */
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
  gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.32, 0.36, 0.5), shaded);`

/** La pinta en el sombreador de lo que se pisa. */
export function paintShade(shader: Pick<WebGLProgramParametersWithUniforms, 'uniforms' | 'vertexShader' | 'fragmentShader'>, shade: Shade) {
  Object.assign(shader.uniforms, { shadeSpot: shade.spot, shadeUp: shade.up, outline: shade.outline, toOutline: shade.toOutline, shadeLift: shade.lift })
  // `vPlace`: el punto que se pinta, en los ejes de la forma.
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vPlace = position;
      #ifdef USE_INSTANCING
        vPlace = (instanceMatrix * vec4(position, 1.0)).xyz;
      #endif`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec3 vPlace;
      uniform vec3 shadeSpot;
      uniform vec3 shadeUp;
      uniform sampler2D outline;
      uniform mat4 toOutline;
      uniform float shadeLift;`)
    .replace('#include <opaque_fragment>', '#include <opaque_fragment>' + DARKEN)
}
