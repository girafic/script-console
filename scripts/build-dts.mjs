// Emits src/editor/generated/PenpotUtils.d.ts from the vendored PenpotUtils.ts,
// so Monaco autocompletes the `penpotUtils` global with its doc comments.
// Runs before `build` and `dev` (see package.json).
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
rmSync(new URL("../src/editor/generated", import.meta.url), { recursive: true, force: true });
execFileSync("npx", ["tsc", "-p", "tsconfig.dts.json"], { cwd: root, stdio: "inherit" });
