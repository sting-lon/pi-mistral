import { createProvider } from '@earendil-works/pi-ai';
import { mistralConversationsApi } from '@earendil-works/pi-ai/compat';
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { vibeAuth } from './auth.ts';
import { loadVibeCliVersion } from './vibe-cli-version.ts';
import { withVibeIdentity } from './vibe-identity.ts';

const PROVIDER_ID = 'mistral-vibe';
const PROVIDER_NAME = 'Mistral Vibe';
const MISTRAL_API_URL = 'https://api.mistral.ai';
const MISTRAL_CATALOG_PROVIDER = 'mistral';
const VIBE_COMPACTION_TOKENS = 400_000;
const VIBE_MODEL_IDS = new Set([
    'mistral-large-4',
    'mistral-medium-latest',
    'zai-glm-5-3',
    'zai-glm-5-3-flash',
    'deepseek-v4-1-flash-1017',
]);

const listVibeModels = () =>
    getBuiltinModels(MISTRAL_CATALOG_PROVIDER)
        .filter((mistralModel) => VIBE_MODEL_IDS.has(mistralModel.id))
        .map((mistralModel) => ({
            ...mistralModel,
            provider: PROVIDER_ID,
            contextWindow: Math.min(mistralModel.contextWindow, VIBE_COMPACTION_TOKENS),
        }));

const registerMistralVibe = async (pi: ExtensionAPI): Promise<void> => {
    const vibeCliVersion = await loadVibeCliVersion();
    const mistralVibeProvider = createProvider({
        id: PROVIDER_ID,
        name: PROVIDER_NAME,
        baseUrl: MISTRAL_API_URL,
        auth: { oauth: vibeAuth },
        models: listVibeModels(),
        api: withVibeIdentity(mistralConversationsApi(), vibeCliVersion),
    });
    pi.registerProvider(mistralVibeProvider);
};

export default registerMistralVibe;
