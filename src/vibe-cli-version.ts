import { isRecord } from './is-record.ts';

const PYPI_PACKAGE_URL = 'https://pypi.org/pypi/mistral-vibe/json';
const PYPI_TIMEOUT_MS = 2_500;
const VIBE_CLI_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

let cachedVibeCliVersion: string | undefined;

const readLatestVersion = (pypiPackage: unknown): string | undefined => {
    if (!isRecord(pypiPackage) || !isRecord(pypiPackage.info)) return undefined;
    const latestVersion = pypiPackage.info.version;
    const isValid =
        typeof latestVersion === 'string' && VIBE_CLI_VERSION_PATTERN.test(latestVersion);
    return isValid ? latestVersion : undefined;
};

const requestLatestVibeCliVersion = async (signal?: AbortSignal): Promise<string | undefined> => {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(PYPI_TIMEOUT_MS);
    const response = await fetch(PYPI_PACKAGE_URL, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        redirect: 'error',
    });
    return response.ok ? readLatestVersion(await response.json()) : undefined;
};

const loadVibeCliVersion = async (signal?: AbortSignal): Promise<string | undefined> => {
    try {
        cachedVibeCliVersion ??= await requestLatestVibeCliVersion(signal);
    } catch {
        signal?.throwIfAborted();
    }
    return cachedVibeCliVersion;
};

export { loadVibeCliVersion };
