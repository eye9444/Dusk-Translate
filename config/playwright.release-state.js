import { STARTUP_RELEASE_ID, STARTUP_RELEASE_KEY } from '../web/src/releases.js';

// Unrelated browser tests start after the one-time announcement has been seen.
export function seenStartupRelease(baseURL) {
  const localStorage = STARTUP_RELEASE_ID ? [{ name: STARTUP_RELEASE_KEY, value: STARTUP_RELEASE_ID }] : [];
  return { cookies: [], origins: [{ origin: new URL(baseURL).origin, localStorage }] };
}
