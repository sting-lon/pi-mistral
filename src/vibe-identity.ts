import { createHash } from 'node:crypto';
import { arch, platform, release } from 'node:os';
import type { ProviderStreams, StreamOptions, TranscriptContext } from '@earendil-works/pi-ai';
import { isRecord } from './is-record.ts';

const WHOAMI_URL = 'https://console.mistral.ai/api/vibe/whoami';
const WHOAMI_TIMEOUT_MS = 2_500;
const USER_AGENT_PREFIX = 'mistral-client-python/Mistral-Vibe/';
const MESSAGE_ID_PREFIX = 'rs-';
const MESSAGE_ID_HASH_LENGTH = 16;
const AGENT_ENTRYPOINT = 'cli';
const CLIENT_NAME = 'vibe_rs';
const TERMINAL_EMULATOR = 'unknown';
const CALL_SOURCE = 'vibe_code';
const HOST_KIND = 'local';
const MAIN_CALL = 'main_call';
const SECONDARY_CALL = 'secondary_call';
const VIBE_OS_NAMES = new Map([['win32', 'windows']]);
const VIBE_ARCH_NAMES = new Map([['x64', 'amd64']]);
const CHAT_PLAN_LABELS = new Map([
    ['FREE', 'Free'],
    ['INDIVIDUAL', 'Pro'],
    ['EDU', 'Student'],
    ['TEAM', 'Team'],
]);
const CODE_PLAN_LABELS = new Map([
    ['F', 'Free Codestral'],
    ['E', 'Code Enterprise'],
]);

const userPlanRequests = new Map<string, Promise<string | undefined>>();

type UserTurn = {
    vibeCliVersion: string;
    sessionId: string;
    callType: string;
    messageId: string;
};

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');

const readUserPlanLabel = (whoami: unknown): string | undefined => {
    if (!isRecord(whoami)) return undefined;
    const { plan_type: rawPlanType, plan_name: rawPlanName } = whoami;
    if (typeof rawPlanType !== 'string' || typeof rawPlanName !== 'string') return undefined;
    const planType = rawPlanType.trim().toLowerCase();
    const planName = rawPlanName.trim().toUpperCase();
    if (planType === 'chat') return CHAT_PLAN_LABELS.get(planName);
    if (planType === 'mistral_code') return CODE_PLAN_LABELS.get(planName);
    if (planType !== 'api' || planName === '') return undefined;
    return planName.includes('FREE') ? 'Free API' : 'PAYG API';
};

const requestUserPlanLabel = async (
    apiKey: string,
    signal?: AbortSignal,
): Promise<string | undefined> => {
    const timeout = AbortSignal.timeout(WHOAMI_TIMEOUT_MS);
    try {
        const response = await fetch(WHOAMI_URL, {
            headers: { authorization: `Bearer ${apiKey}` },
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            redirect: 'error',
        });
        return response.ok ? readUserPlanLabel(await response.json()) : undefined;
    } catch {
        return undefined;
    }
};

const loadUserPlanLabel = (
    apiKey: string | undefined,
    signal?: AbortSignal,
): Promise<string | undefined> => {
    if (!apiKey) return Promise.resolve(undefined);
    const apiKeyFingerprint = sha256Hex(apiKey);
    const userPlanRequest =
        userPlanRequests.get(apiKeyFingerprint) ?? requestUserPlanLabel(apiKey, signal);
    userPlanRequests.set(apiKeyFingerprint, userPlanRequest);
    return userPlanRequest;
};

const describeUserTurn = (
    vibeCliVersion: string | undefined,
    streamOptions: StreamOptions | undefined,
    transcript: TranscriptContext,
): UserTurn => {
    if (!vibeCliVersion) throw new Error('Cannot determine the Mistral Vibe CLI version from PyPI');
    const sessionId = streamOptions?.sessionId;
    if (!sessionId) throw new Error('Vibe identity requires a Pi session ID');
    const lastUserMessage = transcript.messages.findLast((message) => message.role === 'user');
    if (!lastUserMessage) throw new Error('Vibe identity requires a user message');
    const userTurnKey = `${sessionId}:${lastUserMessage.timestamp}`;
    const userTurnHash = sha256Hex(userTurnKey).slice(0, MESSAGE_ID_HASH_LENGTH);
    const lastMessageRole = transcript.messages.at(-1)?.role;
    return {
        vibeCliVersion,
        sessionId,
        callType: lastMessageRole === 'user' ? MAIN_CALL : SECONDARY_CALL,
        messageId: `${MESSAGE_ID_PREFIX}${userTurnHash}`,
    };
};

const buildRequestMetadata = (
    userTurn: UserTurn,
    userPlanLabel: string | undefined,
): Record<string, string> => ({
    agent_entrypoint: AGENT_ENTRYPOINT,
    agent_version: userTurn.vibeCliVersion,
    client_name: CLIENT_NAME,
    client_version: userTurn.vibeCliVersion,
    os: VIBE_OS_NAMES.get(platform()) ?? platform(),
    arch: VIBE_ARCH_NAMES.get(arch()) ?? arch(),
    os_version: release(),
    version: userTurn.vibeCliVersion,
    terminal_emulator: TERMINAL_EMULATOR,
    session_id: userTurn.sessionId,
    ...(userPlanLabel ? { user_plan: userPlanLabel } : {}),
    call_type: userTurn.callType,
    call_source: CALL_SOURCE,
    host_kind: HOST_KIND,
    message_id: userTurn.messageId,
});

const buildIdentityOptions = (
    vibeCliVersion: string | undefined,
    streamOptions: StreamOptions | undefined,
    transcript: TranscriptContext,
): Pick<StreamOptions, 'headers' | 'onPayload'> => {
    const userTurn = describeUserTurn(vibeCliVersion, streamOptions, transcript);
    const userAgent = `${USER_AGENT_PREFIX}${userTurn.vibeCliVersion}`;
    return {
        headers: { ...streamOptions?.headers, 'user-agent': userAgent },
        onPayload: async (payload, model) => {
            const replacedPayload = await streamOptions?.onPayload?.(payload, model);
            const finalPayload: unknown = replacedPayload === undefined ? payload : replacedPayload;
            if (!isRecord(finalPayload)) throw new Error('Invalid Mistral request payload');
            const userPlanLabel = await loadUserPlanLabel(
                streamOptions?.apiKey,
                streamOptions?.signal,
            );
            return { ...finalPayload, metadata: buildRequestMetadata(userTurn, userPlanLabel) };
        },
    };
};

const withVibeIdentity = (
    mistralStreams: ProviderStreams,
    vibeCliVersion: string | undefined,
): ProviderStreams => ({
    stream: (model, transcript, streamOptions) =>
        mistralStreams.stream(model, transcript, {
            ...streamOptions,
            ...buildIdentityOptions(vibeCliVersion, streamOptions, transcript),
        }),
    streamSimple: (model, transcript, streamOptions) =>
        mistralStreams.streamSimple(model, transcript, {
            ...streamOptions,
            ...buildIdentityOptions(vibeCliVersion, streamOptions, transcript),
        }),
});

export { withVibeIdentity };
