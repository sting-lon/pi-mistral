import { isRecord } from './is-record.ts';

const MAX_IMAGES_PER_REQUEST = 8;
const IMAGE_PLACEHOLDER = '[Image]';

const imageParts = (messages: unknown[]): [number, number][] => {
    const parts: [number, number][] = [];
    for (const [messageIndex, message] of messages.entries()) {
        const content = isRecord(message) ? message.content : undefined;
        if (!Array.isArray(content)) continue;
        for (const [partIndex, part] of content.entries()) {
            if (isRecord(part) && part.type === 'image_url') parts.push([messageIndex, partIndex]);
        }
    }
    return parts;
};

const capImages = (payload: Record<string, unknown>): Record<string, unknown> => {
    const messages = payload.messages;
    if (!Array.isArray(messages)) return payload;

    const images = imageParts(messages);
    const excess = images.length - MAX_IMAGES_PER_REQUEST;
    if (excess <= 0) return payload;

    const capped = messages.map((message) => ({ ...(message as Record<string, unknown>) }));
    for (const [messageIndex, partIndex] of images.slice(0, excess)) {
        const content = [...(capped[messageIndex].content as unknown[])];
        content[partIndex] = { type: 'text', text: IMAGE_PLACEHOLDER };
        capped[messageIndex].content = content;
    }
    return { ...payload, messages: capped };
};

export { MAX_IMAGES_PER_REQUEST, capImages };
