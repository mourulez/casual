import type { WebGLProgramParametersWithUniforms } from 'three'
import { Vector3 } from 'three'

/** Cinta transportadora pintada sobre la forma: no tiene volumen ni cambia por dónde se pisa. */
export interface Belt {
  /** Distancia al borde más cercano: positiva dentro de la cinta y negativa fuera. */
  inside(p: Vector3): number
  /** Dirección en la que avanza, de longitud 1. */
  flow(p: Vector3): Vector3
  /** Flechas recorridas desde un punto cualquiera de la cinta. En una cinta cerrada, la vuelta entera es un número entero. */
  arrows(p: Vector3): number
  /** Largo de cada flecha. */
  readonly pitch: number
}

/** Parte de la velocidad del robot que la cinta suma a favor y resta en contra. */
export const BELT_PULL = 0.5

/** Cinta cerrada alrededor del eje y. A favor es de izquierda a derecha, vista de frente. */
export class RingBelt implements Belt {
  readonly pitch: number
  private readonly y: number
  private readonly halfWidth: number
  private readonly count: number

  constructor(y: number, radius: number, halfWidth: number, count: number) {
    this.y = y
    this.halfWidth = halfWidth
    this.count = count
    this.pitch = (2 * Math.PI * radius) / count
  }

  inside(p: Vector3): number {
    return this.halfWidth - Math.abs(p.y - this.y)
  }

  flow(p: Vector3): Vector3 {
    return new Vector3(p.z, 0, -p.x).normalize()
  }

  arrows(p: Vector3): number {
    return (Math.atan2(p.x, p.z) / (2 * Math.PI)) * this.count
  }
}

/** Lo que cada vértice cuenta al sombreador: distancia al borde y fase de la flecha, como coseno y seno para que no haya costura. */
export function beltAttribute(belt: Belt, points: Vector3[]): number[] {
  return points.flatMap((p) => {
    const phase = belt.arrows(p) * 2 * Math.PI
    return [belt.inside(p), Math.cos(phase), Math.sin(phase)]
  })
}

/** Pinta la cinta en el sombreador, igual que las zonas de muerte. `travel`: flechas que ha avanzado. */
export function paintBelt(shader: WebGLProgramParametersWithUniforms, belt: Belt, travel: { value: number }) {
  shader.uniforms.beltTravel = travel
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec3 belt;
      varying vec3 vBelt;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vBelt = belt;`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform float beltTravel;
      varying vec3 vBelt;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      float beltBlur = max(fwidth(vBelt.x), 1e-4);
      float onBelt = smoothstep(-beltBlur, beltBlur, vBelt.x);
      // La punta de cada flecha va por el centro, que es lo más lejano al borde.
      float arrow = atan(vBelt.z, vBelt.y) / 6.2831853 - beltTravel - vBelt.x * ${(0.8 / belt.pitch).toFixed(4)};
      // Distancia, en flechas, al centro de la franja: continua también donde da la vuelta el ángulo.
      float beltWave = abs(fract(arrow) - 0.5);
      float beltSoft = clamp(fwidth(beltWave), 1e-4, 0.25);
      float beltArrow = smoothstep(0.25 - beltSoft, 0.25 + beltSoft, beltWave);
      // Un filo liso remata los dos bordes.
      beltArrow = mix(1.0, beltArrow, smoothstep(0.06 - beltBlur, 0.06 + beltBlur, vBelt.x));
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.005, 0.12, 0.05), vec3(0.04, 0.62, 0.13), beltArrow), onBelt);`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(0.02, 0.3, 0.06) * 0.35 * onBelt * beltArrow;`)
}
