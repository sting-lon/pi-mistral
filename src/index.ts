import { createProvider } from '@earendil-works/pi-ai';
import type { Model, ModelInputModality, RefreshModelsContext } from '@earendil-works/pi-ai';
import { mistralConversationsApi } from '@earendil-works/pi-ai/compat';
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { vibeAuth } from './auth.ts';
import { isRecord } from './is-record.ts';
import { withVibeIdentity, type ModelDefaults } from './vibe-identity.ts';

const PINNED_CLI_VERSION = '3.2.2';
const VIBE_AUTO_COMPACT_AT = 400_000;
const CATALOG_URL = 'https://api.mistral.ai/v1/model-catalog?surface=vibe-code';

// Shown before the first successful Vibe catalog refresh. The live catalog is authoritative:
// any model it serves is registered, whether or not it is listed here or known to Pi.
const SEED_MODEL_IDS = new Set([
    'mistral-large-4',
    'mistral-medium-latest',
    'mistral-5-flash',
    'mistral-5-nano',
    'zai-glm-5-3',
    'zai-glm-5-3-flash',
    'deepseek-v4-1-flash-1017',
]);

const FALLBACK_CONTEXT_WINDOW = 262_144;
const FALLBACK_MAX_TOKENS = 65_536;

type ThinkingKey = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

const THINKING_KEYS = new Set<ThinkingKey>(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

const modelDefaults = new Map<string, ModelDefaults>();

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

const thinkingLevelMap = (levels: unknown): Partial<Record<ThinkingKey, string>> | undefined => {
    if (!Array.isArray(levels)) return undefined;
    const map: Partial<Record<ThinkingKey, string>> = {};
    for (const level of levels) {
        if (typeof level !== 'string') continue;
        if (THINKING_KEYS.has(level as ThinkingKey)) map[level as ThinkingKey] = level;
        else if (level === 'none') map.off = level;
    }
    return Object.keys(map).length > 0 ? map : undefined;
};

const readCatalogString = (value: unknown): string | undefined =>
    typeof value === 'string' && value !== '' ? value : undefined;

const readCatalogStrings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const findBuiltinModel = (
    entry: Record<string, unknown>,
): Model<'mistral-conversations'> | undefined => {
    const builtin = getBuiltinModels('mistral');
    const id = readCatalogString(entry.id);
    const aliases = readCatalogStrings(entry.aliases);
    return (
        builtin.find((model) => model.id === id) ??
        builtin.find((model) => aliases.includes(model.id))
    );
};

const catalogInput = (
    entry: Record<string, unknown>,
    base: Model<'mistral-conversations'> | undefined,
): ModelInputModality[] => {
    const visionless =
        isRecord(entry.capabilities) && entry.capabilities.vision === false;
    if (!visionless) return base?.input ?? ['text', 'image'];
    return base ? base.input.filter((modality) => modality !== 'image') : ['text'];
};

const catalogModel = (
    entry: Record<string, unknown>,
): Model<'mistral-conversations'> | undefined => {
    const catalogId = readCatalogString(entry.id);
    if (catalogId === undefined) return undefined;
    const base = findBuiltinModel(entry);
    const id = base?.id ?? catalogId;
    const parameters = isRecord(entry.parameters) ? entry.parameters : {};
    const threshold =
        typeof parameters.auto_compact_threshold === 'number'
            ? parameters.auto_compact_threshold
            : VIBE_AUTO_COMPACT_AT;
    const window =
        typeof entry.max_context_length === 'number'
            ? entry.max_context_length
            : (base?.contextWindow ?? FALLBACK_CONTEXT_WINDOW);
    const levels = thinkingLevelMap(parameters.reasoning);

    modelDefaults.set(id, {
        temperature:
            typeof parameters.temperature === 'number' ? parameters.temperature : undefined,
    });

    return {
        ...(base ?? {
            api: 'mistral-conversations' as const,
            baseUrl: 'https://api.mistral.ai',
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            maxTokens: FALLBACK_MAX_TOKENS,
            reasoning: false,
        }),
        id,
        name: readCatalogString(entry.label) ?? base?.name ?? catalogId,
        provider: 'mistral-vibe',
        input: catalogInput(entry, base),
        contextWindow: Math.min(window, threshold, VIBE_AUTO_COMPACT_AT),
        reasoning: levels !== undefined ? true : (base?.reasoning ?? false),
        thinkingLevelMap: levels ?? base?.thinkingLevelMap,
        type: 'chat',
    };
};

const vibeApiKey = (credential: RefreshModelsContext['credential']): string | undefined => {
    if (credential === undefined) return undefined;
    return credential.type === 'oauth' ? credential.access : credential.key;
};

const loadVibeModels = async (
    context: RefreshModelsContext,
): Promise<Model<'mistral-conversations'>[]> => {
    const apiKey = vibeApiKey(context.credential);
    if (!apiKey) return [];

    const response = await fetch(CATALOG_URL, {
        headers: { authorization: `Bearer ${apiKey}` },
        signal: context.signal,
        redirect: 'error',
    });
    if (!response.ok) throw new Error(`Vibe model catalog failed (HTTP ${response.status})`);
    const catalog: unknown = await response.json();
    if (!isRecord(catalog) || !Array.isArray(catalog.models)) {
        throw new Error('Invalid Vibe model catalog');
    }

    modelDefaults.clear();

    return catalog.models
        .filter(isRecord)
        .filter(
            (entry) =>
                !(isRecord(entry.capabilities) && entry.capabilities.completion_chat === false),
        )
        .map(catalogModel)
        .filter((model): model is Model<'mistral-conversations'> => model !== undefined);
};

const registerMistralVibe = async (pi: ExtensionAPI): Promise<void> => {
    const cliVersion = await loadCliVersion();
    const models = getBuiltinModels('mistral')
        .filter((model) => SEED_MODEL_IDS.has(model.id))
        .map((model) => ({
            ...model,
            provider: 'mistral-vibe',
            contextWindow: Math.min(model.contextWindow, VIBE_AUTO_COMPACT_AT),
        }));
    if (models.length === 0) {
        throw new Error(
            "pi-mistral found no seed models in Pi's Mistral catalog. Update Pi or pi-mistral.",
        );
    }

    pi.registerProvider(
        createProvider({
            id: 'mistral-vibe',
            name: 'Mistral Vibe',
            baseUrl: 'https://api.mistral.ai',
            auth: { oauth: vibeAuth },
            models,
            fetchModels: loadVibeModels,
            api: withVibeIdentity(mistralConversationsApi(), cliVersion, modelDefaults),
        }),
    );
};

export default registerMistralVibe;
