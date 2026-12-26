import assert from 'node:assert/strict'

// Synchronous solvers run on the test thread. Time spent descheduled by other test files
// is not solver work. Older Node releases only expose CPU usage for the whole test process.
const cpuUsage = process.threadCpuUsage ?? process.cpuUsage

export function withinCpuBudget<T>(label: string, budgetMs: number, solve: () => T): T {
  const start = cpuUsage()
  const result = solve()
  const { user, system } = cpuUsage(start)
  const ms = (user + system) / 1000
  assert.ok(ms < budgetMs, `${label} used ${ms.toFixed(2)} ms CPU (budget < ${budgetMs} ms)`)
  return result
}
