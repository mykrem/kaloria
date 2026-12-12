import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Button, Sheet } from './ui';

interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

const Ctx = createContext<(o: ConfirmOptions) => Promise<boolean>>(async () => false);

/** Saját megerősítő ablak a böngésző confirm() helyett: `if (await confirm({...})) …` */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const ask = useCallback(
    (o: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setOpts(o);
      }),
    [],
  );
  const done = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };
  return (
    <Ctx.Provider value={ask}>
      {children}
      <Sheet
        open={!!opts}
        onClose={() => done(false)}
        title={opts?.title ?? ''}
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => done(false)}>
              {opts?.cancelLabel ?? 'Mégse'}
            </Button>
            <Button variant={opts?.danger ? 'danger' : 'primary'} block onClick={() => done(true)}>
              {opts?.confirmLabel ?? 'Rendben'}
            </Button>
          </div>
        }
      >
        {opts?.message && (
          <div className="text-sm text-muted" data-testid="confirm-message">
            {opts.message}
          </div>
        )}
      </Sheet>
    </Ctx.Provider>
  );
}

export const useConfirm = () => useContext(Ctx);
