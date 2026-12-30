import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Group, Vector3 } from 'three'
import { BALL_RADIUS, BeachBall } from '../src/beach-ball.ts'
import { Game } from '../src/game.ts'
import { levels } from '../src/level.ts'
import { signedDistance } from '../src/surface.ts'
import { depthAt } from '../src/water.ts'

const level = levels.find(({ ball }) => ball)!
const { surface, water, start, goal, stars } = level
const make = () => new BeachBall(level.ball!, water!, surface)

/** Flota: ni hundida ni en el aire, y sin meterse en la orilla. */
function check(ball: BeachBall, strict = true) {
  const { position } = ball.mesh
  assert.ok(position.toArray().every(Number.isFinite))
  const depth = depthAt(water!, position)
  assert.ok(depth < BALL_RADIUS && depth > -BALL_RADIUS * (strict ? 1 : 2.5), `profundidad ${depth}`)
  assert.ok(signedDistance(surface, position) > BALL_RADIUS * 0.6, `a ${signedDistance(surface, position)} de la orilla`)
  // Sobre el vaso, no sobre la orilla.
  assert.ok(Math.abs(position.x) < 0.84 && Math.abs(position.y + 0.1) < 1.74)
}

test('sin tocarla, la pelota se queda flotando cerca de donde empieza', () => {
  const ball = make()
  const at = ball.mesh.position.clone()
  for (let i = 0; i < 60 * 60; i++) {
    ball.update(1 / 60, start, new Vector3(0, 0, 1))
    check(ball)
  }
  assert.ok(ball.mesh.position.distanceTo(at) < 0.6, `se va a ${ball.mesh.position.distanceTo(at)}`)
})

test('un toque la manda hacia el otro lado y luego frena', () => {
  for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const ball = make()
    const at = ball.mesh.position.clone()
    const aim = new Vector3(x, y, 0)
    ball.tap(at.clone().addScaledVector(aim, -0.15))
    for (let i = 0; i < 20; i++) ball.update(1 / 60, start, new Vector3(0, 0, 1))
    const moved = ball.mesh.position.clone().sub(at).dot(aim)
    assert.ok(moved > 0.2 && moved < 0.5, `se mueve ${moved}`)
  }
})

test('por muchos toques que reciba, nunca se sale de la piscina y acaba parándose', () => {
  for (const dt of [1 / 120, 1 / 60, 0.05]) {
    const ball = make()
    for (let i = 0; i < 300; i++) {
      const angle = i * 2.4
      ball.tap(ball.mesh.position.clone().add(new Vector3(Math.cos(angle), Math.sin(angle), 0.3).multiplyScalar(0.2)))
      for (let k = 0; k < 12; k++) {
        ball.update(dt, start, new Vector3(0, 0, 1))
        check(ball, false)
      }
    }
    for (let i = 0; i < 10 / dt; i++) ball.update(dt, start, new Vector3(0, 0, 1))
    assert.ok(ball.velocity.length() < 0.1)
  }
})

test('girar el planetoide la mueve, pero no la saca', () => {
  const ball = make()
  const planet = new Group()
  planet.add(ball.mesh)
  let fastest = 0
  for (let i = 0; i < 1200; i++) {
    planet.rotation.set(Math.sin(i / 9) * 2, Math.cos(i / 14) * 2, 0)
    ball.update(1 / 60, start, new Vector3(0, 0, 1))
    fastest = Math.max(fastest, ball.velocity.length())
    check(ball, false)
  }
  assert.ok(fastest > 0.2)
})

test('el robot la aparta al cruzar la piscina, y la partida sale igual con pelota que sin ella', () => {
  const play = (ball?: BeachBall) => {
    const game = new Game(level)
    let nearest = Infinity
    for (const stop of [stars[0], stars[1], stars[2], goal]) {
      game.walkTo(stop)
      while (game.path.length) {
        game.update(1 / 60)
        if (!ball) continue
        const { point, normal } = surface.project(game.position)
        ball.update(1 / 60, point, normal)
        check(ball, false)
        nearest = Math.min(nearest, ball.mesh.position.distanceTo(point.addScaledVector(normal, 0.39)))
      }
    }
    return { end: [game.phase, game.stars, game.battery, ...game.position.toArray()], nearest }
  }
  const ball = make()
  const at = ball.mesh.position.clone()
  const { end, nearest } = play(ball)
  assert.deepEqual(end, play().end)
  assert.ok(ball.mesh.position.distanceTo(at) > 0.3, 'no la ha movido')
  assert.ok(nearest > 0.38, `se atraviesan: ${nearest}`)
})
