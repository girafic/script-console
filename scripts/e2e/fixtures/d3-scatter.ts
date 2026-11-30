// A scatter plot with axes, drawn by D3 in an iframe worker (D3 needs a
// DOM) and imported into Penpot as layers. The data is made up here:
// layer sizes of an imaginary file. Used by devenv.mjs.
interface Point { width: number; height: number }

const worker = createWorker({ iframe: true }, async w => {
  const d3 = await w.import("d3@7")
  const data = await w.recv<Point[]>()
  const width = 480
  const height = 320
  const m = { top: 20, right: 20, bottom: 36, left: 44 }
  const x = d3.scaleLinear().domain([0, d3.max(data, d => d.width)!]).nice().range([m.left, width - m.right])
  const y = d3.scaleLinear().domain([0, d3.max(data, d => d.height)!]).nice().range([height - m.bottom, m.top])
  const svg = d3.create("svg").attr("xmlns", "http://www.w3.org/2000/svg").attr("viewBox", [0, 0, width, height])
    .attr("width", width).attr("height", height).attr("font-family", "sans-serif").attr("font-size", 10)
  svg.append("g").attr("transform", `translate(0,${height - m.bottom})`).call(d3.axisBottom(x).ticks(8))
  svg.append("g").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(6))
  svg.append("g").attr("fill", "#6911d4").attr("fill-opacity", 0.7)
    .selectAll("circle").data(data).join("circle")
    .attr("cx", d => x(d.width)).attr("cy", d => y(d.height)).attr("r", 4)
  w.send(svg.node()!.outerHTML)
})

// A seeded random walk, so every run plots the same points.
let seed = 7
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const points: Point[] = Array.from({ length: 60 }, () => ({
  width: Math.round(40 + random() * 360),
  height: Math.round(20 + random() * 240),
}))
worker.send(points)
const chart = penpot.createShapeFromSvg(await worker.recv<string>())
if (!chart) throw new Error("Penpot could not read the SVG.")
chart.name = "Layer sizes"
return { type: chart.type, shapes: penpotUtils.findShapes(() => true, chart).length }
