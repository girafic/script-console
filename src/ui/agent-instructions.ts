/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// What "Copy for an agent" in the menu puts on the clipboard: instructions
// for an AI agent that works on the file through the Penpot MCP, so it can
// leave scripts where Script Console shows them ("In this file"). The format
// is the one in sandbox/file-scripts.ts.

export const AGENT_INSTRUCTIONS = `Script Console (a Penpot plugin) keeps scripts in the Penpot file, where I can run them again without you. Use it when I ask you to save a script, or to look at or run the scripts in this file.

Save a script (with execute_code; <id> is short: letters, digits and "-"):
penpot.currentFile.setSharedPluginData("script-console", "script:<id>", JSON.stringify({ name: "<a name people understand>", lang: "js", code: <the script as a string> }));
List the scripts first: an id that is taken overwrites that script. Then tell me the name; I find the script in Script Console under ☰ › In this file.

The code is exactly what you would pass to execute_code: the body of an async function that can use penpot, penpotUtils, storage and console, await and return. Plugins can change only the open page: open others with await penpot.openPage(page). Write it so it can run again later: find layers by name or type, not by id, and check before you change something.

List the scripts:
const ns = "script-console";
return penpot.currentFile.getSharedPluginDataKeys(ns).filter(k => k.startsWith("script:"))
  .map(k => ({ key: k, ...JSON.parse(penpot.currentFile.getSharedPluginData(ns, k) || "null") }))
  .filter(s => s.code);

Run one: read its code and run it with execute_code as it is.
Delete one: set its value to "" (the plugin API cannot remove keys).
`;
