import { useCallback, useEffect, useRef, useState } from 'react';
import type ChatterboxPlugin from '../main';
import { fetchBalance } from '../openrouter';
import { loadApiKey } from '../settings';

// The charge for a reply can take a moment to reach the account's total, so
// the figure is read again after this long.
const SETTLE_MS = 60_000;

export interface Balance {
	/** Dollars left on the OpenRouter account, or null while unknown. */
	left: number | null;
	refresh: () => void;
}

/**
 * Read when the panel opens and after each reply. Failing to read it is never
 * reported, and leaves the last figure up: it is a convenience, and must not
 * get in the way of the conversation.
 */
export function useBalance(
	plugin: ChatterboxPlugin,
	streaming: boolean,
): Balance {
	const [left, setLeft] = useState<number | null>(null);
	// Counts requests, so that a slow answer cannot replace a newer one.
	const latest = useRef(0);

	const refresh = useCallback(() => {
		const request = ++latest.current;
		const apiKey = loadApiKey(plugin.app, plugin.settings);
		const read = async () => {
			try {
				const next = apiKey === '' ? null : await fetchBalance(apiKey);
				if (request === latest.current) setLeft(next);
			} catch {
				// Offline, or OpenRouter is having trouble.
			}
		};
		void read();
	}, [plugin]);

	useEffect(() => {
		if (streaming) return;
		refresh();
		const timer = window.setTimeout(refresh, SETTLE_MS);
		return () => {
			window.clearTimeout(timer);
		};
	}, [streaming, refresh]);

	return { left, refresh };
}
