#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { performance } = require("perf_hooks");

const DEFAULT_APPS = [
  {
    name: "Solitaire.com - Classic Cards",
    bundle: "com.tripledot.solitaire",
    storeurl: "https://play.google.com/store/apps/details?id=com.tripledot.solitaire",
    cat: ["IAB9", "IAB9-30", "IAB9-7", "IAB1"],
    publisher: "Tripledot Studios",
    publisherId: "c74d97b01eae257e44aa9d5bade97baf32979",
    publisherCat: ["IAB9-30", "IAB9"],
    domain: "tripledotstudios.com",
    ver: "4.61.00",
    appId: "78bf32a6f712",
    weight: 5,
  },
];

const GEO_POOL = [
  { country: "RUS", region: "SVE", city: "Yekaterinburg", lat: 56.8577, lon: 60.6113, zip: "620014", mccmnc: "250-02", carrier: "PJSC MegaFon", language: "ru", gdpr: 0 },
  { country: "USA", region: "CA", city: "Los Angeles", lat: 34.05, lon: -118.24, metro: "803", zip: "90001" },
  { country: "USA", region: "NY", city: "New York", lat: 40.71, lon: -74.01, metro: "501", zip: "10001" },
  { country: "GBR", region: "ENG", city: "London", lat: 51.51, lon: -0.13, zip: "SW1A" },
  { country: "DEU", region: "BE", city: "Berlin", lat: 52.52, lon: 13.4, zip: "10115" },
  { country: "PRT", region: "11", city: "Lisbon", lat: 38.72, lon: -9.14, zip: "1000" },
  { country: "BRA", region: "SP", city: "Sao Paulo", lat: -23.55, lon: -46.63, zip: "01000" },
];

const DEVICE_POOL = [
  {
    make: "Samsung",
    model: "SM-S921B",
    os: "android",
    osv: "14",
    ua: "Mozilla/5.0 (Linux; Android 14; SM-S921B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.179 Mobile Safari/537.36",
    devicetype: 4,
    h: 915,
    w: 412,
    hwv: "Galaxy S24",
    chrome: "124.0.6367.179",
  },
  {
    make: "Honor",
    model: "JDY-L41",
    os: "android",
    osv: "14",
    ua: "Mozilla/5.0 (Linux; Android 14; JDY-LX1 Build/HONORJDY-L41; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/147.0.7727.111 Mobile Safari/537.36",
    devicetype: 4,
    h: 688,
    w: 320,
    hwv: "X6b",
    chrome: "147.0.7727.111",
  },
];

const BLOCKED_CATEGORIES = [
  "IAB8-18", "IAB23-2", "IAB25-2", "IAB11-3", "IAB23-7", "IAB26-3",
  "IAB11-4", "IAB23-3", "IAB7-39", "IAB5-2", "IAB19-3", "IAB11-5",
  "IAB23-1", "IAB7-44", "IAB11-2", "IAB23-8", "IAB26-2", "IAB23-4",
  "IAB25-5", "IAB17-18", "IAB23", "IAB25-1", "IAB23-9", "IAB9-9",
  "IAB23-10", "IAB25-4", "IAB11-1", "IAB8-5", "IAB12-3", "IAB26",
  "IAB23-6", "IAB23-5", "IAB26-1", "IAB25-3", "IAB7-42", "IAB26-4",
  "IAB7-28", "IAB14-1", "IAB25", "IAB25-6", "IAB25-7",
];

const SIZES = {
  banner: [
    [320, 50],
    [300, 250],
    [320, 100],
    [728, 90],
  ],
  video: [
    [320, 480],
    [640, 360],
  ],
  native: [[1200, 627]],
};

