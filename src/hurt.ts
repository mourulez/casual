import { MathUtils } from 'three'

/**
 * El golpe, paso a paso: sale despedido hacia atrás y cae de espaldas, se queda un momento aturdido, se levanta de un
 * brinco y durante un rato nada le puede volver a hacer daño. Todo depende solo de los segundos que lleva.
 */
export const HURT = { fall: 0.42, rise: 1, end: 1.35, safe: 2.8 }
/** Lo que retrocede. */
const SLIDE = 0.95
/** Lo que se tumba, en radianes: así, desde la cámara, aún se le ve la cara. */
const LYING = 1.2

/** Lo que ha retrocedido. */
export const hurtSlide = (time: number) => SLIDE * (1 - (1 - Math.min(1, time / HURT.fall)) ** 2)

/** Lo tumbado que está hacia atrás, en radianes: 0, de pie. */
export function hurtTilt(time: number): number {
  const fall = MathUtils.clamp(time / HURT.fall, 0, 1) ** 1.4
  const rise = MathUtils.clamp((time - HURT.rise) / (HURT.end - HURT.rise), 0, 1)
  // Se mece al quedar tumbado, y al levantarse se pasa un poco hacia delante.
  const rock = time > HURT.fall ? 0.22 * Math.sin((time - HURT.fall) * 15) * Math.exp(-(time - HURT.fall) * 5) : 0
  return (LYING * fall + rock) * (1 - MathUtils.smoothstep(rise, 0, 1)) - 0.18 * Math.sin(rise * Math.PI) * rise
}

/** Lo que se levanta del suelo: el salto hacia atrás, un rebote pequeño y el brinco para ponerse de pie. */
export function hurtHop(time: number): number {
  const arc = (from: number, to: number, height: number) => (time > from && time < to ? height * Math.sin(((time - from) / (to - from)) * Math.PI) : 0)
  return arc(0, HURT.fall, 0.32) + arc(HURT.fall, HURT.fall + 0.2, 0.06) + arc(HURT.rise, HURT.end, 0.16)
}
