import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { OAuthAuth, OAuthCredential, ProviderAuthInteraction } from '@earendil-works/pi-ai';
import { isRecord } from './is-record.ts';

const CONSOLE_ORIGIN = 'https://console.mistral.ai';
const SIGN_IN_API_URL = `${CONSOLE_ORIGIN}/api/vibe/sign-in`;
const SIGN_IN_PAGE_PATH = '/codestral/cli/authenticate';
const POLL_API_PATH = '/api/vibe/sign-in/poll/';
const PROCESS_ID_PATTERN = /^[\da-f-]{36}$/i;
const POLL_INTERVAL_MS = 3_300;
const CODE_VERIFIER_BYTES = 64;
const JSON_HEADERS = { 'content-type': 'application/json' };
const REPORTED_FAILURES = ['denied', 'expired'];
const SIGN_IN_INSTRUCTIONS = 'Complete Vibe sign-in in your browser.';
const SIGN_IN_AGAIN_MESSAGE = 'Mistral Vibe key expired; run /login mistral-vibe again';

const requireString = (response: Record<string, unknown>, field: string): string => {
    const value = response[field];
    if (typeof value !== 'string' || value === '') {
        throw new Error(`Vibe response missing ${field}`);
    }
    return value;
};

const requireConsoleUrl = (rawUrl: string, pathPrefix: string): string => {
    const url = new URL(rawUrl);
    const hasCredentials = url.username !== '' || url.password !== '';
    const isConsolePath = url.origin === CONSOLE_ORIGIN && url.pathname.startsWith(pathPrefix);
    if (!isConsolePath || hasCredentials) throw new Error('Unexpected Vibe sign-in URL');
    return url.href;
};

const requestJson = async (
    url: string,
    signal: AbortSignal,
    jsonBody?: object,
): Promise<Record<string, unknown>> => {
    const postInit = jsonBody
        ? { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(jsonBody) }
        : {};
    const response = await fetch(url, { ...postInit, signal, redirect: 'error' });
    if (!response.ok) throw new Error(`Vibe sign-in failed (HTTP ${response.status})`);
    const responseBody: unknown = await response.json();
    if (!isRecord(responseBody)) throw new Error('Invalid Vibe response');
    return responseBody;
};

const createPkcePair = (): { codeVerifier: string; codeChallenge: string } => {
    const codeVerifier = randomBytes(CODE_VERIFIER_BYTES).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    return { codeVerifier, codeChallenge };
};

const waitForExchangeToken = async (pollUrl: string, signal: AbortSignal): Promise<string> => {
    signal.throwIfAborted();
    const poll = await requestJson(pollUrl, signal);
    if (poll.status === 'completed') return requireString(poll, 'exchange_token');
    if (poll.status !== 'pending') {
        const failure = REPORTED_FAILURES.find((reported) => reported === poll.status) ?? 'failed';
        throw new Error(`Vibe sign-in ${failure}`);
    }
    await sleep(POLL_INTERVAL_MS, undefined, { signal });
    return waitForExchangeToken(pollUrl, signal);
};

const signInWithBrowser = async (
    interaction: ProviderAuthInteraction,
): Promise<OAuthCredential> => {
    const { signal } = interaction;
    signal.throwIfAborted();
    const { codeVerifier, codeChallenge } = createPkcePair();
    const signIn = await requestJson(SIGN_IN_API_URL, signal, {
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
    });
    const processId = requireString(signIn, 'process_id');
    if (!PROCESS_ID_PATTERN.test(processId)) throw new Error('Invalid Vibe sign-in process ID');
    const signInPageUrl = requireConsoleUrl(
        requireString(signIn, 'sign_in_url'),
        SIGN_IN_PAGE_PATH,
    );
    const pollUrl = requireConsoleUrl(requireString(signIn, 'poll_url'), POLL_API_PATH);
    interaction.notify({
        type: 'auth_url',
        url: signInPageUrl,
        instructions: SIGN_IN_INSTRUCTIONS,
    });
    const exchangeToken = await waitForExchangeToken(pollUrl, signal);
    const exchange = await requestJson(`${SIGN_IN_API_URL}/${processId}/exchange`, signal, {
        exchange_token: exchangeToken,
        code_verifier: codeVerifier,
    });
    return {
        type: 'oauth',
        access: requireString(exchange, 'api_key'),
        refresh: '',
        expires: Number.MAX_SAFE_INTEGER,
    };
};

const vibeAuth: OAuthAuth = {
    name: 'Mistral Vibe browser sign-in',
    login: signInWithBrowser,
    toAuth: (credential) => Promise.resolve({ apiKey: credential.access }),
    refresh: () => Promise.reject(new Error(SIGN_IN_AGAIN_MESSAGE)),
};

export { vibeAuth };
