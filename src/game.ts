import { Vector3 } from 'three'
import type { Level } from './level.ts'
import { PathFinder, pathLength, pointAlong } from './path.ts'

export type Phase = 'playing' | 'won' | 'lost'

const SPEED = 1.15
const ACCELERATION = 5
const SNAP = 0.3
const TOUCH = 0.22

/** Reglas del nivel, sin nada de dibujo: así se pueden probar solas. */
export class Game {
  readonly level: Level
  readonly position = new Vector3()
  phase: Phase = 'playing'
  battery = 0
  lights: boolean[] = []
  /** Camino pendiente desde la posición actual. Vacío si está quieto. */
  path: Vector3[] = []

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
    this.speed = 0
  }

  walkTo(target: Vector3) {
    if (this.phase !== 'playing') return
    // Tocar cerca de una luz o de la estrella lleva justo a ella.
    const snap = [this.level.goal, ...this.level.lights].find((p) => p.distanceTo(target) < SNAP)
    this.path = this.finder.find(this.position, snap ?? target)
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

    this.level.lights.forEach((light, i) => {
      if (light.distanceTo(this.position) < TOUCH) this.lights[i] = true
    })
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
