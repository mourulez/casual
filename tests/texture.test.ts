import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dirt, leaves, texture } from '../src/texture.ts'

test('las texturas del suelo se repiten sin costuras y tienen relieve', () => {
  for (const drawing of [leaves(), dirt()]) {
    const { data, width } = texture(drawing).image as { data: Uint8Array; width: number }
    const high = (x: number, y: number) => data[(y * width + x) * 4 + 2]
    const jump = (x: number) => {
      let sum = 0
      for (let y = 0; y < width; y++) sum += Math.abs(high(x, y) - high((x + 1) % width, y)) / width
      return sum
    }
    // Entre la última columna y la primera no hay más salto que entre dos cualesquiera.
    const usual = Math.max(...Array.from({ length: 40 }, (_, i) => jump(i * 12)))
    assert.ok(jump(width - 1) <= usual * 1.2, `salta ${jump(width - 1)} y lo normal es ${usual}`)
    const heights = Array.from({ length: 4000 }, (_, i) => data[i * 262 + 2 - ((i * 262) % 4)]).sort((a, b) => a - b)
    assert.ok(heights[3900] - heights[100] > 40, 'es plana')
  }
})
