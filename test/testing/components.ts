// Test-only helper: a component is changed against the revision it was read at (`updateComponent`, W2), so a test that
// only wants its change stored reads the current revision first.
import type { ServiceContext } from '@shadestack/plugin-sdk/server'
import { getComponent, updateComponent } from '../../server/components.ts'

/** Changes component `name` to `input`, over whatever it is now (the revision read just before). */
export async function updateLatestComponent(ctx: ServiceContext, name: string, input: object) {
  return updateComponent(ctx, name, { ...input, revision: (await getComponent(ctx, name)).updatedAt })
}