class Reservoir {
  constructor(size = 10000) {
    this.size = size;
    this.values = [];
    this.count = 0;
  }
  add(value) {
    this.count += 1;
    if (this.values.length < this.size) {
      this.values.push(value);
      return;
    }
    const j = Math.floor(Math.random() * this.count);
    if (j < this.size) this.values[j] = value;
  }
  snapshot() {
    if (!this.values.length) return { p50: 0, p95: 0, p99: 0 };
    const sorted = [...this.values].sort((a, b) => a - b);
    const at = (p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
    return { p50: at(50), p95: at(95), p99: at(99) };
  }
}

function parseArgs(argv) {
  const args = {
    method: "POST",
    count: 100,
    qps: 10,
    concurrency: 10,
    timeoutMs: 250,
    profile: "mixed-app",
    appList: null,
    dryRun: false,
    forwardedIpHeaders: false,
    supplyChain: false,
    winRate: 0,
    impressionRate: 100,
    ctrMin: 0,
    ctrMax: 0,
    connections: 1024,
    reportIntervalMs: 5000,
    fireNotices: false,
    noticeTimeoutMs: 500,
    statsFile: null,
    instanceId: process.env.INSTANCE_ID || "1",
  };

  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];

    if (["dry-run", "forwarded-ip-headers", "supply-chain", "fire-notices"].includes(key)) {
      args[toCamel(key)] = true;
      continue;
    }

    if (next === undefined || next.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    args[toCamel(key)] = next;
    i += 1;
  }

  args.count = Number(args.count);
  args.qps = Number(args.qps);
  args.concurrency = Number(args.concurrency);
  args.timeoutMs = Number(args.timeoutMs);
  args.winRate = Number(args.winRate);
  args.impressionRate = Number(args.impressionRate);
  args.ctrMin = Number(args.ctrMin);
  args.ctrMax = Number(args.ctrMax);
  args.connections = Number(args.connections);
  args.reportIntervalMs = Number(args.reportIntervalMs);
  args.noticeTimeoutMs = Number(args.noticeTimeoutMs);
  args.instanceId = String(args.instanceId);

  if (!args.endpoint && !args.dryRun) throw new Error("Provide --endpoint or use --dry-run.");
  if (!Number.isFinite(args.count) || args.count < 1) throw new Error("--count must be a positive number.");
  if (!Number.isFinite(args.qps) || args.qps < 1) throw new Error("--qps must be a positive number.");
  if (!Number.isFinite(args.concurrency) || args.concurrency < 1) throw new Error("--concurrency must be a positive number.");
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs < 1) throw new Error("--timeout-ms must be a positive number.");
  if (!isPercent(args.winRate)) throw new Error("--win-rate must be between 0 and 100.");
  if (!isPercent(args.impressionRate)) throw new Error("--impression-rate must be between 0 and 100.");
  if (!isPercent(args.ctrMin) || !isPercent(args.ctrMax) || args.ctrMin > args.ctrMax) throw new Error("--ctr-min and --ctr-max must be percentages, and min cannot exceed max.");
  if (!Number.isFinite(args.connections) || args.connections < 1) throw new Error("--connections must be a positive number.");
  if (!Number.isFinite(args.reportIntervalMs) || args.reportIntervalMs < 0) throw new Error("--report-interval-ms must be >= 0 (0 disables periodic stats).");
  if (!Number.isFinite(args.noticeTimeoutMs) || args.noticeTimeoutMs < 1) throw new Error("--notice-timeout-ms must be a positive number.");

  return args;
}

function isPercent(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

function toCamel(value) {
  return value.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function loadApps(filePath) {
  if (!filePath) return DEFAULT_APPS;
  const absolute = path.resolve(process.cwd(), filePath);
  const raw = fs.readFileSync(absolute, "utf8").trim();
  if (!raw) throw new Error(`App list is empty: ${absolute}`);

  if (absolute.endsWith(".json")) {
    const parsed = JSON.parse(raw);
    const rows = Array.isArray(parsed) ? parsed : parsed.apps;
    if (!Array.isArray(rows)) throw new Error("JSON app list must be an array or an object with an apps array.");
    return rows.map(normalizeApp);
  }

  return parseCsv(raw).map(normalizeApp);
}

function parseCsv(raw) {
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const headers = splitCsvLine(lines.shift()).map((h) => h.trim());
  return lines.map((line) => {
    const values = splitCsvLine(line);
    return Object.fromEntries(headers.map((header, index) => [header, values[index] || ""]));
  });
}

function splitCsvLine(line) {
  const values = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"' && line[i + 1] === '"') {
      current += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      values.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current);
  return values.map((v) => v.trim());
}

function normalizeApp(row) {
  const bundle = String(row.bundle || row.package || row.app_bundle || "").trim();
  if (!bundle) throw new Error("Every app row needs a bundle/package value.");
  const cat = splitList(row.cat || "IAB24");
  return {
    name: String(row.name || row.app_name || bundle).trim(),
    bundle,
    storeurl: String(row.storeurl || row.store_url || "").trim(),
    cat,
    publisher: String(row.publisher || row.publisher_name || "Synthetic Publisher").trim(),
    publisherId: String(row.publisher_id || row.publisherId || "").trim(),
    publisherCat: splitList(row.publisher_cat || row.publisherCat || ""),
    domain: String(row.domain || "").trim(),
    ver: String(row.ver || row.version || "").trim(),
    appId: String(row.app_id || row.appId || "").trim(),
    weight: Math.max(1, Number(row.weight || 1)),
  };
}

function splitList(value) {
  if (Array.isArray(value)) return value;
  return String(value || "").split(/[|;]/).map((item) => item.trim()).filter(Boolean);
}

function pickWeighted(items) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let cursor = Math.random() * total;
  for (const item of items) {
    cursor -= item.weight;
    if (cursor <= 0) return item;
  }
  return items[items.length - 1];
}

