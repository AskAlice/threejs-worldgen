import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillDepressions, flowAccumulation, flowReceivers } from '../src/index.ts'

/** Row-major heights of a `cols × rows` grid from `f(col, row)`. */
const heights = (cols: number, rows: number, f: (c: number, r: number) => number) => {
  const out = new Float64Array(cols * rows)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[r * cols + c] = f(c, r)
  return out
}

// A bowl with a rim at 10 and one notch in the rim at 6: water fills it to exactly 6.
const basin = heights(21, 21, (c, r) => {
  const edge = c === 0 || r === 0 || c === 20 || r === 20
  if (edge) return c === 10 && r === 0 ? 6 : 10
  return 2 + Math.hypot(c - 10, r - 10) * 0.1
})

test('a closed basin fills exactly to its spill level', () => {
  const filled = fillDepressions(basin, 21, 21, 0)
  for (let r = 1; r < 20; r++) for (let c = 1; c < 20; c++) assert.equal(filled[r * 21 + c], 6)
  // Nothing is ever lowered.
  for (let i = 0; i < filled.length; i++) assert.ok(filled[i] >= basin[i])
})

test('after an ε-fill every non-outlet cell drains strictly downhill to an outlet', () => {
  const cols = 40,
    rows = 30
  const h = heights(cols, rows, (c, r) => Math.sin(c * 0.7) * 3 + Math.cos(r * 0.5) * 2 + ((c * 7 + r * 13) % 5) * 0.4)
  const filled = fillDepressions(h, cols, rows, 1e-3)
  const receivers = flowReceivers(filled, cols, rows)
  for (let i = 0; i < receivers.length; i++) {
    const c = i % cols,
      r = (i / cols) | 0
    const edge = c === 0 || r === 0 || c === cols - 1 || r === rows - 1
    if (receivers[i] < 0) {
      assert.ok(edge, `interior sink at ${c},${r}`)
      continue
    }
    assert.ok(filled[receivers[i]] < filled[i], 'flow goes downhill')
    // Following receivers always ends at an outlet (no cycles).
    let j = i,
      steps = 0
    while (receivers[j] >= 0) {
      j = receivers[j]
      assert.ok(++steps <= receivers.length)
    }
  }
})

test('D8 picks the steepest neighbour, weighting diagonals by √2', () => {
  // 3×3, centre at 10. East drops 3 over 1 cell; south-east drops 4 over √2 (2.83/cell): east wins.
  const h = Float64Array.from([10, 10, 10, 10, 10, 7, 10, 10, 6])
  assert.equal(flowReceivers(h, 3, 3)[4], 5)
  // South-east drops 5 over √2 (3.54/cell): now the diagonal wins.
  h[8] = 5
  assert.equal(flowReceivers(h, 3, 3)[4], 8)
})

test('flow accumulation conserves area: outlets receive every cell exactly once', () => {
  const cols = 25,
    rows = 25
  const h = heights(cols, rows, (c, r) => (c - 12) ** 2 * 0.01 + r * 0.3 + Math.sin(c + r) * 0.2)
  const filled = fillDepressions(h, cols, rows, 1e-3)
  const receivers = flowReceivers(filled, cols, rows)
  const { accumulation, order } = flowAccumulation(receivers, 4)
  let atOutlets = 0
  for (let i = 0; i < receivers.length; i++) if (receivers[i] < 0) atOutlets += accumulation[i]
  assert.equal(atOutlets, cols * rows * 4)
  assert.equal(new Set(order).size, receivers.length, 'order visits every cell once')
  for (let i = 0; i < receivers.length; i++)
    if (receivers[i] >= 0) assert.ok(accumulation[receivers[i]] > accumulation[i])
})

test('sea cells are outlets and are never filled', () => {
  const h = heights(20, 20, (c) => c - 5) // sea (≤ 0) on the west
  const filled = fillDepressions(h, 20, 20, 1e-3, 0)
  const receivers = flowReceivers(filled, 20, 20, h, 0)
  for (let i = 0; i < h.length; i++) {
    if (h[i] > 0) continue
    assert.equal(filled[i], h[i])
    assert.equal(receivers[i], -1)
  }
})
