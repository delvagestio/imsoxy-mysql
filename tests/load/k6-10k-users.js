import http from 'k6/http';
import { check, group } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.IMS_BASE_URL || __ENV.BASE_URL || 'http://127.0.0.1:5099').replace(/\/+$/, '');
const AUTH_TOKEN = __ENV.IMS_AUTH_TOKEN || '';
const MODE = (__ENV.IMS_MODE || 'both').toLowerCase();
const JOURNEY_VUS = Number(__ENV.IMS_VUS || 300);
const JOURNEY_ITERATIONS = Number(__ENV.IMS_ITERATIONS || 10000);
const PEAK_START_RATE = Number(__ENV.IMS_PEAK_START_RATE || 200);
const PEAK_MID_RATE = Number(__ENV.IMS_PEAK_MID_RATE || 1000);
const PEAK_MAX_RATE = Number(__ENV.IMS_PEAK_MAX_RATE || 1500);

const endpointLatencyMs = new Trend('ims_endpoint_latency_ms', true);
const apiSuccessRate = new Rate('ims_api_success_rate');

function buildScenarios() {
  const scenarios = {};

  if (MODE === 'journeys' || MODE === 'both') {
    scenarios.users_10k_journeys = {
      executor: 'shared-iterations',
      vus: JOURNEY_VUS,
      iterations: JOURNEY_ITERATIONS,
      maxDuration: '5m',
      exec: 'runUserJourney',
    };
  }

  if (MODE === 'peak' || MODE === 'both') {
    scenarios.peak_10k_arrival_rate = {
      executor: 'ramping-arrival-rate',
      startTime: MODE === 'both' ? '1s' : '0s',
      startRate: PEAK_START_RATE,
      timeUnit: '1s',
      preAllocatedVUs: 300,
      maxVUs: 1000,
      stages: [
        { duration: '10s', target: PEAK_MID_RATE },
        { duration: '15s', target: PEAK_MAX_RATE },
        { duration: '10s', target: PEAK_MID_RATE },
        { duration: '5s', target: 0 },
      ],
      exec: 'runPeakBurst',
    };

    if (MODE === 'both') {
      // Jalankan burst puncak setelah fase 10k user selesai agar metrik masing-masing skenario terukur bersih
      scenarios.peak_10k_arrival_rate.startTime = __ENV.IMS_PEAK_START_TIME || '15s';
    }
  }

  return scenarios;
}

export const options = {
  scenarios: buildScenarios(),
  discardResponseBodies: true,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    http_req_failed: ['rate<0.001'],
    http_req_duration: ['p(95)<500', 'p(99)<1000'],
    checks: ['rate>0.999'],
    ims_api_success_rate: ['rate>0.999'],
  },
};

function requestHeaders(tag) {
  const headers = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip',
    'X-Load-Test-Endpoint': tag,
  };
  if (AUTH_TOKEN) {
    headers.Authorization = `Bearer ${AUTH_TOKEN}`;
  }
  return headers;
}

function getEndpoint(path, name) {
  const res = http.get(`${BASE_URL}${path}`, {
    headers: requestHeaders(name),
    tags: { endpoint: name },
    timeout: '15s',
  });
  endpointLatencyMs.add(res.timings.duration, { endpoint: name });
  const ok = check(res, {
    [`${name} status 200`]: (r) => r.status === 200,
  });
  apiSuccessRate.add(ok ? 1 : 0);
  return res;
}

export function runUserJourney() {
  const iter = __ITER;

  group('IMS 10K User Dashboard Read Journey', () => {
    getEndpoint('/health', 'health');
    getEndpoint('/api/meta', 'meta');
    getEndpoint('/api/gate', 'gate');
    getEndpoint('/api/unloading', 'unloading');
    getEndpoint('/api/schedules', 'schedules');
    getEndpoint('/api/po-templates', 'po_templates');
    getEndpoint('/api/notifications?limit=100', 'notifications');
    getEndpoint('/api/roles', 'roles');

    if (iter % 10 === 0) {
      getEndpoint('/api/master-sku?limit=100&offset=0', 'master_sku_page');
    }
    if (iter % 50 === 0) {
      getEndpoint('/api/master-sku', 'master_sku_full');
    }
  });
}

const PEAK_ENDPOINTS = [
  ['/health', 'health'],
  ['/api/meta', 'meta'],
  ['/api/gate', 'gate'],
  ['/api/unloading', 'unloading'],
  ['/api/schedules', 'schedules'],
  ['/api/po-templates', 'po_templates'],
  ['/api/notifications?limit=100', 'notifications'],
  ['/api/roles', 'roles'],
  ['/api/master-sku?limit=100&offset=0', 'master_sku_page'],
];

export function runPeakBurst() {
  const idx = (__ITER + __VU) % PEAK_ENDPOINTS.length;
  const [path, name] = PEAK_ENDPOINTS[idx];
  getEndpoint(path, name);
}
