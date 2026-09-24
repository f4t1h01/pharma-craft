import type { MoleculeProperties, SystemHealthResponse } from '@pharma/contracts';
import { type FormEvent, useEffect, useState } from 'react';
import { api } from './api';

const PARACETAMOL = 'CC(=O)Nc1ccc(O)cc1';

const ROWS: [keyof MoleculeProperties, string][] = [
  ['formula', 'Molecular formula'],
  ['molecularWeight', 'Molecular weight, g/mol'],
  ['formalCharge', 'Formal charge'],
  ['hBondDonors', 'H-bond donors'],
  ['hBondAcceptors', 'H-bond acceptors'],
  ['logP', 'logP (Crippen)'],
  ['tpsa', 'TPSA, Å²'],
  ['rotatableBonds', 'Rotatable bonds'],
  ['ringCount', 'Rings'],
  ['heavyAtomCount', 'Heavy atoms'],
  ['canonicalSmiles', 'Canonical SMILES'],
];

export function App() {
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [smiles, setSmiles] = useState(PARACETAMOL);
  const [props, setProps] = useState<MoleculeProperties | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      setProps(await api.properties(smiles));
    } catch (err) {
      setProps(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <main className="mx-auto max-w-4xl p-10 font-sans text-slate-900">
      <h1 className="text-3xl font-semibold">PharmaCraft</h1>
      <p className="mt-1 text-sm text-slate-500">
        api: {health ? health.api.status : 'down'} · chem-engine:{' '}
        {health ? health.chemEngine.status : 'unknown'}
      </p>

      <form onSubmit={onSubmit} className="mt-8 flex gap-3">
        <input
          value={smiles}
          onChange={(e) => setSmiles(e.target.value)}
          className="flex-1 rounded border border-slate-300 px-3 py-2 font-mono"
          placeholder="SMILES"
        />
        <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">
          Calculate
        </button>
      </form>

      {error && <p className="mt-4 text-red-600">{error}</p>}

      {props && (
        <table className="mt-6 w-full text-left">
          <tbody>
            {ROWS.map(([key, label]) => (
              <tr key={key} className="border-b border-slate-100">
                <th className="py-2 font-normal text-slate-500">{label}</th>
                <td className="py-2 font-mono">{String(props[key])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
