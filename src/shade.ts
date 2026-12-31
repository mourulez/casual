import { Vector3 } from 'three'
import type { WebGLProgramParametersWithUniforms } from 'three'

/** Sombra guía del robot cuando vuela: cae recta sobre lo que tiene debajo, sea llano, escalón o lava. */
export interface Shade {
  /** Donde caería el robot, y hacia dónde es arriba. */
  spot: { value: Vector3 }
  up: { value: Vector3 }
  size: { value: number }
  /** Lo oscura que es; cero si no hay. */
  strength: { value: number }
}

export const newShade = (): Shade => ({
  spot: { value: new Vector3() }, up: { value: new Vector3(0, 1, 0) }, size: { value: 1 }, strength: { value: 0 },
})

const DARKEN = /* glsl */ `
  vec3 shadeOffset = vPlace - shadeSpot;
  float shadeHeight = dot(shadeOffset, shadeUp);
  float shadeReach = length(shadeOffset - shadeUp * shadeHeight) / shadeSize;
  // Ni lo que queda muy por encima ni el suelo que hay bajo una plataforma.
  float shaded = shadeStrength * (1.0 - smoothstep(0.7, 1.0, shadeReach)) * step(abs(shadeHeight), 0.75);
  gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.12, 0.15, 0.28), shaded);`

/** La pinta en un sombreador que ya conoce `vPlace`, el punto en los ejes de la forma, justo después de `after`. */
export function paintShade(shader: WebGLProgramParametersWithUniforms, shade: Shade, after: string) {
  Object.assign(shader.uniforms, { shadeSpot: shade.spot, shadeUp: shade.up, shadeSize: shade.size, shadeStrength: shade.strength })
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `uniform vec3 shadeSpot;
      uniform vec3 shadeUp;
      uniform float shadeSize;
      uniform float shadeStrength;
      void main() {`)
    .replace(after, after + DARKEN)
}