function pick(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function maybe(value, probability = 0.5) {
  return Math.random() < probability ? value : undefined;
}

function id(prefix = "") {
  return `${prefix}${crypto.randomUUID()}`;
}

function randomIp() {
  const ranges = [
    [23, 240],
    [44, 120],
    [68, 180],
    [73, 220],
    [80, 190],
    [102, 210],
    [172, 90],
    [186, 160],
  ];
  const [first, maxSecond] = pick(ranges);
  return [first, rand(1, maxSecond), rand(0, 255), rand(1, 254)].join(".");
}

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function buildImp(profile) {
  if (profile === "bigads-interstitial") {
    return {
      id: "1",
      banner: {
        format: [{ w: 320, h: 480 }],
        w: 320,
        h: 480,
        id: String(rand(1000, 9999)),
        topframe: 1,
        btype: [4],
        api: [5, 7],
        battr: [3, 8, 9, 10, 14, 17],
        pos: 0,
        mimes: ["text/html"],
      },
      bidfloor: Number((Math.random() * 2 + 0.8).toFixed(4)),
      secure: 1,
      instl: 1,
      tagid: crypto.randomUUID(),
      displaymanager: "BidAdsdk",
      displaymanagerver: "1.0.0",
      exp: 1200,
      bidfloorcur: "USD",
    };
  }

  const type = profile === "banner" || profile === "video" || profile === "native" ? profile : pick(["banner", "banner", "video", "native"]);
  const [w, h] = pick(SIZES[type]);
  const imp = {
    id: id("imp-"),
    bidfloor: Number((Math.random() * 2.5 + 0.05).toFixed(2)),
    bidfloorcur: "USD",
    secure: 1,
  };

  if (type === "banner") {
    imp.banner = {
      w,
      h,
      pos: pick([1, 3, 4, 5]),
      btype: [1, 3],
      battr: [1, 3, 5, 6, 8, 9],
      mimes: ["image/jpeg", "image/png", "image/gif"],
    };
  } else if (type === "video") {
    imp.video = {
      w,
      h,
      mimes: ["video/mp4", "video/webm"],
      minduration: 5,
      maxduration: pick([15, 30, 60]),
      protocols: [2, 3, 5, 6],
      startdelay: pick([0, -1, -2]),
      placement: pick([1, 2, 5]),
      linearity: 1,
      skip: pick([0, 1]),
      pos: pick([1, 3, 4, 5]),
    };
  } else {
    imp.native = {
      request: JSON.stringify({
        ver: "1.2",
        assets: [
          { id: 1, required: 1, title: { len: 90 } },
          { id: 2, required: 1, img: { type: 3, wmin: w, hmin: h } },
          { id: 3, required: 0, data: { type: 2, len: 140 } },
          { id: 4, required: 1, data: { type: 12, len: 15 } },
        ],
      }),
      ver: "1.2",
    };
  }

  return imp;
}

function buildRequest(apps, options) {
  const app = pickWeighted(apps);
  const device = pick(DEVICE_POOL);
  const geo = pick(GEO_POOL);
  const ip = randomIp();
  const ifa = crypto.randomUUID();
  const limitedAdTracking = Math.random() < 0.12;
  const gdpr = typeof geo.gdpr === "number" ? geo.gdpr : ["GBR", "DEU", "PRT"].includes(geo.country) ? 1 : 0;
  const sourceExt = options.supplyChain
    ? {
        schain: {
          ver: "1.0",
          complete: 1,
          nodes: [
            {
              asi: app.domain || "synthetic-ssp.test",
              sid: crypto.createHash("sha1").update(app.bundle).digest("hex").slice(0, 12),
              hp: 1,
            },
          ],
        },
      }
    : undefined;

  return {
    id: crypto.randomBytes(10).toString("hex"),
    tmax: options.timeoutMs,
    cur: ["USD"],
    app: {
      bundle: app.bundle,
      cat: app.cat,
      publisher: {
        id: app.publisherId || crypto.createHash("sha1").update(app.publisher).digest("hex"),
        cat: app.publisherCat.length ? app.publisherCat : app.cat.slice(0, 2),
      },
      domain: app.domain || undefined,
      name: app.name,
      storeurl: app.storeurl || undefined,
      ver: app.ver || `${rand(1, 9)}.${rand(0, 80)}.${rand(0, 99)}`,
      id: app.appId || crypto.createHash("sha1").update(app.bundle).digest("hex").slice(0, 12),
    },
    device: {
      geo: { ...geo, type: pick([1, 2]), accuracy: rand(10, 5000) },
      devicetype: device.devicetype,
      os: device.os,
      osv: device.osv,
      model: device.model,
      make: device.make,
      ua: device.ua,
      mccmnc: geo.mccmnc || maybe(pick(["310-260", "234-15", "262-02", "724-05"]), 0.5),
      hwv: device.hwv || undefined,
      ifa: limitedAdTracking ? undefined : ifa,
      carrier: geo.carrier || maybe(pick(["Verizon", "T-Mobile", "Vodafone", "Telefonica", "Claro"]), 0.45),
      connectiontype: pick([2, 3, 4, 5, 6]),
      dnt: 0,
      lmt: limitedAdTracking ? 1 : 0,
      h: device.h,
      w: device.w,
      js: 1,
      language: geo.language || pick(["en", "en-US", "pt", "de", "es", "ru"]),
      ip,
      ext: {
        atts: 0,
        ifv: "",
        ifa_type: device.os === "android" ? "aaid" : "idfa",
        sua: {
          mobile: 1,
          model: device.model,
          source: 3,
          browsers: [
            {
              brand: "Chrome WebView",
              version: [device.chrome || "124.0.6367.179"],
            },
          ],
          platform: {
            brand: device.os === "android" ? "Android" : device.os,
            version: [device.osv],
          },
        },
      },
    },
    user: {
      id: ifa,
    },
    regs: {
      gdpr,
      coppa: 0,
      ext: {
        gdpr,
      },
    },
    bcat: BLOCKED_CATEGORIES,
    imp: [buildImp(options.profile)],
    at: 2,
    source: {
      fd: 0,
      tid: id("tid-"),
      ext: sourceExt,
    },
    ext: {
      simulator: {
        name: "on-prem-ortb-ssp-simulator",
        exchange: "BigAds",
        synthetic: true,
      },
    },
  };
}

function postBidRequest(target, payload, options) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload);
    const headers = {
      "content-type": "application/json",
      accept: "application/json",
      "x-openrtb-version": "2.6",
      "user-agent": payload.device.ua,
      "content-length": Buffer.byteLength(body),
    };
    if (options.forwardedIpHeaders) {
      headers["x-forwarded-for"] = payload.device.ip;
      headers["x-real-ip"] = payload.device.ip;
    }

    const started = performance.now();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = target.lib.request(
      {
        method: options.method,
        hostname: target.hostname,
        port: target.port,
        path: target.path,
        headers,
        agent: target.agent,
        timeout: options.timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          finish(classifyResponse(res.statusCode, text, performance.now() - started));
        });
        res.on("error", () => {
          finish({ ok: false, status: "network_error", latency: performance.now() - started, bid: false, parseError: false });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });
    req.on("error", (err) => {
      const status = err && err.message === "timeout" ? "timeout" : "network_error";
      finish({ ok: false, status, latency: performance.now() - started, bid: false, parseError: false });
    });
    req.end(body);
  });
}

