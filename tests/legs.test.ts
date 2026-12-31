import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import type { Object3D } from 'three'
import { PAD_SPEED } from '../src/controls.ts'
import { Game } from '../src/game.ts'
import { ballTest, ceilingTest, flightTest, planetoidTest, stepsTest } from '../src/level.ts'
import type { Level } from '../src/level.ts'
import { Robot } from '../src/robot.ts'
import { signedDistance } from '../src/surface.ts'

const DT = 1 / 60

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

/** Pasea al robot desde muchos sitios, cambiando de rumbo, saltando y soltándose. Devuelve cada fotograma en que una pata se mete demasiado. */
export function stroll(level: Level, walks: number, seconds: number, limit: number) {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const bad: { walk: number; frame: number; depth: number; airborne: boolean; at: string }[] = []
  let frames = 0
  const free: Level = { ...level, hazard: undefined, goal: new Vector3(0, 99, 0) }
  const spots = [level.start, ...level.stars, level.goal]
  for (let walk = 0; walk < walks; walk++) {
    const game = new Game(free)
    const robot = new Robot(free)
    game.position.copy(free.surface.project(spots[walk % spots.length]).point)
    if (game.up.dot(game.gravity) < 0.5) game.position.copy(free.flight!.core.project(game.position).point)
    let heading = new Vector3().randomDirection().set(random() - 0.5, random() - 0.5, random() - 0.5)
    robot.place(game.position, heading)
    robot.surface = game.footing
    let up = game.up
    for (let frame = 0; frame < seconds * 60; frame++) {
      const beat = frame % 240
      if (beat === 0) heading.set(random() - 0.5, random() - 0.5, random() - 0.5)
      if (beat % 80 === 40) heading.applyAxisAngle(game.up, (random() - 0.5) * 2)
      if (beat === 180 && random() < 0.5) game.thrust(true)
      if (beat === 215) game.thrust(false)
      const flight = game.flight!
      const { airborne, speed } = flight
      const before = game.position.clone()
      heading.applyQuaternion(new Quaternion().setFromUnitVectors(up, game.up)).projectOnPlane(game.up)
      up = game.up
      if (heading.lengthSq() < 1e-6) heading.set(random(), random(), random()).projectOnPlane(up)
      heading.normalize()
      if (beat < 200) game.move(heading, PAD_SPEED * DT)
      game.update(DT)
      if (airborne && !flight.airborne) robot.land(Math.abs(speed))
      robot.airborne = flight.airborne
      robot.thrusting = flight.thrusting
      robot.falling = flight.airborne && !flight.thrusting && flight.speed <= 0 ? flight.height : Infinity
      const flown = game.position.clone().sub(before).sub(game.carried)
      robot.carry(game.carried)
      if (game.tumbled) robot.tumble()
      robot.position.copy(game.position)
      robot.update(DT, flown.length() > 0.004 ? flown.normalize() : new Vector3())
      frames++
      const depth = deepest(robot, level)
      if (depth > limit) bad.push({ walk, frame, depth, airborne: flight.airborne, at: game.position.toArray().map((v) => v.toFixed(2)).join() })
    }
  }
  return { bad, frames }
}

for (const [name, level] of Object.entries({ planetoide: planetoidTest, techo: ceilingTest, cubo: stepsTest, esfera: ballTest, vuelo: flightTest })) {
  test(`en ${name} ninguna pata atraviesa una pared`, () => {
    const { bad, frames } = stroll(level, Number(process.env.WALKS ?? 10), 20, Number(process.env.LEGS ?? 0.1))
    if (process.env.LEGS) {
      console.log(name, frames, 'malos', bad.length, 'en el aire', bad.filter((b) => b.airborne).length, 'peor', Math.max(0, ...bad.map((b) => b.depth)).toFixed(2))
      console.log(bad.filter((_, i) => i % Math.ceil(bad.length / 6) === 0).map((b) => `${b.walk}/${b.frame} ${b.depth.toFixed(2)} ${b.airborne ? 'aire' : ''} ${b.at}`).join('\n'))
      return
    }
    assert.equal(bad.length, 0, `${bad.length} de ${frames}`)
  })
}
