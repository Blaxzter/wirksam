<script setup lang="ts">
import { computed } from 'vue'

import { Users } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { useFormatters } from '@/composables/useFormatters'
import type { PreviewShift } from '@/composables/useShiftPreview'

import Badge from '@/components/ui/badge/Badge.vue'

import { cn } from '@/lib/utils'

const props = defineProps<{
  shiftsByDate: Map<string, PreviewShift[]>
  isShiftExcluded: (shift: PreviewShift) => boolean
  getBookingCount?: (shift: PreviewShift) => number
  /** The task already has a shift at that time; the chip says so. */
  isDuplicate?: (shift: PreviewShift) => boolean
  /**
   * Show the grid without its strike-out affordances.
   *
   * Where nothing can be excluded — the clone wizard's preview of an event that
   * does not exist yet — the cards must not offer the pointer cursor and the
   * destructive hover ring they carry when a click really removes a shift.
   *
   * It also flattens the chips to an outline. The grid is already three
   * surfaces deep there, and in the dark palette `--card` sits *above*
   * `--background`, so a filled chip at the bottom of that stack reads as the
   * raised one — the lighting inverted.
   */
  readonly?: boolean
}>()

const emit = defineEmits<{
  toggleExclusion: [shift: PreviewShift]
}>()

const { t } = useI18n()
const { formatDateLabel } = useFormatters()

interface Chip {
  shift: PreviewShift
  time: string
  excluded: boolean
  booked: string | null
  duplicate: string | null
}

function chipOf(shift: PreviewShift): Chip {
  const bookings = props.getBookingCount?.(shift) ?? 0
  return {
    shift,
    time: `${shift.startTime} - ${shift.endTime}`,
    excluded: props.isShiftExcluded(shift),
    booked: bookings > 0 ? t('duties.tasks.editView.preview.booked', { count: bookings }) : null,
    duplicate: props.isDuplicate?.(shift) ? t('duties.tasks.addShiftsView.alreadyThere') : null,
  }
}

const days = computed(() =>
  [...props.shiftsByDate].map(([date, shifts]) => {
    const chips = shifts.map(chipOf)
    return { date, chips, kept: chips.filter((c) => !c.excluded).length }
  }),
)

/** "Leave out Wed, Dec 23, 14:00 - 16:00, 2 booked": pressed once it is left out. */
function chipLabel(date: string, chip: Chip): string {
  const shift = [formatDateLabel(date), chip.time].join(', ')
  return [t('duties.tasks.createView.preview.leaveOut', { shift }), chip.booked, chip.duplicate]
    .filter(Boolean)
    .join(', ')
}

const chipClass = (chip: Chip) =>
  cn(
    'min-h-10 w-full rounded-lg border bg-card p-2 text-center shadow-sm transition-colors',
    props.readonly
      ? 'bg-transparent shadow-none'
      : 'cursor-pointer outline-none hover:border-destructive/60 focus-visible:ring-[3px] focus-visible:ring-ring/50',
    chip.booked && 'border-primary/50',
    chip.duplicate && 'border-warning/60',
    // Left out: told apart by the dashed outline and the struck-out time, with
    // text as readable as the others'.
    chip.excluded && 'border-dashed border-muted-foreground/60 bg-transparent shadow-none',
  )
</script>

<template>
  <div class="space-y-4">
    <div v-for="day in days" :key="day.date" data-testid="preview-day" class="space-y-2">
      <div class="flex items-center gap-2">
        <p class="font-medium">{{ formatDateLabel(day.date) }}</p>
        <Badge variant="outline">
          {{ t('duties.tasks.detail.shiftsCount', { count: day.kept }, day.kept) }}
        </Badge>
      </div>
      <div class="grid grid-cols-2 items-stretch gap-2 sm:grid-cols-3 md:grid-cols-4">
        <component
          :is="readonly ? 'div' : 'button'"
          v-for="chip in day.chips"
          :key="chip.shift.startTime"
          :type="readonly ? undefined : 'button'"
          :aria-pressed="readonly ? undefined : chip.excluded"
          :aria-label="readonly ? undefined : chipLabel(day.date, chip)"
          :class="chipClass(chip)"
          data-testid="preview-shift"
          @click="readonly ? undefined : emit('toggleExclusion', chip.shift)"
        >
          <span
            class="block font-mono text-sm"
            :class="chip.excluded ? 'text-muted-foreground line-through' : ''"
          >
            {{ chip.time }}
          </span>
          <span
            v-if="chip.booked"
            class="mt-0.5 flex items-center justify-center gap-1 text-xs"
            :class="chip.excluded ? 'text-destructive line-through' : 'text-primary'"
          >
            <Users class="h-3 w-3" aria-hidden="true" />
            {{ chip.booked }}
          </span>
          <span
            v-if="chip.duplicate"
            class="mt-0.5 block text-xs"
            :class="chip.excluded ? 'text-muted-foreground' : 'text-warning'"
          >
            {{ chip.duplicate }}
          </span>
        </component>
      </div>
    </div>
  </div>
</template>
