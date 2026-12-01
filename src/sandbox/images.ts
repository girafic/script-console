/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Shape } from "@penpot/plugin-types";

// editImage(layer, edit, settings): the layer as pixels, changed by `edit`
// in a worker (the sandbox has no canvas), back as an image in Penpot.
// `edit` runs in the worker, so it sees only its arguments: pass values
// through `settings.options`.

export interface EditSettings {
  options?: unknown;
  /** Pixels per layer unit to work at (default 2). */
  scale?: number;
  format?: "png" | "jpeg" | "webp";
  /** 0–1, for jpeg and webp (default 0.9). */
  quality?: number;
  /** Put the result into the layer's fill instead of a new layer next to it. */
  replace?: boolean;
  name?: string;
  /** Show the result in the output (default true). */
  preview?: boolean;
}

interface WorkerHandle {
  request(data: unknown): Promise<unknown>;
  terminate(): unknown;
}

// The worker: PNG in, the edit on its pixels, the format asked for out.
const WORKER = `async w => {
  const edit = (__EDIT__);
  w.onrequest = async ({ data: { png, options, format, quality } }) => {
    const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    let image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const out = await edit(image, options);
    if (out && out.data && out.width && out.height) {
      image = out instanceof ImageData ? out : new ImageData(out.data, out.width, out.height);
    }
    canvas.width = image.width;
    canvas.height = image.height;
    ctx.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/" + format, quality });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width: image.width, height: image.height };
  };
}`;

export async function editImage(
  createWorker: (source: string) => WorkerHandle,
  show: (bytes: Uint8Array) => void,
  layer: unknown,
  edit: unknown,
  settings: EditSettings = {},
): Promise<Shape> {
  const shape = layer as Shape | null;
  if (!shape || typeof (shape as { export?: unknown }).export !== "function") {
    throw new Error("editImage(layer, edit): pass a layer, e.g. selection(0).");
  }
  if (typeof edit !== "function") throw new Error("editImage(layer, edit): edit must be a function.");
  const scale = Number(settings.scale ?? 2) || 2;
  const format = settings.format ?? "png";
  if (!["png", "jpeg", "webp"].includes(format)) throw new Error(`editImage(): format "${format}" is not png, jpeg or webp.`);

  const png = await shape.export({ type: "png", scale });
  const worker = createWorker(WORKER.replace("__EDIT__", Function.prototype.toString.call(edit)));
  let result: { bytes: Uint8Array; width: number; height: number };
  try {
    result = (await worker.request({
      png,
      options: settings.options ?? null,
      format,
      quality: Number(settings.quality ?? 0.9),
    })) as typeof result;
  } finally {
    worker.terminate();
  }
  if (settings.preview !== false) show(result.bytes);

  const name = settings.name ?? `${shape.name} (edited)`;
  const image = await penpot.uploadMediaData(name, result.bytes, `image/${format}`);
  const width = result.width / scale;
  const height = result.height / scale;
  if (settings.replace) {
    shape.fills = [{ fillOpacity: 1, fillImage: image }];
    if (Math.abs(width - shape.width) > 0.5 || Math.abs(height - shape.height) > 0.5) shape.resize(width, height);
    return shape;
  }
  const copy = penpot.createRectangle();
  copy.name = name;
  copy.resize(width, height);
  copy.x = shape.x + shape.width + 24;
  copy.y = shape.y;
  copy.fills = [{ fillOpacity: 1, fillImage: image }];
  return copy;
}
