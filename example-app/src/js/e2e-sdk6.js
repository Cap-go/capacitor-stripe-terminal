import { Capacitor } from '@capacitor/core';
import {
  StripeTerminal,
  TerminalConnectTypes,
  TerminalEventsEnum,
} from '@capgo/capacitor-stripe-terminal';

const apiBase =
  import.meta.env.VITE_E2E_API_BASE ?? 'http://10.0.2.2:8787';

const pathInit = document.getElementById('e2e-path-init');
const pathTapToPay = document.getElementById('e2e-path-tap-to-pay');
const pathBluetooth = document.getElementById('e2e-path-bluetooth');
const pathUsb = document.getElementById('e2e-path-usb');
const pathCollect = document.getElementById('e2e-path-collect');
const pathUx = document.getElementById('e2e-path-tap-to-pay-ux');
const e2eLog = document.getElementById('e2e-log');
const e2eError = document.getElementById('e2e-error');
const e2eRunnerReady = document.getElementById('e2e-runner-ready');

const appendLog = (line) => {
  if (!e2eLog) return;
  e2eLog.textContent = `${e2eLog.textContent}\n${line}`.trim();
};

const compactDetail = (message) =>
  String(message).replace(/\s+/g, ' ').trim().slice(0, 120);

class E2eConnectError extends Error {
  constructor(message, { discoveredReader = null, phase = 'connect' } = {}) {
    super(message);
    this.name = 'E2eConnectError';
    this.discoveredReader = discoveredReader;
    this.phase = phase;
  }
}

const CONNECT_TIMEOUT_MS = 90_000;

const withTimeout = (promise, timeoutMs, label) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

const formatConnectFailureDetail = (discoveredReader, connectMessage) => {
  const discovered = discoveredReader
    ? `discovered:${compactDetail(discoveredReader)}`
    : 'discovered:no';
  return `${discovered} connect:${compactDetail(connectMessage)}`;
};

const setPathOutcome = (element, slug, result, detail = '') => {
  if (!element) return;
  const suffix = detail ? ` detail:${compactDetail(detail)}` : '';
  element.textContent = `e2e-path-${slug} result:${result}${suffix}`;
};

const showE2eError = (message) => {
  if (!e2eError) return;
  e2eError.hidden = false;
  e2eError.textContent = `e2e-error result:visible message:${compactDetail(message)}`;
};

const hideE2eError = () => {
  if (!e2eError) return;
  e2eError.hidden = true;
  e2eError.textContent = 'e2e-error result:hidden';
};

const fetchJson = async (path, init) => {
  const response = await fetch(`${apiBase}${path}`, init);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error ?? response.statusText);
  }
  return body;
};

let backendMode = 'unknown';

const classifyConnectError = (message, connectType) => {
  const text = String(message);
  if (backendMode === 'local_double' && /Invalid API Key provided/i.test(text)) {
    // Stripe rejects the local double connection token. A configured key failing this way stays sdk_error.
    return 'blocked_no_stripe_secret';
  }
  if (
    connectType === TerminalConnectTypes.TapToPay &&
    !/no readers discovered/i.test(text) &&
    /NFC|TAP_TO_PAY|Tap to Pay|not supported on this device|emulator|ENHANCED_RELAY|GMS/i.test(
      text,
    )
  ) {
    return 'emulator_unsupported';
  }
  if (
    /connection token|ConnectionToken|connection_tokens|pst_test_e2e_local|secret|invalid.*token|No such token|401|403|authentication/i.test(
      text,
    )
  ) {
    return 'blocked_no_stripe_secret';
  }
  return 'sdk_error';
};

const safeCancelDiscovery = async () => {
  try {
    await StripeTerminal.cancelDiscoverReaders();
  } catch {
    // Discovery may not be running.
  }
};

const safeDisconnect = async () => {
  try {
    await StripeTerminal.disconnectReader();
  } catch {
    // Reader may not be connected.
  }
};

let tokenListenerRegistered = false;
let terminalInitialized = false;
let proofRunActive = false;

const registerTokenListener = async () => {
  if (tokenListenerRegistered) {
    return;
  }
  await StripeTerminal.addListener(
    TerminalEventsEnum.RequestedConnectionToken,
    async () => {
      try {
        const { secret } = await fetchJson('/connection-token', { method: 'POST' });
        await StripeTerminal.setConnectionToken({ token: secret });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        appendLog(`connection-token: failed (${message})`);
        try {
          await StripeTerminal.setConnectionToken({ token: '' });
        } catch {
          // Empty token settles the pending SDK callback as a failure.
        }
      }
    },
  );
  tokenListenerRegistered = true;
};

