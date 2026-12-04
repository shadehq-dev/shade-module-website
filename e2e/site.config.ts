import { moduleSiteE2eConfig } from '@shadestack/e2e/module-config'

// SHADE's built site with this module installed and e2e/site-seed.ts's content (SHADE's e2e/module-config.ts).
export default moduleSiteE2eConfig(new URL('..', import.meta.url))
