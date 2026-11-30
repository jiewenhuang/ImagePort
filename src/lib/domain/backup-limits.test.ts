import assert from 'node:assert/strict';
import { expect, test } from 'bun:test';
import { assertBackupSize, checkBackupFootprint, MAX_BACKUP_BYTES } from './backup-limits';

const image = { path: 'images/outputs/test.png', mime: 'image/png' };
const refs = JSON.stringify({ outputs: [image], thumbnails: [], inputs: [], mask: null });

test('allows the transfer boundary and rejects oversized or unknown sizes', () => {
	assert.doesNotThrow(() => assertBackupSize(MAX_BACKUP_BYTES));
	for (const bytes of [MAX_BACKUP_BYTES + 1, NaN, -1]) assert.throws(() => assertBackupSize(bytes));
});

test('rejects oversized legacy metadata before reading any media metadata', async () => {
	let reads = 0;
	await assert.rejects(
		checkBackupFootprint([{ payloadBytes: MAX_BACKUP_BYTES + 1, imageRefs: refs }], [], async () => {
			reads++;
			return 1;
		}),
		/128 MB/
	);
	expect(reads).toBe(0);
});

test('counts shared originals per task while caching the filesystem size lookup', async () => {
	let reads = 0;
	const row = { payloadBytes: 1024, imageRefs: refs };
	await assert.rejects(
		checkBackupFootprint([row, row], [], async () => {
			reads++;
			return MAX_BACKUP_BYTES / 2;
		}),
		/128 MB/
	);
	expect(reads).toBe(1);
});

test('stops a backup when an original is missing', async () => {
	await assert.rejects(
		checkBackupFootprint([{ payloadBytes: 1, imageRefs: refs }], [], async () => null),
		/images\/outputs\/test.png/
	);
});

test('accepts legacy references without thumbnails and skips an absent optional thumbnail', async () => {
	const legacy = JSON.stringify({ outputs: [image], inputs: [], mask: null });
	await checkBackupFootprint([{ payloadBytes: 1, imageRefs: legacy }], [], async () => 20);
	const thumbs = JSON.stringify({ outputs: [], thumbnails: [image], inputs: [], mask: null });
	await checkBackupFootprint([{ payloadBytes: 1, imageRefs: thumbs }], [], async () => null);
});
