/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { monaco } from "./monaco";

// Code templates: type the short name, then ⇥ (or pick it from the
// suggestions). $1, $2 … are the places ⇥ jumps to; $0 is where it ends.

export interface Snippet {
  prefix: string;
  /** One line for the suggestion list. */
  detail: string;
  body: string;
}

export const SNIPPETS: Snippet[] = [
  {
    prefix: "forsel",
    detail: "For each selected layer",
    body: 'for (const ${1:shape} of selection()) {\n\t$0\n}',
  },
  {
    prefix: "selone",
    detail: "The selected layer, or stop with a message",
    body: 'const ${1:shape} = selection(0);\nif (!${1:shape}) return "Select a layer first.";\n$0',
  },
  {
    prefix: "forfind",
    detail: "For each layer on this page that matches",
    body: 'for (const ${1:shape} of find(s => s.type === "${2|board,rectangle,ellipse,text,group,path,image|}"${3: && s.name.startsWith("")})) {\n\t$0\n}',
  },
  {
    prefix: "forpages",
    detail: "On every page: open it, do something, come back",
    body: [
      "const start = penpot.currentPage;",
      "for (const { id } of penpotUtils.getPages()) {",
      "\tconst page = penpotUtils.getPageById(id);",
      "\t// Penpot lets a plugin change only the open page.",
      "\tawait penpot.openPage(page);",
      "\t$0",
      "}",
      "if (start) await penpot.openPage(start);",
    ].join("\n"),
  },
  {
    prefix: "param",
    detail: "A setting, shown as a field above the editor",
    body: 'const ${1:value} = param("${2:Label}", ${3:10});',
  },
  {
    prefix: "confirm",
    detail: "Ask before changing anything",
    body: 'if (!(await confirm("${1:Change these layers?}"))) return "Nothing changed.";\n$0',
  },
  {
    prefix: "prompt",
    detail: "Ask for a line of text",
    body: 'const ${1:answer} = await prompt("${2:Question}", "${3}");\nif (${1:answer} === null) return "Cancelled.";\n$0',
  },
  {
    prefix: "onsel",
    detail: "React to every new selection until Stop",
    body: 'on("selection", layers => {\n\tconsole.clear();\n\t$0\n});',
  },
  {
    prefix: "rect",
    detail: "A rectangle with its properties",
    body: 'const ${1:rect} = Rectangle({ name: "${2:Box}", x: ${3:0}, y: ${4:0}, width: ${5:100}, height: ${6:100}, fills: [fill("${7:#6911d4}")] });',
  },
  {
    prefix: "text",
    detail: "A text layer",
    body: 'const ${1:label} = Text("${2:Hello}", { x: ${3:0}, y: ${4:0}, fontSize: "${5:24}" });',
  },
  {
    prefix: "fetchjson",
    detail: "Get JSON from the web",
    body: 'const ${1:data} = await fetchJson("${2:https://}");\n$0',
  },
  {
    prefix: "worker",
    detail: "Work in a Web Worker (npm libraries, heavy work)",
    body: 'const ${1:worker} = createWorker(async w => {\n\tconst ${2:lib} = await w.import("${3:package}");\n\tw.onrequest = ({ data }) => {\n\t\t$0\n\t};\n});\nconst ${4:answer} = await ${1:worker}.request(${5:input});',
  },
  {
    prefix: "window",
    detail: "A small window with its own page",
    body: 'const ${1:win} = createWindow({ title: "${2:Tool}", width: ${3:320}, height: ${4:200} }, w => {\n\t// Penpot\'s look: data-appearance on buttons, class "input" / "select" on fields.\n\tw.document.body.style.cssText = "display: grid; gap: 8px; padding: 12px";\n\tconst field = w.createElement("input", { class: "input", placeholder: "${5:Name}" });\n\tconst button = w.createElement("button", { "data-appearance": "primary", onclick: () => w.send(field.value) }, "${6:OK}");\n\tw.document.body.append(field, button);\n});\n${1:win}.onmessage = ({ data }) => {\n\t$0\n};\nawait ${1:win};',
  },
  {
    prefix: "timeout",
    detail: "Let the script run longer without pausing",
    body: "// @timeout ${1:60}",
  },
];

let registered = false;

/** Offers the snippets in JavaScript and TypeScript, once. */
export function registerSnippets(): void {
  if (registered) return;
  registered = true;
  for (const language of ["javascript", "typescript"]) {
    monaco.languages.registerCompletionItemProvider(language, {
      provideCompletionItems(model, position) {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        return {
          suggestions: SNIPPETS.map((s) => ({
            label: s.prefix,
            kind: monaco.languages.CompletionItemKind.Snippet,
            detail: s.detail,
            documentation: { value: "```js\n" + s.body.replace(/\$\{\d+\|([^,|]*)[^}]*\}/g, "$1").replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\d/g, "") + "\n```" },
            insertText: s.body,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            range,
            sortText: `~${s.prefix}`,
          })),
        };
      },
    });
  }
}
