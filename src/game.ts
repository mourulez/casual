import { Vector3 } from 'three'
import type { Level } from './level.ts'
import { PathFinder, pathLength, pointAlong } from './path.ts'

export type Phase = 'playing' | 'won' | 'lost' | 'dead'

const SPEED = 1.15
const ACCELERATION = 5
const SNAP = 0.3
const TOUCH = 0.22
/** Las patas delanteras tocan una zona de muerte antes que el cuerpo. */
const FEET = 0.32
const HAZARD_STEP = 0.03

/** Reglas del nivel, sin nada de dibujo: así se pueden probar solas. */
export class Game {
  readonly level: Level
  readonly position = new Vector3()
  phase: Phase = 'playing'
  battery = 0
  lights: boolean[] = []
  /** Camino pendiente desde la posición actual. Vacío si está quieto. */
  path: Vector3[] = []
  /** Distancia por el camino hasta la primera zona de muerte; infinita si no la cruza. */
  hazardAhead = Infinity

  private readonly finder: PathFinder
  private speed = 0

  constructor(level: Level) {
    this.level = level
    this.finder = new PathFinder(level.surface)
    this.reset()
  }

  get stars(): number {
    return this.lights.filter(Boolean).length
  }

  get charge(): number {
    return this.battery / this.level.battery
  }

  get remaining(): number {
    return pathLength(this.path)
  }

  reset() {
    this.phase = 'playing'
    this.battery = this.level.battery
    this.lights = this.level.lights.map(() => false)
    this.position.copy(this.level.start)
    this.path = []
    this.hazardAhead = Infinity
    this.speed = 0
  }

  walkTo(target: Vector3) {
    if (this.phase !== 'playing') return
    // Tocar cerca de una luz o de la estrella lleva justo a ella.
    const snap = [this.level.goal, ...this.level.lights].find((p) => p.distanceTo(target) < SNAP)
    this.path = this.finder.find(this.position, snap ?? target)
    this.hazardAhead = this.findHazard()
  }

  update(dt: number) {
    if (this.phase !== 'playing' || !this.path.length) return
    this.speed = Math.min(SPEED, this.speed + ACCELERATION * dt)
    const total = this.remaining
    const step = Math.min(this.speed * dt, total, this.battery)
    const destination = this.path[this.path.length - 1]
    this.position.copy(this.level.surface.project(pointAlong(this.path, step)).point)
    this.battery -= step
    this.path = skip(this.path, step)
    this.hazardAhead -= step

    this.level.lights.forEach((light, i) => {
      if (light.distanceTo(this.position) < TOUCH) this.lights[i] = true
    })
    if (this.hazardAhead <= FEET) {
      this.finish('dead')
      return
    }
    // La estrella solo cuenta si es el destino: pasar por encima no termina el nivel sin querer.
    const toGoal = destination.distanceTo(this.level.goal) < SNAP
    if (toGoal && this.position.distanceTo(this.level.goal) < TOUCH) {
      this.finish('won')
    } else if (this.battery <= 1e-6) {
      this.finish('lost')
    } else if (total - step < 1e-6) {
      this.path = []
      this.speed = 0
    }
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
