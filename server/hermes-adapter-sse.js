"use strict";

// Native Hermes and OpenAI-compatible endpoints both use UTF-8 SSE framing.
async function* readServerEvents(response) {
  response.setEncoding("utf8");
  let buffer = "";
  let event = "message";
  let data = [];
  let size = 0;

  function readLine(line) {
    if (!line) {
      const frame = data.length ? { event, data: data.join("\n") } : null;
      event = "message";
      data = [];
      size = 0;
      return frame;
    }
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") event = value || "message";
    if (field === "data") {
      size += value.length;
      if (size > 2_000_000) throw new Error("Completion event exceeded the size limit.");
      data.push(value);
    }
    return null;
  }

  for await (const chunk of response) {
    buffer += chunk;
    let lineEnd;
    while ((lineEnd = buffer.search(/[\r\n]/)) !== -1) {
      if (lineEnd === buffer.length - 1 && buffer[lineEnd] === "\r") break;
      const frame = readLine(buffer.slice(0, lineEnd));
      const lineLength = buffer.slice(lineEnd, lineEnd + 2) === "\r\n" ? 2 : 1;
      buffer = buffer.slice(lineEnd + lineLength);
      if (frame) yield frame;
    }
    if (buffer.length > 2_000_000) throw new Error("Completion event exceeded the size limit.");
  }
  if (buffer) {
    const last = readLine(buffer.replace(/\r$/, ""));
    if (last) yield last;
  }
  const frame = readLine("");
  if (frame) yield frame;
}

module.exports = { readServerEvents };
