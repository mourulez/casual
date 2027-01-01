import { MathUtils } from 'three'

/**
 * El molinillo, paso a paso. Con los pies en el suelo se agacha y se retuerce para coger impulso; sale girando, flota un
 * instante y baja mientras termina la vuelta. Acaba de girar justo antes de pisar, así que siempre cae de pie y mirando
 * hacia donde miraba. Todo depende solo de los segundos que lleva.
 */
const WINDUP = { time: 0.15, twist: 0.45 }
/** Cuánto sube y lo que tarda en subir, flotar y bajar. */
const HEIGHT = 0.55
const RISE = 0.28
const FLOAT = 0.27
const DROP = 0.32
/** La vuelta dura algo menos que el vuelo. */
const TURN = RISE + FLOAT + DROP - 0.04
/** Lo que hay que girar para que la fuerza centrífuga deje las patas a medio abrir, en radianes por segundo. */
const HALF_OPEN = 4.5

/** Cuándo sale del suelo, cuándo empieza a bajar y cuándo lo toca. */
export const SPIN = { leave: WINDUP.time, fall: WINDUP.time + RISE + FLOAT, land: WINDUP.time + RISE + FLOAT + DROP }

/** Altura de los pies. */
export function spinHeight(time: number): number {
  const t = time - WINDUP.time
  if (t <= 0) return 0
  if (t < RISE) return HEIGHT * (1 - (1 - t / RISE) ** 3)
  return HEIGHT * Math.max(0, 1 - Math.max(0, (t - RISE - FLOAT) / DROP) ** 2)
}

/** Lo que ha girado el cuerpo: un poco hacia atrás para coger impulso y después una vuelta entera. */
export function spinTwist(time: number): number {
  if (time < WINDUP.time) return -WINDUP.twist * MathUtils.smoothstep(time, 0, WINDUP.time)
  // Arranca deprisa y se va frenando.
  const t = Math.min(1, (time - WINDUP.time) / TURN)
  return (Math.PI * 2 + WINDUP.twist) * t * t * (6 - 8 * t + 3 * t * t) - WINDUP.twist
}

/** Cuánto abre las patas la fuerza centrífuga al girar a esa velocidad: 0, colgando; 1, en horizontal. */
export function spread(speed: number): number {
  return speed ** 2 / (speed ** 2 + HALF_OPEN ** 2)
}
