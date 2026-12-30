import type { WebGLProgramParametersWithUniforms } from 'three'
import { Vector3 } from 'three'
import type { Torus } from './surface.ts'

/** Cinta transportadora: una capa fina de gelatina que fluye sobre la forma. No cambia por dónde se pisa. */
export interface Belt {
  /** Desvío hacia un lado desde el centro de la cinta. */
  across(p: Vector3): number
  readonly halfWidth: number
  /** Si el desvío vale en ese punto. En una forma cerrada como el dónut da un salto en algún sitio, y ahí no puede haber cinta. */
  covers(p: Vector3): boolean
  /** Dirección en la que avanza, de longitud 1. */
  flow(p: Vector3): Vector3
  /** Parte de la cinta recorrida desde un punto cualquiera, de 0 a 1. Si es cerrada, la vuelta entera es 1. */
  lap(p: Vector3): number
  readonly length: number
  /** Parte de `BELT_SPEED` a la que se mueve en un punto. Si gira como un disco, va más lenta cuanto más cerca del eje. */
  pace(p: Vector3): number
  /** Cuánto ondula la orilla. */
  readonly drip: number
  /** Olas que caben en todo el largo. */
  readonly waves: number
}

/** Si la cinta pasa por un punto de la superficie. */
export function onBelt(belt: Belt, p: Vector3): boolean {
  return belt.covers(p) && Math.abs(belt.across(p)) < belt.halfWidth
}

/** Velocidad de la cinta: se suma a la del robot, que camina a 1,15. Es la misma a la que se ve fluir. */
export const BELT_SPEED = 0.35

/** Cinta cerrada alrededor del eje y. A favor es de izquierda a derecha, vista de frente. */
export class RingBelt implements Belt {
  readonly halfWidth: number
  readonly length: number
  readonly waves: number
  private readonly y: number
  readonly drip = 0.045

  constructor(y: number, radius: number, halfWidth: number, waves: number) {
    this.y = y
    this.halfWidth = halfWidth
    this.length = 2 * Math.PI * radius
    this.waves = waves
  }

  across(p: Vector3): number {
    return p.y - this.y
  }

  covers(): boolean {
    return true
  }

  pace(): number {
    return 1
  }

  flow(p: Vector3): Vector3 {
    return new Vector3(p.z, 0, -p.x).normalize()
  }

  lap(p: Vector3): number {
    return (Math.atan2(p.x, p.z) / (2 * Math.PI) + 1) % 1
  }
}

/** Glaseado: cubre toda la mitad de arriba de un dónut tumbado y gira con él, de una pieza. A favor es hacia la derecha, visto de frente. */
export class Frosting implements Belt {
  readonly halfWidth: number
  readonly length: number
  readonly waves: number
  readonly drip = 0.09
  private readonly donut: Torus

  constructor(donut: Torus, waves: number) {
    this.donut = donut
    this.halfWidth = (donut.tube * Math.PI) / 2
    this.length = 2 * Math.PI * (donut.ring + donut.tube)
    this.waves = waves
  }

  /** Positivo hacia el agujero. */
  across(p: Vector3): number {
    // El ángulo se cuenta desde lo alto del tubo: el salto queda en la panza, lejos del glaseado.
    return Math.atan2(this.donut.ring - Math.hypot(p.x, p.z), p.y) * this.donut.tube
  }

  covers(p: Vector3): boolean {
    return p.y > -this.donut.tube / 2
  }

  pace(p: Vector3): number {
    return Math.hypot(p.x, p.z) / (this.donut.ring + this.donut.tube)
  }

  flow(p: Vector3): Vector3 {
    return new Vector3(p.z, 0, -p.x).normalize()
  }

  lap(p: Vector3): number {
    return (Math.atan2(p.x, p.z) / (2 * Math.PI) + 1) % 1
  }
}

