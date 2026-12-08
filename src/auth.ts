import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { OAuthAuth, OAuthCredential, ProviderAuthInteraction } from '@earendil-works/pi-ai';
import { isRecord } from './is-record.ts';

const CONSOLE_ORIGIN = 'https://console.mistral.ai';
const SIGN_IN_API_URL = `${CONSOLE_ORIGIN}/api/vibe/sign-in`;
const POLL_INTERVAL_MS = 3_000;
const MAX_POLL_FAILURES = 3;
const EXPIRED = 'Vibe sign-in expired';

const requireString = (response: Record<string, unknown>, field: string): string => {
    const value = response[field];
    if (typeof value !== 'string' || value === '') throw new Error(`Vibe response missing ${field}`);
    return value;
};

const requireConsoleUrl = (rawUrl: string, pathPrefix: string): string => {
    const url = new URL(rawUrl);
    const hasCredentials = url.username !== '' || url.password !== '';
    if (url.origin !== CONSOLE_ORIGIN || !url.pathname.startsWith(pathPrefix) || hasCredentials) {
        throw new Error('Unexpected Vibe sign-in URL');
    }
    return url.href;
};

const requestJson = async (
    url: string,
    signal: AbortSignal,
    body?: object,
): Promise<Record<string, unknown>> => {
    const post = body
        ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
        : {};
    const response = await fetch(url, { ...post, signal, redirect: 'error' });
    if (!response.ok) throw new Error(`Vibe sign-in failed (HTTP ${response.status})`);
    const json: unknown = await response.json();
    if (!isRecord(json)) throw new Error('Invalid Vibe response');
    return json;
};

const waitForExchangeToken = async (
    pollUrl: string,
    expiresAt: number,
    signal: AbortSignal,
): Promise<string> => {
    let failures = 0;

    const poll = async (): Promise<string> => {
        signal.throwIfAborted();
        if (Date.now() >= expiresAt) throw new Error(EXPIRED);

        let body: Record<string, unknown>;
        try {
            body = await requestJson(pollUrl, signal);
            failures = 0;
        } catch (error) {
            signal.throwIfAborted();
            failures += 1;
            if (failures >= MAX_POLL_FAILURES) throw error;
            await sleep(POLL_INTERVAL_MS, undefined, { signal });
            return poll();
        }

        if (body.status === 'completed') return requireString(body, 'exchange_token');
        if (body.status === 'expired') throw new Error(EXPIRED);
        if (body.status === 'denied') throw new Error('Vibe sign-in was denied');
        if (body.status === 'error') {
            throw new Error(typeof body.message === 'string' && body.message !== '' ? body.message : 'Vibe sign-in failed');
        }
        if (body.status !== 'pending') throw new Error('Unknown Vibe sign-in status');

        await sleep(POLL_INTERVAL_MS, undefined, { signal });
        return poll();
    };

    return poll();
};

const signInWithBrowser = async (
    interaction: ProviderAuthInteraction,
): Promise<OAuthCredential> => {
    const { signal } = interaction;
    signal.throwIfAborted();
    const codeVerifier = randomBytes(64).toString('base64url');
    const signIn = await requestJson(SIGN_IN_API_URL, signal, {
        code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
        code_challenge_method: 'S256',
    });
    const processId = requireString(signIn, 'process_id');
    if (!/^[\da-f-]{36}$/i.test(processId)) throw new Error('Invalid Vibe sign-in process ID');
    const signInUrl = requireConsoleUrl(requireString(signIn, 'sign_in_url'), '/codestral/cli/authenticate');
    const pollUrl = requireConsoleUrl(requireString(signIn, 'poll_url'), '/api/vibe/sign-in/poll/');
    const expiresAt = Date.parse(String(signIn.expires_at)) || Date.now() + 600_000;

    interaction.notify({
        type: 'auth_url',
        url: signInUrl,
        instructions: 'Complete Vibe sign-in in your browser.',
    });

    const exchangeToken = await waitForExchangeToken(pollUrl, expiresAt, signal);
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
    loginLabel: 'Sign in with an account',
    isSubscription: true,
    login: signInWithBrowser,
    toAuth: (credential) => Promise.resolve({ apiKey: credential.access }),
    refresh: async (credential) => {
        if (credential.access === '') {
            throw new Error('Mistral Vibe key expired; run /login mistral-vibe again');
        }
        return credential;
    },
};

export { vibeAuth };
