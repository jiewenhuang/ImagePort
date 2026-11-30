import { isStoredTaskMedia } from './task-media';
import type { TaskMediaFile, TaskRecord } from './types';

// ZIP/JSON transfers currently assemble media in memory. Bound them before reading originals.
export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;

export interface TaskBackupFootprint {
	payloadBytes: number;
	imageRefs: string | null;
}

export function assertBackupSize(bytes: number): void {
	if (!Number.isFinite(bytes) || bytes < 0) throw new Error('无法确定备份大小，已停止本次操作');
	if (bytes > MAX_BACKUP_BYTES) {
		throw new Error('整包备份超过 128 MB 上限。请改用系统文件备份保留应用数据目录，或分别下载需要的图片。');
	}
}

/** Conservative size estimate; only metadata and file sizes are read, never image contents. */
export async function checkBackupFootprint(
	rows: TaskBackupFootprint[],
	currentTasks: TaskRecord[],
	measureFile: (file: TaskMediaFile) => Promise<number | null>
): Promise<void> {
	let total = 0;
	const add = (bytes: number) => {
		assertBackupSize(bytes);
		total += bytes;
		assertBackupSize(total);
	};
	// Reject large legacy base64 payloads before even parsing their file references.
	for (const row of rows) add(row.payloadBytes);
	for (const task of currentTasks) {
		add((task.rawResponsePayload?.length ?? 0) * 3 + task.prompt.length * 3 + 4096);
		for (const url of [
			...task.images,
			...(task.thumbnailImages ?? []),
			...task.streamPartialImageIds,
			...task.inputImages.map((image) => image.dataUrl),
			...(task.mask ? [task.mask.dataUrl] : [])
		])
			add(url.length * 3);
	}
	const sizes = new Map<string, number | null>();
	for (const row of rows) {
		if (!row.imageRefs) continue;
		const value = JSON.parse(row.imageRefs);
		const media = { ...value, thumbnails: value.thumbnails ?? [] };
		if (!isStoredTaskMedia(media)) throw new Error('历史图片引用无法读取，已停止备份');
		const files = [...media.outputs, ...media.inputs, ...(media.partials ?? []), ...(media.mask ? [media.mask] : [])];
		for (const file of [...files, ...media.thumbnails]) {
			if (file.mime === 'inline/data-url') continue; // Already counted in the database payload.
			if (!sizes.has(file.path)) sizes.set(file.path, await measureFile(file));
			const size = sizes.get(file.path);
			if (size == null) {
				if (files.includes(file)) throw new Error(`无法读取备份图片：${file.path}`);
				continue; // Missing thumbnails can be regenerated from originals.
			}
			// JSON exports use base64; count each occurrence even when tasks share a file.
			add(Math.ceil(size / 3) * 4 + 128);
		}
	}
}
