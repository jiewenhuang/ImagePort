import { writeFile } from '@tauri-apps/plugin-fs';
import { save, type DialogFilter, type SaveDialogOptions } from '@tauri-apps/plugin-dialog';
import { extensionFromDataUrl } from '$lib/domain/download';
import { dataUrlToBytes } from './image-files';
import { canUseTauriPlugins } from './runtime';

export interface SaveBytesWithDialogOptions {
	fileName: string;
	bytes: Uint8Array;
	filter?: DialogFilter;
	save?: (options: SaveDialogOptions) => Promise<string | null>;
	write?: (path: string, bytes: Uint8Array) => Promise<void>;
}

export async function saveBytesWithDialog(options: SaveBytesWithDialogOptions): Promise<boolean> {
	const saveFile = options.save ?? save;
	const writeBytes = options.write ?? defaultWriteFile;
	const { filter } = options;
	const dialog: SaveDialogOptions = { defaultPath: options.fileName, filters: filter ? [filter] : undefined };
	let path = await saveFile(dialog);
	while (path && filter) {
		const lowerPath = path.toLowerCase();
		if (filter.extensions.some((ext) => lowerPath.endsWith(`.${ext}`))) break;
		// The dialog grants write access and checks for overwrites at the exact confirmed path.
		path = await saveFile({ ...dialog, defaultPath: `${path}.${filter.extensions[0]}`, title: '确认图片文件名' });
	}
	if (!path) return false;
	await writeBytes(path, options.bytes);
	return true;
}

export async function saveDataUrlToFile(dataUrl: string, fileName: string): Promise<boolean> {
	const { bytes, mime } = dataUrlToBytes(dataUrl);
	if (canUseTauriPlugins()) {
		const ext = extensionFromDataUrl(dataUrl);
		const filter =
			ext === 'jpg'
				? { name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] }
				: { name: `${ext.toUpperCase()} 图片`, extensions: [ext] };
		return saveBytesWithDialog({ fileName, bytes, filter });
	}
	downloadBlobInBrowser(new Blob([bytes], { type: mime }), fileName);
	return true;
}

export async function saveBlobToFile(blob: Blob, fileName: string): Promise<boolean> {
	if (canUseTauriPlugins()) {
		return saveBytesWithDialog({ fileName, bytes: new Uint8Array(await blob.arrayBuffer()) });
	}
	downloadBlobInBrowser(blob, fileName);
	return true;
}

async function defaultWriteFile(path: string, bytes: Uint8Array): Promise<void> {
	await writeFile(path, bytes);
}

function downloadBlobInBrowser(blob: Blob, fileName: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = fileName;
	document.body.append(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}
