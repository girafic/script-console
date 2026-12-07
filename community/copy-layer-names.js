// Copies the names of the selected layers, or of the boards on this page,
// as a list with one name a line: for notes, tickets and checklists.
// @name Copy layer names
// @author girafic
const layers = selection().length > 0
  ? selection()
  : penpot.currentPage.root.children.filter(s => s.type === "board");
if (layers.length === 0) return "Select layers, or have boards on this page.";
copy(layers.map(s => `- ${s.name}`).join("\n"));
return `${layers.length} ${layers.length === 1 ? "name" : "names"} copied`;