function buildTarget(endpoint, connections) {
  const url = new URL(endpoint);
  const isHttps = url.protocol === "https:";
  const lib = isHttps ? https : http;
  const agentOpts = {
    keepAlive: true,
    keepAliveMsecs: 30_000,
    maxSockets: connections,
    maxFreeSockets: Math.max(64, Math.floor(connections / 4)),
    scheduling: "lifo",
  };
  const noticeOpts = {
    keepAlive: true,
    keepAliveMsecs: 30_000,
    maxSockets: Math.max(128, Math.floor(connections / 2)),
    maxFreeSockets: 64,
    scheduling: "lifo",
  };
  return {
    lib,
    agent: new (isHttps ? https.Agent : http.Agent)(agentOpts),
    noticeAgents: {
      http: new http.Agent(noticeOpts),
      https: new https.Agent(noticeOpts),
    },
    hostname: url.hostname,
    port: url.port || (isHttps ? 443 : 80),
    path: (url.pathname || "/") + (url.search || ""),
  };
}

function fireNotice(rawUrl, price, currency, noticeAgents, timeoutMs) {
  return new Promise((resolve) => {
    const expanded = rawUrl
      .replace(/\$\{AUCTION_PRICE\}/g, String(price))
      .replace(/\$\{AUCTION_CURRENCY\}/g, currency)
      .replace(/\$\{AUCTION_ID\}/g, "")
      .replace(/\$\{AUCTION_BID_ID\}/g, "")
      .replace(/\$\{AUCTION_IMP_ID\}/g, "");
    let url;
    try {
      url = new URL(expanded);
    } catch {
      resolve(false);
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      resolve(false);
      return;
    }
    const isHttps = url.protocol === "https:";
    const lib = isHttps ? https : http;
    const agent = isHttps ? noticeAgents.https : noticeAgents.http;
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const req = lib.request(
      {
        method: "GET",
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: (url.pathname || "/") + (url.search || ""),
        agent,
        timeout: timeoutMs,
      },
      (res) => {
        res.on("data", () => {});
        res.on("end", () => finish(res.statusCode >= 200 && res.statusCode < 400));
        res.on("error", () => finish(false));
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => finish(false));
    req.end();
  });
}

function classifyResponse(status, text, latency) {
  let parsed = null;
  let parseError = false;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parseError = true;
    }
  }
  let bid = false;
  let nurl = null;
  let burl = null;
  let price = 0;
  let currency = "USD";
  if (parsed && Array.isArray(parsed.seatbid)) {
    if (typeof parsed.cur === "string") currency = parsed.cur;
    for (const seat of parsed.seatbid) {
      if (!Array.isArray(seat.bid)) continue;
      for (const b of seat.bid) {
        bid = true;
        const p = Number(b.price) || 0;
        if (p >= price) {
          price = p;
          nurl = typeof b.nurl === "string" ? b.nurl : null;
          burl = typeof b.burl === "string" ? b.burl : null;
        }
      }
    }
  }
  return { ok: status >= 200 && status < 300, status, latency, bid, parseError, nurl, burl, price, currency };
}

