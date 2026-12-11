import http from 'node:http';

const stripeSecret = process.env.STRIPE_SECRET_KEY ?? '';
const port = Number(process.env.E2E_API_PORT ?? '8787');
let cachedLocationId = process.env.STRIPE_TERMINAL_LOCATION_ID ?? '';

const LOCAL_LOCATION_ID = 'tml_e2e_local_double_ci';
const LOCAL_CONNECTION_TOKEN = 'pst_test_e2e_local_double_not_from_stripe_api';
const LOCAL_PAYMENT_INTENT_SECRET = 'pi_e2e_local_double_secret_not_from_stripe_api';

const mode = stripeSecret ? 'stripe_api' : 'local_double';

// The Capacitor Android WebView serves the proof app from https://localhost.
const allowedOrigins = new Set(
  (process.env.E2E_ALLOWED_ORIGINS ?? 'https://localhost')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);

// Requests without an Origin header come from non-browser clients such as the CI health check.
const isTrustedOrigin = (origin) => origin === undefined || allowedOrigins.has(origin);

const corsHeadersFor = (origin) =>
  origin === undefined
    ? {}
    : {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        Vary: 'Origin',
      };

const sendJsonFor = (res, status, body, origin) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...corsHeadersFor(origin) });
  res.end(JSON.stringify(body));
};

const stripePost = async (path, form) => {
  const params = new URLSearchParams(form);
  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeSecret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(text);
  }
  return JSON.parse(text);
};

const stripeGet = async (path) => {
  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    headers: { Authorization: `Bearer ${stripeSecret}` },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(text);
  }
  return JSON.parse(text);
};

const resolveLocationIdStripe = async () => {
  if (cachedLocationId) {
    return cachedLocationId;
  }
  const list = await stripeGet('/terminal/locations?limit=1');
  const location = list.data?.[0];
  if (!location?.id) {
    throw new Error('No Stripe Terminal location found for E2E.');
  }
  cachedLocationId = location.id;
  return cachedLocationId;
};

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!isTrustedOrigin(origin)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'untrusted_origin' }));
    return;
  }
  const sendJson = (status, body) => sendJsonFor(res, status, body, origin);
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeadersFor(origin));
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      sendJson(200, {
        ok: true,
        mode,
        stripeSecretConfigured: Boolean(stripeSecret),
        note:
          mode === 'local_double'
            ? 'Connection tokens and PaymentIntents are local doubles; Stripe Terminal still validates tokens server-side.'
            : 'Using Stripe test API for tokens and PaymentIntents.',
      });
      return;
    }

    if (req.method === 'GET' && req.url === '/location-id') {
      if (mode === 'stripe_api') {
        const locationId = await resolveLocationIdStripe();
        sendJson(200, { locationId, mode });
        return;
      }
      sendJson(200, { locationId: LOCAL_LOCATION_ID, mode });
      return;
    }

    if (req.method === 'POST' && req.url === '/connection-token') {
      if (mode === 'stripe_api') {
        const token = await stripePost('/terminal/connection_tokens', {});
        sendJson(200, { secret: token.secret, mode });
        return;
      }
      sendJson(200, { secret: LOCAL_CONNECTION_TOKEN, mode });
      return;
    }

    if (req.method === 'POST' && req.url === '/payment-intent') {
      if (mode === 'stripe_api') {
        const locationId = await resolveLocationIdStripe();
        const paymentIntent = await stripePost('/payment_intents', {
          amount: '100',
          currency: 'usd',
          'payment_method_types[]': 'card_present',
          capture_method: 'manual',
        });
        sendJson(200, {
          clientSecret: paymentIntent.client_secret,
          id: paymentIntent.id,
          locationId,
          mode,
        });
        return;
      }
      sendJson(200, {
        clientSecret: LOCAL_PAYMENT_INTENT_SECRET,
        id: 'pi_e2e_local_double',
        locationId: LOCAL_LOCATION_ID,
        mode,
      });
      return;
    }

    sendJson(404, { error: 'not_found' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(500, { error: message });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`stripe-e2e-api-server listening on ${port} (mode=${mode})`);
});