'use client';

import * as Dialog from '@radix-ui/react-dialog';

export function ConfirmAction({ open, onClose, onConfirm, title, description, label, busy = false }: {
  open: boolean; onClose: () => void; onConfirm: () => void; title: string; description: string; label: string; busy?: boolean;
}) {
  return <Dialog.Root open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-panel" role="alertdialog">
        <Dialog.Title className="dialog-heading">{title}</Dialog.Title>
        <Dialog.Description className="confirm-description">{description}</Dialog.Description>
        <div className="form-actions">
          <Dialog.Close asChild><button type="button" className="button button-subtle" disabled={busy}>取消</button></Dialog.Close>
          <button type="button" className="button button-danger" disabled={busy} onClick={onConfirm}>{busy ? '处理中…' : label}</button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
