import type { ServiceContext } from '@shadestack/module-sdk/server'

/*
 * The service ports this module reads (RS10f: the kernel's context names no module, so the ports are not fields of
 * core's context). On a module's context the SDK supplies them as lazy getters over the ports the API registered
 * with the kernel at start — the owning module's front door reads the same registered port — and the getters throw
 * when none was registered. The fields are optional in the SDK's type so a core context stays assignable, so the
 * reads here go through these two, which refuse as the front doors do, and never assume the port is there.
 */

/** The registered files driver (where uploaded files live), refused when none was registered. */
export function filesPortOf(ctx: ServiceContext): NonNullable<ServiceContext['files']> {
  const port = ctx.files
  if (!port) throw new Error('No files driver is registered with the kernel: the API\'s bootstrap registers it at start')
  return port
}

/** The registered rebuild trigger, refused when none was registered. */
export function rebuildPortOf(ctx: ServiceContext): NonNullable<ServiceContext['rebuild']> {
  const port = ctx.rebuild
  if (!port) throw new Error('No rebuild trigger is registered with the kernel: the API\'s bootstrap registers it at start')
  return port
}
