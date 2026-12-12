import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	ALL_MODELS,
	ProviderPins,
	parseProviderPins,
	providerRoutingFor,
	serializeProviderPins,
} from './providers';

const PINS: ProviderPins = { 'vendor/model-b': ['provider-a'] };

describe('parseProviderPins', () => {
	it('reads one model per line', () => {
		assert.deepEqual(
			parseProviderPins(
				'vendor/model-b = provider-a\nvendor/model-a = provider-c, provider-b',
			),
			{
				'vendor/model-b': ['provider-a'],
				'vendor/model-a': ['provider-c', 'provider-b'],
			},
		);
	});

	it('ignores lines with no providers', () => {
		assert.deepEqual(parseProviderPins('a/b =\n\nnonsense'), {});
	});

	it('round-trips through serialize', () => {
		const text = 'vendor/model-b = provider-a';
		assert.equal(serializeProviderPins(parseProviderPins(text)), text);
	});
});

describe('providerRoutingFor', () => {
	it('pins a listed model and disables fallbacks', () => {
		assert.deepEqual(providerRoutingFor('vendor/model-b', PINS), {
			only: ['provider-a'],
			allow_fallbacks: false,
		});
	});

	it('returns null for an unlisted model, so the field is omitted', () => {
		assert.equal(providerRoutingFor('vendor/model-a', PINS), null);
	});

	it('treats an empty list as unpinned rather than as nothing allowed', () => {
		assert.equal(providerRoutingFor('a/b', { 'a/b': [] }), null);
	});

	it('does not hand out the array stored in settings', () => {
		const routing = providerRoutingFor('vendor/model-b', PINS);
		routing?.only?.push('provider-b');
		assert.deepEqual(PINS['vendor/model-b'], ['provider-a']);
	});
});

describe('blocked providers', () => {
	const BLOCKS: ProviderPins = { [ALL_MODELS]: ['provider-x'] };

	it('ignores a provider for every model when blocked with *', () => {
		assert.deepEqual(providerRoutingFor('vendor/model-a', {}, BLOCKS), {
			ignore: ['provider-x'],
		});
	});

	it('leaves fallbacks alone, unlike a pin', () => {
		// A block wants free routing among everything that is left.
		const routing = providerRoutingFor('vendor/model-a', {}, BLOCKS);
		assert.equal('allow_fallbacks' in (routing ?? {}), false);
	});

	it('blocks per model as well as globally', () => {
		assert.deepEqual(
			providerRoutingFor('a/b', {}, { 'a/b': ['provider-b'] }),
			{ ignore: ['provider-b'] },
		);
	});

	it('merges a global block with a per-model one, without duplicates', () => {
		const routing = providerRoutingFor('a/b', {}, {
			[ALL_MODELS]: ['provider-x'],
			'a/b': ['provider-x', 'provider-y'],
		});
		assert.deepEqual(routing, { ignore: ['provider-x', 'provider-y'] });
	});

	it('combines a pin and a block on the same model', () => {
		assert.deepEqual(
			providerRoutingFor('a/b', { 'a/b': ['provider-a'] }, BLOCKS),
			{
				only: ['provider-a'],
				allow_fallbacks: false,
				ignore: ['provider-x'],
			},
		);
	});

	it('stays null when a model is neither pinned nor blocked', () => {
		assert.equal(providerRoutingFor('other/model', {}, {}), null);
	});
});
