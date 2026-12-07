/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// Community scripts: the .js and .ts files in the community/ folder of
// Script Console's GitHub repository. Anyone can add one with a pull request.

import type { Lang } from "../protocol";
import { describeScript } from "./describe";
import { get, getText } from "./share";

export const COMMUNITY_REPO = "https://github.com/girafic/script-console/tree/main/community";
const COMMUNITY_API = "https://api.github.com/repos/girafic/script-console/contents/community?ref=main";

export interface CommunityScript {
  file: string;
  name: string;
  lang: Lang;
  code: string;
  description: string;
  author: string;
  /** The file on GitHub, to read it there. */
  page: string;
}

/** `// @name Word count` and `// @author someone` at the top of a script. */
export function readTags(code: string): { name?: string; author?: string } {
  const head = code.split("\n").slice(0, 30);
  const tag = (key: string) => head.map((l) => l.match(new RegExp(`^\\s*//\\s*@${key}\\s+(.+?)\\s*$`))?.[1]).find(Boolean);
  return { name: tag("name"), author: tag("author") };
}

/** "count-words.js" → "Count words". */
export function nameFromFile(file: string): string {
  const base = file.replace(/\.(js|ts)$/i, "").replace(/[-_]+/g, " ").trim();
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** Every script in the community folder, by name. */
export async function fetchCommunity(api = COMMUNITY_API): Promise<CommunityScript[]> {
  const list = (await (await get(api)).json()) as { name: string; type: string; download_url: string | null; html_url: string }[];
  if (!Array.isArray(list)) throw new Error("GitHub gave no list of scripts.");
  const files = list.filter((f) => f.type === "file" && f.download_url && /\.(js|ts)$/i.test(f.name));
  const scripts = await Promise.all(
    files.map(async (f): Promise<CommunityScript> => {
      const code = await getText(f.download_url!);
      const tags = readTags(code);
      return {
        file: f.name,
        name: tags.name ?? nameFromFile(f.name),
        lang: /\.ts$/i.test(f.name) ? "ts" : "js",
        code,
        description: describeScript(code),
        author: tags.author ?? "",
        page: f.html_url,
      };
    }),
  );
  return scripts.sort((a, b) => a.name.localeCompare(b.name));
}
