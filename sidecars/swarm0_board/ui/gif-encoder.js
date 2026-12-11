(() => {
  'use strict';

  const COLOR_COUNT = 256;
  const CLEAR_CODE = COLOR_COUNT;
  const END_CODE = CLEAR_CODE + 1;
  const CODE_LIMIT = 4096;

  function compositeOnWhite(channel, alpha) {
    return Math.round((channel * alpha + 255 * (255 - alpha)) / 255);
  }

  function rgbAt(rgba, offset) {
    const alpha = rgba[offset + 3];
    const r = rgba[offset];
    const g = rgba[offset + 1];
    const b = rgba[offset + 2];
    if (alpha === 255) return (r << 16) | (g << 8) | b;
    return (compositeOnWhite(r, alpha) << 16) | (compositeOnWhite(g, alpha) << 8) | compositeOnWhite(b, alpha);
  }

  function uniformPalette(rgba, indices, palette) {
    for (let i = 0; i < COLOR_COUNT; i++) {
      palette[i * 3] = Math.round((i >> 5) * 255 / 7);
      palette[i * 3 + 1] = Math.round(((i >> 2) & 7) * 255 / 7);
      palette[i * 3 + 2] = (i & 3) * 85;
    }
    for (let i = 0; i < indices.length; i++) {
      const color = rgbAt(rgba, i * 4);
      const r = Math.round((color >> 16) * 7 / 255);
      const g = Math.round(((color >> 8) & 255) * 7 / 255);
      const b = Math.round((color & 255) * 3 / 255);
      indices[i] = (r << 5) | (g << 2) | b;
    }
    return { indices, palette };
  }

  function quantize(rgba) {
    const palette = new Uint8Array(COLOR_COUNT * 3);
    const indices = new Uint8Array(rgba.length / 4);
    const colors = new Map();
    for (let i = 0; i < indices.length; i++) {
      const color = rgbAt(rgba, i * 4);
      let index = colors.get(color);
      if (index === undefined) {
        index = colors.size;
        if (index === COLOR_COUNT) return uniformPalette(rgba, indices, palette);
        colors.set(color, index);
        palette[index * 3] = color >> 16;
        palette[index * 3 + 1] = color >> 8;
        palette[index * 3 + 2] = color;
      }
      indices[i] = index;
    }
    return { indices, palette };
  }

  function compress(indices) {
    const codes = new Map();
    let nextCode = END_CODE + 1;
    let codeWidth = 9;
    let bits = 0;
    let bitCount = 0;
    let length = 0;
    const bytes = new Uint8Array(Math.ceil((indices.length + Math.ceil(indices.length / 3838) + 2) * 12 / 8));

    function emit(code) {
      bits |= code << bitCount;
      bitCount += codeWidth;
      while (bitCount >= 8) {
        bytes[length++] = bits & 255;
        bits >>>= 8;
        bitCount -= 8;
      }
    }

    emit(CLEAR_CODE);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const color = indices[i];
      const key = (prefix << 8) | color;
      const found = codes.get(key);
      if (found !== undefined) {
        prefix = found;
        continue;
      }
      emit(prefix);
      if (nextCode === CODE_LIMIT) {
        emit(CLEAR_CODE);
        codes.clear();
        codeWidth = 9;
        nextCode = END_CODE + 1;
      } else {
        // GIF decoders add each dictionary entry one code later than the encoder.
        if (nextCode === 1 << codeWidth) codeWidth++;
        codes.set(key, nextCode++);
      }
      prefix = color;
    }
    emit(prefix);
    if (codeWidth < 12 && nextCode === 1 << codeWidth) codeWidth++;
    emit(END_CODE);
    if (bitCount > 0) bytes[length++] = bits & 255;
    return bytes.subarray(0, length);
  }

  function packBlocks(bytes) {
    const packed = new Uint8Array(bytes.length + Math.ceil(bytes.length / 255) + 1);
    let cursor = 0;
    for (let start = 0; start < bytes.length; start += 255) {
      const block = bytes.subarray(start, start + 255);
      packed[cursor++] = block.length;
      packed.set(block, cursor);
      cursor += block.length;
    }
    return packed;
  }

  function encodeAnimatedGif({ width, height, frames, delayMs = 100 }) {
    if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 0xffff)) {
      throw new RangeError('GIF dimensions must be integers between 1 and 65535.');
    }
    if (!Array.isArray(frames) || frames.length === 0) throw new TypeError('Provide at least one RGBA frame.');
    if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 655350) {
      throw new RangeError('GIF frame delay must be between 0 and 655350 ms.');
    }
    const frameBytes = width * height * 4;
    const delay = Math.round(delayMs / 10);
    const word = (value) => [value & 255, value >> 8];
    const parts = [
      'GIF89a',
      Uint8Array.of(...word(width), ...word(height), 0x70, 0, 0),
      Uint8Array.of(0x21, 0xff, 11), 'NETSCAPE2.0', Uint8Array.of(3, 1, 0, 0, 0),
    ];
    for (const [index, frame] of frames.entries()) {
      const rgba = ArrayBuffer.isView(frame) ? frame : frame?.data;
      if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length !== frameBytes) {
        throw new TypeError(`GIF frame ${index + 1} must contain exactly ${frameBytes} RGBA bytes.`);
      }
      const { indices, palette } = quantize(rgba);
      parts.push(
        Uint8Array.of(0x21, 0xf9, 4, 4, ...word(delay), 0, 0),
        Uint8Array.of(0x2c, 0, 0, 0, 0, ...word(width), ...word(height), 0x87),
        palette, Uint8Array.of(8), packBlocks(compress(indices)),
      );
    }
    parts.push(Uint8Array.of(0x3b));
    return new Blob(parts, { type: 'image/gif' });
  }

  window.SwarmGifEncoder = Object.freeze({ encodeAnimatedGif });
})();
