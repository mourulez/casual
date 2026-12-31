import { Color, MathUtils, MeshStandardMaterial } from 'three'

/** Lo que se ve en la pantalla de la cara. */
export type Face = 'eyes' | 'bars'
const FACES: Face[] = ['eyes', 'bars']

/** Verde con la batería llena y naranja al agotarse. */
const FULL = new Color('#1dff6a')
const LOW = new Color('#ff7a5c')

/**
 * El cristal de la cara: una pantalla led negra de rayas finas. Los dibujos están en el propio cristal, así que su
 * reflejo pasa siempre por delante. Necesita los atributos `screen` (el punto de la pantalla, en radianes) y `rim`
 * (lo cerca que está del borde, de 0 a 1).
 */
export class Screen {
  readonly material = new MeshStandardMaterial({ color: '#0c1013', roughness: 0.2 })
  private readonly uniforms = {
    face: { value: 0 },
    led: { value: FULL.clone() },
    squint: { value: 1 },
    lids: { value: 1 },
  }

  constructor() {
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 screen;\nattribute float rim;\nvarying vec2 vScreen;\nvarying float vRim;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvScreen = screen;\nvRim = rim;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${DRAWINGS}`)
        .replace('#include <emissivemap_fragment>', GLOW)
    }
  }

  /**
   * `charge`: batería de 0 a 1, que da el color de los ojos. `squint`: lo abiertos que están.
   * `lids`: lo abiertas que están las cortinas que recortan los demás dibujos al parpadear.
   */
  show(face: Face, { charge, squint, lids }: { charge: number; squint: number; lids: number }) {
    const { led } = this.uniforms
    this.uniforms.face.value = FACES.indexOf(face)
    this.uniforms.squint.value = squint
    this.uniforms.lids.value = lids
    if (face === 'bars') led.value.copy(FULL)
    // Por el amarillo: mezclados sin más, el verde y el naranja dan un marrón apagado.
    else led.value.copy(LOW).lerpHSL(FULL, MathUtils.smoothstep(charge, 0.1, 0.5))
  }
}

/** Formas por su distancia con signo, negativa por dentro, en radianes de la cara. */
const DRAWINGS = /* glsl */ `
  uniform int face;
  uniform vec3 led;
  uniform float squint;
  uniform float lids;
  varying vec2 vScreen;
  varying float vRim;

  float pill(vec2 p, vec2 half_, float radius) {
    vec2 q = abs(p) - half_ + radius;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }
  float drawing(vec2 p) {
    if (face == 1) return pill(vec2(abs(p.x) - 0.2, p.y), vec2(0.09, 0.26), 0.09);
    return pill(vec2(abs(p.x) - 0.36, p.y), vec2(0.105, 0.215 * squint), min(0.1, 0.215 * squint));
  }
`

const GLOW = /* glsl */ `
  #include <emissivemap_fragment>
  {
    vec2 p = vScreen + vec2(0.0, 0.05);
    float d = drawing(p);
    float edge = fwidth(d);
    float ink = 1.0 - smoothstep(-edge, edge, d);
    // Los ojos se entornan; los demás dibujos parpadean cortados por dos cortinas.
    if (face != 0) {
      float curtain = abs(p.y) - 0.34 * lids;
      float soft = fwidth(p.y);
      ink *= 1.0 - smoothstep(-soft, soft, curtain);
      d = max(d, curtain);
    }
    float row = vScreen.y * 20.0;
    // De lejos las rayas se funden en vez de parpadear.
    float keep = 1.0 - smoothstep(0.25, 0.6, fwidth(row));
    float line = mix(0.6, smoothstep(0.08, 0.3, abs(fract(row) - 0.5)), keep);
    float inside = 1.0 - smoothstep(0.72, 0.97, vRim);
    // Redondeado en el centro, donde se juntan los resplandores de los dos lados: sin esto se ve un pliegue.
    float spread = max(d, drawing(vec2(sqrt(p.x * p.x + 0.01), p.y)));
    float halo = exp(-max(spread, 0.0) * 13.0) * 0.16 + 0.011;
    vec3 light = led;
    if (face == 0) light += (led * 0.25 + 0.45) * (1.0 - smoothstep(-0.09, -0.02, d)) * 0.35;
    totalEmissiveRadiance += light * ink * mix(0.5, 1.0, line) + led * (1.0 - ink) * inside * halo * mix(0.35, 1.0, line);
    float graze = 1.0 - saturate(dot(normalize(vNormal), normalize(vViewPosition)));
    totalEmissiveRadiance += vec3(0.55, 0.7, 0.8) * pow(graze, 3.0) * 0.3;
  }
`