function createStats() {
  return {
    sent: 0,
    completed: 0,
    ok: 0,
    bid: 0,
    noBid: 0,
    parseError: 0,
    win: 0,
    impression: 0,
    click: 0,
    nurlSent: 0,
    nurlOk: 0,
    nurlFail: 0,
    burlSent: 0,
    burlOk: 0,
    burlFail: 0,
    priceSum: 0,
    priceMax: 0,
    priceCount: 0,
    status: new Map(),
    latencies: new Reservoir(10000),
  };
}

function record(stats, result, options, target) {
  stats.completed += 1;
  if (result.ok) stats.ok += 1;
  if (result.bid) stats.bid += 1;
  else stats.noBid += 1;
  if (result.parseError) stats.parseError += 1;
  const activity = simulateActivity(result, options);
  if (activity.win) {
    stats.win += 1;
    if (result.price > 0) {
      stats.priceSum += result.price;
      stats.priceCount += 1;
      if (result.price > stats.priceMax) stats.priceMax = result.price;
    }
    if (options.fireNotices && result.nurl) {
      stats.nurlSent += 1;
      fireNotice(result.nurl, result.price, result.currency, target.noticeAgents, options.noticeTimeoutMs).then(
        (ok) => {
          if (ok) stats.nurlOk += 1;
          else stats.nurlFail += 1;
        }
      );
    }
  }
  if (activity.impression) {
    stats.impression += 1;
    if (options.fireNotices && result.burl) {
      stats.burlSent += 1;
      fireNotice(result.burl, result.price, result.currency, target.noticeAgents, options.noticeTimeoutMs).then(
        (ok) => {
          if (ok) stats.burlOk += 1;
          else stats.burlFail += 1;
        }
      );
    }
  }
  if (activity.click) stats.click += 1;
  stats.status.set(result.status, (stats.status.get(result.status) || 0) + 1);
  stats.latencies.add(result.latency);
}

