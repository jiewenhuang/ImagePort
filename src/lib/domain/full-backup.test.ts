import { describe, expect, test } from 'bun:test';
import { rejects, throws } from 'node:assert/strict';
import { DEFAULT_SETTINGS } from './settings';
import { createEmptyTaskMetadata, DEFAULT_PARAMS, type TaskRecord } from './types';
import { buildFullBackupPayload, parseFullBackupManifest, restoreFullBackupTasks } from './full-backup';

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
	return {
		id: 'task-1',
		prompt: 'backup image',
		params: { ...DEFAULT_PARAMS },
		inputImages: [{ id: 'input-1', name: 'input.png', dataUrl: 'data:image/png;base64,aW5wdXQ=' }],
		mask: { targetImageId: 'input-1', dataUrl: 'data:image/png;base64,bWFzaw==', updatedAt: 100 },
		images: ['data:image/png;base64,b3V0'],
		thumbnailImages: ['data:image/webp;base64,dGh1bWI='],
		status: 'done',
		error: null,
		createdAt: 100,
		finishedAt: 200,
		failureCount: 0,
		...createEmptyTaskMetadata(),
		...overrides
	};
}

describe('full backup helpers', () => {
	test('rejects each missing referenced media type without returning partially restored tasks', async () => {
		const payload = buildFullBackupPayload(
			[task({ streamPartialImageIds: ['data:image/png;base64,cGFydGlhbA=='] })],
			DEFAULT_SETTINGS
		);
		for (const missing of payload.files) {
			await rejects(
				restoreFullBackupTasks(payload.manifest, async (path) => (path === missing.path ? null : 'image-data')),
				(error: unknown) => error instanceof Error && error.message.includes(missing.path)
			);
		}
	});

	test('accepts older backups without thumbnail or partial fields', async () => {
		const payload = buildFullBackupPayload([task()], DEFAULT_SETTINGS);
		delete payload.manifest.tasks[0].thumbnailImages;
		const legacy = payload.manifest as unknown as { tasks: Array<{ streamPartialImageIds?: string[] }> };
		delete legacy.tasks[0].streamPartialImageIds;
		const manifest = parseFullBackupManifest(payload.manifest);
		const restored = await restoreFullBackupTasks(manifest, async () => 'image-data');
		expect(restored[0].images).toEqual(['image-data']);
		expect(restored[0].thumbnailImages).toEqual([]);
		expect(restored[0].streamPartialImageIds).toEqual([]);
	});

	test('validates manifest versions, task shape and duplicate identifiers before restoration', () => {
		const manifest = buildFullBackupPayload([task()], DEFAULT_SETTINGS).manifest;
		for (const value of [
			null,
			{ ...manifest, version: 2 },
			{ ...manifest, tasks: [{}] },
			{ ...manifest, tasks: [manifest.tasks[0], manifest.tasks[0]] }
		]) {
			throws(() => parseFullBackupManifest(value));
		}
	});
	test('moves task images into backup files and stores manifest references', async () => {
		const payload = buildFullBackupPayload([task()], DEFAULT_SETTINGS, 123, [
			{ id: 'conv-1', title: 'Agent', messages: [], rounds: [], createdAt: 1, updatedAt: 2 }
		]);

		expect(payload.manifest.exportedAt).toBe(123);
		expect(payload.manifest.agentConversations?.[0].id).toBe('conv-1');
		expect(payload.manifest.tasks[0].images[0]).toBe('tasks/task-1/outputs/1.png');
		expect(payload.files.map((file) => file.path)).toEqual([
			'tasks/task-1/outputs/1.png',
			'tasks/task-1/thumbs/1.webp',
			'tasks/task-1/inputs/1-input.png.png',
			'tasks/task-1/masks/input-1.png'
		]);

		const files = new Map(
			payload.files.map((file) => [file.path, `data:image/png;base64,${bytesToBase64(file.data)}`])
		);
		const restored = await restoreFullBackupTasks(payload.manifest, async (path) => files.get(path) ?? null);

		expect(restored[0].images[0]).toBe('data:image/png;base64,b3V0');
		expect(restored[0].inputImages[0].dataUrl).toBe('data:image/png;base64,aW5wdXQ=');
		expect(restored[0].mask?.dataUrl).toBe('data:image/png;base64,bWFzaw==');
	});
});

function bytesToBase64(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}
