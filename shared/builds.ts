import { BuildHookDelivery, ReportBuildHookInput } from '@shadestack/plugin-sdk/shared'

/*
 * The site's builds (decision 0013: the plugin's rebuild target): its calls of the site's build hook, kept in core's
 * one delivery log of build hooks, and what the site's builder reported back. The shapes are core's.
 */

/** One build: a call of the site's build hook, and what the builder reported back. */
export const Build = BuildHookDelivery
export type Build = BuildHookDelivery

/** The builder's report of one build: whether it succeeded, and when it started (builds sent before it count). */
export const ReportBuildInput = ReportBuildHookInput
export type ReportBuildInput = ReportBuildHookInput
