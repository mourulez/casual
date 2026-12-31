import { Quaternion } from 'three'
import type { Vector3 } from 'three'
import { PAD_SPEED } from '../src/controls.ts'
import type { Game } from '../src/game.ts'

export const DT = 1 / 60

export function run(game: Game, seconds: number, each: () => void = () => {}) {
  for (let i = 0; i < seconds * 60; i++) {
    each()
    game.update(DT)
  }
}

/** Empuja el pad siempre hacia el mismo lado durante un fotograma. Devuelve hacia dónde va después. */
export function march(game: Game, heading: Vector3, speed = PAD_SPEED): Vector3 {
  const { up } = game
  const ahead = heading.clone().projectOnPlane(up).normalize()
  game.move(ahead, speed * DT)
  return ahead.applyQuaternion(new Quaternion().setFromUnitVectors(up, game.up))
}

/** Va hacia `to` en línea recta, andando o volando, hasta que `done` o se acabe el tiempo. */
export function goTo(game: Game, to: Vector3, done: () => boolean) {
  for (let i = 0; i < 600 && !done(); i++) {
    const way = to.clone().sub(game.position).projectOnPlane(game.up)
    game.move(way, Math.min(way.length(), PAD_SPEED * DT))
    game.update(DT)
  }
}
