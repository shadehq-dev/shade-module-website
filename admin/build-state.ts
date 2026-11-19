import type { Build } from '../shared/builds.ts'

/** A build's state: its webhook call, then the builder's report of the build (when the builder reports). */
export function stateOf(build: Build): 'pending' | 'failed' | 'sent' | 'built' | 'buildFailed' {
  if (build.status !== 'sent') return build.status
  return build.buildStatus === 'succeeded' ? 'built' : build.buildStatus === 'failed' ? 'buildFailed' : 'sent'
}

/** How each state shows. */
export const STATE_STYLE = {
  pending: { class: 'text-warning', icon: 'i-lucide-loader-circle' },
  sent: { class: 'text-muted', icon: 'i-lucide-send' },
  built: { class: 'text-success', icon: 'i-lucide-circle-check' },
  failed: { class: 'text-error', icon: 'i-lucide-circle-alert' },
  buildFailed: { class: 'text-error', icon: 'i-lucide-circle-alert' }
} as const

/** Each state's tone, for the Builds screen's `StatusBadge` (admin patterns). */
export const STATE_TONES = {
  pending: 'warning',
  sent: 'info',
  built: 'success',
  failed: 'error',
  buildFailed: 'error'
} as const

/** How long a sent build is watched for the builder's report; a builder that never reports is not polled forever. */
export const REPORT_WAIT_MS = 15 * 60_000

/** Whether the latest build is still on its way: pending, or sent and not reported yet (for a while). */
export function onItsWay(build: Build | null | undefined): boolean {
  if (!build) return false
  return build.status === 'pending' || (build.status === 'sent' && !build.buildStatus && Date.now() - new Date(build.createdAt).getTime() < REPORT_WAIT_MS)
}
