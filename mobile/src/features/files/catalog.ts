import { encode, type ApiClient } from '../../api/client';
import type { Catalog } from '../../api/types';

export const libraryPath = '/api/vinhgpt/library';
export const scopes = { personal: 'Cá nhân', public: 'Công khai trong trường',
  staff_only: 'Chỉ cán bộ', admin_only: 'Chỉ quản trị' };
export const statuses = { ready: 'Sẵn sàng', processing: 'Đang xử lý', failed: 'Xử lý lỗi' };
export const roleNames = { student: 'Sinh viên', staff: 'Giảng viên / Cán bộ', admin: 'Quản trị viên' };
export const englishRoles: Record<keyof typeof roleNames, string> = {
  student: 'Student', staff: 'Faculty / Staff', admin: 'Administrator',
};
export const englishScopes: Record<keyof typeof scopes, string> = {
  personal: 'Personal', public: 'Campus-wide', staff_only: 'Staff only', admin_only: 'Administrators only',
};
export const englishStatuses: Record<keyof typeof statuses, string> = {
  ready: 'Ready', processing: 'Processing', failed: 'Processing failed',
};

export async function catalogSource(api: ApiClient, id: string, signal: AbortSignal) {
  const query = `${libraryPath}?limit=100&source_id=${encode(id)}`;
  // Older pilot images ignore the source filter and return normal catalog pages.
  for (let offset = 0; !signal.aborted; offset += 100) {
    const page: Catalog = await api.json(`${query}&offset=${offset}`, { signal });
    const source = page.sources.find(item => item.id === id);
    if (source || !page.has_more) return source;
  }
  return undefined;
}
