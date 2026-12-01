// Linkcheck: crawls the site over a real static server, like linkchecker
// would, but with zero dependencies. Complements site.test.cjs, which checks
// file-system invariants — this one checks what a browser actually resolves.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const PORT = 8791;
const BASE = `http://127.0.0.1:${PORT}`;

// Pages to start from: both language roots. The crawl discovers the rest.
const seeds = ["/", "/en/"];

function startServer() {
  return new Promise((resolve, reject) => {
    const proc = spawn("python3", ["-m", "http.server", String(PORT)], {
      cwd: root,
      stdio: "ignore",
    });
    proc.on("error", reject);
    // Give the socket a moment; retry until it answers or the process dies.
    let attempts = 0;
    const giveUp = (message, cause) => {
      proc.kill(); // no orphaned server when startup fails
      reject(new Error(message, { cause }));
    };
    const probe = () => {
      const req = http.get(`${BASE}/`, (res) => {
        res.resume();
        resolve(proc);
      });
      req.on("error", (error) => {
        if (proc.exitCode !== null)
          return giveUp("server died", error);
        if (++attempts > 50)
          return giveUp("server never came up", error);
        setTimeout(probe, 100);
      });
    };
    probe();
  });
}

const REQ_TIMEOUT_MS = 10_000; // a hanging server must fail the test, not stall it

function get(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, { timeout: REQ_TIMEOUT_MS }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      })
      .on("timeout", function () {
        this.destroy(new Error(`timeout after ${REQ_TIMEOUT_MS} ms`));
      })
      .on("error", (error) =>
        reject(new Error(`${url}: ${error.message}`, { cause: error })),
      );
  });
}

function extractReferences(html, baseUrl) {
  const refs = [];
  for (const [, value] of html.matchAll(/\b(?:href|src)="([^"]*)"/g))
    refs.push(value);
  for (const [, value] of html.matchAll(
    /<meta[^>]+property="og:image"[^>]+content="([^"]*)"/g,
  ))
    refs.push(value);
  return refs
    .filter((ref) => ref !== "")
    .filter((ref) => !/^[a-z][a-z0-9+.-]*:/i.test(ref)) // mailto:, tel:, ...
    .map((ref) => {
      const [pathname, hash = ""] = ref.split("#");
      return {
        raw: ref,
        // "" resolves against the current page, so pure anchors land here too.
        url: new URL(pathname, baseUrl),
        hash,
      };
    });
}

test("every internal link and asset resolves over HTTP", async () => {
  const server = await startServer();
  try {
    const queue = seeds.map((seed) => ({ url: new URL(seed, BASE), hash: "" }));
    const seen = new Set();
    const failures = [];
    const pagesChecked = new Set();

    while (queue.length > 0) {
      const { url, hash } = queue.pop();
      if (seen.has(url.href)) continue;
      seen.add(url.href);

      const { status, body } = await get(url.href);
      if (status !== 200) {
        failures.push(`${url.href}: HTTP ${status}`);
        continue;
      }
      if (!/text\/html/.test(body) && !body.includes("<html")) {
        // Non-HTML assets (fonts, images, css, js) only need to exist.
        continue;
      }
      pagesChecked.add(url.href);

      // Anchors resolve on the page they point at, so they are checked here,
      // against the fetched target — not against the linking page.
      const ids = new Set(
        [...body.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]),
      );
      if (hash && !ids.has(hash))
        failures.push(`${url.href}: missing anchor #${hash}`);

      for (const { raw, url: target, hash: targetHash } of extractReferences(
        body,
        url,
      )) {
        // Stay inside this server: the crawl is a local invariant, not a
        // web-wide check.
        if (target.origin !== BASE) continue;
        if (target.href === url.href && targetHash) {
          // Same-page anchor: check directly, the seen-set would skip it.
          if (!ids.has(targetHash))
            failures.push(`${url.href}: ${raw} → missing anchor #${targetHash}`);
        } else {
          queue.push({ url: target, hash: targetHash });
        }
      }
    }

    assert.ok(
      pagesChecked.size >= 6,
      `expected the six DE/EN pages, crawled ${pagesChecked.size}`,
    );
    assert.deepEqual(failures, []);
  } finally {
    server.kill();
  }
});
