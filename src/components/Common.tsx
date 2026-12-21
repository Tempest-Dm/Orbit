import { useEffect, useRef, type ReactNode } from 'react';
export function Icon({ name }: { name: string }) {
  return (
    <svg aria-hidden="true">
      <use href={'#' + name} />
    </svg>
  );
}
export function Modal({
  title,
  close,
  children,
  workspace = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  workspace?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => {
      d?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={'modal' + (workspace ? ' tool-workspace' : '')}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="icon-btn" onClick={close} aria-label="Fechar">
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
