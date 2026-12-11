#!/usr/bin/env bash
set -euo pipefail

image="${1:?Pass the locally built image tag}"
build_id="${2:?Pass the revision compiled into the image}"
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(cd -- "$script_dir/../../.." && pwd)"
run_dir="$(mktemp -d "${TMPDIR:-/tmp}/hermes3d-docker-smoke.XXXXXX")"
label="${run_dir##*/}"
network="$label"
studio_volume="$label-studio"
adapter_volume="$label-adapter"
studio="$label-studio"
adapter="$label-adapter"
fixture="$label-fixture"
receipt="$run_dir/adapter-receipt.json"
resource_label="org.hermes3d.smoke=$label"

cleanup() {
  local status=$?
  while IFS= read -r container; do
    if (( status != 0 )); then docker logs "$container" 2>&1 || true; fi
    docker rm -f "$container" >/dev/null 2>&1 || true
  done < <(docker ps -aq --filter "label=$resource_label")
  while IFS= read -r resource; do
    docker network rm "$resource" >/dev/null 2>&1 || true
  done < <(docker network ls -q --filter "label=$resource_label")
  while IFS= read -r resource; do
    docker volume rm "$resource" >/dev/null 2>&1 || true
  done < <(docker volume ls -q --filter "label=$resource_label")
  rm -rf -- "$run_dir"
}
trap cleanup EXIT

SMOKE_ADAPTER_TOKEN="$(node -p 'require("node:crypto").randomBytes(24).toString("base64url")')"
SMOKE_STUDIO_TOKEN="$(node -p 'require("node:crypto").randomBytes(24).toString("base64url")')"
export SMOKE_ADAPTER_TOKEN SMOKE_STUDIO_TOKEN

test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" = "$build_id"
test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.source"}}' "$image")" = "https://github.com/Timminater/Hermes3D"
docker network create --label "$resource_label" "$network" >/dev/null
docker volume create --label "$resource_label" "$studio_volume" >/dev/null
docker volume create --label "$resource_label" "$adapter_volume" >/dev/null

docker run -d --label "$resource_label" --name "$fixture" --network "$network" --network-alias fixture --read-only --user node \
  node:22.22.1-slim node -e '
  const http = require("node:http");
  let chatRequests = 0;
  http.createServer((req, res) => {
    if (req.url === "/count") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ chatRequests }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      chatRequests += 1;
      req.resume();
      req.on("end", () => {
        res.setHeader("Content-Type", "text/event-stream");
        const chunk = { choices: [{ finish_reason: "stop", delta: { content: "Local fixture response" } }] };
        res.end("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n");
      });
      return;
    }
    res.writeHead(404);
    res.end();
  }).listen(8642, "0.0.0.0");
' >/dev/null

docker exec "$fixture" node -e '
  const { setTimeout: sleep } = require("node:timers/promises");
  (async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try {
        const response = await fetch("http://127.0.0.1:8642/count", {
          signal: AbortSignal.timeout(1000),
        });
        if (response.ok) return;
      } catch {}
      await sleep(100);
    }
    throw new Error("OpenAI-compatible fixture never became ready.");
  })().catch((error) => { console.error(error); process.exitCode = 1; });
'

start_adapter() {
  docker run -d --label "$resource_label" --name "$adapter" --network "$network" --network-alias adapter \
    -p 127.0.0.1::18789 -v "$adapter_volume:/app/state" -e HERMES_ADAPTER_STATE_DIR=/app/state/standalone \
    -e HERMES_ADAPTER_HOST=0.0.0.0 -e HERMES_ADAPTER_TOKEN="$SMOKE_ADAPTER_TOKEN" \
    -e HERMES_API_URL=http://fixture:8642 "$image" node server/hermes-gateway-adapter.js >/dev/null || return
  for _ in {1..100}; do
    if docker logs "$adapter" 2>&1 | grep -Fq 'Listening on'; then
      printf 'ws://%s\n' "$(docker port "$adapter" 18789/tcp)"
      return
    fi
    sleep .1
  done
  docker logs "$adapter" >&2
  return 1
}

direct_adapter="$(start_adapter)"
if docker exec -e HERMES_ADAPTER_HOST=0.0.0.0 -e HERMES_ADAPTER_TOKEN= "$adapter" \
    node server/hermes-gateway-adapter.js > "$run_dir/adapter-refusal.log" 2>&1; then
  echo "Adapter accepted external bind without a token." >&2
  exit 1
fi
grep -F 'HERMES_ADAPTER_TOKEN is required' "$run_dir/adapter-refusal.log"
node "$script_dir/adapter-smoke.mjs" "$direct_adapter" unauthorized "$receipt"
node "$script_dir/adapter-smoke.mjs" "$direct_adapter" write "$receipt"
test "$(docker exec "$adapter" stat -c '%a' /app/state/standalone/hermes3d-adapter-state.json)" = "600"

docker run -d --label "$resource_label" --name "$studio" --network "$network" -p 127.0.0.1::3000 -v "$studio_volume:/app/state" \
  -e HOST=0.0.0.0 -e STUDIO_ACCESS_TOKEN="$SMOKE_STUDIO_TOKEN" \
  -e HERMES3D_GATEWAY_URL=ws://adapter:18789 -e HERMES3D_GATEWAY_TOKEN="$SMOKE_ADAPTER_TOKEN" \
  -e UPSTREAM_ALLOWLIST=adapter "$image" >/dev/null
origin="http://$(docker port "$studio" 3000/tcp)"
docker exec "$studio" node -e '
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  assert.equal(fs.existsSync(".git"), false);
  assert.equal(fs.existsSync("node_modules/typescript"), false);
  assert.equal(process.getuid(), 1000);
  console.log("Container Node version:", process.version);
  for (const dep of ["next", "@next/env", "ws", "selfsigned"]) assert.ok(require.resolve(dep));
'
docker exec "$studio" sh -c '! command -v git >/dev/null'
docker exec "$studio" cat /app/licenses/LICENSE | cmp "$repo_dir/LICENSE" -
echo "The MIT license in the runtime image matches the project license byte for byte."
echo "Production Node, OCI labels, runtime modules and startup without Git or TypeScript verified."
node "$script_dir/studio-smoke.mjs" "$origin" write "$build_id"
docker exec "$studio" test -f /app/state/hermes3d/settings.json

docker kill --signal KILL "$adapter" >/dev/null
docker rm "$adapter" >/dev/null
direct_adapter="$(start_adapter)"
node "$script_dir/adapter-smoke.mjs" "$direct_adapter" read "$receipt"
docker exec "$fixture" node -e '
  const assert = require("node:assert/strict");
  fetch("http://127.0.0.1:8642/count")
    .then((response) => response.json())
    .then((count) => {
      assert.deepEqual(count, { chatRequests: 1 });
      console.log("The OpenAI-compatible fixture received one chat request across the adapter replacement.");
    }).catch((error) => { console.error(error); process.exitCode = 1; });
'

docker restart "$studio" >/dev/null
origin="http://$(docker port "$studio" 3000/tcp)"
node "$script_dir/studio-smoke.mjs" "$origin" read "$build_id"
docker exec "$studio" test ! -d node_modules/typescript
docker logs "$studio"
docker logs "$adapter"
