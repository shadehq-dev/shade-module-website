import { Id, ListQuery, RedirectPath, RedirectTarget, Timestamp } from '@shadestack/plugin-sdk/shared'
import * as z from 'zod'

/*
 * Redirects (decision 0013): old paths of the site that send visitors elsewhere, so moved pages and removed item
 * pages keep working links. The site build turns them into redirect pages. The paths' shapes are core's
 * (`RedirectPath`, `RedirectTarget`: turning a plugin off takes them too).
 */

export { RedirectPath, RedirectTarget }

export const RedirectStatus = z.union([z.literal(301), z.literal(302)])

export const RedirectSource = z.enum(['manual', 'page', 'item', 'plugin'])

export const Redirect = z.object({
  id: Id,
  from: z.string(),
  to: z.string(),
  /** 301: moved for good (search engines update); 302: for now. */
  status: RedirectStatus,
  /** Who made it: an editor, a moved page or item, or a plugin that was switched off. */
  source: RedirectSource,
  note: z.string().nullable(),
  /**
   * The target is a path of this site where nothing is published (unpublished, deleted or mistyped), so visitors end
   * on the not-found page. The redirect is kept; the editor decides (decision 0013). Always false for a web address.
   */
  targetOffline: z.boolean(),
  createdAt: Timestamp
})
export type Redirect = z.infer<typeof Redirect>

export const CreateRedirectInput = z.object({
  from: RedirectPath,
  to: RedirectTarget,
  status: RedirectStatus.default(301),
  note: z.string().trim().max(200).optional()
})
export type CreateRedirectInput = z.infer<typeof CreateRedirectInput>

export const RedirectListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type RedirectListQuery = z.infer<typeof RedirectListQuery>
