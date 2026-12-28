import { ChatMessage, Role } from './types';

/**
 * Operations on the message array. These are pure and must stay free of React
 * and Obsidian imports so they can be unit tested without rendering.
 */

export function newId(): string {
	return crypto.randomUUID().slice(0, 8);
}

export function createMessage(
	role: Role,
	content: string,
	model?: string,
): ChatMessage {
	const message: ChatMessage = { id: newId(), role, content };
	return model === undefined ? message : { ...message, model };
}

export function appendMessage(
	messages: readonly ChatMessage[],
	message: ChatMessage,
): ChatMessage[] {
	return [...messages, message];
}

/** Replaces the content of one message, identified by id. Used by streaming. */
export function setContent(
	messages: readonly ChatMessage[],
	id: string,
	content: string,
): ChatMessage[] {
	return messages.map((message) =>
		message.id === id ? { ...message, content } : message,
	);
}

/** Appends text to one message, identified by id. Used by streaming. */
export function appendContent(
	messages: readonly ChatMessage[],
	id: string,
	delta: string,
): ChatMessage[] {
	return messages.map((message) =>
		message.id === id
			? { ...message, content: message.content + delta }
			: message,
	);
}

/**
 * Records why generation stopped. A natural end is not worth saying, so only
 * an early one is kept.
 */
export function setFinish(
	messages: readonly ChatMessage[],
	id: string,
	finish: { reason: string; native: string | null },
): ChatMessage[] {
	if (finish.reason === 'stop') return messages as ChatMessage[];
	return messages.map((message) =>
		message.id === id ? { ...message, finish } : message,
	);
}

/** Records what one reply cost, identified by id. */
export function setCost(
	messages: readonly ChatMessage[],
	id: string,
	cost: number,
): ChatMessage[] {
	return messages.map((message) =>
		message.id === id ? { ...message, cost } : message,
	);
}

/** Appends streamed thinking to one message, identified by id. */
export function appendReasoning(
	messages: readonly ChatMessage[],
	id: string,
	delta: string,
): ChatMessage[] {
	return messages.map((message) =>
		message.id === id
			? { ...message, reasoning: (message.reasoning ?? '') + delta }
			: message,
	);
}

function sameTurn(a: ChatMessage, b: ChatMessage): boolean {
	return a.role === b.role && a.content === b.content;
}

/** How many leading messages two versions of a conversation share. */
export function sharedPrefix(
	a: readonly ChatMessage[],
	b: readonly ChatMessage[],
): number {
	let index = 0;
	for (;;) {
		const left = a[index];
		const right = b[index];
		if (
			left === undefined ||
			right === undefined ||
			!sameTurn(left, right)
		) {
			return index;
		}
		index++;
	}
}

/**
 * Gives a freshly loaded version of a conversation the ids the panel already
 * uses for the turns both share, so anything keyed by id (an open editor)
 * survives a reload.
 */
export function keepIds(
	previous: readonly ChatMessage[],
	next: readonly ChatMessage[],
): ChatMessage[] {
	const shared = sharedPrefix(previous, next);
	return next.map((message, index) => {
		const kept = index < shared ? previous[index] : undefined;
		return kept === undefined ? message : { ...message, id: kept.id };
	});
}
