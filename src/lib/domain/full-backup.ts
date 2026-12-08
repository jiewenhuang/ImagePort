import { assertTaskMediaLoaded } from './task-media';
import { dataUrlToDownloadBytes, extensionFromDataUrl } from './download';
import type { AgentConversation } from './agent';
import type { AppSettings } from './settings';
import type { InputImage, MaskDraft, TaskRecord } from './types';

export interface FullBackupManifest {
	version: 1;
	exportedAt: number;
	settings: AppSettings;
	agentConversations?: AgentConversation[];
	tasks: Array<
		Omit<TaskRecord, 'images' | 'thumbnailImages' | 'inputImages' | 'mask'> & {
			images: string[];
			thumbnailImages?: string[];
			inputImages: Array<Omit<InputImage, 'dataUrl'> & { dataUrl: string }>;
			mask: (Omit<MaskDraft, 'dataUrl'> & { dataUrl: string }) | null;
		}
	>;
}

export interface FullBackupFile {
	path: string;
	data: Uint8Array;
}

export interface FullBackupPayload {
	manifest: FullBackupManifest;
	files: FullBackupFile[];
}

export function parseFullBackupManifest(value: unknown): FullBackupManifest {
	if (!isRecord(value) || value.version !== 1 || !isRecord(value.settings) || !Array.isArray(value.tasks)) {
		throw new Error('备份清单格式或版本不受支持');
	}
	if (value.agentConversations !== undefined && !Array.isArray(value.agentConversations)) {
		throw new Error('备份中的 Agent 会话格式不正确');
	}
	const ids = new Set<string>();
	for (const task of value.tasks) {
		if (
			!isRecord(task) ||
			typeof task.id !== 'string' ||
			!task.id.trim() ||
			typeof task.prompt !== 'string' ||
			!task.prompt.trim() ||
			!isImagePaths(task.images) ||
			!Array.isArray(task.inputImages) ||
			(task.thumbnailImages !== undefined && !isImagePaths(task.thumbnailImages)) ||
			(task.streamPartialImageIds !== undefined && !isImagePaths(task.streamPartialImageIds)) ||
			!task.inputImages.every(
				(image) =>
					isRecord(image) &&
					typeof image.id === 'string' &&
					typeof image.name === 'string' &&
					isImagePath(image.dataUrl)
			) ||
			(task.mask != null &&
				(!isRecord(task.mask) || typeof task.mask.targetImageId !== 'string' || !isImagePath(task.mask.dataUrl)))
		)
			throw new Error('备份中的任务或图片引用格式不正确');
		if (ids.has(task.id)) throw new Error(`备份包含重复任务：${task.id}`);
		ids.add(task.id);
	}
	return value as unknown as FullBackupManifest;
}

export function buildFullBackupPayload(
	tasks: TaskRecord[],
	settings: AppSettings,
	exportedAt = Date.now(),
	agentConversations: AgentConversation[] = []
): FullBackupPayload {
	tasks.forEach(assertTaskMediaLoaded);
	const files: FullBackupFile[] = [];
	const manifestTasks = tasks.map((task) => {
		const taskDir = `tasks/${task.id}`;
		const images = task.images.map((dataUrl, index) =>
			addImageFile(files, `${taskDir}/outputs/${index + 1}.${extensionFromDataUrl(dataUrl)}`, dataUrl)
		);
		const streamPartialImageIds = task.streamPartialImageIds.map((dataUrl, index) =>
			addImageFile(files, `${taskDir}/partials/${index + 1}.${extensionFromDataUrl(dataUrl)}`, dataUrl)
		);
		const thumbnailImages = task.thumbnailImages?.map((dataUrl, index) =>
			addImageFile(files, `${taskDir}/thumbs/${index + 1}.${extensionFromDataUrl(dataUrl)}`, dataUrl)
		);
		const inputImages = task.inputImages.map((image, index) => ({
			...image,
			dataUrl: addImageFile(
				files,
				`${taskDir}/inputs/${index + 1}-${safePathPart(image.name)}.${extensionFromDataUrl(image.dataUrl)}`,
				image.dataUrl
			)
		}));
		const mask = task.mask
			? {
					...task.mask,
					dataUrl: addImageFile(
						files,
						`${taskDir}/masks/${task.mask.targetImageId}.${extensionFromDataUrl(task.mask.dataUrl)}`,
						task.mask.dataUrl
					)
				}
			: null;
		return {
			...task,
			images,
			streamPartialImageIds,
			thumbnailImages,
			inputImages,
			mask
		};
	});

	return {
		manifest: {
			version: 1,
			exportedAt,
			settings,
			agentConversations,
			tasks: manifestTasks
		},
		files
	};
}

export async function restoreFullBackupTasks(
	manifest: FullBackupManifest,
	readFile: (path: string) => Promise<string | null>
): Promise<TaskRecord[]> {
	const tasks: TaskRecord[] = [];
	for (const task of manifest.tasks) {
		const images = await readImageRefs(task.images, readFile);
		const streamPartialImageIds = await readImageRefs(task.streamPartialImageIds ?? [], readFile);
		const thumbnailImages = task.thumbnailImages ? await readImageRefs(task.thumbnailImages, readFile) : [];
		const inputImages = await Promise.all(
			task.inputImages.map(async (image) => ({
				...image,
				dataUrl: await readRequiredImage(image.dataUrl, readFile)
			}))
		);
		const mask = task.mask
			? {
					...task.mask,
					dataUrl: await readRequiredImage(task.mask.dataUrl, readFile)
				}
			: null;
		tasks.push({
			...task,
			images,
			streamPartialImageIds,
			thumbnailImages,
			inputImages,
			mask
		});
	}
	return tasks;
}

export function imageBytesToDataUrl(bytes: Uint8Array, path: string): string {
	const mime =
		path.endsWith('.jpg') || path.endsWith('.jpeg')
			? 'image/jpeg'
			: path.endsWith('.webp')
				? 'image/webp'
				: path.endsWith('.gif')
					? 'image/gif'
					: 'image/png';
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return `data:${mime};base64,${btoa(binary)}`;
}

function addImageFile(files: FullBackupFile[], path: string, dataUrl: string): string {
	files.push({ path, data: dataUrlToDownloadBytes(dataUrl) });
	return path;
}

async function readImageRefs(paths: string[], readFile: (path: string) => Promise<string | null>): Promise<string[]> {
	return Promise.all(paths.map((path) => readRequiredImage(path, readFile)));
}

async function readRequiredImage(path: string, readFile: (path: string) => Promise<string | null>): Promise<string> {
	const image = await readFile(path);
	if (!image) throw new Error(`备份缺少或包含空的图片文件：${path}。未恢复任何任务，请使用完整备份重试。`);
	return image;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isImagePath(value: unknown): value is string {
	return typeof value === 'string' && value.trim().length > 0;
}

function isImagePaths(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(isImagePath);
}

function safePathPart(value: string): string {
	return (
		value
			.trim()
			.replace(/[^a-zA-Z0-9._-]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 48) || 'image'
	);
}
