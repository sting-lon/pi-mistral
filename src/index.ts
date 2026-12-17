import { createProvider } from '@earendil-works/pi-ai';
import type { Model, RefreshModelsContext } from '@earendil-works/pi-ai';
import { mistralConversationsApi } from '@earendil-works/pi-ai/compat';
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { vibeAuth } from './auth.ts';
import { isRecord } from './is-record.ts';
import { withVibeIdentity, type ModelDefaults } from './vibe-identity.ts';

const PINNED_CLI_VERSION = '3.2.2';
const VIBE_AUTO_COMPACT_AT = 400_000;
const VIBE_MODEL_IDS = new Set([
    'mistral-large-4',
    'mistral-medium-latest',
    'zai-glm-5-3',
    'zai-glm-5-3-flash',
    'deepseek-v4-1-flash-1017',
    'mistral-5-0-flash',
    'mistral-5-0-nano',
]);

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

const FALLBACK_CONTEXT_WINDOW = 262_144;
const FALLBACK_MAX_TOKENS = 65_536;

/**
 * Builds a model definition from a Vibe catalog entry. Pi's bundled Mistral
 * catalog lags behind the Vibe surface, so a model that ships there first still
 * has to be usable before Pi ships its definition.
 */
const catalogBaseModel = (
    id: string,
    entry: Record<string, unknown>,
): Model<'mistral-conversations'> => {
    const parameters = isRecord(entry.parameters) ? entry.parameters : {};
    const levels = thinkingLevelMap(parameters.reasoning);
    const visionless = isRecord(entry.capabilities) && entry.capabilities.vision === false;
    const input: Model<'mistral-conversations'>['input'] = visionless ? ['text'] : ['text', 'image'];

    return {
        id,
        name: typeof entry.label === 'string' ? entry.label : id,
        api: 'mistral-conversations',
        provider: 'mistral',
        baseUrl: 'https://api.mistral.ai',
        reasoning: levels !== undefined,
        thinkingLevelMap: levels,
        input,
        // A Vibe subscription has no per-token price, so the cost meter stays at zero.
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow:
            typeof entry.max_context_length === 'number'
                ? entry.max_context_length
                : FALLBACK_CONTEXT_WINDOW,
        maxTokens: FALLBACK_MAX_TOKENS,
        type: 'chat',
    };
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

const loadVibeModels = async (
    context: RefreshModelsContext,
): Promise<Model<'mistral-conversations'>[]> => {
    // Sign-in stores an OAuth credential and `--api-key` an api key; the catalog
    // accepts either one as a bearer token.
    const credential = context.credential;
    const token =
        credential?.type === 'api_key'
            ? credential.key
            : credential?.type === 'oauth'
              ? credential.access
              : undefined;
    if (!token) return [];

    const response = await fetch('https://api.mistral.ai/v1/model-catalog?surface=vibe-code', {
        headers: { authorization: `Bearer ${token}` },
        signal: context.signal,
        redirect: 'error',
    });
    if (!response.ok) throw new Error(`Vibe model catalog failed (HTTP ${response.status})`);
    const catalog: unknown = await response.json();
    if (!isRecord(catalog) || !Array.isArray(catalog.models)) {
        throw new Error('Invalid Vibe model catalog');
    }
    const entries = catalog.models.filter(isRecord);

    modelDefaults.clear();

    const builtins = getBuiltinModels('mistral');
    const models: Model<'mistral-conversations'>[] = [];

    for (const id of VIBE_MODEL_IDS) {
        const entry =
            entries.find((candidate) => candidate.id === id) ??
            entries.find(
                (candidate) => Array.isArray(candidate.aliases) && candidate.aliases.includes(id),
            ) ?? {};
        const base =
            builtins.find((candidate) => candidate.id === id) ??
            builtins.find(
                (candidate) =>
                    Array.isArray(entry.aliases) && entry.aliases.includes(candidate.id),
            ) ??
            catalogBaseModel(id, entry);
        const parameters = isRecord(entry.parameters) ? entry.parameters : {};
        const threshold =
            typeof parameters.auto_compact_threshold === 'number'
                ? parameters.auto_compact_threshold
                : base.contextWindow;
        const window =
            typeof entry.max_context_length === 'number'
                ? entry.max_context_length
                : base.contextWindow;
        const visionless = isRecord(entry.capabilities) && entry.capabilities.vision === false;
        const levels = thinkingLevelMap(parameters.reasoning);

        modelDefaults.set(base.id, {
            temperature:
                typeof parameters.temperature === 'number' ? parameters.temperature : undefined,
        });

        models.push({
            ...base,
            name: typeof entry.label === 'string' ? entry.label : base.name,
            provider: 'mistral-vibe',
            input: visionless
                ? base.input.filter((modality) => modality !== 'image')
                : base.input,
            contextWindow: Math.min(window, threshold),
            reasoning: levels !== undefined ? true : base.reasoning,
            thinkingLevelMap: levels ?? base.thinkingLevelMap,
        });
    }

    return models;
};

const registerMistralVibe = async (pi: ExtensionAPI): Promise<void> => {
    const cliVersion = await loadCliVersion();
    const builtins = getBuiltinModels('mistral');
    const models = [...VIBE_MODEL_IDS].map((id) => {
        const base = builtins.find((model) => model.id === id) ?? catalogBaseModel(id, {});
        return {
            ...base,
            provider: 'mistral-vibe' as const,
            contextWindow: Math.min(base.contextWindow, VIBE_AUTO_COMPACT_AT),
        };
    });
    if (models.length === 0) {
        throw new Error(
            "pi-mistral found no Vibe models in Pi's Mistral catalog. Update Pi or pi-mistral.",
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
