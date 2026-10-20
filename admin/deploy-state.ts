import type { Deploy } from '../shared/deploys'

/** A deploy's state: its webhook call, then the builder's report of the build (when the builder reports). */
export function stateOf(deploy: Deploy): 'pending' | 'failed' | 'sent' | 'built' | 'buildFailed' {
  if (deploy.status !== 'sent') return deploy.status
  return deploy.buildStatus === 'succeeded' ? 'built' : deploy.buildStatus === 'failed' ? 'buildFailed' : 'sent'
}

/** How each state shows. */
export const STATE_STYLE = {
  pending: { class: 'text-warning', icon: 'i-lucide-loader-circle' },
  sent: { class: 'text-muted', icon: 'i-lucide-send' },
  built: { class: 'text-success', icon: 'i-lucide-circle-check' },
  failed: { class: 'text-error', icon: 'i-lucide-circle-alert' },
  buildFailed: { class: 'text-error', icon: 'i-lucide-circle-alert' }
} as const

/** How long a sent deploy is watched for the builder's report; a builder that never reports is not polled forever. */
export const REPORT_WAIT_MS = 15 * 60_000

/** Whether the latest deploy is still on its way: pending, or sent and not reported yet (for a while). */
export function onItsWay(deploy: Deploy | null | undefined): boolean {
  if (!deploy) return false
  return deploy.status === 'pending' || (deploy.status === 'sent' && !deploy.buildStatus && Date.now() - new Date(deploy.createdAt).getTime() < REPORT_WAIT_MS)
}
