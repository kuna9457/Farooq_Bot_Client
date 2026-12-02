import { useEffect, useRef } from 'react'
import { ColorType, CrosshairMode, LineStyle, createChart } from 'lightweight-charts'
import type { IChartApi, IPriceLine, ISeriesApi, Time } from 'lightweight-charts'

const RIBBON_COLORS = ['#38bdf8', '#a78bfa', '#f472b6', '#facc15', '#34d399', '#fb923c']

export interface ChartData {
  candles: { time: number; open: number; high: number; low: number; close: number }[]
  volume?: { time: number; value: number }[]
  ce_long?: { time: number; value: number | null }[]
  ce_short?: { time: number; value: number | null }[]
  markers?: { time: number; position: string; color: string; shape: string; text: string }[]
  ribbon?: { name: string; data: { time: number; value: number }[] }[]
  levels?: { price: number; title: string; color: string }[]
  anchor_time?: number
  tf: string
  real_candles?: { time: number; open: number; high: number; low: number; close: number }[]
  heikin_ashi?: boolean
  forming_time?: number | null   // time of the still-forming last candle (market hours only)
}

const IST_OFFSET = 19800
const currentBucket = () => Math.floor((Date.now() / 1000 + IST_OFFSET) / 300) * 300

interface Handles {
  chart: IChartApi
  candles: ISeriesApi<'Candlestick'>
  volume: ISeriesApi<'Histogram'>
  lines: ISeriesApi<'Line'>[]
  priceLines: IPriceLine[]
  fitted: boolean
}

/** The chart is created once and updated in place, so zoom / scroll survive every refresh.
 *  `ltp` moves the forming candle on each feed tick, between server refreshes. */
export default function PriceChart({ data, height = 460, ltp }: { data: ChartData; height?: number; ltp?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const h = useRef<Handles | null>(null)

  useEffect(() => {
    if (!ref.current) return
    const chart = createChart(ref.current, {
      height,
      layout: { background: { type: ColorType.Solid, color: '#121826' }, textColor: '#8a96ad', fontSize: 11 },
      grid: { vertLines: { color: '#1a2336' }, horzLines: { color: '#1a2336' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#243049' },
      timeScale: { borderColor: '#243049', timeVisible: data.tf === '5m', secondsVisible: false },
      autoSize: true,
    })
    const candles = chart.addCandlestickSeries({
      upColor: '#16a34a', downColor: '#dc2626', borderUpColor: '#16a34a', borderDownColor: '#dc2626',
      wickUpColor: '#16a34a', wickDownColor: '#dc2626',
    })
    const volume = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', color: '#2b3a5a' })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    h.current = { chart, candles, volume, lines: [], priceLines: [], fitted: false }
    return () => { chart.remove(); h.current = null }
  }, [height, data.tf])

  useEffect(() => {
    if (!h.current) return
    const { chart, candles, volume } = h.current
    candles.setData(data.candles.map((c) => ({ ...c, time: c.time as Time })))
    volume.setData((data.volume ?? []).map((v) => ({ ...v, time: v.time as Time })))
    h.current.lines.forEach((s) => chart.removeSeries(s))
    h.current.priceLines.forEach((l) => candles.removePriceLine(l))
    const lines: ISeriesApi<'Line'>[] = []
    const line = (pts: { time: number; value: number }[] | undefined, color: string, width: 1 | 2 = 2, style = LineStyle.Solid) => {
      if (!pts?.length) return
      const s = chart.addLineSeries({ color, lineWidth: width, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
      s.setData(pts.map((p) => ({ ...p, time: p.time as Time })))
      lines.push(s)
    }
    // Chandelier stop: one line, green while long (long stop), red while short (short stop)
    if (data.ce_long?.length) {
      const s = chart.addLineSeries({ lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
      const pts = data.ce_long.map((p, i) => {
        const sh = data.ce_short?.[i]?.value
        if (p.value !== null) return { time: p.time as Time, value: p.value, color: '#16a34a' }
        if (sh !== null && sh !== undefined) return { time: p.time as Time, value: sh, color: '#dc2626' }
        return { time: p.time as Time }
      })
      s.setData(pts as any)
      lines.push(s)
    }
    data.ribbon?.forEach((r, i) => line(r.data, RIBBON_COLORS[i % RIBBON_COLORS.length], 1))
    h.current.lines = lines
    h.current.priceLines = (data.levels ?? []).map((l) => candles.createPriceLine({ price: l.price, color: l.color, lineWidth: 2, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: l.title }))
    const markers = [...(data.markers ?? [])]
    if (data.anchor_time) markers.push({ time: data.anchor_time, position: 'belowBar', color: '#3b82f6', shape: 'circle', text: 'VP anchor' })
    markers.sort((a, b) => a.time - b.time)
    candles.setMarkers(markers.map((m) => ({ ...m, time: m.time as Time })) as any)
    if (!h.current.fitted && data.candles.length) { chart.timeScale().fitContent(); h.current.fitted = true }
  }, [data, height])

  // live tick: update only the forming candle (and only while its 5-minute window is still the current one)
  useEffect(() => {
    const real = data.real_candles?.at(-1)
    const shown = data.candles.at(-1)
    if (!h.current || ltp === undefined || !real || !shown || data.forming_time !== shown.time || currentBucket() !== shown.time) return
    let o = real.open, hi = Math.max(real.high, ltp), lo = Math.min(real.low, ltp), c = ltp
    if (data.heikin_ashi) {
      c = (o + hi + lo + c) / 4
      o = shown.open                      // HA open is fixed by the previous candle
      hi = Math.max(hi, o, c)
      lo = Math.min(lo, o, c)
    }
    h.current.candles.update({ time: shown.time as Time, open: o, high: hi, low: lo, close: c })
  }, [data, ltp, height])

  return <div ref={ref} className="w-full" style={{ height }} />
}
