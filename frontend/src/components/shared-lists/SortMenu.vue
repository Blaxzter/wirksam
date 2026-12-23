<script setup lang="ts" generic="K extends string">
/**
 * What a phone shows in place of sortable column headers: one button beside the
 * search field, with a menu of the columns and the two directions. A new column
 * starts in its own direction, as a header click would.
 *
 * The slot takes the page's rare actions, below the sorting, so that they do not
 * each need a row of their own above the list. An item there that opens a
 * dialog does so through the slot's `after`.
 */
import { ArrowUpDown, Ellipsis } from '@lucide/vue'
import type { AcceptableValue } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { type MenuAction, useMenuAction } from '@/composables/useMenuAction'
import type { SortDir } from '@/composables/useTableQuery'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

const props = defineProps<{
  options: readonly { value: K; label: string }[]
  sort: K
  dir: SortDir
}>()

const emit = defineEmits<{ sort: [key: K, dir?: SortDir] }>()

const slots = defineSlots<{
  /** More actions; `after` runs one once the menu has closed. */
  default?: (props: { after: MenuAction['after'] }) => unknown
}>()

const DIRS: readonly { value: SortDir; key: string }[] = [
  { value: 'asc', key: 'common.sort.ascending' },
  { value: 'desc', key: 'common.sort.descending' },
]

const { t } = useI18n()
const menu = useMenuAction()

function sortBy(value: AcceptableValue) {
  const option = props.options.find((o) => o.value === value)
  if (option && option.value !== props.sort) emit('sort', option.value)
}

function turn(value: AcceptableValue) {
  if (value !== props.dir && (value === 'asc' || value === 'desc')) emit('sort', props.sort, value)
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button
        variant="outline"
        size="icon"
        class="size-11 shrink-0"
        :aria-label="slots.default ? t('sharedLists.actions.sortAndMore') : t('common.sort.label')"
        data-testid="sort-menu"
      >
        <Ellipsis v-if="slots.default" aria-hidden="true" />
        <ArrowUpDown v-else aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-52" @close-auto-focus="menu.onCloseAutoFocus">
      <DropdownMenuLabel>{{ t('common.sort.label') }}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        :model-value="props.sort"
        :aria-label="t('common.sort.label')"
        @update:model-value="sortBy"
      >
        <DropdownMenuRadioItem
          v-for="option in props.options"
          :key="option.value"
          :value="option.value"
          class="py-2.5"
          :data-testid="`sort-menu-${option.value}`"
        >
          {{ option.label }}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup :model-value="props.dir" @update:model-value="turn">
        <DropdownMenuRadioItem
          v-for="direction in DIRS"
          :key="direction.value"
          :value="direction.value"
          class="py-2.5"
          :data-testid="`sort-menu-${direction.value}`"
        >
          {{ t(direction.key) }}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <template v-if="slots.default">
        <DropdownMenuSeparator />
        <slot :after="menu.after" />
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