const runInitPath = async () => {
  setPathOutcome(pathInit, 'init', 'running');
  await registerTokenListener();
  if (!terminalInitialized) {
    await StripeTerminal.initialize({ isTest: true, tokenProviderEndpoint: '' });
    terminalInitialized = true;
  }
  const exampleInitializeButton = document.getElementById('initializeButton');
  if (exampleInitializeButton) {
    // The proof owns the token provider for this session; a second initializer would change its endpoint.
    exampleInitializeButton.disabled = true;
    exampleInitializeButton.title = 'Disabled: the SDK 6 proof initialized Terminal for this session.';
  }
  setPathOutcome(pathInit, 'init', 'success', 'Terminal.init with LocaleConfig');
  appendLog('init: Terminal.initialize resolved');
};

const runTapToPayUxPath = async () => {
  setPathOutcome(pathUx, 'tap-to-pay-ux', 'running');
  await StripeTerminal.setTapToPayUxConfiguration({
    colors: { primary: '#635bff', success: '#30d158', error: '#ff453a' },
    darkMode: 'SYSTEM',
  });
  setPathOutcome(
    pathUx,
    'tap-to-pay-ux',
    'success',
    'JS colors and darkMode mapped to SDK 6 theme APIs',
  );
  appendLog('tap-to-pay-ux: setTapToPayUxConfiguration resolved');
};

