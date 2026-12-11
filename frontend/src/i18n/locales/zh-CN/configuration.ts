import mods from './modsComponents.ts';
import settings from './settingsComponents.ts';
import setup from './setupComponents.ts';
import palworldSchema from './palworldSchema.ts';

export default { ...mods, ...settings, ...setup, ...palworldSchema };
