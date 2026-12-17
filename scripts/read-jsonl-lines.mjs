import { closeSync, openSync, readSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

export function* readJsonlLines(path) {
  const buffer = Buffer.alloc(64 * 1024);
  const decoder = new StringDecoder("utf8");
  const fd = openSync(path, "r");
  try {
    let tail = "";
    for (let bytes; (bytes = readSync(fd, buffer)) > 0;) {
      const lines = (tail + decoder.write(buffer.subarray(0, bytes))).split(/\r?\n/);
      tail = lines.pop();
      yield* lines;
    }
    tail += decoder.end();
    if (tail) yield tail;
  } finally {
    closeSync(fd);
  }
}
