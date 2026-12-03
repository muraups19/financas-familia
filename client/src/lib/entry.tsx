import { createContext, useContext, useState, type ReactNode } from 'react';
import { EntryForm, type EntryPreset } from '../forms/EntryForm.tsx';
import type { Movement } from './types.ts';

interface EntryApi { openNew: (preset?: EntryPreset) => void; openEdit: (m: Movement) => void }
const Ctx = createContext<EntryApi>({ openNew: () => {}, openEdit: () => {} });

/** Global quick-entry sheet available from anywhere (sidebar, tab bar, page buttons). */
export function EntryProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; editing: Movement | null; preset?: EntryPreset }>({ open: false, editing: null });
  return (
    <Ctx.Provider value={{ openNew: (preset) => setState({ open: true, editing: null, preset }), openEdit: (m) => setState({ open: true, editing: m }) }}>
      {children}
      <EntryForm open={state.open} editing={state.editing} preset={state.preset} onClose={() => setState((s) => ({ ...s, open: false }))} />
    </Ctx.Provider>
  );
}
export const useEntry = () => useContext(Ctx);
