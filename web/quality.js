// Only imported pictures use error diffusion. Machine-readable codes never do.
export function monochromeImage(data, width, height, dither = false) {
  const values = new Float32Array(width * height);
  for (let n = 0; n < values.length; n++) {
    const i = n * 4,
      alpha = data[i + 3] / 255;
    values[n] =
      255 * (1 - alpha) +
      alpha * (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
  }
  for (let y = 0; y < height; y++) {
    const direction = dither && y % 2 ? -1 : 1;
    for (let step = 0; step < width; step++) {
      const x = direction === 1 ? step : width - 1 - step;
      const n = y * width + x,
        v = values[n] < 128 ? 0 : 255;
      if (dither) {
        const error = values[n] - v;
        const spread = (dx, dy, weight) => {
          const nx = x + dx,
            ny = y + dy;
          if (nx >= 0 && nx < width && ny < height)
            values[ny * width + nx] += (error * weight) / 16;
        };
        spread(direction, 0, 7);
        spread(-direction, 1, 3);
        spread(0, 1, 5);
        spread(direction, 1, 1);
      }
      const i = n * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return data;
}

export function prepareImage(image, width, height, dither) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height);
  monochromeImage(pixels.data, width, height, dither);
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

// Measure text at the unchanged printer resolution, but render its contours on
// a finer grid. Only this layer is downsampled: QR/barcodes retain exact pixels.
export function detailTextLayer(width, height) {
  const scale = Math.max(
    1,
    Math.min(
      4,
      Math.floor(16384 / width),
      Math.floor(Math.sqrt(4000000 / (width * height))),
    ),
  );
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  return {
    draw(source, args) {
      const t = source.getTransform();
      ctx.setTransform(
        t.a * scale,
        t.b * scale,
        t.c * scale,
        t.d * scale,
        t.e * scale,
        t.f * scale,
      );
      for (const key of [
        "font",
        "textAlign",
        "textBaseline",
        "direction",
        "fontKerning",
      ])
        ctx[key] = source[key];
      ctx.fillStyle = "black";
      ctx.fillText(...args);
    },
    composite(target) {
      const reduced = document.createElement("canvas");
      reduced.width = width;
      reduced.height = height;
      const rc = reduced.getContext("2d");
      rc.imageSmoothingEnabled = true;
      rc.imageSmoothingQuality = "high";
      rc.drawImage(canvas, 0, 0, width, height);
      const pixels = rc.getImageData(0, 0, width, height);
      // About 38% coverage preserves fine strokes; deliberately experimental.
      // Transparent pixels remain transparent, so existing code/image pixels
      // are never erased or subjected to a different threshold.
      for (let i = 0; i < pixels.data.length; i += 4) {
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 0;
        pixels.data[i + 3] = pixels.data[i + 3] >= 96 ? 255 : 0;
      }
      rc.putImageData(pixels, 0, 0);
      target.drawImage(reduced, 0, 0);
    },
  };
}
