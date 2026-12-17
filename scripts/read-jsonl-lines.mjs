import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

export function* readJsonlLines(path, snapshot) {
  const buffer = Buffer.alloc(64 * 1024);
  const decoder = new StringDecoder("utf8");
  const fd = openSync(path, "r");
  try {
    const current = fstatSync(fd);
    if (snapshot && (snapshot.dev !== current.dev || snapshot.ino !== current.ino || snapshot.size > current.size)) {
      throw new Error(`Session transcript was replaced or truncated: ${path}`);
    }
    let remaining = (snapshot ?? current).size;
    let fragments = [];
    while (remaining > 0) {
      const bytes = readSync(fd, buffer, 0, Math.min(buffer.length, remaining), null);
      if (bytes === 0) throw new Error(`Session transcript was truncated while reading: ${path}`);
      remaining -= bytes;
      const lines = decoder.write(buffer.subarray(0, bytes)).split("\n");
      const tail = lines.pop();
      if (lines.length && fragments.length) {
        fragments.push(lines[0]);
        lines[0] = fragments.join("");
        fragments = [];
      }
      for (const line of lines) yield line.endsWith("\r") ? line.slice(0, -1) : line;
      if (tail) fragments.push(tail);
    }
    const end = decoder.end();
    if (end) fragments.push(end);
    if (fragments.length) yield fragments.join("");
  } finally {
    closeSync(fd);
  }
}
