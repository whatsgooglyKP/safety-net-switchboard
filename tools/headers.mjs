// Shared static-host headers for every Safety Net Switchboard site.
// CORS * stays on the public agent files the spec requires. Page CSP is written so
// Connect with Otari, OpenRouter, the browser runtime, HHS/USDA lookups and the
// action-bridge iframe still work. The SNAP bridge may call USDA retailer data on
// services1.arcgis.com. The action bridge must stay framable.

export const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";

/** CSP for the human-facing pages and their scripts. */
export const PAGE_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https: http://127.0.0.1:* http://localhost:*",
  "frame-src 'self' https: http://127.0.0.1:* http://localhost:*",
  "worker-src 'self'",
  "child-src 'self' https: http://127.0.0.1:* http://localhost:*",
].join("; ");

/** USDA FNS SNAP retailer host. Only the SNAP bridge needs this connect-src. */
export const USDA_RETAILER_ORIGIN = "https://services1.arcgis.com";

/** CSP for an action bridge, which other origins must be able to frame. */
export function bridgeCsp(connectOrigins = []) {
  const connect = ["'self'", ...connectOrigins].join(" ");
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors *",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    `connect-src ${connect}`,
    "worker-src 'self'",
  ].join("; ");
}

export const BRIDGE_CSP = bridgeCsp();
export const SNAP_BRIDGE_CSP = bridgeCsp([USDA_RETAILER_ORIGIN]);

export const BASELINE_HEADERS = [
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()"],
];

/**
 * Header rules for one site.
 * :param network: Network file stem, such as fl_snap_screener.
 * :param extraCors: Extra public JSON paths, such as /rules.json or /programs.json.
 */
export function headerRules(network, extraCors = [], bridgeConnect = []) {
  const corsPaths = [
    "/agent-manifest.json",
    `/${network}.network.json`,
    "/links.json",
    "/agent-mcp.json",
    ...extraCors,
    "/.well-known/nsdeploy.json",
    "/.well-known/nsdeploy-agent.json",
  ];
  const rules = [];
  for (const path of corsPaths) rules.push({ path, name: "Access-Control-Allow-Origin", value: "*" });
  for (const [name, value] of BASELINE_HEADERS) rules.push({ path: "/*", name, value });
  rules.push({ path: "/", name: "Content-Security-Policy", value: PAGE_CSP });
  rules.push({ path: "/index.html", name: "Content-Security-Policy", value: PAGE_CSP });
  rules.push({ path: "/bridge/*", name: "Content-Security-Policy", value: bridgeCsp(bridgeConnect) });
  rules.push({ path: "/runtime/sandbox-worker.js", name: "Content-Security-Policy", value: WORKER_CSP });
  return rules;
}

/** Netlify / Cloudflare Pages `_headers` file text. */
export function headersFile(network, extraCors = [], bridgeConnect = []) {
  const lines = [];
  let current = null;
  for (const rule of headerRules(network, extraCors, bridgeConnect)) {
    if (rule.path !== current) {
      current = rule.path;
      lines.push(current);
    }
    lines.push(`  ${rule.name}: ${rule.value}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Render Blueprint header entries. */
export function renderHeaderYaml(network, extraCors = [], indent = "      ", bridgeConnect = []) {
  return headerRules(network, extraCors, bridgeConnect)
    .map((rule) => `${indent}- path: ${rule.path}\n${indent}  name: ${rule.name}\n${indent}  value: ${JSON.stringify(rule.value)}`)
    .join("\n");
}
