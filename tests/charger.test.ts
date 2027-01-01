import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { Charger } from '../src/charger.ts'
import { Game } from '../src/game.ts'
import { levels } from '../src/level.ts'
import { Robot } from '../src/robot.ts'
import { DT, goTo, march, run } from './play.ts'

const distinct = [...new Set(levels)]

test('todos los niveles empiezan enchufados, y se suelta al andar, al volar o al girar', () => {
  for (const level of distinct) {
    assert.ok(level.charger)
    const game = new Game(level)
    run(game, 2)
    assert.ok(game.plugged)
    for (const act of [() => march(game, new Vector3(1, 0, 0)), () => game.thrust(true), () => game.spin()]) {
      game.reset()
      assert.ok(game.plugged)
      act()
      assert.ok(!game.plugged)
    }
  }
})

test('el panel no se atraviesa andando, y si le cae encima resbala a un lado', () => {
  for (const level of distinct) {
    const charger = level.charger!
    const gap = (game: Game) => game.position.clone().sub(charger).projectOnPlane(level.surface.project(charger).normal).length()
    assert.ok(gap(new Game(level)) > 0.8, 'empieza demasiado cerca')
    const walker = new Game(level)
    let least = Infinity
    for (let i = 0; i < 90; i++) {
      goTo(walker, charger, () => true)
      march(walker, charger.clone().sub(walker.position))
      run(walker, 1 / 60)
      least = Math.min(least, gap(walker))
    }
    assert.ok(least > 0.55, `se mete hasta ${least}`)

    const faller = new Game(level)
    faller.position.copy(charger).addScaledVector(level.surface.project(charger).normal, 2)
    faller.flight.drop()
    run(faller, 2)
    assert.ok(!faller.flight.airborne && gap(faller) > 0.55, `cae a ${gap(faller)}`)
  }
})

test('al soltarse, el enchufe cae y se queda quieto sobre el suelo; al reintentar vuelve a la espalda', () => {
  for (const level of distinct) {
    const robot = new Robot(level)
    robot.place(level.start, level.start.clone().sub(level.charger!))
    robot.update(DT, new Vector3())
    const charger = new Charger(level.surface, level.charger!)
    const { nodes } = charger as unknown as { nodes: Vector3[] }
    const tip = nodes[nodes.length - 1]
    const height = (p: Vector3) => p.clone().sub(level.surface.project(p).point).dot(level.surface.project(p).normal)
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 30; i++) charger.update(DT, robot.port)
      assert.ok(tip.distanceTo(robot.port.at) < 0.15)
      for (let i = 0; i < 150; i++) charger.update(DT, null)
      const rest = tip.clone()
      for (let i = 0; i < 60; i++) charger.update(DT, null)
      assert.ok(tip.distanceTo(rest) < 0.02, `aún se mueve ${tip.distanceTo(rest)}`)
      assert.ok(height(tip) > 0.02 && height(tip) < 0.1, `a ${height(tip)}`)
      for (const node of nodes.slice(1)) assert.ok(height(node) > 0)
    }
  }
})
