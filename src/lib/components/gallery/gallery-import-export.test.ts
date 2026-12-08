import { describe, expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';
import { createEmptyTaskMetadata, DEFAULT_PARAMS, type TaskRecord } from '$lib/domain/types';
import { DEFAULT_SETTINGS, normalizeSettings, type AppSettings } from '$lib/domain/settings';
import { createZipBlob, readStoredZipEntries } from '$lib/domain/zip';
import { createTaskMediaController } from '$lib/storage/task-media-controller';
import { createTaskImportSummary } from '$lib/domain/task-storage';
import {
	buildFullBackupExportFile,
	buildTasksExportFile,
	createSafeExportName,
	mergeFullBackupImport,
	readTaskImportFile,
	readFullBackupImportFile
} from './gallery-import-export';

const PNG_DATA_URL = 'data:image/png;base64,aGVsbG8=';

function task(id: string, createdAt = 100): TaskRecord {
	return {
		id,
		prompt: `prompt ${id}`,
		params: { ...DEFAULT_PARAMS },
		inputImages: [],
		mask: null,
		images: [PNG_DATA_URL],
		status: 'done',
		error: null,
		createdAt,
		finishedAt: createdAt + 10,
		failureCount: 0,
		...createEmptyTaskMetadata()
	};
}

describe('gallery import/export helpers', () => {
	test('restoring the same backup keeps existing profile IDs and current credentials without adding copies', () => {
		const settings = {
			...DEFAULT_SETTINGS,
			profiles: [{ ...DEFAULT_SETTINGS.profiles[0], apiKey: 'current-fixture-key' }]
		};
		const backup = {
			tasks: [],
			settings: { ...settings, profiles: [{ ...settings.profiles[0], apiKey: 'old-fixture-key' }] },
			agentConversations: []
		};
		const input = { backup, tasks: [], settings, agentConversations: [], activeAgentConversationId: null };
		const first = mergeFullBackupImport(input);
		const second = mergeFullBackupImport({ ...input, settings: first.settings });
		expect(second.settings.profiles.length).toBe(1);
		expect(second.settings.profiles[0].id).toBe(settings.profiles[0].id);
		expect(second.settings.profiles[0].apiKey).toBe('current-fixture-key');
	});
	for (const [label, change, expected] of [
		['different address', { baseUrl: 'https://backup.example/v1' }, null],
		['different protocol', { apiMode: 'responses', apiProtocol: 'openai-responses' }, null],
		['different credentials only', { apiKey: 'backup-key' }, 'openai-default'],
		['trailing slash', { baseUrl: 'https://api.openai.com/v1/' }, 'openai-default']
	] as const) {
		test(`checks imported preset bindings: ${label}`, () => {
			const profile = DEFAULT_SETTINGS.profiles[0];
			const preset = {
				id: 'imported',
				name: 'Imported',
				profileId: profile.id,
				model: 'preset-model',
				params: DEFAULT_PARAMS
			};
			const localPreset = { ...preset, id: 'local' };
			const settings = normalizeSettings({ ...DEFAULT_SETTINGS, generationPresets: [localPreset] });
			const input = {
				settings,
				agentConversations: [],
				activeAgentConversationId: null,
				tasks: [],
				backup: {
					tasks: [],
					agentConversations: [],
					settings: normalizeSettings({
						profiles: [{ ...profile, ...change }],
						generationPresets: [preset]
					})
				}
			};
			const result = mergeFullBackupImport(input);
			expect(result.presetsNeedingConnection).toBe(expected ? 0 : 1);
			expect(result.settings.profiles[0]).toEqual(settings.profiles[0]);
			expect(normalizeSettings(JSON.parse(JSON.stringify(result.settings))).generationPresets).toEqual([
				localPreset,
				{ ...preset, profileId: expected }
			]);
			const rebound = { ...result.settings, generationPresets: [localPreset, { ...preset, profileId: profile.id }] };
			expect(mergeFullBackupImport({ ...input, settings: rebound }).settings.generationPresets).toEqual(
				rebound.generationPresets
			);
		});
	}
	test('retains local custom routes and unbinds presets whose custom submission route changed', () => {
		const profile = { ...DEFAULT_SETTINGS.profiles[0], provider: 'custom-demo', apiProtocol: 'custom' };
		const provider = { id: 'custom-demo', name: 'Custom', submit: { path: 'local-route' } };
		const preset = { id: 'p', name: 'Preset', profileId: profile.id, model: 'm', params: DEFAULT_PARAMS };
		const settings = normalizeSettings({ profiles: [profile], customProviders: [provider] });
		const result = mergeFullBackupImport({
			settings,
			tasks: [],
			agentConversations: [],
			activeAgentConversationId: null,
			backup: {
				tasks: [],
				agentConversations: [],
				settings: normalizeSettings({
					profiles: [profile],
					customProviders: [{ ...provider, submit: { path: 'backup-route' } }],
					generationPresets: [preset]
				})
			}
		});
		expect(result.settings.customProviders).toEqual(settings.customProviders);
		expect(result.settings.generationPresets[0].profileId).toBe(null);
	});

	test('keeps an orphaned preset unbound even if its missing source ID exists locally', () => {
		const profile = DEFAULT_SETTINGS.profiles[0];
		const preset = {
			id: 'orphan',
			name: 'Orphan',
			profileId: profile.id,
			model: 'orphan-model',
			params: DEFAULT_PARAMS
		};
		const result = mergeFullBackupImport({
			settings: DEFAULT_SETTINGS,
			tasks: [],
			agentConversations: [],
			activeAgentConversationId: null,
			backup: {
				tasks: [],
				agentConversations: [],
				settings: normalizeSettings({
					profiles: [{ ...profile, id: 'other' }],
					generationPresets: [preset]
				})
			}
		});
		expect(result.settings.generationPresets[0].profileId).toBe(null);
	});

	test('rejects oversized imports before reading the file', async () => {
		const file = new File([], 'oversized.zip');
		Object.defineProperty(file, 'size', { value: 129 * 1024 * 1024 });
		let reads = 0;
		file.text = async () => {
			reads++;
			return '{}';
		};
		file.arrayBuffer = async () => {
			reads++;
			return new ArrayBuffer(0);
		};
		await rejects(readTaskImportFile(file), /128 MB/);
		await rejects(readFullBackupImportFile(file), /128 MB/);
		expect(reads).toBe(0);
	});

	test('rejects repeated ZIP references whose restored media would exceed the limit', async () => {
		const manifest = {
			version: 1,
			exportedAt: 1,
			settings: DEFAULT_SETTINGS,
			tasks: [{ ...task('repeated'), images: Array(200).fill('shared.png') }]
		};
		const file = new File(
			[
				createZipBlob([
					{ path: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(manifest)) },
					{ path: 'shared.png', data: new Uint8Array(1024 * 1024) }
				])
			],
			'repeated.zip'
		);
		await rejects(readFullBackupImportFile(file), /128 MB/);
	});
	test('builds a JSON task export file', async () => {
		const file = buildTasksExportFile([task('a')], 123);
		const parsed = JSON.parse(await file.blob.text()) as { version: number; exportedAt: number; tasks: TaskRecord[] };

		expect(file.fileName).toBe('imageport-tasks.json');
		expect(file.blob.type.startsWith('application/json')).toBe(true);
		expect(parsed.version).toBe(1);
		expect(parsed.exportedAt).toBe(123);
		expect(parsed.tasks.map((item) => item.id)).toEqual(['a']);
	});

	test('creates safe export names for filenames', () => {
		expect(createSafeExportName('  我的/收藏:01 ? ')).toBe('我的-收藏-01');
		expect(createSafeExportName('')).toBe('imageport');
	});

	test('builds a full backup zip with a stable file name', async () => {
		const file = buildFullBackupExportFile({
			tasks: [task('a')],
			settings: DEFAULT_SETTINGS,
			agentConversations: [],
			exportedAt: 123,
			now: new Date('2026-06-11T08:09:10Z')
		});
		const entries = readStoredZipEntries(new Uint8Array(await file.blob.arrayBuffer()));
		const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json'))) as { exportedAt: number };

		expect(file.fileName).toBe('imageport-backup-2026-06-11-08-09-10.zip');
		expect(file.blob.type).toBe('application/zip');
		expect(manifest.exportedAt).toBe(123);
		expect(entries.has('tasks/a/outputs/1.png')).toBe(true);
	});

	test('reads full backup imports and keeps parent-owned merge results explicit', async () => {
		const backupSettings: AppSettings = {
			...DEFAULT_SETTINGS,
			savedPrompts: [
				{ id: 'light', name: '光线', text: '旧版光线' },
				{ id: 'color', name: '配色', text: '暖色调' }
			],
			profiles: [{ ...DEFAULT_SETTINGS.profiles[0], id: 'backup-profile', name: 'Backup Profile' }],
			activeProfileId: 'backup-profile'
		};
		const backup = buildFullBackupExportFile({
			tasks: [task('imported', 200)],
			settings: backupSettings,
			agentConversations: [],
			exportedAt: 123,
			now: new Date('2026-06-11T08:09:10Z')
		});
		const parsed = await readFullBackupImportFile(new File([backup.blob], 'backup.zip'));
		const livePrompt = { id: 'light', name: '光线', text: '柔和侧光' };
		const result = mergeFullBackupImport({
			backup: parsed,
			tasks: [task('existing', 100)],
			settings: { ...DEFAULT_SETTINGS, savedPrompts: [livePrompt] },
			agentConversations: [],
			activeAgentConversationId: null
		});

		expect(result.summary.addedCount).toBe(1);
		expect(result.summary.skippedDuplicateCount).toBe(0);
		expect(result.summary.tasks.map((item) => item.id)).toEqual(['imported', 'existing']);
		expect(result.settings.profiles.some((profile) => profile.id === 'backup-profile')).toBe(true);
		expect(result.settings.activeProfileId).toBe(DEFAULT_SETTINGS.activeProfileId);
		expect(result.settings.savedPrompts).toEqual([livePrompt, backupSettings.savedPrompts[1]]);
		expect(result.activeAgentConversationId).toBe(null);
	});

	test('merges after a delayed import read without losing a completed task or newly created history', async () => {
		let tasks = [{ ...task('existing'), status: 'running' as TaskRecord['status'], images: [] as string[] }];
		let finish!: (text: string) => void;
		const file = new File([], 'tasks.json');
		file.text = () =>
			new Promise((resolve) => {
				finish = resolve;
			});
		const parsing = readTaskImportFile(file);
		tasks = [{ ...task('existing'), images: ['completed-during-import'] }, task('new-during-import', 300)];
		finish(JSON.stringify({ tasks: [task('imported', 200)] }));
		const imported = await parsing;
		const media = createTaskMediaController({
			getTasks: () => tasks,
			loadTask: async () => null,
			loadAllPreviews: async () => [task('existing'), task('unloaded')],
			onError() {}
		});
		await media.withAllPreviews((current) => {
			tasks = createTaskImportSummary(current, imported).tasks;
		});
		expect(tasks.find((item) => item.id === 'existing')?.images).toEqual(['completed-during-import']);
		expect(tasks.find((item) => item.id === 'existing')?.status).toBe('done');
		expect(new Set(tasks.map((item) => item.id))).toEqual(
			new Set(['existing', 'new-during-import', 'imported', 'unloaded'])
		);
	});

	test('merges backup tasks and Agent state from the time parsing finishes', async () => {
		const oldConversation = { id: 'live', title: 'older backup', messages: [], rounds: [], createdAt: 1, updatedAt: 1 };
		const blob = buildFullBackupExportFile({
			tasks: [task('existing'), task('imported')],
			settings: DEFAULT_SETTINGS,
			agentConversations: [oldConversation]
		}).blob;
		let finish!: (bytes: ArrayBuffer) => void;
		const file = new File([], 'backup.zip');
		file.arrayBuffer = () =>
			new Promise((resolve) => {
				finish = resolve;
			});
		const parsing = readFullBackupImportFile(file);
		const conversation = {
			id: 'live',
			title: 'finished during import',
			messages: [],
			rounds: [],
			createdAt: 1,
			updatedAt: 2
		};
		finish(await blob.arrayBuffer());
		const backup = await parsing;
		const result = mergeFullBackupImport({
			backup,
			tasks: [{ ...task('existing'), images: ['new-result'] }],
			settings: DEFAULT_SETTINGS,
			agentConversations: [conversation],
			activeAgentConversationId: 'live'
		});
		expect(result.summary.tasks.find((item) => item.id === 'existing')?.images).toEqual(['new-result']);
		expect(result.summary.skippedDuplicateCount).toBe(1);
		expect(result.agentConversations).toEqual([conversation]);
		expect(result.activeAgentConversationId).toBe('live');
	});

	test('rejects a backup with missing or empty media instead of returning a successful summary', async () => {
		const backup = buildFullBackupExportFile({
			tasks: [task('a')],
			settings: DEFAULT_SETTINGS,
			agentConversations: []
		});
		const entries = readStoredZipEntries(new Uint8Array(await backup.blob.arrayBuffer()));
		for (const empty of [false, true]) {
			const files = [...entries]
				.filter(([path]) => empty || path !== 'tasks/a/outputs/1.png')
				.map(([path, data]) => ({ path, data: empty && path === 'tasks/a/outputs/1.png' ? new Uint8Array() : data }));
			await rejects(
				readFullBackupImportFile(new File([createZipBlob(files)], 'incomplete.zip')),
				/tasks\/a\/outputs\/1\.png/
			);
		}
	});
});
