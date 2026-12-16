// Tile fetch and GPU pipeline, ported from the spike (itself from the
// deck.gl-raster ECMWF example): every slider step of a block goes into one
// r32float 2D-array texture, and the step shown is a uniform, so scrubbing
// inside a block costs no requests.
import { Colormap, LinearRescale } from "@developmentseed/deck.gl-raster/gpu-modules";
import * as zarr from "zarrita";
import { toFloat32 } from "./lib/colour.js";
import { stepFlags } from "./lib/dims.js";

// Apply after LinearRescale clamps to [0, 1], before the colormap lookup.
export const SquareRoot = {
  name: "squareRoot",
  inject: { "fs:DECKGL_FILTER_COLOR": "color.rgb = sqrt(color.rgb);" },
};

const SampleTexture2DArray = {
  name: "sampleTexture2DArray",
  fs: `uniform sampleTexture2DArrayUniforms {\n  float layerIndex;\n} sampleTexture2DArray;\n`,
  inject: {
    "fs:#decl": `precision highp sampler2DArray;\nuniform sampler2DArray dataTex;\n`,
    "fs:DECKGL_FILTER_COLOR": `
      float v = texture(dataTex, vec3(geometry.uv, sampleTexture2DArray.layerIndex)).r;
      if (isnan(v)) discard;
      color = vec4(v, v, v, 1.0);
    `,
  },
  uniformTypes: { layerIndex: "f32" },
  getUniforms: (props) => ({ layerIndex: props.layerIndex ?? 0, dataTex: props.dataTex }),
};

export class StaleTileError extends Error {
  name = "AbortError";
}

/**
 * Fetch one tile's block and upload it. `live()` is checked after the await:
 * a tile that finishes for a layer that has since been replaced creates no
 * texture (and so can't leak or draw under newer labels). `stop()` is the
 * explorer's current abort signal (Stop loading), joined with the tile's own, and
 * while `stopped()` a tile neither reads nor uploads: tiles deck had queued for a
 * request slot start after Stop, and are refused until the explorer resumes.
 * The content carries the block's stepFlags, so the explorer can tell a loaded
 * view that holds no values at the chosen step from one that does.
 * @param {{
 *   info: import("./source.js").VariableInfo,
 *   live: () => boolean,
 *   stop: () => AbortSignal,
 *   stopped: () => boolean,
 *   track: (texture: import("@luma.gl/core").Texture) => void,
 *   take: (row: number, col: number) => Float32Array | undefined,
 *   onStart?: () => void,
 *   onData?: (data: Float32Array) => void,
 * }} ctx
 */
export function makeGetTileData(ctx) {
  return async (arr, { device, sliceSpec, width, height, signal: tileSignal }) => {
    if (ctx.stopped()) throw new StaleTileError("Loading was stopped");
    ctx.onStart?.();
    const signal = tileSignal ? AbortSignal.any([tileSignal, ctx.stop()]) : ctx.stop();
    const [rows, cols] = sliceSpec.slice(-2);
    let data = ctx.take(rows.start ?? 0, cols.start ?? 0);
    if (!data) {
      // info.read is zarr.get, or the tile facade's reader for whole-grid chunks.
      const chunk = await ctx.info.read(arr, sliceSpec, { signal });
      if (chunk.shape.at(-2) !== height || chunk.shape.at(-1) !== width) {
        throw new Error(`Unexpected tile shape [${chunk.shape.join(", ")}]`);
      }
      data = toFloat32(chunk.data, ctx.info);
    }
    if (signal.aborted || ctx.stopped() || !ctx.live()) throw new StaleTileError("Tile belongs to a replaced layer or a stopped load");
    ctx.onData?.(data);
    const depth = data.length / (width * height);
    const texture = device.createTexture({
      dimension: "2d-array",
      format: "r32float",
      width,
      height,
      depth,
      mipLevels: 1,
      data,
      sampler: { minFilter: "nearest", magFilter: "nearest", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" },
    });
    ctx.track(texture);
    return { texture, depth, width, height, byteLength: data.byteLength, flags: stepFlags(data, depth) };
  };
}

/** Build a tile selection. Native chunks occupy successive rows of padded planes. */
export function tileSlice(info, selection, r0, c0) {
  const { h, w } = info.tile;
  const dims = info.nodeDims;
  return dims.map((name, i) => {
    if (i === dims.length - 2) return zarr.slice(r0, Math.min(r0 + h, info.grid?.y.n ?? r0 + h));
    if (i === dims.length - 1) return zarr.slice(c0, Math.min(c0 + w, info.grid?.x.n ?? w));
    return selection[name];
  });
}

/** Read the same block + spatial chunk a tile would, as Float32 (for the colour range). */
export async function readTileBlock(info, selection, row, col, signal) {
  const { h, w } = info.tile;
  const r0 = Math.floor(row / h) * h;
  const c0 = Math.floor(col / w) * w;
  const spec = tileSlice(info, selection, r0, c0);
  const chunk = await info.read(info.node, spec, { signal });
  return { r0, c0, data: toFloat32(chunk.data, info) };
}

/**
 * The colour range's sample for whole-grid chunks (the virtual stores): the whole grid at
 * the selection, read at a stride to about `maxSamples` cells. A tile is ~121 cells across,
 * a sliver of a global 0.1° grid, so the reference tile alone is no sample of the map. The
 * grid is the one that tile was cut from, already decoded and cached by the facade, so
 * this fetches nothing. Null for other stores: their range samples the reference chunk.
 */
export async function readGridSample(info, selection, signal, maxSamples = 100_000) {
  if (!info.facade) return null;
  const { y, x } = info.grid;
  const step = Math.max(1, Math.ceil(Math.sqrt((y.n * x.n) / maxSamples)));
  const dims = info.nodeDims;
  const spec = dims.map((name, i) => {
    if (i === dims.length - 2) return zarr.slice(0, y.n, step);
    if (i === dims.length - 1) return zarr.slice(0, x.n, step);
    return selection[name];
  });
  const grid = await info.read(info.node, spec, { signal });
  return toFloat32(grid.data, info);
}

export function makeRenderTile({ layerIndex, colormapTexture, colormapIndex, min, max, sqrt }) {
  return (data) => ({
    renderPipeline: [
      { module: SampleTexture2DArray, props: { dataTex: data.texture, layerIndex } },
      { module: LinearRescale, props: { rescaleMin: min, rescaleMax: max } },
      ...(sqrt ? [{ module: SquareRoot, props: {} }] : []),
      { module: Colormap, props: { colormapTexture, colormapIndex, reversed: false } },
    ],
  });
}
