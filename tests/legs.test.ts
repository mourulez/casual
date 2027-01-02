import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import type { Object3D } from 'three'
import { Game } from '../src/game.ts'
import { levels } from '../src/level.ts'
import type { Level } from '../src/level.ts'
import { Robot } from '../src/robot.ts'
import { signedDistance } from '../src/surface.ts'
import { DT, paceOf } from './play.ts'
import { planetoid } from './shapes.ts'

const WALKS = 10
const SECONDS = 20
/** Lo que puede hundirse una pata: menos que el grosor de cualquier pared. */
const LIMIT = 0.1

interface Limb {
  foot: Object3D
  knee: Object3D
  hip: Vector3
}

/** Lo que se mete en la forma la pata que más se mete, del cuerpo al pie: atravesar una pared es pasar por dentro de ella. */
function deepest(robot: Robot, level: Level): number {
  const { body, legs } = robot as unknown as { body: Object3D; legs: Limb[] }
  let worst = 0
  for (const { foot, knee, hip } of legs) {
    const from = body.position.clone().add(hip.clone().applyQuaternion(body.quaternion))
    const sole = foot.position.clone().addScaledVector(new Vector3(0, 1, 0).applyQuaternion(foot.quaternion), 0.05)
    for (const [a, b] of [[body.position, from], [from, knee.position], [knee.position, sole]]) {
      for (let t = 0.1; t < 1; t += 0.2) worst = Math.max(worst, -signedDistance(level.surface, a.clone().lerp(b, t)))
    }
  }
  return worst
}

/** Pasea al robot desde muchos sitios, cambiando de rumbo, saltando y soltándose. Devuelve en cuántos fotogramas se mete una pata. */
function stroll(level: Level): number {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const anywhere = () => new Vector3(random() - 0.5, random() - 0.5, random() - 0.5)
  let bad = 0
  const free: Level = { ...level, goal: new Vector3(0, 99, 0) }
  const spots = [level.start, ...level.stars]
  for (let walk = 0; walk < WALKS; walk++) {
    const game = new Game(free)
    const robot = new Robot(free)
    const { flight } = game
    game.position.copy(free.surface.project(spots[walk % spots.length]).point)
    if (game.up.dot(game.gravity) < 0.5) game.position.copy(free.core!.project(game.position).point)
    let heading = anywhere()
    robot.place(game.position, heading)
    let { up } = game
    for (let frame = 0; frame < SECONDS * 60; frame++) {
      const beat = frame % 240
      if (beat === 0) heading = anywhere()
      if (beat % 80 === 40) heading.applyAxisAngle(game.up, (random() - 0.5) * 2)
      if (beat === 180 && random() < 0.5) game.thrust(true)
      if (beat === 60) game.spin()
      if (beat === 215) game.thrust(false)
      const { airborne, speed } = flight
      const before = game.position.clone()
      heading.applyQuaternion(new Quaternion().setFromUnitVectors(up, game.up)).projectOnPlane(game.up).normalize()
      up = game.up
      if (beat < 200) game.move(heading, paceOf(game) * DT)
      game.update(DT)
      if (airborne && !flight.airborne) robot.land(Math.abs(speed))
      robot.airborne = flight.airborne
      robot.thrusting = flight.thrusting
      robot.falling = flight.falling
      robot.spin = flight.spin
      const moved = game.position.clone().sub(before).sub(game.carried)
      robot.carry(game.carried)
      if (game.tumbled) robot.tumble()
      robot.position.copy(game.position)
      robot.update(DT, moved.length() > 0.004 ? moved.normalize() : new Vector3())
      if (deepest(robot, level) > LIMIT) bad++
    }
  }
  return bad
}

/** El nivel 1 sin agua que electrocute, empezando siempre al pie o en lo alto de la palmera. */
const { surface, core, stars: [summit] } = levels[0]
const palm: Level = { surface, core, start: surface.project(summit.clone().setLength(3.3).applyAxisAngle(new Vector3(0, 1, 0), 0.5)).point, goal: summit, stars: [summit] }

for (const [name, level] of Object.entries({ 'una esfera': levels[1], 'un planeta con construcciones': planetoid, 'la palmera': palm })) {
  test(`en ${name} ninguna pata atraviesa una pared`, () => assert.equal(stroll(level), 0))
}
