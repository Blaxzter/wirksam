<template>
  <Card>
    <CardHeader>
      <CardTitle as="h2" class="flex items-center gap-2">
        <UserIcon class="h-5 w-5" />
        {{ $t('user.settings.profile.edit.title') }}
      </CardTitle>
      <CardDescription>
        {{ $t('user.settings.profile.edit.subtitle') }}
      </CardDescription>
    </CardHeader>
    <CardContent>
      <div class="mb-6">
        <AvatarPicker />
      </div>
      <ProfileEmail
        v-if="user?.email"
        class="mb-6"
        :email="user.email"
        :verified="!!user.email_verified"
      />

      <form class="space-y-6" data-testid="edit-profile-form" @submit="onSubmit">
        <FormField v-slot="{ componentField }" name="name">
          <FormItem>
            <FormLabel>{{ $t('user.settings.profile.edit.fields.displayName.label') }}</FormLabel>
            <FormControl>
              <Input
                ref="nameInput"
                type="text"
                autocomplete="name"
                data-testid="input-profile-name"
                :placeholder="$t('user.settings.profile.edit.fields.displayName.placeholder')"
                v-bind="componentField"
              />
            </FormControl>
            <FormDescription>{{
              $t('user.settings.profile.edit.fields.displayName.description')
            }}</FormDescription>
            <FormMessage />
          </FormItem>
        </FormField>

        <FormField v-slot="{ componentField }" name="nickname">
          <FormItem>
            <FormLabel>{{ $t('user.settings.profile.edit.fields.nickname.label') }}</FormLabel>
            <FormControl>
              <Input
                type="text"
                :placeholder="$t('user.settings.profile.edit.fields.nickname.placeholder')"
                v-bind="componentField"
              />
            </FormControl>
            <FormDescription>{{
              $t('user.settings.profile.edit.fields.nickname.description')
            }}</FormDescription>
            <FormMessage />
          </FormItem>
        </FormField>

        <FormField v-slot="{ componentField }" name="phone_number">
          <FormItem>
            <FormLabel>{{ $t('user.settings.profile.edit.fields.phoneNumber.label') }}</FormLabel>
            <FormControl>
              <Input
                type="tel"
                :placeholder="$t('user.settings.profile.edit.fields.phoneNumber.placeholder')"
                v-bind="componentField"
              />
            </FormControl>
            <FormDescription>{{
              $t('user.settings.profile.edit.fields.phoneNumber.description')
            }}</FormDescription>
            <FormMessage />
          </FormItem>
        </FormField>

        <FormField v-slot="{ componentField }" name="bio">
          <FormItem>
            <FormLabel>{{ $t('user.settings.profile.edit.fields.bio.label') }}</FormLabel>
            <FormControl>
              <Textarea
                :placeholder="$t('user.settings.profile.edit.fields.bio.placeholder')"
                class="min-h-[100px]"
                v-bind="componentField"
              />
            </FormControl>
            <FormDescription>
              {{ $t('user.settings.profile.edit.fields.bio.description') }}
            </FormDescription>
            <FormMessage />
          </FormItem>
        </FormField>

        <div class="flex flex-col gap-2 pt-4 sm:flex-row sm:gap-4">
          <Button
            ref="submitButton"
            type="submit"
            :disabled="isSubmitting"
            data-testid="btn-update-profile"
          >
            <LoaderIcon v-if="isSubmitting" class="h-4 w-4 animate-spin" />
            <SaveIcon v-else class="h-4 w-4" />
            {{
              isSubmitting
                ? $t('user.settings.profile.edit.actions.updating')
                : $t('user.settings.profile.edit.actions.update')
            }}
          </Button>
          <Button type="button" variant="outline" @click="resetForm" :disabled="isSubmitting">
            {{ $t('user.settings.profile.edit.actions.reset') }}
          </Button>
        </div>
      </form>
    </CardContent>
  </Card>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import { LoaderIcon, SaveIcon, UserIcon } from '@lucide/vue'
import { toTypedSchema } from '@vee-validate/zod'
import { useForm } from 'vee-validate'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { z } from 'zod'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

import type { UserProfileUpdate } from '@/client/types.gen'
import { zUserProfileUpdate } from '@/client/zod.gen'
import { toastApiError } from '@/lib/api-errors'
import type { AuthUser } from '@/lib/auth-session'
import { focusIsLost } from '@/lib/focus'

import AvatarPicker from './AvatarPicker.vue'
import ProfileEmail from './ProfileEmail.vue'

interface Props {
  user: AuthUser | undefined
}

interface Emits {
  (e: 'profile-updated', values: UserProfileUpdate): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()
const { t } = useI18n()

const { patch } = useAuthenticatedClient()

const isSubmitting = ref(false)

const nameInput = useTemplateRef<InstanceType<typeof Input>>('nameInput')
const submitButton = useTemplateRef<InstanceType<typeof Button>>('submitButton')

/**
 * The name is required here because rosters fall back to the email address:
 * emptying it would show that to everybody. Rebuilt against `t` so the message
 * follows a language switch.
 */
const profileSchema = computed(() =>
  toTypedSchema(
    zUserProfileUpdate.extend({
      name: z
        .string()
        .trim()
        .min(1, t('user.settings.profile.edit.fields.displayName.required'))
        .max(100),
    }),
  ),
)

const form = useForm({
  validationSchema: profileSchema,
  initialValues: {
    name: '',
    nickname: '',
    bio: '',
    phone_number: '',
  },
})

/**
 * Copy the account into the form.
 *
 * `nickname` and `bio` are read straight off the user now: they are columns on
 * our own table rather than fields borrowed from an identity provider's profile
 * and cast out of an untyped bag.
 */
const seedFromUser = () => {
  if (!props.user) return
  form.resetForm({
    values: {
      name: props.user.name || '',
      nickname: props.user.nickname || '',
      bio: props.user.bio || '',
      phone_number: props.user.phone_number || '',
    },
  })
}

// Watched rather than seeded once on mount: the identity is filled in by the
// profile load, which can land after this form is created — and a form seeded
// from an absent user stays blank and then saves those blanks over real data.
// It fires for every later profile load too (a new picture causes one), which
// must not throw away what somebody has typed and not saved yet.
watch(
  () => props.user,
  () => {
    if (!form.meta.value.dirty) seedFromUser()
  },
  { immediate: true },
)

const save = async (values: UserProfileUpdate) => {
  if (!props.user) {
    toast.error(t('user.settings.profile.edit.authError'))
    return
  }

  isSubmitting.value = true
  try {
    const updateData: UserProfileUpdate = {
      name: values.name,
      nickname: values.nickname,
      bio: values.bio,
      // Left out it would keep the saved number, so clearing one sends the empty text.
      phone_number: values.phone_number || (props.user.phone_number ? '' : undefined),
    }
    await patch({ url: '/users/me', body: updateData })
    toast.success(t('user.settings.profile.edit.success'))
    form.resetForm({ values: { ...values, name: values.name ?? '' } })
    emit('profile-updated', values)
  } catch (error) {
    toastApiError(error, t('user.settings.profile.edit.error'))
  } finally {
    isSubmitting.value = false
  }
  // The button was disabled while saving, which dropped the focus it had.
  await nextTick()
  if (focusIsLost()) submitButton.value?.$el?.focus?.({ preventScroll: true })
}

const onSubmit = form.handleSubmit(save, ({ errors }) => {
  if (errors.name) nameInput.value?.$el?.focus?.()
})

const resetForm = () => {
  seedFromUser()
}
</script>
