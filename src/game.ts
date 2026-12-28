import { Vector3 } from 'three'
import type { Level } from './level.ts'
import { PathFinder, pathLength, pointAlong } from './path.ts'

export type Phase = 'playing' | 'won' | 'lost' | 'dead'

const SPEED = 1.15
const ACCELERATION = 5
/** Un toque a esta distancia de una estrella o de la bandera lleva justo a ella. */
const SNAP = 0.6
/** Distancia a la que el robot recoge una estrella o toca la bandera: basta con que la alcance una pata. */
const REACH = 0.45
/** Las patas delanteras tocan una zona de muerte antes que el cuerpo. */
const FEET = 0.32
const HAZARD_STEP = 0.03
/** Batería por radián girado en el sitio: una vuelta entera gasta como caminar 0,1. */
const TURN_COST = 0.1 / (Math.PI * 2)

/** Parte de la batería que devuelve la recarga de emergencia. */
const EMERGENCY = 0.2

/** Reglas del nivel, sin nada de dibujo: así se pueden probar solas. */
export class Game {
  readonly level: Level
  readonly position = new Vector3()
  phase: Phase = 'playing'
  battery = 0
  /** Estrellas ya recogidas. */
  taken: boolean[] = []
  /** Camino pendiente desde la posición actual. Vacío si está quieto. */
  path: Vector3[] = []
  /** Distancia por el camino hasta la primera zona de muerte; infinita si no la cruza. */
  hazardAhead = Infinity
  /** La recarga de emergencia solo se puede usar una vez por intento. */
  recharged = false

  private readonly finder: PathFinder
  private speed = 0

  constructor(level: Level) {
    this.level = level
    this.finder = new PathFinder(level.surface)
    this.reset()
  }

  get stars(): number {
    return this.taken.filter(Boolean).length
  }

  get charge(): number {
    return this.battery / this.level.battery
  }

  get remaining(): number {
    return pathLength(this.path)
  }

  reset() {
    this.phase = 'playing'
    this.recharged = false
    this.battery = this.level.battery
    this.taken = this.level.stars.map(() => false)
    this.position.copy(this.level.start)
    this.path = []
    this.hazardAhead = Infinity
    this.speed = 0
  }

  /** Sigue la partida donde se quedó, con un poco de batería. */
  recharge() {
    if (this.phase !== 'lost' || this.recharged) return
    this.recharged = true
    this.battery = this.level.battery * EMERGENCY
    this.phase = 'playing'
  }

  walkTo(target: Vector3) {
    if (this.phase !== 'playing') return
    const pending = [this.level.goal, ...this.level.stars.filter((_, i) => !this.taken[i])]
    const snap = pending
      .filter((p) => this.near(p, target, SNAP))
      .sort((a, b) => a.distanceTo(target) - b.distanceTo(target))[0]
    this.path = this.finder.find(this.position, snap ?? target)
    this.hazardAhead = this.findHazard()
  }

  update(dt: number) {
    if (this.phase !== 'playing' || !this.path.length) return
    this.speed = Math.min(SPEED, this.speed + ACCELERATION * dt)
    const total = this.remaining
    const step = Math.min(this.speed * dt, total, this.battery)
    this.position.copy(this.level.surface.project(pointAlong(this.path, step)).point)
    this.battery -= step
    this.path = skip(this.path, step)
    this.hazardAhead -= step

    this.level.stars.forEach((star, i) => {
      if (this.near(star, this.position, REACH)) this.taken[i] = true
    })
    if (this.hazardAhead <= FEET) {
      this.finish('dead')
      return
    }
    if (this.near(this.level.goal, this.position, REACH)) {
      this.finish('won')
    } else if (this.battery <= 1e-6) {
      this.finish('lost')
    } else if (total - step < 1e-6) {
      this.path = []
      this.speed = 0
    }
  }

  /** El robot ha girado sobre sí mismo. Caminando no cuenta aparte: ya lo cubre la distancia, y así el tramo en rojo es exacto. */
  turn(angle: number) {
    if (this.phase !== 'playing' || this.path.length) return
    this.battery = Math.max(0, this.battery - Math.abs(angle) * TURN_COST)
    if (this.battery <= 1e-6) this.finish('lost')
  }

  /** Cerca y en la misma cara: a través de una forma fina, como la cinta, no cuenta. */
  private near(a: Vector3, b: Vector3, distance: number): boolean {
    if (a.distanceTo(b) >= distance) return false
    const { surface } = this.level
    return surface.project(a).normal.dot(surface.project(b).normal) > 0
  }

  private findHazard(): number {
    const { hazard } = this.level
    if (!hazard) return Infinity
    const total = this.remaining
    for (let distance = 0; distance < total; distance += HAZARD_STEP) {
      if (hazard(pointAlong(this.path, distance)) > 0) return distance
    }
    return hazard(this.path[this.path.length - 1]) > 0 ? total : Infinity
  }

  private finish(phase: Phase) {
    this.phase = phase
    this.path = []
    this.speed = 0
  }
}

function skip(path: Vector3[], distance: number): Vector3[] {
  let left = distance
  for (let i = 1; i < path.length; i++) {
    const step = path[i].distanceTo(path[i - 1])
    if (left < step) return [path[i - 1].clone().lerp(path[i], left / step), ...path.slice(i)]
    left -= step
  }
  return path.slice(-1)
}
