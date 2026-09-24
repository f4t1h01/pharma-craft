import type { MoleculeProperties, SystemHealthResponse } from '@pharma/contracts';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json' },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body?.message ?? `HTTP ${res.status}`);
  return body as T;
}

export const api = {
  health: () => request<SystemHealthResponse>('/health'),
  properties: (smiles: string) =>
    request<MoleculeProperties>('/molecules/properties', {
      method: 'POST',
      body: JSON.stringify({ smiles }),
    }),
};
