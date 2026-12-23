import { ref } from 'vue'

import { defineStore } from 'pinia'

export interface DialogConfig {
  title?: string
  text: string
  confirmText?: string
  cancelText?: string
  type?: 'confirm' | 'alert' | 'info'
  variant?: 'default' | 'destructive' | 'secondary'
  /**
   * Where focus goes once the dialog has closed, if the control that opened it
   * is gone by then: the confirmed action removed it. Otherwise focus goes back
   * to that control, as it always does.
   */
  focusInstead?: () => void
}

export interface DialogState extends DialogConfig {
  isOpen: boolean
  onConfirm?: () => void | Promise<void>
  onCancel?: () => void | Promise<void>
}

export const useDialogStore = defineStore('dialog', () => {
  const dialog = ref<DialogState>({
    isOpen: false,
    title: '',
    text: '',
    type: 'confirm',
    variant: 'default',
  })

  /** Answers the open question with "no": every way out that is not a button. */
  let settleOpen: (() => void) | null = null

  /**
   * Shows `config` until a button, `close()` or the next question settles it.
   * It always settles, so a caller waiting for the answer is never left hanging.
   */
  const show = <T>(config: DialogConfig, answers: { yes: T; no: T; asks: boolean }): Promise<T> => {
    settleOpen?.()
    return new Promise((resolve) => {
      const settle = (answer: T) => {
        // A handler kept from an earlier dialog must not close the current one.
        if (settleOpen !== cancel) return
        settleOpen = null
        dialog.value.isOpen = false
        resolve(answer)
      }
      const cancel = () => settle(answers.no)
      settleOpen = cancel
      dialog.value = {
        ...config,
        isOpen: true,
        type: config.type || 'confirm',
        variant: config.variant || 'default',
        onConfirm: () => settle(answers.yes),
        ...(answers.asks ? { onCancel: cancel } : {}),
      }
    })
  }

  const confirm = (config: DialogConfig): Promise<boolean> =>
    show(config, { yes: true, no: false, asks: true })

  const alert = (config: Omit<DialogConfig, 'type'>): Promise<void> =>
    show({ ...config, type: 'alert' }, { yes: undefined, no: undefined, asks: false })

  /** Closes without a yes: the X, Escape, a tap outside, or the page itself. */
  const close = () => settleOpen?.()

  return {
    dialog,
    confirm,
    alert,
    close,
  }
})
