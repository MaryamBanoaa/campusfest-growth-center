/**
 * Workspace context: one in-browser database, one as-of date, one version counter.
 * Any mutation bumps `version`, which recomputes every memoised query on screen and schedules a save.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Db } from './data/db';
import type { ImportReport } from './data/ingest';
import { getEvent, type EventInfo } from './data/metrics';
import { factoryReset, importFiles, openWorkspace, persistNow, reloadOriginal } from './data/store';

export type SaveState = 'saved' | 'saving' | 'error';
export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
}

interface Workspace {
  db: Db;
  version: number;
  asOf: string;
  event: EventInfo;
  setAsOf: (date: string) => void;
  /** run a write, then recompute everything and persist */
  mutate: <T>(fn: (db: Db) => T) => T;
  /** persist without recomputing analytics (used for chat history) */
  persistSoon: () => void;
  saveState: SaveState;
  lastSavedAt: number | null;
  route: string;
  navigate: (path: string) => void;
  copilotOpen: boolean;
  setCopilotOpen: (open: boolean) => void;
  /** open the copilot and (optionally) send a question straight away */
  askCopilot: (question?: string) => void;
  pendingQuestion: { id: number; text: string } | null;
  clearPendingQuestion: () => void;
  toast: (text: string, kind?: Toast['kind']) => void;
  toasts: Toast[];
  doReloadOriginal: () => Promise<ImportReport>;
  doImportFiles: (files: File[]) => Promise<ImportReport>;
  doFactoryReset: () => Promise<void>;
  initialReport: ImportReport | null;
  restored: boolean;
}

const Ctx = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const w = useContext(Ctx);
  if (!w) throw new Error('Workspace not ready');
  return w;
}

/** Memoised read that recomputes whenever data or the as-of date changes. */
export function useData<T>(fn: (db: Db, asOf: string) => T, deps: unknown[] = []): T {
  const { db, version, asOf } = useWorkspace();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => fn(db, asOf), [db, version, asOf, ...deps]);
}

const readRoute = () => (window.location.hash.replace(/^#/, '') || '/overview');

export function WorkspaceProvider({ children, fallback }: { children: ReactNode; fallback: (state: { error: string | null }) => ReactNode }) {
  const [db, setDb] = useState<Db | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [asOf, setAsOfState] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [route, setRoute] = useState(readRoute());
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<{ id: number; text: string } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [initialReport, setInitialReport] = useState<ImportReport | null>(null);
  const [restored, setRestored] = useState(false);
  const timer = useRef<number | null>(null);
  const dbRef = useRef<Db | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    openWorkspace()
      .then((r) => {
        dbRef.current = r.db;
        setDb(r.db);
        setAsOfState(r.db.getAsOf());
        setInitialReport(r.report);
        setRestored(r.restored);
        (window as any).__growthCenter = { db: r.db }; // handy for debugging and end-to-end tests
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const flush = useCallback(async () => {
    const d = dbRef.current;
    if (!d) return;
    try {
      await persistNow(d);
      setSaveState('saved');
      setLastSavedAt(Date.now());
    } catch {
      setSaveState('error');
    }
  }, []);

  const schedule = useCallback(() => {
    setSaveState('saving');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void flush();
    }, 350);
  }, [flush]);

  // Never lose the last edit: flush when the tab is hidden or closed.
  useEffect(() => {
    const onHide = () => {
      if (timer.current) {
        window.clearTimeout(timer.current);
        timer.current = null;
        void flush();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [flush]);

  const toast = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3200);
  }, []);

  const value = useMemo<Workspace | null>(() => {
    if (!db) return null;
    return {
      db,
      version,
      asOf,
      event: getEvent(db),
      setAsOf: (date: string) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        db.setAsOf(date);
        setAsOfState(date);
        schedule();
      },
      mutate: (fn) => {
        const out = fn(db);
        setVersion((v) => v + 1);
        schedule();
        return out;
      },
      persistSoon: schedule,
      saveState,
      lastSavedAt,
      route,
      navigate: (path: string) => {
        window.location.hash = path;
      },
      copilotOpen,
      setCopilotOpen,
      askCopilot: (question?: string) => {
        setCopilotOpen(true);
        if (question) setPendingQuestion({ id: Date.now(), text: question });
      },
      pendingQuestion,
      clearPendingQuestion: () => setPendingQuestion(null),
      toast,
      toasts,
      doReloadOriginal: async () => {
        const report = await reloadOriginal(db);
        setAsOfState(db.getAsOf());
        setVersion((v) => v + 1);
        schedule();
        return report;
      },
      doImportFiles: async (files: File[]) => {
        const report = await importFiles(db, files);
        setAsOfState(db.getAsOf());
        setVersion((v) => v + 1);
        schedule();
        return report;
      },
      doFactoryReset: async () => {
        if (timer.current) window.clearTimeout(timer.current);
        await factoryReset();
        window.location.hash = '/overview';
        window.location.reload();
      },
      initialReport,
      restored,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, version, asOf, saveState, lastSavedAt, route, copilotOpen, pendingQuestion, toasts, initialReport, restored]);

  if (!value) return <>{fallback({ error })}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
