import { describe, it, expect, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { heatColor, isCold, luminance, textColorFor, COLD_BELOW } from '../lib/heat'
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { ShotChartSvg } from '../pages/ShotChart'

// three common ways a printer turns color into gray; the rule must hold under all of them
const GRAYS = {
  'standard (Rec.601)': ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b,
  'HDTV (Rec.709)': ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b,
  'plain average': ([r, g, b]) => (r + g + b) / 3,
}
const sweep = (type, palette) => Array.from({ length: 201 }, (_, i) => i / 2).map((pct) => ({ pct, rgb: heatColor(pct, type, palette) }))

describe('printed (light) palette: darker always means hotter', () => {
  for (const [name, gray] of Object.entries(GRAYS)) {
    for (const type of ['3PT', '2PT']) {
      it(`${type}, ${name}: never gets lighter as the percentage goes up`, () => {
        const levels = sweep(type, 'light').map((x) => gray(x.rgb))
        for (let i = 1; i < levels.length; i++) expect(levels[i], `at ${i / 2}%`).toBeLessThanOrEqual(levels[i - 1] + 1e-9)
      })
      it(`${type}, ${name}: a hot zone prints MUCH darker than a cold one`, () => {
        const cold = gray(heatColor(5, type, 'light')), hot = gray(heatColor(70, type, 'light'))
        expect(cold - hot).toBeGreaterThan(130)
      })
    }
  }
  it('the coldest zone prints lighter than the hottest, for threes and twos', () => {
    expect(luminance(heatColor(0, '3PT', 'light'))).toBeGreaterThan(luminance(heatColor(100, '3PT', 'light')))
    expect(luminance(heatColor(0, '2PT', 'light'))).toBeGreaterThan(luminance(heatColor(100, '2PT', 'light')))
  })
  it('the original problem cannot come back: a cold zone is never darker than a hot one', () => {
    for (const type of ['3PT', '2PT']) for (const cold of [0, 5, 10, 15, 20]) for (const hot of [45, 50, 60, 80]) {
      expect(luminance(heatColor(cold, type, 'light'))).toBeGreaterThan(luminance(heatColor(hot, type, 'light')))
    }
  })
  it('is still blue for cold and red for hot, in color', () => {
    const [cr, , cb] = heatColor(5, '3PT', 'light'), [hr, hg, hb] = heatColor(60, '3PT', 'light')
    expect(cb).toBeGreaterThan(cr); expect(hr).toBeGreaterThan(hg); expect(hr).toBeGreaterThan(hb)
  })
  it('keeps the same percentage thresholds the coach set (threes and twos on their own scales)', () => {
    // a 40% three is "warm"; a 40% two is only average. The scales are not the same.
    expect(heatColor(40, '3PT', 'light')).not.toEqual(heatColor(40, '2PT', 'light'))
    expect(COLD_BELOW).toEqual({ '3PT': 28, '2PT': 40 })
    expect(isCold(27, '3PT')).toBe(true); expect(isCold(28, '3PT')).toBe(false); expect(isCold(39, '2PT')).toBe(true); expect(isCold(40, '2PT')).toBe(false)
  })
  it('gives readable text on every fill', () => {
    for (const { rgb } of sweep('3PT', 'light')) {
      const text = textColorFor(rgb) === '#FFFFFF' ? 255 : 20
      expect(Math.abs(luminance(rgb) - text)).toBeGreaterThan(70)
    }
  })
})

describe('on-screen (dark) palette is unchanged', () => {
  it('still runs deep blue -> light blue -> light red -> bright red at the same percentages', () => {
    expect(heatColor(0, '3PT', 'dark')).toEqual([30, 64, 175]); expect(heatColor(30, '3PT', 'dark')).toEqual([147, 197, 253])
    expect(heatColor(40, '3PT', 'dark')).toEqual([252, 165, 165]); expect(heatColor(45, '3PT', 'dark')).toEqual([220, 38, 38])
    expect(heatColor(30, '2PT', 'dark')).toEqual([30, 64, 175]); expect(heatColor(60, '2PT', 'dark')).toEqual([220, 38, 38])
  })
  it('defaults to the screen palette', () => { expect(heatColor(10, '3PT')).toEqual(heatColor(10, '3PT', 'dark')) })
})

describe('the chart as drawn', () => {
  // top_key_3 (3PT) 10% = cold; left_corner_3 (3PT) 33% = average; right_corner_3 (3PT) 50% = hot; left_elbow (2PT) 30% = cold; right_block (2PT) 65% = hot
  const agg = { top_key_3: { made: 1, attempted: 10 }, left_corner_3: { made: 33, attempted: 100 }, right_corner_3: { made: 5, attempted: 10 }, left_elbow: { made: 3, attempted: 10 }, right_block: { made: 13, attempted: 20 } }
  const zone = (c, id) => c.querySelector(`[data-zone="${id}"]`)

  it('printed: cold zones are hatched, average and hot ones are not', () => {
    const { container } = render(<ShotChartSvg aggregated={agg} variant="light" />)
    expect(zone(container, 'top_key_3').getAttribute('data-cold')).toBe('true'); expect(zone(container, 'left_elbow').getAttribute('data-cold')).toBe('true')
    for (const id of ['left_corner_3', 'right_corner_3', 'right_block']) expect(zone(container, id).getAttribute('data-cold')).toBeNull()
    expect(container.querySelectorAll('[data-cold="true"] polygon[fill^="url(#cold-hatch"]').length).toBe(2)
    cleanup()
  })
  it('printed: has a legend saying darker is hotter', () => {
    const { container } = render(<ShotChartSvg aggregated={agg} variant="light" />)
    const legend = container.querySelector('[aria-label="Legend"]')
    expect(legend.textContent).toMatch(/Cold/); expect(legend.textContent).toMatch(/Average/); expect(legend.textContent).toMatch(/Hot/); expect(legend.textContent).toMatch(/Darker = hotter/)
    cleanup()
  })
  it('printed: the legend swatches use the same colors as the chart', () => {
    const { container } = render(<ShotChartSvg aggregated={agg} variant="light" />)
    const rects = [...container.querySelectorAll('[aria-label="Legend"] rect')].filter((r) => r.getAttribute('stroke'))
    const fills = rects.map((r) => r.getAttribute('fill'))
    expect(fills[0]).toBe(`rgb(${heatColor(5, '3PT', 'light').join(',')})`); expect(fills[2]).toBe(`rgb(${heatColor(60, '3PT', 'light').join(',')})`)
    cleanup()
  })
  it('printed: the hottest zone fill is darker than the coldest in the actual drawing', () => {
    const { container } = render(<ShotChartSvg aggregated={agg} variant="light" />)
    const parse = (id) => zone(container, id).querySelector('polygon').getAttribute('fill').match(/\d+/g).map(Number)
    expect(luminance(parse('top_key_3'))).toBeGreaterThan(luminance(parse('right_corner_3')) + 100)     // 10% three vs 50% three
    expect(luminance(parse('left_elbow'))).toBeGreaterThan(luminance(parse('right_block')) + 100)       // 30% two vs 65% two
    cleanup()
  })
  it('printed: still shows each zone\'s percentage and makes/attempts', () => {
    const { container } = render(<ShotChartSvg aggregated={agg} variant="light" />)
    expect(zone(container, 'top_key_3').textContent).toMatch(/10%.*1\/10/); expect(zone(container, 'right_block').textContent).toMatch(/65%.*13\/20/)
    cleanup()
  })
  it('on screen: no hatching and no legend (the screen version is unchanged)', () => {
    const { container } = render(<ShotChartSvg aggregated={agg} variant="dark" />)
    expect(container.querySelector('pattern')).toBeNull(); expect(container.querySelector('[aria-label="Legend"]')).toBeNull(); expect(container.querySelector('[data-cold]')).toBeNull()
    expect(zone(container, 'top_key_3').querySelector('polygon').getAttribute('fill')).toBe('rgb(30,64,175)')   // deep blue, as before
    cleanup()
  })
  it('two printed charts on one page do not share a hatch pattern id', () => {
    const { container } = render(<><ShotChartSvg aggregated={agg} variant="light" /><ShotChartSvg aggregated={agg} variant="light" /></>)
    const ids = [...container.querySelectorAll('pattern')].map((p) => p.id)
    expect(ids.length).toBe(2); expect(new Set(ids).size).toBe(2)
    cleanup()
  })
  it('an empty chart draws without errors and with no hatching', () => {
    const { container } = render(<ShotChartSvg aggregated={{}} variant="light" />)
    expect(container.querySelector('[data-cold]')).toBeNull(); expect(container.querySelectorAll('polygon').length).toBeGreaterThan(10)
    cleanup()
  })
})