function simulateActivity(result, options) {
  const win = result.bid && Math.random() * 100 < options.winRate;
  const impression = win && Math.random() * 100 < options.impressionRate;
  const ctr = options.ctrMin + Math.random() * (options.ctrMax - options.ctrMin);
  const click = impression && Math.random() * 100 < ctr;
  return { win, impression, click };
}

function printStats(stats, elapsedMs) {
  const statuses = [...stats.status.entries()]
    .sort(([a], [b]) => String(a).localeCompare(String(b)))
    .map(([status, count]) => `${status}:${count}`)
    .join(" ");
  const { p50, p95, p99 } = stats.latencies.snapshot();
  const avgPrice = stats.priceCount ? stats.priceSum / stats.priceCount : 0;
  console.log(
    [
      `sent=${stats.sent}`,
      `completed=${stats.completed}`,
      `ok=${stats.ok}`,
      `bid=${stats.bid}`,
      `no_bid=${stats.noBid}`,
      `wins=${stats.win}`,
      `impressions=${stats.impression}`,
      `clicks=${stats.click}`,
      `nurl_ok=${stats.nurlOk}/${stats.nurlSent}`,
      `burl_ok=${stats.burlOk}/${stats.burlSent}`,
      `revenue=$${stats.priceSum.toFixed(2)}`,
      `avg_price=$${avgPrice.toFixed(4)}`,
      `max_price=$${stats.priceMax.toFixed(4)}`,
      `parse_errors=${stats.parseError}`,
      `rps=${(stats.completed / Math.max(1, elapsedMs / 1000)).toFixed(2)}`,
      `p50=${p50.toFixed(1)}ms`,
      `p95=${p95.toFixed(1)}ms`,
      `p99=${p99.toFixed(1)}ms`,
      `statuses=[${statuses}]`,
    ].join(" ")
  );
}

function printSnapshot(stats, elapsedMs, window, options, statsStream) {
  const now = performance.now();
  const windowMs = Math.max(1, now - window.lastTime);
  const windowCompleted = stats.completed - window.lastCompleted;
  const windowRps = windowCompleted / (windowMs / 1000);
  const { p50, p95, p99 } = stats.latencies.snapshot();
  const avgPrice = stats.priceCount ? stats.priceSum / stats.priceCount : 0;
  const ts = new Date().toISOString();

  console.log(
    [
      `[${ts}]`,
      `inst=${options.instanceId}`,
      `rps=${windowRps.toFixed(0)}`,
      `done=${stats.completed}`,
      `bid=${stats.bid}`,
      `nobid=${stats.noBid}`,
      `win=${stats.win}`,
      `imp=${stats.impression}`,
      `click=${stats.click}`,
      `nurl_ok=${stats.nurlOk}/${stats.nurlSent}`,
      `burl_ok=${stats.burlOk}/${stats.burlSent}`,
      `avg_price=$${avgPrice.toFixed(3)}`,
      `p50=${p50.toFixed(0)}ms`,
      `p95=${p95.toFixed(0)}ms`,
      `p99=${p99.toFixed(0)}ms`,
      `elapsed=${(elapsedMs / 1000).toFixed(0)}s`,
    ].join(" ")
  );

  if (statsStream) {
    const line = JSON.stringify({
      ts,
      instance: options.instanceId,
      window_ms: Math.round(windowMs),
      elapsed_s: Math.round(elapsedMs / 1000),
      rps: Number(windowRps.toFixed(2)),
      sent: stats.sent,
      done: stats.completed,
      ok: stats.ok,
      bid: stats.bid,
      no_bid: stats.noBid,
      win: stats.win,
      impression: stats.impression,
      click: stats.click,
      nurl_sent: stats.nurlSent,
      nurl_ok: stats.nurlOk,
      nurl_fail: stats.nurlFail,
      burl_sent: stats.burlSent,
      burl_ok: stats.burlOk,
      burl_fail: stats.burlFail,
      parse_err: stats.parseError,
      price_sum: Number(stats.priceSum.toFixed(4)),
      price_max: Number(stats.priceMax.toFixed(4)),
      price_count: stats.priceCount,
      avg_price: Number(avgPrice.toFixed(4)),
      p50_ms: Number(p50.toFixed(2)),
      p95_ms: Number(p95.toFixed(2)),
      p99_ms: Number(p99.toFixed(2)),
    });
    statsStream.write(line + "\n");
  }

  window.lastTime = now;
  window.lastCompleted = stats.completed;
}

