import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adoptExternalSettings } from './externalSettings';

const DEFAULTS = { models: ['vendor/default'], folder: 'Chats', lastActiveChat: '' };
const CURRENT = {
	models: ['vendor/model-a'],
	folder: 'Chats',
	lastActiveChat: 'Chats/here.md',
};

describe('adoptExternalSettings', () => {
	it('takes the list another device saved', () => {
		const next = adoptExternalSettings(DEFAULTS, CURRENT, {
			...CURRENT,
			models: ['vendor/model-a', 'vendor/model-b'],
		});
		assert.deepEqual(next?.models, ['vendor/model-a', 'vendor/model-b']);
	});

	it('keeps the chat open on this device', () => {
		const next = adoptExternalSettings(DEFAULTS, CURRENT, {
			...CURRENT,
			lastActiveChat: 'Chats/elsewhere.md',
		});
		assert.equal(next?.lastActiveChat, 'Chats/here.md');
	});

	it('fills settings the other device does not know about yet', () => {
		const next = adoptExternalSettings(DEFAULTS, CURRENT, {
			models: ['vendor/model-b'],
		});
		assert.equal(next?.folder, 'Chats');
	});

	it('refuses a missing or malformed file rather than resetting', () => {
		for (const stored of [null, undefined, '', 'text', 3, []]) {
			assert.equal(adoptExternalSettings(DEFAULTS, CURRENT, stored), null);
		}
	});
});
