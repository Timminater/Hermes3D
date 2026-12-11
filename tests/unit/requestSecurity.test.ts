// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { allowHttpOrigin } from "../../server/request-security";

const STUDIO_HOST = "studio.example.test:3000";
const makeRequest = (method: string, headers: Record<string, string> = {}) => ({
  method,
  headers: { host: STUDIO_HOST, ...headers },
});
const makeResponse = () => ({ statusCode: 200, setHeader: vi.fn(), end: vi.fn() });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Studio HTTP request origins", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE"])("rejects a mismatched origin on %s", (method) => {
    const request = makeRequest(method, { origin: "http://outside.example.test:3000" });
    const response = makeResponse();
    expect(allowHttpOrigin(request, response)).toBe(false);
    expect(response.statusCode).toBe(403);
    expect(response.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(response.end).toHaveBeenCalledOnce();
  });

  it.each(["", "null", "http://studio.example.test:3001"])("rejects a nonmatching Origin value %j", (origin) => {
    expect(allowHttpOrigin(makeRequest("POST", { origin }), makeResponse())).toBe(false);
  });

  it.each(["GET", "HEAD", "OPTIONS"])("lets read-only %s continue to the usual handler", (method) => {
    const response = makeResponse();
    expect(allowHttpOrigin(makeRequest(method, { origin: "http://outside.example.test" }), response)).toBe(true);
    expect(response.end).not.toHaveBeenCalled();
  });

  it("allows same-origin mutations and clients without an Origin header", () => {
    for (const request of [makeRequest("PUT", { origin: `http://${STUDIO_HOST}` }), makeRequest("PUT")]) {
      const response = makeResponse();
      expect(allowHttpOrigin(request, response)).toBe(true);
      expect(response.end).not.toHaveBeenCalled();
    }
  });

  it("accepts TLS origins on an encrypted socket", () => {
    const request = { ...makeRequest("POST", { origin: `https://${STUDIO_HOST}` }), socket: { encrypted: true } };
    expect(allowHttpOrigin(request, makeResponse())).toBe(true);
  });

  it("uses the preserved public Host and HTTPS from an explicitly trusted proxy", () => {
    const request = makeRequest("POST", {
      origin: "https://studio.example.test",
      host: "studio.example.test",
      "x-forwarded-proto": "https",
    });
    vi.stubEnv("TRUSTED_PROXY", "");
    expect(allowHttpOrigin(request, makeResponse())).toBe(false);
    vi.stubEnv("TRUSTED_PROXY", "1");
    expect(allowHttpOrigin(request, makeResponse())).toBe(true);
    expect(allowHttpOrigin({
      ...request,
      headers: { ...request.headers, origin: "https://outside.example.test", "x-forwarded-host": "outside.example.test" },
    }, makeResponse())).toBe(false);
  });
});
