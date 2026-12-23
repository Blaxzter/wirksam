<script setup lang="ts">
/**
 * The link of an open list in its details: the address itself, copy, the QR
 * code to hang up (shown on request), a notice with it to print, and the
 * preview of the page it opens. Copying is what people come for, so it is the
 * filled button; on a phone its own share sheet takes that place, across both
 * columns.
 */
import { computed, ref, useId } from 'vue'

import { Check, Copy, Eye, Printer, QrCode, Share2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useNativeShare } from '@/composables/useNativeShare'

import { Button } from '@/components/ui/button'

import SharedListQrCode from '@/components/shared-lists/SharedListQrCode.vue'

import type { SharedListDetail } from '@/client/types.gen'
import { sharedListUrl } from '@/lib/shared-lists'

const props = defineProps<{
  list: Pick<SharedListDetail, 'id' | 'code' | 'title'>
  /** Its link was just copied. */
  copied?: boolean
}>()

const emit = defineEmits<{
  copy: []
  preview: []
  print: []
}>()

const { t } = useI18n()
const qrId = useId()

const url = computed(() => sharedListUrl(props.list.code))
const showQr = ref(false)
const { canShare, share } = useNativeShare()

async function shareLink() {
  const outcome = await share({ title: props.list.title, url: url.value })
  if (outcome === 'failed') emit('copy')
}
</script>

<template>
  <div class="grid gap-3" data-testid="shared-list-link">
    <code class="min-w-0 font-mono text-[13px] break-all select-all" data-testid="shared-list-url">
      {{ url }}
    </code>
    <div class="grid grid-cols-2 gap-2">
      <Button
        v-if="canShare"
        class="col-span-2 h-11"
        data-testid="shared-list-link-share"
        @click="shareLink"
      >
        <Share2 aria-hidden="true" />
        {{ t('sharedLists.actions.share') }}
      </Button>
      <Button
        :variant="canShare ? 'outline' : 'default'"
        class="min-w-0 max-sm:h-11"
        data-testid="shared-list-link-copy"
        @click="emit('copy')"
      >
        <Check v-if="props.copied" aria-hidden="true" />
        <Copy v-else aria-hidden="true" />
        {{ t('sharedLists.actions.copy') }}
      </Button>
      <Button
        variant="outline"
        class="min-w-0 max-sm:h-11"
        :aria-expanded="showQr"
        :aria-controls="qrId"
        data-testid="shared-list-qr-toggle"
        @click="showQr = !showQr"
      >
        <QrCode aria-hidden="true" />
        {{ t('sharedLists.actions.qr') }}
      </Button>
      <Button
        variant="outline"
        class="min-w-0 max-sm:h-11"
        data-testid="shared-list-link-print"
        @click="emit('print')"
      >
        <Printer aria-hidden="true" />
        {{ t('print.printNotice') }}
      </Button>
      <Button
        variant="outline"
        class="min-w-0 max-sm:h-11"
        data-testid="shared-list-link-preview"
        @click="emit('preview')"
      >
        <Eye aria-hidden="true" />
        {{ t('sharedLists.actions.preview') }}
      </Button>
    </div>
    <div :id="qrId" class="empty:hidden">
      <SharedListQrCode v-if="showQr" :url="url" :code="props.list.code" />
    </div>
  </div>
</template>
