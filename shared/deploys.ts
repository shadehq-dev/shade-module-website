import { Id, Timestamp } from '@shadestack/plugin-sdk/shared'
import * as z from 'zod'

/*
 * The site's deploys (decision 0013: the plugin's rebuild target): one row per call of the site's deploy webhook, and
 * what the site's builder reported back.
 */

export const DeployStatus = z.enum(['pending', 'sent', 'failed'])
export type DeployStatus = z.infer<typeof DeployStatus>

/** A build's outcome, as the builder reports it. */
export const BuildStatus = z.enum(['succeeded', 'failed'])
export type BuildStatus = z.infer<typeof BuildStatus>

/** One webhook call in the deploy log. */
export const Deploy = z.object({
  id: Id,
  status: DeployStatus,
  /** Reasons of every request gathered into this call. */
  reasons: z.array(z.string()),
  responseStatus: z.number().int().nullable(),
  error: z.string().nullable(),
  requestedById: Id.nullable(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
  /**
   * What the builder reported back after building (the site runner does, `POST /api/plugins/website/deploys/report`);
   * null while it has not, or for builders that never report. Only `succeeded` means the site is up to date.
   */
  buildStatus: BuildStatus.nullable(),
  buildError: z.string().nullable(),
  builtAt: Timestamp.nullable()
})
export type Deploy = z.infer<typeof Deploy>

/** The builder's report of one build: whether it succeeded, and when it started (deploys sent before it count). */
export const ReportBuildInput = z.object({
  ok: z.boolean(),
  error: z.string().max(2000).optional(),
  startedAt: Timestamp
})
export type ReportBuildInput = z.infer<typeof ReportBuildInput>
