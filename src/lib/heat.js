// Shot-chart colors. Two palettes with the same meaning but built for different places:
//
//  'dark'  (on screen, dark theme):  deep blue = ice cold ... light blue = average ... light red ... bright red = hot.
//          Great in color, but in BLACK AND WHITE the deep blue prints almost black (darker than the hot red), so a
//          cold zone looks like the hottest one. Don't print this one.
//
//  'light' (printed reports):  the same blue -> red hues, but the colors get steadily DARKER as a zone gets hotter:
//          cold = lightest, average = light, hot = darkest. In black and white that reads correctly (darker = hotter),
//          and in color it's still blue for cold and red for hot. Cold zones are also hatched, so they stand out
//          even when the printout has no color at all.
//
// The percentages where the colors change are the same in both palettes, and they differ for threes and twos
// (35% is a fine three-point rate but a poor two-point rate).

const DEEP_BLUE = [30, 64, 175]
const LIGHT_BLUE = [147, 197, 253]
const LIGHT_RED = [252, 165, 165]
const HOT_RED = [220, 38, 38]

const PRINT_COLD = [232, 240, 252] // palest
const PRINT_AVERAGE = [190, 214, 240]
const PRINT_WARM = [240, 150, 135]
const PRINT_HOT = [185, 28, 28] // darkest

const stopsFor = (palette, type) => {
  const [cold, avg, warm, hot] = palette === 'light' ? [PRINT_COLD, PRINT_AVERAGE, PRINT_WARM, PRINT_HOT] : [DEEP_BLUE, LIGHT_BLUE, LIGHT_RED, HOT_RED]
  return type === '3PT'
    ? [[0, cold], [20, cold], [28, avg], [35, avg], [40, warm], [45, hot]]
    : [[0, cold], [30, cold], [40, avg], [50, warm], [60, hot]]
}

export function heatColor(pct, zoneType, palette = 'dark') {
  const stops = stopsFor(palette, zoneType)
  if (pct <= stops[0][0]) return stops[0][1]
  if (pct >= stops[stops.length - 1][0]) return stops[stops.length - 1][1]
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, c0] = stops[i]
    const [p1, c1] = stops[i + 1]
    if (pct >= p0 && pct <= p1) {
      const t = p1 !== p0 ? (pct - p0) / (p1 - p0) : 0
      return c0.map((c, j) => Math.round(c + (c1[j] - c) * t))
    }
  }
  return stops[stops.length - 1][1]
}

// "Below average" for that kind of shot: this is what gets the cold hatching on a printout.
export const COLD_BELOW = { '3PT': 28, '2PT': 40 }
export const isCold = (pct, zoneType) => pct < (COLD_BELOW[zoneType] ?? COLD_BELOW['2PT'])

// How bright a color is, 0 (black) to 255 (white), as a black-and-white printer would see it.
export const luminance = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b

// Near-black or near-white text, whichever is readable on that fill.
export const textColorFor = (rgb) => (luminance(rgb) > 150 ? '#141416' : '#FFFFFF')
