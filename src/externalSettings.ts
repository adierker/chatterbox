/**
 * Settings to use after data.json was changed from outside, normally by a sync
 * service. Null means the file holds nothing usable, and whatever is in memory
 * should stand: falling back to the defaults would wipe the model list here,
 * and the next save would spread that to every other device.
 *
 * The open chat stays this device's own. It travels in the same file, but a
 * panel showing one chat must not start tracking another because a different
 * device opened it.
 */
export function adoptExternalSettings<T extends { lastActiveChat: string }>(
	defaults: T,
	current: T,
	stored: unknown,
): T | null {
	if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
		return null;
	}
	return {
		...defaults,
		...(stored as Partial<T>),
		lastActiveChat: current.lastActiveChat,
	};
}