/** Lo que cada vértice cuenta al sombreador: el desvío del centro, la vuelta, como coseno y seno para que no haya costura, y si ahí puede haber cinta. */
export function beltAttribute(belt: Belt, points: Vector3[]): number[] {
  return points.flatMap((p) => {
    const angle = belt.lap(p) * 2 * Math.PI
    return [belt.across(p), Math.cos(angle), Math.sin(angle), belt.covers(p) ? 1 : 0]
  })
}

/** Lo que cambia con el tiempo: vueltas que ha avanzado la cinta y segundos. */
export interface BeltClock {
  travel: { value: number }
  time: { value: number }
}

/**
 * Gelatina verde que fluye. Todo lo que se mueve a lo largo lo hace a la velocidad de la cinta. El centro va por
 * delante de los lados, como en un líquido espeso, y cada ola sube poco a poco y cae de golpe por el frente:
 * así se lee hacia dónde empuja.
 */
const FLOW = /* glsl */ `
  uniform float beltTravel;
  uniform float beltTime;
  varying vec4 vBelt;

  float beltHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  // Distancia a la orilla, que ondula y viaja con la cinta: positiva dentro.
  float beltShore(float lap, float across) {
    float side = across > 0.0 ? 1.0 : 0.0;
    float sway = sin(lap * 6.2831853 * 7.0 + side * 2.4) * 0.65 + sin(lap * 6.2831853 * 12.0 + side * 4.1 + beltTime * 0.5) * 0.35;
    return BELT_HALF - abs(across) + sway * BELT_DRIP - 0.02;
  }

  // Altura de las olas, de 0 a 1.
  float beltSwell(float lap, float across) {
    float c = across / BELT_HALF;
    float wobble = sin(across * 7.0 + lap * 6.2831853 * 5.0 + beltTime * 0.4) * 0.05 + sin(lap * 6.2831853 * 11.0 - across * 3.0) * 0.06;
    float f = fract(lap * BELT_WAVES + c * c * 0.95 + wobble);
    return f * f * (1.0 - smoothstep(0.74, 1.0, f)) * 1.6;
  }

  // Grosor de la gelatina: la orilla abombada y, encima, las olas, que mueren al llegar a ella.
  float beltRise(float lap, float across) {
    float shore = beltShore(lap, across);
    return sqrt(clamp(shore / 0.13, 0.0004, 1.0)) * 0.05 + beltSwell(lap, across) * smoothstep(0.0, 0.16, shore) * 0.075;
  }

  // Burbujas atrapadas: relleno (x) y filo (y).
  vec2 beltBubbles(float lap) {
    vec2 grid = vec2(BELT_BUBBLES, 1.0 / 0.22);
    vec2 q = vec2(lap, vBelt.x) * grid;
    vec2 cell = floor(q);
    cell.x = mod(cell.x, BELT_BUBBLES);
    float chance = beltHash(cell);
    float size = 0.022 + 0.045 * beltHash(cell + 7.3);
    vec2 middle = vec2(0.5) + (vec2(beltHash(cell + 1.7), beltHash(cell + 4.1)) - 0.5) * 0.35;
    float r = length((fract(q) - middle) * vec2(BELT_LENGTH / BELT_BUBBLES, 0.22)) / size;
    float soft = 0.004 / size + fwidth(vBelt.x) / size;
    float fill = (1.0 - smoothstep(1.0 - soft, 1.0 + soft, r)) * step(0.62, chance);
    return vec2(fill, fill * smoothstep(0.55, 0.9, r));
  }
`

