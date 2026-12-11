import { createContext, type ReactNode, useContext, useState } from 'react';
import type { Source } from '../api/types';

type Workspace = {
  selected: Source[]; toggle: (source: Source) => void; clear: () => void;
  conversation: string | undefined; open: (id?: string) => void; startChat: () => void; revision: number;
};
const Context = createContext<Workspace | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<Source[]>([]);
  const [conversation, setConversation] = useState<string>();
  const [revision, setRevision] = useState(0);
  const toggle = (source: Source) => setSelected(items => items.some(item => item.id === source.id)
    ? items.filter(item => item.id !== source.id) : [...items, source].slice(0, 10));
  const open = (id?: string) => { setConversation(id); setRevision(value => value + 1); };
  const clear = () => setSelected([]);
  const startChat = () => { clear(); open(); };
  return <Context.Provider value={{ selected, toggle, clear, conversation, open, startChat, revision }}>
    {children}
  </Context.Provider>;
}

export function useWorkspace() {
  const workspace = useContext(Context);
  if (!workspace) throw new Error('WorkspaceProvider is required.');
  return workspace;
}
