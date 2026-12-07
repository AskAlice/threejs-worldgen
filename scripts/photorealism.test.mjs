import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeDemoHref, resolveTarget, SHOT_CATALOG, PACKAGES } from './photorealism/catalog.mjs'
import { computeScore, RUBRIC_QUESTIONS, MAX_SCORE_OUT_OF_50 } from './photorealism/rubric.mjs'
import { ingestReviews, markSuggestionsDone, screenshotRecordPath, packageHistoryPath } from './photorealism/store.mjs'
import { aggregateAndPlan, groupSuggestionsByFile } from './photorealism/aggregate.mjs'

describe('photorealism toolkit', () => {
  it('resolves package names, aliases, localhost URLs, and GitHub Pages URLs cleanly', () => {
    const byPkg = resolveTarget('threejs-city')
    assert.equal(byPkg.matchedBy, 'package')
    assert.equal(byPkg.pkg, 'city')
    assert.ok(byPkg.shots.length >= 4)

    const byAlias = resolveTarget('wfc')
    assert.equal(byAlias.pkg, 'wave-function-collapse')
    assert.ok(byAlias.shots.some((s) => s.url.includes('grammar.html')))

    const byUrl = resolveTarget('http://localhost:8460/demo/water/vanilla/water.html?preset=storm')
    assert.equal(byUrl.matchedBy, 'url')
    assert.equal(byUrl.pkg, 'water')
    assert.equal(byUrl.shots[0].shotId, 'water/env-coast-storm')

    const adHoc = resolveTarget('https://askalice.github.io/threejs-worldgen/demo/grass/react/corn-r3f.html?seed=99')
    assert.equal(adHoc.matchedBy, 'url')
    assert.equal(adHoc.pkg, 'grass')
    assert.equal(adHoc.shots[0].url, 'grass/react/corn-r3f.html?seed=99')

    assert.equal(normalizeDemoHref('population.html'), 'city/vanilla/city.html')
    assert.equal(PACKAGES.length, 15)
    assert.ok(SHOT_CATALOG.length >= 50)
  })

  it('computes exact /50 scores deterministically from 10 rubric questions', () => {
    assert.equal(RUBRIC_QUESTIONS.length, 10)
    assert.equal(MAX_SCORE_OUT_OF_50, 50)
    const scored = computeScore({
      questions: RUBRIC_QUESTIONS.map((q, idx) => ({
        id: q.id,
        score: idx < 5 ? 4 : 3,
        rationale: 'ok'
      }))
    })
    assert.equal(scored.scoreOutOf50, 35)
    assert.equal(scored.maxScore, 50)
    assert.equal(scored.percent, 70)
  })

  it('persists dual-model reviews and multi-round suggestions onto the same per-package screenshot file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wg-store-test-'))
    try {
      const q = (val) => RUBRIC_QUESTIONS.map((x) => ({ id: x.id, score: val, rationale: 'test' }))
      ingestReviews({
        storeRoot: dir,
        roundId: 'round-001',
        modelId: 'gemini-4-neon',
        reviews: [
          {
            shotId: 'city/fg-town-street',
            imagePath: '/tmp/shot1.png',
            questions: q(3),
            specificQuestions: [{ question: 'Do curbs touch asphalt?', score: 3, answer: 'Mostly.' }],
            summary: 'Decent street framing.',
            suggestions: [
              {
                title: 'Add ambient occlusion strips at building base',
                category: 'shader',
                targetFiles: ['packages/city/src/materials.ts'],
                expectedBenefit: 8,
                effort: 2,
                description: 'Base looks ungrounded.',
                codebaseChange: 'Add contact AO gradient'
              }
            ]
          }
        ]
      })

      ingestReviews({
        storeRoot: dir,
        roundId: 'round-001',
        modelId: 'claude-fable-5-2',
        reviews: [
          {
            shotId: 'city/fg-town-street',
            questions: q(4),
            specificQuestions: [{ question: 'Window contrast?', score: 4, answer: 'Crisp.' }],
            summary: 'Clean facade alignment.',
            suggestions: [
              {
                title: 'Add ambient occlusion strips at building base',
                category: 'shader',
                targetFiles: ['packages/city/src/materials.ts'],
                expectedBenefit: 9,
                effort: 2,
                description: 'Wall-sidewalk contact is bright.',
                codebaseChange: 'Add AO near y=0'
              },
              {
                title: 'Vary sidewalk paver joint roughness',
                category: 'material',
                targetFiles: ['packages/props/src/roads.ts'],
                expectedBenefit: 6,
                effort: 2,
                description: 'Sidewalk looks uniform.',
                codebaseChange: 'Modulate roughness by paver cell noise'
              }
            ]
          }
        ]
      })

      const recFile = screenshotRecordPath(dir, 'city', 'city/fg-town-street')
      assert.ok(existsSync(recFile))
      const rec = JSON.parse(readFileSync(recFile, 'utf8'))
      assert.equal(rec.rounds.length, 1)
      assert.equal(rec.latestScoreOutOf50, 35) // avg of 30 and 40
      assert.equal(rec.suggestions.length, 2)
      const ao = rec.suggestions.find((s) => s.title.includes('ambient occlusion'))
      assert.deepEqual(ao.proposedByModels, ['gemini-4-neon', 'claude-fable-5-2'])
      assert.equal(ao.seenCount, 2)

      // Next round appends to the SAME screenshot record
      ingestReviews({
        storeRoot: dir,
        roundId: 'round-002',
        modelId: 'gemini-4-neon',
        reviews: [{ shotId: 'city/fg-town-street', questions: q(4.5), summary: 'Much better.', suggestions: [] }]
      })
      const rec2 = JSON.parse(readFileSync(recFile, 'utf8'))
      assert.equal(rec2.rounds.length, 2)
      assert.equal(rec2.latestScoreOutOf50, 45)
      assert.equal(rec2.suggestions.length, 2)

      // Plan + union-find file grouping
      const plan = aggregateAndPlan({ storeRoot: dir, pkg: 'all', top: 1 })
      assert.equal(plan.summary.openBacklogCount, 2)
      assert.equal(plan.groups.length, 1)
      assert.equal(rec2.suggestions[0].id.startsWith('sugg-'), true)

      const grouped = groupSuggestionsByFile([
        { id: 'a', shotId: 'x/1', rank: 1, targetFiles: ['a.ts', 'shared.ts'] },
        { id: 'b', shotId: 'x/2', rank: 2, targetFiles: ['b.ts', 'shared.ts'] },
        { id: 'c', shotId: 'y/1', rank: 3, targetFiles: ['c.ts'] }
      ])
      assert.equal(grouped.length, 2)
      assert.deepEqual(grouped[0].targetFiles, ['a.ts', 'b.ts', 'shared.ts'])
      assert.deepEqual(grouped[1].targetFiles, ['c.ts'])

      const done = markSuggestionsDone({ storeRoot: dir, pkg: 'city', ids: [ao.id], commit: 'abc1234' })
      assert.equal(done.length, 1)
      const hist = JSON.parse(readFileSync(packageHistoryPath(dir, 'city'), 'utf8'))
      assert.equal(hist.totals.doneSuggestions, 1)
      assert.equal(hist.totals.openSuggestions, 1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
