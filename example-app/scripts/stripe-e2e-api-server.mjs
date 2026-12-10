import http from 'node:http';

const stripeSecret = process.env.STRIPE_SECRET_KEY ?? '';
const port = Number(process.env.E2E_API_PORT ?? '8787');
let cachedLocationId = process.env.STRIPE_TERMINAL_LOCATION_ID ?? '';

const LOCAL_LOCATION_ID = 'tml_e2e_local_double_ci';
const LOCAL_CONNECTION_TOKEN = 'pst_test_e2e_local_double_not_from_stripe_api';
const LOCAL_PAYMENT_INTENT_SECRET = 'pi_e2e_local_double_secret_not_from_stripe_api';

const mode = stripeSecret ? 'stripe_api' : 'local_double';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...corsHeaders });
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
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      sendJson(res, 200, {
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
        sendJson(res, 200, { locationId, mode });
        return;
      }
      sendJson(res, 200, { locationId: LOCAL_LOCATION_ID, mode });
      return;
    }

    if (req.method === 'POST' && req.url === '/connection-token') {
      if (mode === 'stripe_api') {
        const token = await stripePost('/terminal/connection_tokens', {});
        sendJson(res, 200, { secret: token.secret, mode });
        return;
      }
      sendJson(res, 200, { secret: LOCAL_CONNECTION_TOKEN, mode });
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
        sendJson(res, 200, {
          clientSecret: paymentIntent.client_secret,
          id: paymentIntent.id,
          locationId,
          mode,
        });
        return;
      }
      sendJson(res, 200, {
        clientSecret: LOCAL_PAYMENT_INTENT_SECRET,
        id: 'pi_e2e_local_double',
        locationId: LOCAL_LOCATION_ID,
        mode,
      });
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, 500, { error: message });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`stripe-e2e-api-server listening on ${port} (mode=${mode})`);
});