import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';
import { loadWithLocalFallback, saveWithLocalFallback } from './app-store';

describe('native snapshot recovery', () => {
	const values = new Map<string, string>();
	const storage = {
		setItem: (key: string, value: string) => {
			values.set(key, value);
		},
		removeItem: (key: string) => {
			values.delete(key);
		},
		getItem: (key: string) => values.get(key) ?? null
	};
	const originals = new Map(
		['localStorage', 'isTauri'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
	);
	beforeEach(() => {
		values.clear();
		Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
		Object.defineProperty(globalThis, 'isTauri', { configurable: true, value: true });
	});
	afterEach(() => {
		for (const key of ['localStorage', 'isTauri']) {
			const original = originals.get(key);
			if (original) Object.defineProperty(globalThis, key, original);
			else Reflect.deleteProperty(globalThis, key);
		}
	});

	for (const [label, value] of [
		['draft', { prompt: 'updated draft' }],
		['settings', { savedPrompts: [] }],
		['Agent conversations', [{ id: 'updated chat' }]]
	] as const) {
		test(`restores ${label} after a rejected native save`, async () => {
			storage.setItem('key', JSON.stringify({ version: 'old local' }));
			const native = { version: 'old native' };
			await saveWithLocalFallback('key', value, async () => {
				throw new Error('disk full');
			});
			expect(await loadWithLocalFallback('key', async () => native)).toEqual(value);
			await saveWithLocalFallback('key', value, async () => true);
			expect(storage.getItem('key')).toBe(null);
		});
	}

	test('orders overlapping saves and can clear a draft even if native deletion fails', async () => {
		const first = Promise.withResolvers<boolean>();
		const current = { prompt: 'latest' };
		const pending = saveWithLocalFallback('draft', { prompt: 'old' }, () => first.promise);
		const newer = saveWithLocalFallback('draft', current, async () => false);
		first.resolve(true);
		await Promise.all([pending, newer]);
		expect(await loadWithLocalFallback('draft', async () => 'stale native')).toEqual(current);
		await saveWithLocalFallback('draft', null, async () => false);
		expect(await loadWithLocalFallback('draft', async () => 'stale native')).toBe(null);
	});

	test('prefers native over legacy local copies, but can recover when native reads fail', async () => {
		storage.setItem('key', '"legacy"');
		expect(await loadWithLocalFallback('key', async () => 'native')).toBe('native');
		const failRead = async () => {
			throw new Error('unavailable');
		};
		expect(await loadWithLocalFallback('key', failRead)).toBe('legacy');
		storage.removeItem('key');
		await rejects(loadWithLocalFallback('key', failRead), /unavailable/);
	});

	test('keeps the previous recovery copy and reports errors when both stores fail', async () => {
		await saveWithLocalFallback('key', 'previous', async () => false);
		const set = storage.setItem;
		storage.setItem = () => {
			throw new Error('quota exceeded');
		};
		try {
			await rejects(
				saveWithLocalFallback('key', 'next', async () => false),
				/quota exceeded/
			);
			expect(await loadWithLocalFallback('key', async () => 'old native')).toBe('previous');
		} finally {
			storage.setItem = set;
		}
	});
});
