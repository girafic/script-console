// Every way to talk to a worker, in TypeScript (the console switches to TS
// by itself). Used by devenv.mjs; it should run as it is.

// 1. send and recv: the worker waits for a word and answers with it in capitals.
const upper = createWorker(async w => {
  const word = await w.recv<string>()
  w.send(word.toUpperCase())
  w.close()
})
upper.send("penpot")
print(await upper.recv<string>())

// 2. A worker given as a string, with onmessage on both sides; await waits
//    until it closes.
const counter = createWorker(`w => {
  w.onmessage = ev => {
    w.postMessage(ev.data.split(" ").length + " words")
    w.close()
  }
}`)
counter.postMessage("boards frames layers and pages")
counter.onmessage = ev => print(ev.data)
await counter

// 3. Typed messages.
interface Size { width: number; height: number }
const area = createWorker(async w => {
  const s = await w.recv<Size>()
  w.send(`area ${s.width * s.height}`)
  w.close()
})
area.send<Size>({ width: 12, height: 7 })
print(await area.recv<string>())

// 4. Requests: two at once, each answered by onrequest.
const squares = createWorker(async w => {
  w.onrequest = req => Array.from({ length: req.data }, (_, i) => (i + 1) ** 2).join(",")
})
const [a, b] = await Promise.all([squares.request(3, 1000), squares.request(6, 1000)])
print(`squares ${a}`)
print(`squares ${b}`)
