// Swaps the places of the two selected layers: each goes where the other
// was, centre on centre. Layers in a flex or grid layout follow their
// layout instead.
// @name Swap two layers
// @author girafic
const layers = selection();
if (layers.length !== 2) return "Select exactly two layers.";
const [a, b] = layers;
const centre = s => ({ x: s.x + s.width / 2, y: s.y + s.height / 2 });
const ca = centre(a), cb = centre(b);
a.x = Math.round(cb.x - a.width / 2);
a.y = Math.round(cb.y - a.height / 2);
b.x = Math.round(ca.x - b.width / 2);
b.y = Math.round(ca.y - b.height / 2);
return `Swapped ${a.name} and ${b.name}`;
