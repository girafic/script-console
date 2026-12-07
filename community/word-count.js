// Counts the words and characters of the selected texts, or of every text
// on this page, longest first: for copy reviews and length limits.
// @name Word count
// @author girafic
const scope = selection().length > 0 ? selection() : [penpot.currentPage.root];
const texts = [...new Map(scope
  .flatMap(s => [s, ...penpotUtils.findShapes(() => true, s)])
  .filter(s => s.type === "text")
  .map(t => [t.id, t])).values()];
const words = text => (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
const rows = texts.map(t => ({ text: t.name, words: words(t.characters), characters: t.characters.length }));
const sum = key => rows.reduce((n, r) => n + r[key], 0);
print(`${rows.length} texts · ${sum("words")} words · ${sum("characters")} characters`);
return rows.sort((a, b) => b.words - a.words);
