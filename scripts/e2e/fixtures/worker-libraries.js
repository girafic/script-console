// Libraries in a worker: a CommonJS package by name, then at once a UMD
// file by URL (w.import runs it with module/exports) and an ES module by
// name (w.importAll). Used by devenv.mjs.
let w = createWorker(async w => {
  const pluralize = await w.import("pluralize@8.0.0")
  w.send([pluralize("board", 3, true), pluralize("layer", 1, true), pluralize.singular("pages")].join(", "))
})
print(await w.recv())

w = createWorker(async w => {
  const [chroma, d3] = await w.importAll(
    "https://unpkg.com/chroma-js@2.4.2/chroma.min.js",
    "d3-array@3.2.4",
  )
  w.send(`chroma: ${typeof chroma} ${chroma.mix("#ff0000", "#0000ff").hex()}, d3-array: ${typeof d3} ${d3.sum([1, 2, 3])}`)
})
print(await w.recv())
