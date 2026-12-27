import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { Game } from '../src/game.ts'
import { level1 } from '../src/level.ts'
import { PathFinder, pathLength } from '../src/path.ts'

function play(...targets: Vector3[]) {
  const game = new Game(level1)
  for (const target of targets) {
    game.walkTo(target)
    for (let i = 0; i < 3000 && game.path.length; i++) game.update(1 / 60)
  }
  return game
}

const [right, back, left] = level1.lights

test('el camino queda sobre la superficie y rodea la forma', () => {
  const path = new PathFinder(level1.surface).find(level1.start, level1.goal)
  for (const p of path) assert.ok(p.distanceTo(level1.surface.project(p).point) < 1e-6)
  assert.ok(pathLength(path) > level1.start.distanceTo(level1.goal) * 1.3)
})

test('la ruta óptima consigue las tres estrellas', () => {
  const game = play(right, back, left, level1.goal)
  assert.equal(game.phase, 'won')
  assert.equal(game.stars, 3)
})

test('ir directo a la estrella gana sin luces', () => {
  const game = play(level1.goal)
  assert.equal(game.phase, 'won')
  assert.equal(game.stars, 0)
})

test('un mal orden agota la batería', () => {
  assert.equal(play(left, right, back, level1.goal).phase, 'lost')
})

test('la batería solo baja al caminar y reiniciar la rellena', () => {
  const game = new Game(level1)
  for (let i = 0; i < 600; i++) game.update(1 / 60)
  assert.equal(game.charge, 1)
  game.walkTo(right)
  for (let i = 0; i < 60; i++) game.update(1 / 60)
  assert.ok(game.charge < 1)
  game.reset()
  assert.equal(game.charge, 1)
  assert.equal(game.path.length, 0)
})