const connectDiscoveredReader = async (typeLabel, locationId) => {
  const connected = await StripeTerminal.getConnectedReader();
  if (connected.reader) {
    // Each path must connect its own reader; a leftover connection would hide a failed cleanup.
    const leftover = connected.reader.serialNumber ?? connected.reader.id ?? 'unknown';
    throw new E2eConnectError(`reader still connected before ${typeLabel} connect: ${leftover}`, {
      phase: 'cleanup',
    });
  }

  const discovery = await StripeTerminal.discoverReaders({
    type: typeLabel,
    locationId,
  });

  const readers = discovery.readers ?? [];
  if (!readers.length) {
    throw new E2eConnectError(`no readers discovered for ${typeLabel}`, {
      phase: 'discovery',
    });
  }

  const discoveredReader =
    readers[0].serialNumber ?? readers[0].id ?? 'simulated-reader';

  try {
    await withTimeout(
      StripeTerminal.connectReader({
        reader: readers[0],
        locationId,
        autoReconnectOnUnexpectedDisconnect: false,
      }),
      CONNECT_TIMEOUT_MS,
      'connectReader',
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new E2eConnectError(message, { discoveredReader, phase: 'connect' });
  }

  return readers[0];
};

const runTapToPayPath = async (locationId) => {
  setPathOutcome(pathTapToPay, 'tap-to-pay', 'running');
  await safeCancelDiscovery();
  await safeDisconnect();

  try {
    await connectDiscoveredReader(TerminalConnectTypes.TapToPay, locationId);
    setPathOutcome(pathTapToPay, 'tap-to-pay', 'success', 'simulated Tap to Pay connect');
    appendLog('tap-to-pay: connectReader resolved');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const result = classifyConnectError(message, TerminalConnectTypes.TapToPay);
    setPathOutcome(pathTapToPay, 'tap-to-pay', result, message);
    appendLog(`tap-to-pay: ${result} (${message})`);
  } finally {
    await safeDisconnect();
  }
};

const runBluetoothPath = async (locationId) => {
  setPathOutcome(pathBluetooth, 'bluetooth', 'running');
  await safeCancelDiscovery();
  await safeDisconnect();

  try {
    await StripeTerminal.setSimulatorConfiguration({
      simulatedCard: 'VISA',
      update: 'UPDATE_AVAILABLE',
    });

    await connectDiscoveredReader(TerminalConnectTypes.Bluetooth, locationId);
    setPathOutcome(pathBluetooth, 'bluetooth', 'success', 'simulated Bluetooth reader');
    appendLog('bluetooth: connectReader resolved');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const discoveredReader =
      error instanceof E2eConnectError ? error.discoveredReader : null;
    const result = classifyConnectError(message, TerminalConnectTypes.Bluetooth);
    const detail =
      error instanceof E2eConnectError && error.phase === 'connect' && discoveredReader
        ? formatConnectFailureDetail(discoveredReader, message)
        : message;
    setPathOutcome(pathBluetooth, 'bluetooth', result, detail);
    appendLog(`bluetooth: ${result} (${detail})`);
  } finally {
    await safeDisconnect();
  }
};

const runUsbPath = async (locationId) => {
  setPathOutcome(pathUsb, 'usb', 'running');
  await safeCancelDiscovery();
  await safeDisconnect();

  try {
    await StripeTerminal.setSimulatorConfiguration({
      simulatedCard: 'VISA',
      update: 'UPDATE_AVAILABLE',
    });

    await connectDiscoveredReader(TerminalConnectTypes.Usb, locationId);
    setPathOutcome(pathUsb, 'usb', 'success', 'simulated USB reader');
    appendLog('usb: connectReader resolved');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const discoveredReader =
      error instanceof E2eConnectError ? error.discoveredReader : null;
    const result = classifyConnectError(message, TerminalConnectTypes.Usb);
    const detail =
      error instanceof E2eConnectError && error.phase === 'connect' && discoveredReader
        ? formatConnectFailureDetail(discoveredReader, message)
        : message;
    setPathOutcome(pathUsb, 'usb', result, detail);
    appendLog(`usb: ${result} (${detail})`);
  } finally {
    await safeDisconnect();
  }
};

const runCollectPath = async (locationId) => {
  setPathOutcome(pathCollect, 'collect', 'running');
  await safeCancelDiscovery();
  await safeDisconnect();

  try {
    await StripeTerminal.setSimulatorConfiguration({ simulatedCard: 'VISA' });
    await connectDiscoveredReader(TerminalConnectTypes.Bluetooth, locationId);

    const { clientSecret } = await fetchJson('/payment-intent', { method: 'POST' });
    const collected = await StripeTerminal.collectPaymentMethod({
      paymentIntent: clientSecret,
    });

    const keys = collected ? Object.keys(collected).sort().join(',') : 'empty';
    setPathOutcome(pathCollect, 'collect', 'success', `fields:${keys}`);
    appendLog(`collect: collectPaymentMethod resolved (${keys})`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const discoveredReader =
      error instanceof E2eConnectError ? error.discoveredReader : null;
    const result = classifyConnectError(message, TerminalConnectTypes.Bluetooth);
    const detail =
      error instanceof E2eConnectError && error.phase === 'connect' && discoveredReader
        ? formatConnectFailureDetail(discoveredReader, message)
        : message;
    setPathOutcome(pathCollect, 'collect', result, detail);
    appendLog(`collect: ${result} (${detail})`);
  } finally {
    await safeDisconnect();
  }
};

export const runSdk6AndroidProof = async () => {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    showE2eError('SDK 6 proof runner requires Android');
    return;
  }
  if (proofRunActive) {
    appendLog('proof run already active');
    return;
  }
  proofRunActive = true;

  hideE2eError();
  if (e2eRunnerReady) {
    e2eRunnerReady.textContent = 'e2e-runner-running';
  }

  try {
    const health = await fetchJson('/health');
    const { locationId, mode } = await fetchJson('/location-id');
    backendMode = mode ?? health.mode ?? 'unknown';
    appendLog(`api: mode=${backendMode}`);

    await runInitPath();
    await runTapToPayUxPath();
    await runTapToPayPath(locationId);
    await runBluetoothPath(locationId);
    await runUsbPath(locationId);
    await runCollectPath(locationId);

    if (e2eRunnerReady) {
      e2eRunnerReady.textContent = 'e2e-runner-finished';
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    showE2eError(message);
    appendLog(`fatal: ${message}`);
    if (e2eRunnerReady) {
      e2eRunnerReady.textContent = 'e2e-runner-failed';
    }
    throw error;
  } finally {
    proofRunActive = false;
  }
};

const e2eStartButton = document.getElementById('e2eStartButton');
e2eStartButton?.addEventListener('click', () => {
  runSdk6AndroidProof().catch(() => {
    // Outcome is exposed on screen for Maestro.
  });
});

if (import.meta.env.VITE_E2E_AUTOSTART === 'true') {
  const startAutostart = () => {
    runSdk6AndroidProof().catch(() => {
      // Outcome is exposed on screen for Maestro.
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startAutostart, { once: true });
  } else {
    queueMicrotask(startAutostart);
  }
}