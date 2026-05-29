# OpenRTB SSP Simulator

Standalone on-prem tool for generating synthetic OpenRTB app bid requests against your own bid server.

## What You Need

- Node.js 18 or newer.
- A bid endpoint you own or control, for example `http://localhost:8080/bid`.
- Optional CSV or JSON app list with bundles/packages.

No database, no Docker, and no external service are required for the basic CLI.

## Start

```bash
cd /Users/smartyads/ortb-ssp-simulator
npm run dry-run
```

That prints one generated OpenRTB bid request without sending traffic.

## Run Traffic

```bash
npm start -- \
  --endpoint http://localhost:8080/bid \
  --app-list examples/apps.sample.csv \
  --count 1000 \
  --qps 100 \
  --concurrency 50 \
  --timeout-ms 250 \
  --profile bigads-interstitial
```

## App List Format

CSV:

```csv
name,bundle,storeurl,cat,publisher,domain,ver,app_id,publisher_id,publisher_cat,weight
My App,com.company.myapp,https://play.google.com/store/apps/details?id=com.company.myapp,IAB9,My Publisher,mydomain.com,1.2.3,abc123,pub123,IAB9,5
```

Fields:

- `bundle`: required. Android package name or iOS app ID/bundle.
- `name`: app name.
- `storeurl`: Google Play or App Store URL.
- `cat`: IAB category. Multiple values can be separated with `|` or `;`.
- `publisher`: publisher name.
- `domain`: publisher or seller domain.
- `ver`: app version.
- `app_id`: value used for `app.id`.
- `publisher_id`: value used for `app.publisher.id`.
- `publisher_cat`: publisher categories. Multiple values can be separated with `|` or `;`.
- `weight`: higher means the app appears more often.

JSON is also supported:

```json
[
  {
    "name": "Weather Now",
    "bundle": "com.example.weather.now",
    "storeurl": "https://play.google.com/store/apps/details?id=com.example.weather.now",
    "cat": ["IAB15-10"],
    "publisher": "Example Utilities",
    "domain": "example-utilities.test",
    "weight": 3
  }
]
```

## Profiles

- `bigads-interstitial`: BigAds-style Android WebView interstitial banner request with `displaymanager: "BidAdsdk"`.
- `mixed-app`: banner, video, and native requests.
- `banner`: banner only.
- `video`: video only.
- `native`: native only.

## Synthetic RTB Activity

The simulator can count synthetic wins, impressions, and clicks after valid bid responses.

```bash
npm start -- \
  --endpoint http://localhost:8080/bid \
  --app-list examples/apps.sample.csv \
  --count 100000 \
  --qps 10000 \
  --concurrency 2000 \
  --profile bigads-interstitial \
  --win-rate 40 \
  --impression-rate 95 \
  --ctr-min 6 \
  --ctr-max 10
```

This records clicks locally at a randomized 6-10% CTR. It does not call real creative click or impression tracker URLs.

## Output

At the end it prints:

- sent and completed requests
- successful HTTP responses
- bid and no-bid counts
- JSON parse errors
- effective requests per second
- p50, p95, and p99 latency
- HTTP status breakdown

## Controlled Test Headers

The simulator always generates synthetic IPs in `device.ip`.

For controlled staging/on-prem testing only, you can also send those IPs in forwarding headers:

```bash
--forwarded-ip-headers
```

That adds `X-Forwarded-For` and `X-Real-IP`.
