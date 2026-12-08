import { createProvider } from '@earendil-works/pi-ai';
import { mistralConversationsApi } from '@earendil-works/pi-ai/compat';
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { vibeAuth } from './auth.ts';
import { isRecord } from './is-record.ts';
import { withVibeIdentity } from './vibe-identity.ts';

const PINNED_CLI_VERSION = '3.2.1';
const VIBE_AUTO_COMPACT_AT = 400_000;
const VIBE_MODEL_IDS = new Set([
    'mistral-large-4',
    'mistral-medium-latest',
    'zai-glm-5-3',
    'zai-glm-5-3-flash',
    'deepseek-v4-1-flash-1017',
]);

const loadCliVersion = async (): Promise<string> => {
    try {
        const response = await fetch('https://pypi.org/pypi/mistral-vibe/json', {
            signal: AbortSignal.timeout(2_500),
            redirect: 'error',
        });
        const pypi: unknown = await response.json();
        const version = isRecord(pypi) && isRecord(pypi.info) ? pypi.info.version : undefined;
        return typeof version === 'string' && /^\d+\.\d[\w.+-]*$/.test(version)
            ? version
            : PINNED_CLI_VERSION;
    } catch {
        return PINNED_CLI_VERSION;
    }
};

const registerMistralVibe = async (pi: ExtensionAPI): Promise<void> => {
    const cliVersion = await loadCliVersion();
    const models = getBuiltinModels('mistral')
        .filter((model) => VIBE_MODEL_IDS.has(model.id))
        .map((model) => ({
            ...model,
            provider: 'mistral-vibe',
            contextWindow: Math.min(model.contextWindow, VIBE_AUTO_COMPACT_AT),
        }));
    if (models.length === 0) {
        throw new Error("pi-mistral found no Vibe models in Pi's Mistral catalog. Update Pi or pi-mistral.");
    }

    pi.registerProvider(
        createProvider({
            id: 'mistral-vibe',
            name: 'Mistral Vibe',
            baseUrl: 'https://api.mistral.ai',
            auth: { oauth: vibeAuth },
            models,
            api: withVibeIdentity(mistralConversationsApi(), cliVersion),
        }),
    );
};

export default registerMistralVibe;