async function run(options) {
  const apps = loadApps(options.appList);
  const stats = createStats();
  const started = performance.now();
  let nextToSend = 0;
  let active = 0;

  if (options.dryRun) {
    console.log(JSON.stringify(buildRequest(apps, options), null, 2));
    return;
  }

  const target = buildTarget(options.endpoint, options.connections);
  const statsStream = options.statsFile ? fs.createWriteStream(options.statsFile, { flags: "a" }) : null;

  await new Promise((resolve) => {
    const tickMs = 10;
    const perTick = Math.max(1, Math.ceil((options.qps * tickMs) / 1000));
    const window = { lastTime: started, lastCompleted: 0 };
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(timer);
      if (reportTimer) clearInterval(reportTimer);
      resolve();
    };
    const timer = setInterval(() => {
      let budget = perTick;
      while (budget > 0 && active < options.concurrency && nextToSend < options.count) {
        nextToSend += 1;
        active += 1;
        stats.sent += 1;
        budget -= 1;
        const payload = buildRequest(apps, options);
        postBidRequest(target, payload, options)
          .then((result) => record(stats, result, options, target))
          .finally(() => {
            active -= 1;
            if (stats.completed >= options.count) finish();
          });
      }
      if (nextToSend >= options.count && active === 0) finish();
    }, tickMs);
    const reportTimer =
      options.reportIntervalMs > 0
        ? setInterval(() => printSnapshot(stats, performance.now() - started, window, options, statsStream), options.reportIntervalMs)
        : null;
  });

  printStats(stats, performance.now() - started);
  if (statsStream) statsStream.end();
}

function printHelp() {
  console.log(`OpenRTB SSP simulator

Required:
  --endpoint <url>              Bid endpoint to test, unless --dry-run is used

Common options:
  --app-list <path>             CSV or JSON app/bundle list
  --count <number>              Total requests, default 100
  --qps <number>                Target requests per second, default 10
  --concurrency <number>        Max in-flight requests, default 10
  --timeout-ms <number>         Request timeout and OpenRTB tmax, default 250
  --profile <bigads-interstitial|mixed-app|banner|video|native>
  --supply-chain                Include a synthetic source.ext.schain object
  --win-rate <0-100>            Percent of valid bids counted as synthetic wins, default 0
  --impression-rate <0-100>     Percent of wins counted as synthetic impressions, default 100
  --ctr-min <0-100>             Minimum synthetic click-through rate, default 0
  --ctr-max <0-100>             Maximum synthetic click-through rate, default 0
  --connections <number>        Max keep-alive sockets per origin, default 1024
  --report-interval-ms <number> Print periodic stats every N ms, default 5000 (0 disables)
  --fire-notices                Fire nurl on synthetic win and burl on synthetic impression
  --notice-timeout-ms <number>  Timeout for nurl/burl HTTP GETs, default 500
  --stats-file <path>           Append one JSON-line stats snapshot per report interval
  --instance-id <id>            Instance label included in snapshot output, default "1" or $INSTANCE_ID
  --dry-run                     Print one generated request and exit

Controlled test-only option:
  --forwarded-ip-headers        Also send X-Forwarded-For and X-Real-IP from the synthetic device.ip
`);
}

if (require.main === module) {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printHelp();
    process.exit(0);
  }

  run(parseArgs(process.argv)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
