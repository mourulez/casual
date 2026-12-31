import type { WebGLProgramParametersWithUniforms } from 'three'

/** Medidas de una herradura (`Horseshoe`) pintada como corteza de sandía. */
export interface Rind {
  /** Del centro del aro al medio del grosor. */
  radius: number
  halfThickness: number
}

/** Cuánto hay desde la pulpa (0) hasta la piel (1) en un punto de la herradura. */
const across = ({ radius, halfThickness }: Rind) =>
  `((vPlace.y < 0.0 ? length(vPlace.xy) : abs(vPlace.x)) - ${(radius - halfThickness).toFixed(4)}) / ${(halfThickness * 2).toFixed(4)}`

/** Lo mismo en la plataforma, un trozo con la piel hacia arriba. `height`: lo que mide. */
const upward = (height: number) => `1.0 + vPlace.y / ${height.toFixed(4)}`

/**
 * Pinta la forma como el corte de una sandía: carne rosada, blanco y piel verde a rayas. Necesita `vPlace` en el sombreador.
 * `piece`: la herradura o, si es un número, una plataforma de esa altura.
 */
export function paintRind(shader: WebGLProgramParametersWithUniforms, piece: Rind | number) {
  const block = typeof piece === 'number'
  shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      float rind = ${block ? upward(piece) : across(piece)};
      // Las rayas recorren la piel de lado a lado, con el borde ondulado.
      float turn = ${block ? 'vPlace.x * 11.0' : 'atan(vPlace.x, -vPlace.y) * 13.0'};
      float stripe = sin(turn + sin(vPlace.z * 9.0 + turn * 0.7) * 0.45 + sin(vPlace.z * 21.0 + turn) * 0.16);
      vec3 skin = mix(vec3(0.30, 0.62, 0.27), vec3(0.07, 0.30, 0.17), smoothstep(-0.12, 0.12, stripe + 0.1));
      vec3 flesh = mix(vec3(0.96, 0.50, 0.44), vec3(0.95, 0.90, 0.74), smoothstep(0.0, 0.38, rind));
      flesh = mix(flesh, vec3(0.66, 0.83, 0.48), smoothstep(0.5, 0.84, rind));
      diffuseColor.rgb = mix(flesh, skin, smoothstep(0.855, 0.875, rind));`)
}