/** Pinta la cinta en el sombreador, igual que las zonas de muerte. */
export function paintBelt(shader: WebGLProgramParametersWithUniforms, belt: Belt, { travel, time }: BeltClock) {
  shader.uniforms.beltTravel = travel
  shader.uniforms.beltTime = time
  const defines = Object.entries({
    HALF: belt.halfWidth, LENGTH: belt.length, WAVES: belt.waves, DRIP: belt.drip, BUBBLES: Math.round(belt.length / 0.24),
  }).map(([name, value]) => `#define BELT_${name} ${value.toFixed(4)}`).join('\n')
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec4 belt;
      varying vec4 vBelt;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vBelt = belt;`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
${defines}
${FLOW}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      float beltLap = fract(atan(vBelt.z, vBelt.y) / 6.2831853 - beltTravel + 1.0);
      float beltIn = vBelt.w > 0.5 ? beltShore(beltLap, vBelt.x) : -1.0;
      float beltBlur = max(fwidth(vBelt.x), 1e-4);
      float onBelt = smoothstep(-beltBlur, beltBlur, beltIn);
      // Hacia la orilla la capa se afina: las olas mueren ahí.
      float beltBody = smoothstep(0.0, 0.16, beltIn);
      float beltHeight = beltSwell(beltLap, vBelt.x) * beltBody;
      vec2 beltBubble = beltBubbles(beltLap) * smoothstep(0.04, 0.1, beltIn);
      vec3 beltColor = mix(vec3(0.0, 0.2, 0.085), vec3(0.13, 0.8, 0.2), beltHeight);
      beltColor = mix(beltColor, vec3(0.2, 0.8, 0.3), beltBubble.x * 0.3 + beltBubble.y * 0.5);
      // En la orilla, más fina, se transparenta la forma.
      beltColor = mix(diffuseColor.rgb * vec3(0.25, 0.85, 0.35), beltColor, 0.4 + 0.42 * beltBody);
      diffuseColor.rgb = mix(diffuseColor.rgb, beltColor, onBelt);`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      // Relieve: la pendiente del grosor, llevada a la superficie. En pantalla solo se deriva lo que cambia
      // de forma suave; derivar el grosor mismo dejaría los brillos dentados.
      vec2 beltHere = vec2(beltLap, vBelt.x);
      float beltStep = 0.004;
      float beltZero = beltRise(beltHere.x, beltHere.y);
      vec2 beltTilt = vec2(
        beltRise(beltHere.x + beltStep / BELT_LENGTH, beltHere.y) - beltZero,
        beltRise(beltHere.x, beltHere.y + beltStep) - beltZero) / beltStep;
      vec2 beltTurn = vec2(-vBelt.z, vBelt.y) * BELT_LENGTH / 6.2831853;
      vec2 beltChange = vec2(
        dot(beltTilt, vec2(dot(beltTurn, dFdx(vBelt.yz)), dFdx(vBelt.x))),
        dot(beltTilt, vec2(dot(beltTurn, dFdy(vBelt.yz)), dFdy(vBelt.x))));
      vec3 beltDx = dFdx(-vViewPosition);
      vec3 beltDy = dFdy(-vViewPosition);
      vec3 beltR1 = cross(beltDy, normal);
      vec3 beltR2 = cross(normal, beltDx);
      float beltDet = dot(beltDx, beltR1);
      vec3 beltSlope = sign(beltDet) * (beltChange.x * beltR1 + beltChange.y * beltR2);
      vec3 beltNormal = normalize(max(abs(beltDet), 1e-9) * normal - beltSlope);
      normal = normalize(mix(normal, beltNormal, onBelt * 0.8));`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      // Brillos de borde nítido y contorno claro, como en el agua.
      vec3 beltView = normalize(vViewPosition);
      float beltShine = smoothstep(0.965, 0.985, dot(normal, normalize(beltView + normalize(vec3(-0.35, 0.62, 0.7)))));
      float beltRim = pow(1.0 - max(0.0, dot(normal, beltView)), 3.0);
      float beltLine = 1.0 - smoothstep(0.012, 0.03, beltIn);
      totalEmissiveRadiance += onBelt * (vec3(0.75, 1.0, 0.7) * beltShine * 0.6 + vec3(0.1, 0.5, 0.12) * beltRim
        + vec3(0.25, 0.75, 0.25) * beltLine * 0.45 + vec3(0.01, 0.12, 0.03) * beltHeight);`)
}
