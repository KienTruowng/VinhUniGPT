import * as Picker from 'expo-document-picker';
import * as Images from 'expo-image-picker';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { ApiClient } from '../../api/client';

const maximum = 20 * 1024 * 1024;
const types: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png',
};
export type UploadAsset = { uri: string; name: string; size: number; mime: string };

export function validateAsset(uri: string, name: string, size?: number): UploadAsset {
  if (!uri.startsWith('file://')) throw new Error('Tệp chưa được sao chép vào vùng tạm của ứng dụng.');
  const extension = name.split('.').at(-1)?.toLowerCase() ?? '';
  const mime = types[extension];
  if (!mime) throw new Error('Chỉ hỗ trợ PDF, DOCX, JPEG và PNG.');
  const length = size ?? new File(uri).size;
  if (!length || length > maximum) throw new Error('Tệp phải có kích thước từ 1 byte đến 20 MB.');
  return { uri, name: name.replace(/[\\/\r\n]/g, '_'), size: length, mime };
}

export async function pickDocument() {
  const result = await Picker.getDocumentAsync({
    type: [types.pdf!, types.docx!], copyToCacheDirectory: true, multiple: false,
  });
  const item = result.assets?.[0];
  return item ? validateAsset(item.uri, item.name, item.size) : undefined;
}

export async function pickImage(camera: boolean) {
  if (camera && !(await Images.requestCameraPermissionsAsync()).granted) {
    throw new Error('Chưa cấp quyền sử dụng camera.');
  }
  const options: Images.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85, exif: false };
  const result = await (camera ? Images.launchCameraAsync(options) : Images.launchImageLibraryAsync(options));
  const item = result.assets?.[0];
  if (!item) return undefined;
  try {
    const context = ImageManipulator.manipulate(item.uri);
    if (item.width > 3200 || item.height > 3200) {
      context.resize(item.width >= item.height ? { width: 3200 } : { height: 3200 });
    }
    const image = await context.renderAsync();
    const output = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.88 });
    try { return validateAsset(output.uri, 'Tai-lieu.jpg'); }
    catch (error) { new File(output.uri).delete(); throw error; }
    finally { image.release(); context.release(); }
  } finally {
    const original = new File(item.uri);
    if (original.exists) original.delete();
  }
}

export function removeAsset(asset?: UploadAsset) {
  if (!asset) return;
  try {
    const file = new File(asset.uri);
    if (file.exists) file.delete();
  } catch { /* The picker cache is outside the persistent app data. */ }
}

export async function uploadAsset(api: ApiClient, asset: UploadAsset, attachment: boolean, signal: AbortSignal) {
  const body = new FormData();
  body.append('file', new File(asset.uri), asset.name);
  if (!attachment) {
    body.append('name', asset.name);
    body.append('user', 'local');
  }
  return api.json<{ source_id?: string; task_id: string; attachment_id?: string }>(
    attachment ? '/api/store_attachment' : '/api/upload', { method: 'POST', body, signal },
  );
}
