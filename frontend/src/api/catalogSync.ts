import { apiClient } from './client';

export interface CatalogManifest {
  version: string;
  game_version?: string;
  published_at?: string;
  source?: string;
  asset_name?: string;
  sha256?: string;
}

export interface CatalogReleaseInfo {
  tag_name: string;
  name: string;
  published_at: string;
  asset_name: string;
  asset_size: number;
  digest?: string;
  download_url: string;
}

export interface CatalogSyncStatus {
  repo: string;
  installed: boolean;
  manifest?: CatalogManifest;
  stats: {
    pals: number;
    items: number;
    passives: number;
    technologies: number;
    skills?: number;
    skins?: number;
    overlay_active: boolean;
    overlay_version?: string;
  };
  asset_counts: {
    pals: number;
    items: number;
    skins: number;
  };
  latest_release?: CatalogReleaseInfo;
  update_available: boolean;
  check_error?: string;
}

export const catalogSyncApi = {
  status: async (check = false): Promise<CatalogSyncStatus> => {
    const { data } = await apiClient.get(`/system/catalog/status${check ? '?check=true' : ''}`);
    return data.data;
  },
  sync: async (): Promise<CatalogSyncStatus> => {
    const { data } = await apiClient.post('/system/catalog/sync');
    return data.data;
  },
  upload: async (file: File): Promise<CatalogSyncStatus> => {
    const form = new FormData();
    form.append('file', file);
    const { data } = await apiClient.post('/system/catalog/upload', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data.data;
  },
  reset: async (): Promise<CatalogSyncStatus> => {
    const { data } = await apiClient.post('/system/catalog/reset');
    return data.data;
  },
};
