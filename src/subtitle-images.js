(function exposeSubtitleImages(root) {
  "use strict";

  const MAX_ARCHIVE = 32 * 1024 * 1024;
  const MAX_ENTRY = 2 * 1024 * 1024;
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];

  // Read only the manifest and currently displayed PNGs from an official ZIP.
  // Nothing in the archive is written to disk or interpreted as a URL.
  function directory(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 22 || bytes.length > MAX_ARCHIVE) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = offset => view.getUint16(offset, true);
    const u32 = offset => view.getUint32(offset, true);
    let end = bytes.length - 22;
    const floor = Math.max(0, end - 65535);
    while (end >= floor && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
    if (end < floor || u16(end + 4) || u16(end + 6)) return;
    const count = u16(end + 10);
    if (!count || count > 20001 || count !== u16(end + 8)) return;
    const files = new Map();
    let pos = u32(end + 16);
    if (pos + u32(end + 12) !== end) return;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (let i = 0; i < count; i++) {
      if (pos + 46 > end || u32(pos) !== 0x02014b50) return;
      const method = u16(pos + 10), size = u32(pos + 24), packed = u32(pos + 20);
      const n = u16(pos + 28), nameEnd = pos + 46 + n;
      if (nameEnd > end) return;
      const name = decoder.decode(bytes.subarray(pos + 46, nameEnd));
      if (name === "manifest_ttml2.xml" || /\.png$/i.test(name)) {
        if ((u16(pos + 8) & 1) || ![0, 8].includes(method) || !size || size > MAX_ENTRY || files.has(name)) return;
        const local = u32(pos + 42);
        if (local + 30 > pos || u32(local) !== 0x04034b50 || u16(local + 8) !== method) return;
        const start = local + 30 + u16(local + 26) + u16(local + 28);
        if (start + packed > pos || (method === 0 && size !== packed)) return;
        files.set(name, { method, size, bytes: bytes.subarray(start, start + packed) });
      }
      pos = nameEnd + u16(pos + 30) + u16(pos + 32);
    }
    if (pos === end) return files;
  }

  async function unpack(entry) {
    if (entry.method === 0) return entry.bytes;
    const reader = new Blob([entry.bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const bytes = new Uint8Array(entry.size);
    let pos = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (pos + value.length > bytes.length) throw new Error("Invalid subtitle archive size");
        bytes.set(value, pos);
        pos += value.length;
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (pos !== bytes.length) throw new Error("Incomplete subtitle archive");
    return bytes;
  }

  function dimensions(node) {
    const raw = Array.from(node.attributes).find(attr => attr.localName === "extent")?.value || "";
    const match = /^(\d+)(?:px)?\s+(\d+)(?:px)?$/i.exec(raw.trim());
    return match && [Number(match[1]), Number(match[2])];
  }

  function seconds(value) {
    const parts = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(value || "");
    return parts ? Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) : NaN;
  }

  async function parse(bytes) {
    try {
      const files = directory(bytes);
      const manifest = files?.get("manifest_ttml2.xml");
      if (!manifest) return null;
      const xml = new TextDecoder("utf-8", { fatal: true }).decode(await unpack(manifest));
      if (/<!DOCTYPE/i.test(xml)) return null;
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      const tt = doc.documentElement;
      if (tt?.localName !== "tt" || doc.getElementsByTagName("parsererror").length) return null;
      const extent = dimensions(tt);
      if (!extent || extent.some(size => size <= 0 || size > 8192)) return null;
      const cues = [];
      for (const node of doc.getElementsByTagNameNS("*", "div")) {
        if (!node.hasAttribute("begin")) continue;
        const image = node.getElementsByTagNameNS("*", "image")[0]?.getAttribute("src");
        const start = seconds(node.getAttribute("begin")), end = seconds(node.getAttribute("end"));
        const size = dimensions(node);
        if (!image || !/\.png$/i.test(image) || !files.has(image) || !size || size.some(n => n < 1 || n > 8192)
          || !Number.isFinite(start) || !(end > start) || cues.length >= 20000) return null;
        cues.push({ image, start, end, width: size[0], height: size[1] });
      }
      if (!cues.length) return null;
      return {
        language: tt.getAttributeNS("http://www.w3.org/XML/1998/namespace", "lang") || "", cues,
        imageTrack: { width: extent[0], async getImage(name) {
          const png = await unpack(files.get(name));
          if (png.length < 33 || !pngSignature.every((b, i) => png[i] === b)) throw new Error("Invalid subtitle image");
          const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
          const w = header.getUint32(16), h = header.getUint32(20);
          if (!w || !h || w > 8192 || h > 8192 || w * h > 8000000) throw new Error("Invalid subtitle image dimensions");
          return createImageBitmap(new Blob([png], { type: "image/png" }));
        } }
      };
    } catch { return null; }
  }
  root.NetflixSubtitleImages = Object.freeze({ parse });
})(globalThis);
