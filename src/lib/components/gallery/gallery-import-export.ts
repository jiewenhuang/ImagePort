import {
	buildFullBackupPayload,
	imageBytesToDataUrl,
	parseFullBackupManifest,
	restoreFullBackupTasks
} from '$lib/domain/full-backup';
import { normalizeAgentConversations, type AgentConversation } from '$lib/domain/agent';
import { normalizeSettings, type AppSettings } from '$lib/domain/settings';
import { createZipBlob, readStoredZipEntries } from '$lib/domain/zip';
import {
	buildExportedTasks,
	createTaskImportSummary,
	parseImportedTasks,
	type TaskImportSummary
} from '$lib/domain/task-storage';
import type { TaskRecord } from '$lib/domain/types';
import { assertBackupSize } from '$lib/domain/backup-limits';

export interface GalleryExportFile {
	fileName: string;
	blob: Blob;
}

export interface FullBackupExportInput {
	tasks: TaskRecord[];
	settings: AppSettings;
	agentConversations: AgentConversation[];
	exportedAt?: number;
	now?: Date;
}

export interface FullBackupImportInput {
	backup: FullBackupImportData;
	tasks: TaskRecord[];
	settings: AppSettings;
	agentConversations: AgentConversation[];
	activeAgentConversationId: string | null;
}

export interface FullBackupImportData {
	tasks: TaskRecord[];
	settings: AppSettings;
	agentConversations: AgentConversation[];
}

export interface FullBackupImportResult {
	settings: AppSettings;
	agentConversations: AgentConversation[];
	activeAgentConversationId: string | null;
	presetsNeedingConnection: number;
	summary: TaskImportSummary;
}

export function buildTasksExportFile(tasks: TaskRecord[], exportedAt = Date.now()): GalleryExportFile {
	const payload = { ...buildExportedTasks(tasks), exportedAt };
	const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
	assertBackupSize(blob.size);
	return {
		fileName: 'imageport-tasks.json',
		blob
	};
}

export async function readTaskImportFile(file: File): Promise<TaskRecord[]> {
	assertBackupSize(file.size);
	return parseImportedTasks(await file.text());
}

export function buildFullBackupExportFile(input: FullBackupExportInput): GalleryExportFile {
	const exportedAt = input.exportedAt ?? Date.now();
	const payload = buildFullBackupPayload(input.tasks, input.settings, exportedAt, input.agentConversations);
	const manifestBytes = new TextEncoder().encode(JSON.stringify(payload.manifest, null, 2));
	const blob = createZipBlob([{ path: 'manifest.json', data: manifestBytes }, ...payload.files]);
	assertBackupSize(blob.size);
	return {
		fileName: `imageport-backup-${formatBackupTimestamp(input.now ?? new Date())}.zip`,
		blob
	};
}

export async function readFullBackupImportFile(file: File): Promise<FullBackupImportData> {
	assertBackupSize(file.size);
	const entries = readStoredZipEntries(new Uint8Array(await file.arrayBuffer()));
	const manifestBytes = entries.get('manifest.json');
	if (!manifestBytes) throw new Error('备份 ZIP 缺少 manifest.json');
	const manifest = parseFullBackupManifest(JSON.parse(new TextDecoder().decode(manifestBytes)));
	let restoredBytes = manifestBytes.byteLength;
	for (const task of manifest.tasks) {
		for (const path of [
			...task.images,
			...(task.thumbnailImages ?? []),
			...(task.streamPartialImageIds ?? []),
			...task.inputImages.map((image) => image.dataUrl),
			...(task.mask ? [task.mask.dataUrl] : [])
		]) {
			restoredBytes += Math.ceil((entries.get(path)?.byteLength ?? 0) / 3) * 4;
			assertBackupSize(restoredBytes);
		}
	}
	const restoredTasks = await restoreFullBackupTasks(manifest, async (path) => {
		const bytes = entries.get(path);
		return bytes?.length ? imageBytesToDataUrl(bytes, path) : null;
	});
	return {
		tasks: restoredTasks,
		settings: normalizeSettings(manifest.settings),
		agentConversations: manifest.agentConversations ?? []
	};
}

/** Merge only after file parsing and history reads finish, using the current workspace state. */
export function mergeFullBackupImport(input: FullBackupImportInput): FullBackupImportResult {
	const { backup } = input;
	const profilesById = new Map(input.settings.profiles.map((profile) => [profile.id, profile]));
	for (const profile of backup.settings.profiles) {
		if (!profilesById.has(profile.id)) profilesById.set(profile.id, profile);
	}
	const providers = new Map(input.settings.customProviders.map((provider) => [provider.id, provider]));
	const conflictingProviders = new Set<string>();
	for (const provider of backup.settings.customProviders) {
		const local = providers.get(provider.id);
		if (!local) providers.set(provider.id, provider);
		else if (
			JSON.stringify([local.submit, local.editSubmit, local.poll]) !==
			JSON.stringify([provider.submit, provider.editSubmit, provider.poll])
		) {
			conflictingProviders.add(provider.id);
		}
	}
	const backupProfiles = new Map(backup.settings.profiles.map((profile) => [profile.id, profile]));
	const localPresetIds = new Set(input.settings.generationPresets.map((preset) => preset.id));
	const importedPresets = backup.settings.generationPresets
		.filter((preset) => !localPresetIds.has(preset.id))
		.map((preset) => {
			const source = preset.profileId && backupProfiles.get(preset.profileId);
			const target = preset.profileId && profilesById.get(preset.profileId);
			if (
				source &&
				target &&
				source.provider === target.provider &&
				source.apiProtocol === target.apiProtocol &&
				source.apiMode === target.apiMode &&
				source.baseUrl.replace(/\/+$/, '') === target.baseUrl.replace(/\/+$/, '') &&
				!conflictingProviders.has(source.provider)
			)
				return preset;
			return { ...preset, profileId: null };
		});
	const nextSettings = normalizeSettings({
		...backup.settings,
		customProviders: [...providers.values()],
		generationPresets: [...input.settings.generationPresets, ...importedPresets],
		savedPrompts: [...input.settings.savedPrompts, ...backup.settings.savedPrompts],
		profiles: [...profilesById.values()],
		activeProfileId: input.settings.activeProfileId
	});
	let nextAgentConversations = input.agentConversations;
	let nextActiveAgentConversationId = input.activeAgentConversationId;
	if (backup.agentConversations.length) {
		const currentById = new Map(input.agentConversations.map((conversation) => [conversation.id, conversation]));
		for (const conversation of normalizeAgentConversations(backup.agentConversations)) {
			if (!currentById.has(conversation.id)) currentById.set(conversation.id, conversation);
		}
		nextAgentConversations = [...currentById.values()];
		nextActiveAgentConversationId = input.activeAgentConversationId ?? nextAgentConversations[0]?.id ?? null;
	}

	return {
		settings: nextSettings,
		presetsNeedingConnection: importedPresets.filter((preset) => !preset.profileId).length,
		agentConversations: nextAgentConversations,
		activeAgentConversationId: nextActiveAgentConversationId,
		summary: createTaskImportSummary(input.tasks, backup.tasks)
	};
}

export function createSafeExportName(value: string) {
	return (
		value
			.trim()
			.replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 48) || 'imageport'
	);
}

function formatBackupTimestamp(value: Date) {
	return value.toISOString().slice(0, 19).replace(/[:T]/g, '-');
}
