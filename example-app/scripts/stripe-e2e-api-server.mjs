import http from 'node:http';

const stripeSecret = process.env.STRIPE_SECRET_KEY;
const port = Number(process.env.E2E_API_PORT ?? '8787');
let cachedLocationId = process.env.STRIPE_TERMINAL_LOCATION_ID ?? '';

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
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

const resolveLocationId = async () => {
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
  try {
    if (!stripeSecret) {
      sendJson(res, 503, { error: 'STRIPE_SECRET_KEY is not configured' });
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && req.url === '/location-id') {
      const locationId = await resolveLocationId();
      sendJson(res, 200, { locationId });
      return;
    }

    if (req.method === 'POST' && req.url === '/connection-token') {
      const token = await stripePost('/terminal/connection_tokens', {});
      sendJson(res, 200, { secret: token.secret });
      return;
    }

    if (req.method === 'POST' && req.url === '/payment-intent') {
      const locationId = await resolveLocationId();
      const paymentIntent = await stripePost('/payment_intents', {
        amount: '100',
        currency: 'usd',
        'payment_method_types[]': 'card_present',
        capture_method: 'manual',
      });
      sendJson(res, 200, {
        clientSecret: paymentIntent.client_secret,
        id: paymentIntent.id,
        locationId,
      });
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, 500, { error: message });
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`stripe-e2e-api-server listening on ${port}`);
});