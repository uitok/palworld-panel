import shared from './shared.ts';
import shell from './shell.ts';
import mods from './mods.ts';
import settings from './settings.ts';
import community from './community.ts';
import api from './api.ts';
import save from './save.ts';
import operations from './operations.ts';
import configuration from './configuration.ts';

export const domains = { shared, shell, mods, settings, community, api, save, operations, configuration };
export default { ...shared, ...shell, ...mods, ...settings, ...community, ...api, ...save, ...operations, ...configuration };
