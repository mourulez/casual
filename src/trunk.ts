import { MathUtils, Vector3 } from 'three'

/** Lo que abarca el rincón en curva donde el tronco sale del suelo: por ahí empieza a subir el robot. */
export const ROOT = 0.42
/** Grueso al salir del suelo, en el sitio más estrecho y arriba, donde se ensancha para que el robot quepa de pie. */
const GIRTH = { foot: 0.31, waist: 0.235, top: 0.34 }
/** Arriba acaba en plano, con el canto redondo. */
export const BRIM = 0.14
/** Lo que se inclina abajo y arriba, en radianes: sale ladeado y se va enderezando. */
const LEAN = { foot: 0.62, top: 0.06 }
/** Lo que empieza bajo tierra, para que nunca asome el final. */
const BURIED = 0.35

/** El tronco de una palmera: un tubo que sigue un arco de circunferencia y acaba en un corte plano. */
export class Trunk {
  /** Hacia dónde crece y hacia qué lado se inclina. */
  readonly up: Vector3
  readonly side: Vector3
  /** Largo del eje, y radio y centro de su arco. */
  readonly length: number
  private readonly bend: number
  private readonly center: Vector3
  /** Esfera que lo envuelve, con sitio para el robot: más lejos ni se mira. */
  private readonly middle: Vector3
  private readonly reach: number

  /** `foot`: dónde sale del suelo; `toward`: hacia dónde se inclina; `height`: lo que sube, más o menos. */
  constructor(foot: Vector3, toward: Vector3, height: number) {
    this.up = foot.clone().normalize()
    this.side = toward.clone().projectOnPlane(this.up).normalize()
    this.length = height + BURIED
    this.bend = this.length / (LEAN.foot - LEAN.top)
    const start = foot.clone().addScaledVector(this.up, -BURIED)
    this.center = start.addScaledVector(this.up, this.bend * Math.sin(LEAN.foot)).addScaledVector(this.side, -this.bend * Math.cos(LEAN.foot))
    this.middle = this.axis(0.5)
    this.reach = this.length / 2 + 1.5
  }

  /** Punto del eje: 0 es el principio, bajo tierra, y 1 el final. */
  axis(t: number): Vector3 {
    const lean = MathUtils.lerp(LEAN.foot, LEAN.top, t)
    return this.center.clone().addScaledVector(this.up, -this.bend * Math.sin(lean)).addScaledVector(this.side, this.bend * Math.cos(lean))
  }

  /** Hacia dónde va el eje ahí. */
  along(t: number): Vector3 {
    const lean = MathUtils.lerp(LEAN.foot, LEAN.top, t)
    return this.up.clone().multiplyScalar(Math.cos(lean)).addScaledVector(this.side, Math.sin(lean))
  }

  girth(t: number): number {
    return t < 0.6
      ? MathUtils.lerp(GIRTH.foot, GIRTH.waist, MathUtils.smoothstep(t, 0.1, 0.6))
      : MathUtils.lerp(GIRTH.waist, GIRTH.top, MathUtils.smoothstep(t, 0.72, 1))
  }

  near(p: Vector3): boolean {
    return p.distanceToSquared(this.middle) < this.reach * this.reach
  }

  /** Distancia con signo. Deja en `gradient` hacia dónde crece. */
  distance(p: Vector3, gradient = new Vector3()): number {
    gradient.copy(p).sub(this.center)
    const lean = Math.atan2(-gradient.dot(this.up), gradient.dot(this.side))
    const t = MathUtils.clamp((LEAN.foot - lean) / (LEAN.foot - LEAN.top), 0, 1)
    gradient.copy(p).sub(this.axis(t))
    if (t === 1) {
      const along = this.along(1)
      const high = gradient.dot(along)
      gradient.addScaledVector(along, -high)
      const out = gradient.length()
      const over = Math.max(0, out - GIRTH.top + BRIM)
      gradient.multiplyScalar(out < 1e-9 ? 0 : over / out).addScaledVector(along, high)
      const length = gradient.length()
      if (length < 1e-9) gradient.copy(along)
      else gradient.divideScalar(length)
      return length - BRIM
    }
    const length = gradient.length()
    if (length < 1e-9) gradient.copy(this.side)
    else gradient.divideScalar(length)
    // Donde cambia de grueso, la pared no va paralela al eje.
    if (t > 0) gradient.addScaledVector(this.along(t), (this.girth(t - 0.01) - this.girth(t + 0.01)) / (0.02 * this.length))
    return length - this.girth(t)
  }
}
